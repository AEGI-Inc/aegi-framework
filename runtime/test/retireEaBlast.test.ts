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

test('personAccessRows: 직접 관계에 더해 access_v2 그룹 경유·파생 접근 리소스를 중복 없이 포함한다', async () => {
  const mkObj = (key: string, provider: string, objectType: string, name: string) => ({
    object_key: key,
    canonical: { provider, object_type: objectType, interfaces: [], properties: { name } },
    fixture_meta: { display_name: name },
  })
  const userKey = 'github:user:alice'
  const groupKey = 'github:group:eng'
  const directRepo = 'github:repo:direct-app'
  const groupRepo = 'github:repo:eng-core'
  const derivedRepo = 'github:repo:prod-deploy'
  const botKey = 'slack:app:deploy-bot'

  const objectsByKey = new Map<string, any>([
    [userKey, mkObj(userKey, 'github', 'user', 'Alice')],
    [groupKey, mkObj(groupKey, 'github', 'group', 'eng')],
    [directRepo, mkObj(directRepo, 'github', 'repository', 'direct-app')],
    [groupRepo, mkObj(groupRepo, 'github', 'repository', 'eng-core')],
    [derivedRepo, mkObj(derivedRepo, 'github', 'repository', 'prod-deploy')],
    [botKey, mkObj(botKey, 'slack', 'app', 'deploy-bot')],
  ])
  const outgoingRelationsByObject = new Map<string, any[]>([
    [userKey, [
      { relationType: 'member_of', sourceKey: userKey, targetKey: groupKey, properties: { basis: 'collected' } },
      { relationType: 'has_role_on', sourceKey: userKey, targetKey: directRepo, roleName: 'admin', properties: { basis: 'collected' } },
    ]],
    [groupKey, [
      { relationType: 'has_role_on', sourceKey: groupKey, targetKey: groupRepo, roleName: 'write', properties: { basis: 'collected' } },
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
      [userKey]: { [directRepo]: [[1, 3], [1, 3]] },
      [groupKey]: { [groupRepo]: [[1, 2], [1, 2]] },
    },
    members: {
      [userKey]: [[userKey, userKey], [userKey, groupKey]],
    },
    exceptions: {
      [userKey]: {
        [derivedRepo]: { derived: [1, 2], derivedSure: [1, 2], points: { ws: botKey } },
      },
    },
  }

  try {
    setAccessTable(accessV2, 'snap-test')
    const rows = await settleAccess(() => personAccessRows(graph, [userKey]))
    const byKey = new Map(rows.map(r => [r.resourceKey, r]))

    // 직접 권한은 중복 없이 '직접' / '수집한 관계' 로 1건만
    assert.equal(rows.filter(r => r.resourceKey === directRepo).length, 1)
    assert.equal(byKey.get(directRepo)?.via, '직접')
    assert.equal(byKey.get(directRepo)?.basis, '수집한 관계')

    // 그룹 경유 리소스는 access_v2 로 복구되며 그룹명과 역할이 붙는다
    assert.equal(byKey.get(groupRepo)?.via, 'eng 그룹')
    assert.equal(byKey.get(groupRepo)?.grant, 'write 역할')
    assert.equal(byKey.get(groupRepo)?.basis, '계산한 접근')

    // 파생 접근 리소스는 경유 앱 이름과 수준이 붙는다
    assert.equal(byKey.get(derivedRepo)?.via, 'deploy-bot 경유')
    assert.equal(byKey.get(derivedRepo)?.grant, '쓰기 권한')
    assert.equal(byKey.get(derivedRepo)?.basis, '계산한 접근')
  } finally {
    setAccessTable(null)
  }
})
