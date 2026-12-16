import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
// @ts-expect-error json-stream.mjs 는 JS 모듈
import { writeJson } from '../engine/scripts/collect/profile-binding/runner/json-stream.mjs'
import {
  buildProducts,
  buildProductsStreaming,
  identityLinkPairs,
  writeProducts,
} from '../engine/scripts/collect/profile-binding/runner/products.ts'
import { RawSet } from '../engine/scripts/collect/shared/raw.ts'
import { computeSnapshot, readDatasetFiles } from '../engine/scripts/loader/engine.ts'
import { assertLineageFresh } from '../engine/scripts/loader/kv.ts'
import { loadSnapshot, pruneSnapshots } from '../engine/scripts/loader/snapshot.ts'
import { migrate, openDb } from '../src/db.ts'
import { SAMPLE_DIR } from '../src/paths.ts'
import { setAccessTable, settleAccess } from '../dashboard/src/data/accessTableStore.ts'
import { personAccessRows } from '../dashboard/src/semantic-graph/personAccess.ts'
import type { GraphStoreV2 } from '../dashboard/src/model/graph.ts'
import type { AccessV2File } from '../engine/src/detection/threat/accessV2.ts'

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

test('buildProducts / buildProductsStreaming: effective_access.json 없이 coverage 와 lineage_events 만 생성하고 identityLinkPairs 가 동작한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-retire-ea-products-'))
  try {
    for (const name of ['manifest.json', 'objects.json', 'relations.json', 'links.json', 'observations.json', 'evidence_links.json']) {
      writeJson(path.join(dir, name), JSON.parse(fs.readFileSync(path.join(SAMPLE_DATASET, name), 'utf8')))
    }
    const files = readDatasetFiles(dir)
    const raw = new RawSet([])

    const batch = buildProducts(files, raw)
    const streamed = buildProductsStreaming(files, raw)
    assert.deepEqual(Object.keys(batch).sort(), ['coverage', 'lineage_events'])
    assert.deepEqual(streamed.products, batch)
    assert.equal('effective_access' in batch, false)

    writeProducts(dir, streamed.products)
    assert.equal(fs.existsSync(path.join(dir, 'effective_access.json')), false)
    assert.equal(fs.existsSync(path.join(dir, 'coverage.json')), true)
    assert.equal(fs.existsSync(path.join(dir, 'lineage_events.json')), true)
    assertLineageFresh(dir, streamed.products.lineage_events)

    const linkPairs = identityLinkPairs(files)
    assert.equal(linkPairs.status, 'ok')
    assert.equal(typeof linkPairs.links, 'number')
    assert.equal(typeof linkPairs.blocked, 'number')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('computeSnapshot: effective_access.json 없이 blast: [] 로 위협 판정을 완료하고 옛 EA/blast 표는 정리만 유지한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-retire-ea-snap-'))
  const local = openDb(':memory:')
  try {
    for (const name of ['manifest.json', 'objects.json', 'relations.json', 'links.json', 'observations.json', 'evidence_links.json']) {
      fs.copyFileSync(path.join(SAMPLE_DATASET, name), path.join(dir, name))
    }
    const snap = computeSnapshot(dir, { verdicts: 'integration' })
    assert.deepEqual(snap.blast, [])
    assert.ok(snap.threatsV2.length > 0, '위협 판정 결과는 그대로 생성되어야 한다')
    assert.equal('effective_access' in snap.files, false)

    await migrate(local)
    // 옛 스냅샷의 snap_effective_access, snap_blast_radius 행도 pruneSnapshots 로 깨끗이 지워진다
    await local.exec.query(
      "INSERT INTO graph_snapshots (id, dataset_sha256, status, counts, created_at) VALUES ('old-legacy-snap', 'deadbeef', 'ready', '{}', '2026-01-01T00:00:00Z')",
    )
    await local.exec.query(
      "INSERT INTO snap_effective_access (snapshot_id, id, ord, subject_key, target_key, level, paths_json, detail) VALUES ('old-legacy-snap', 'ea-1', 0, 's', 't', 'computed', '[]', '{}')",
    )
    await local.exec.query(
      "INSERT INTO snap_blast_radius (snapshot_id, id, ord, provider, token_level, account_level, detail) VALUES ('old-legacy-snap', 'b-1', 0, 'okta', 'read', 'read', '{}')",
    )

    const loaded = await loadSnapshot(local.exec, snap)
    const [{ eaCount }] = await local.exec.query<{ eaCount: number }>(
      'SELECT COUNT(*) AS eaCount FROM snap_effective_access WHERE snapshot_id = ?',
      [loaded.id],
    )
    const [{ blastCount }] = await local.exec.query<{ blastCount: number }>(
      'SELECT COUNT(*) AS blastCount FROM snap_blast_radius WHERE snapshot_id = ?',
      [loaded.id],
    )
    assert.equal(eaCount, 0)
    assert.equal(blastCount, 0)

    const dropped = await pruneSnapshots(local.exec, 1)
    assert.ok(dropped.includes('old-legacy-snap'))
    const [{ oldEa }] = await local.exec.query<{ oldEa: number }>(
      "SELECT COUNT(*) AS oldEa FROM snap_effective_access WHERE snapshot_id = 'old-legacy-snap'",
    )
    const [{ oldBlast }] = await local.exec.query<{ oldBlast: number }>(
      "SELECT COUNT(*) AS oldBlast FROM snap_blast_radius WHERE snapshot_id = 'old-legacy-snap'",
    )
    assert.equal(oldEa, 0)
    assert.equal(oldBlast, 0)
  } finally {
    local.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('personAccessRows: 그룹 경유(직접 권한과 다른 역할·1Password Vault 포함)와 gained 파생 접근만 표시하고 direct/derived 중복·외부 share 는 제외한다', async () => {
  const mkObj = (key: string, provider: string, objectType: string, name: string) => ({
    object_key: key,
    canonical: { provider, object_type: objectType, interfaces: [], properties: { name } },
    fixture_meta: { display_name: name },
  })
  const userKey = 'github:user:alice'
  const opUserKey = '1password:user:alice'
  const groupKey = 'github:group:eng'
  const opGroupKey = '1password:group:OP-Group-12'
  const directRepo = 'github:repo:direct-app'
  const groupRepo = 'github:repo:eng-core'
  const opVault = '1password:vault:prod-secrets'
  const spreadFactor = 'okta:user_factor:f1'
  const sharedDoc = 'google:file:ext-doc'
  const derivedRepo = 'github:repo:prod-deploy'
  const botKey = 'slack:app:deploy-bot'

  const objectsByKey = new Map<string, any>([
    [userKey, mkObj(userKey, 'github', 'user', 'Alice')],
    [opUserKey, mkObj(opUserKey, '1password', 'user', 'Alice OP')],
    [groupKey, mkObj(groupKey, 'github', 'group', 'eng')],
    [opGroupKey, mkObj(opGroupKey, '1password', 'group', 'OP-Group-12')],
    [directRepo, mkObj(directRepo, 'github', 'repository', 'direct-app')],
    [groupRepo, mkObj(groupRepo, 'github', 'repository', 'eng-core')],
    [opVault, mkObj(opVault, '1password', 'vault', 'Prod Secrets')],
    [spreadFactor, mkObj(spreadFactor, 'okta', 'user_factor', 'Factor 1')],
    [sharedDoc, mkObj(sharedDoc, 'google', 'file', 'External Doc')],
    [derivedRepo, mkObj(derivedRepo, 'github', 'repository', 'prod-deploy')],
    [botKey, mkObj(botKey, 'slack', 'app', 'deploy-bot')],
  ])
  const outgoingRelationsByObject = new Map<string, any[]>([
    [userKey, [
      { relationType: 'member_of', sourceKey: userKey, targetKey: groupKey, properties: { basis: 'collected' } },
      { relationType: 'has_role_on', sourceKey: userKey, targetKey: directRepo, roleName: 'contents:write', properties: { basis: 'collected' } },
    ]],
    [opUserKey, [
      { relationType: 'member_of', sourceKey: opUserKey, targetKey: opGroupKey, properties: { basis: 'collected' } },
    ]],
    [groupKey, [
      // 직접 권한이 이미 있는 directRepo 에 그룹으로 다른 역할(maintain)을 받은 경우: 가려지면 안 된다
      { relationType: 'has_role_on', sourceKey: groupKey, targetKey: directRepo, roleName: 'maintain', properties: { basis: 'collected' } },
      { relationType: 'has_role_on', sourceKey: groupKey, targetKey: groupRepo, roleName: 'write', properties: { basis: 'collected' } },
    ]],
    [opGroupKey, [
      { relationType: 'has_role_on', sourceKey: opGroupKey, targetKey: opVault, roleName: '15730672', properties: { basis: 'collected' } },
    ]],
  ])
  const graph = {
    objectsByKey,
    outgoingRelationsByObject,
    incomingRelationsByObject: new Map(),
  } as unknown as GraphStoreV2

  const accessV2: AccessV2File = {
    version: 2,
    holders: {
      [userKey]: {
        [directRepo]: [[1, 2], [1, 2]],
        [spreadFactor]: [[1, 2], [1, 2]],
      },
      [groupKey]: { [groupRepo]: [[1, 2], [1, 2]] },
    },
    members: {
      [userKey]: [[userKey, userKey], [userKey, groupKey]],
    },
    exceptions: {
      [userKey]: {
        // direct 와 derived 가 모두 있지만 gained 가 없는 전개 행: 표에 들어가면 안 된다
        [spreadFactor]: { derived: [1, 2], derivedSure: [1, 2], points: { ws: botKey } },
        // 외부 직접 공유(share: true)만 있는 gained: 파생 줄로 중복 추가되면 안 된다
        [sharedDoc]: { gained: { 읽기: { certainty: '확정', share: true } } },
        // 기존 직접 리소스(directRepo)에서 연동으로 관리 권한까지 상승(gained): 포함되어야 한다
        [directRepo]: { derived: [1, 3], derivedSure: [1, 3], points: { ws: botKey }, gained: { 관리: { certainty: '확정' } } },
        // 신규 파생 접근(gained): 포함되어야 한다
        [derivedRepo]: { derived: [1, 2], derivedSure: [1, 2], points: { ws: botKey }, gained: { 쓰기: { certainty: '확정' } } },
      },
    },
    accounts: {
      [userKey]: [userKey, opUserKey],
    },
  }

  try {
    setAccessTable(accessV2, 'snap-test')
    const rows = await settleAccess(() => personAccessRows(graph, [userKey, opUserKey]))

    // 1. directRepo 에는 직접(contents:write), 그룹(maintain), 파생 상승(관리 획득) 3줄이 모두 표시된다
    const directRepoRows = rows.filter(r => r.resourceKey === directRepo)
    assert.equal(directRepoRows.length, 3)
    assert.ok(directRepoRows.some(r => r.via === '직접' && r.grant === 'contents:write 역할' && r.basis === '수집한 관계'))
    assert.ok(directRepoRows.some(r => r.via === 'eng 그룹' && r.grant === 'maintain 역할' && r.basis === '계산한 접근'))
    assert.ok(directRepoRows.some(r => r.via === 'deploy-bot 경유' && r.grant === '관리 획득' && r.basis === '계산한 접근'))

    // 2. 그룹 경유 리소스와 access_v2 에 없는 1Password Vault(숫자 비트마스크 역할 → '역할 보유') 모두 복구된다
    assert.ok(rows.some(r => r.resourceKey === groupRepo && r.via === 'eng 그룹' && r.grant === 'write 역할'))
    assert.ok(rows.some(r => r.resourceKey === opVault && r.via === 'OP-Group-12 그룹' && r.grant === '역할 보유'))

    // 3. direct + derived 가 함께 있으나 gained 가 없는 전개 행과 share:true 전용 행은 제외된다
    assert.equal(rows.some(r => r.resourceKey === spreadFactor), false)
    assert.equal(rows.some(r => r.resourceKey === sharedDoc), false)
    assert.equal(rows.some(r => r.via === '그룹·상속'), false)

    // 4. 신규 파생 접근(gained)은 경유 앱 이름과 획득 수준으로 표시된다
    assert.ok(rows.some(r => r.resourceKey === derivedRepo && r.via === 'deploy-bot 경유' && r.grant === '쓰기 획득'))
  } finally {
    setAccessTable(null)
  }
})
