/**
 * computeSnapshot 이 effective_access.json 을 흘려 읽는 경로를 지키는 시험.
 * 행 없는 files.effective_access, 압축 행(피해 범위), 파일 재읽기(snap_effective_access, 사용 표시)가 통째로 읽은 결과와 같아야 한다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { computeBlastRadius, listCredentials, type BlastMode } from '../engine/src/detection/v2/blastRadius.ts'
import type { EffectiveAccessRow } from '../engine/src/detection/v2/effectiveAccess/types.ts'
import { effectiveAccessUsage } from '../engine/src/detection/v2/engine/usage.ts'
import { computeSnapshot, readJsonFile } from '../engine/scripts/loader/engine.ts'
import { snapshotRows } from '../engine/scripts/loader/snapshot.ts'
import { unpackJsonText, type PackedJson } from '../engine/scripts/loader/jsonBlob.ts'

// 합성 Okta 조직(사람 계정 70, 앱 4, 자격증명 12). 피해 범위가 읽는 객체와 관계만 있다
const FIXTURE = new URL('../engine/src/detection/v2/__fixtures__/blast-okta-admins.json', import.meta.url)
const MODES: BlastMode[] = ['token', 'account']

function writeJson(dir: string, name: string, val: unknown) {
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(val, null, 1) + '\n')
}

test('computeSnapshot: EA 행을 흘려 읽어도 snap_effective_access, 사용 표시, 피해 범위가 통째로 읽은 결과와 같다', () => {
  const { objects, relations } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const graph0 = buildGraphStoreV2(objects, relations, [])
  const cred = listCredentials(graph0)[0]
  // 자격증명 주인 계정이 EA 의 출발 신원이다(account 가정은 주인 계정을 차지한다)
  const owner = computeBlastRadius(cred.fixture_key, 'account', { graph: graph0 }).hops[0].to
  const users = objects.filter((o: any) => o.canonical.object_type === 'User' && o.fixture_key !== owner).map((o: any) => o.fixture_key as string)
  const apps = objects.filter((o: any) => o.canonical.object_type === 'Application').map((o: any) => o.fixture_key as string)
  const links = [
    { link_id: 'link-strong', set: [{ provider: 'okta', object_key: owner }, { provider: 'okta', object_key: users[0] }], level: 'resolved', source: { method: 'manual_fixture', view_version: 1, basis: 'test' } },
    { link_id: 'link-weak', set: [{ provider: 'okta', object_key: owner }, { provider: 'okta', object_key: users[1] }], level: 'possibly_same', source: { method: 'manual_fixture', view_version: 1, basis: 'test' } },
  ]
  const row = (id: string, target: string, level: string, via: unknown[]): EffectiveAccessRow => ({
    id, effect: null, effect_query: 'test', references: { source: owner, target }, level, via, cut: [], undecomposed: [],
    source: { rule: 'x_member_grant', view_version: 1, computed_at: '2026-01-01T00:00:00Z', inputs_view_version: 1 },
    x_asked_by: { rule_id: 'test' },
  } as unknown as EffectiveAccessRow)
  const linkVia = (ref: string, b: string, level: string) => ({ kind: 'link', ref, a: owner, b, level, rule: 'test' })
  const eaRows = [
    row('ea-denied', apps[0], 'denied', []),
    row('ea-strong', users[0], 'computed', [linkVia('link-strong', users[0], 'resolved')]),
    row('ea-weak', users[1], 'computed', [linkVia('link-weak', users[1], 'possibly_same')]),
    row('ea-plain', users[2], 'computed', []),
  ]
  const activities = [{ id: 'act-1', provider: 'okta', event_type: 'user.session.start', occurred_at: '2026-12-01T00:00:00Z', action: { verb: 'read' }, actor: { ref: owner }, targets: [], outcome: 'failure' }]

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-snap-ea-'))
  try {
    writeJson(dir, 'manifest', { format: 'aegi-dataset/v2', created_at: '2026-12-09T00:00:00Z', providers: ['okta'] })
    writeJson(dir, 'objects', objects)
    writeJson(dir, 'relations', relations)
    writeJson(dir, 'links', links)
    writeJson(dir, 'observations', [])
    writeJson(dir, 'evidence_links', [])
    writeJson(dir, 'effective_access', { version: 1, generated_at: '2026-12-09T00:00:00Z', rows: eaRows })
    writeJson(dir, 'activities', activities)

    const c = computeSnapshot(dir)
    const fileRows = (readJsonFile(path.join(dir, 'effective_access.json')) as { rows: EffectiveAccessRow[] }).rows
    assert.equal(fileRows.length, 4)

    // 1) snap_effective_access 행이 파일 행으로 옛 방식대로 만든 것과 같다(detail 은 압축 BLOB, paths_json 은 평문, rule 칸)
    const want = fileRows.map((r: any, i) => [r.id, i, r.references.source, r.references.target, r.level, JSON.stringify(r.via), JSON.stringify(r), r.source?.rule ?? null])
    const actual = snapshotRows(c).snap_effective_access.rows.map(r => {
      assert.ok(typeof r[5] === 'string', 'paths_json 은 평문이어야 한다(색인이 행마다 읽는다)')
      assert.ok(r[6] instanceof Uint8Array, 'detail 은 압축 BLOB 이어야 한다')
      return [r[0], r[1], r[2], r[3], r[4], r[5], unpackJsonText(r[6] as PackedJson), r[7]]
    })
    assert.deepEqual(actual, want)

    // 2) EA 사용 표시: denied 행도 들어가고 통째로 읽은 행으로 계산한 것과 같다
    const providerOf = (k: string) => graph0.objectsByKey.get(k)?.canonical.provider
    const usage = effectiveAccessUsage(fileRows, c.logUsage!, providerOf)
    assert.ok(usage['ea-denied'], 'denied 행의 사용 표시가 없다')
    assert.equal(Object.keys(usage).length, 4)
    assert.deepEqual(c.activityUsage!.effective_access, usage)

    // 3) 피해 범위: 압축 행이 denied 를 뺀 전체 행과 같은 결과를 낸다
    const graph = buildGraphStoreV2(objects, relations, links)
    const full = fileRows.filter(r => r.level !== 'denied')
    const entry = c.blast.find(b => b.key === cred.fixture_key)!
    for (const mode of MODES) {
      const expected = computeBlastRadius(cred.fixture_key, mode, { graph, eaRows: full })
      assert.deepEqual(entry[mode === 'token' ? 'token' : 'account'], expected)
    }
    // 이 자료가 EA 홉과 약한 연결 판단을 실제로 탄다
    const hops = entry.account.hops.filter(h => h.kind === 'effective_access')
    assert.deepEqual(hops.map(h => h.eaRowId).sort(), ['ea-plain', 'ea-strong', 'ea-weak'])
    assert.equal(hops.find(h => h.eaRowId === 'ea-strong')!.certainty, 'confirmed')
    assert.equal(hops.find(h => h.eaRowId === 'ea-weak')!.certainty, 'inferred')
    assert.equal(hops.find(h => h.eaRowId === 'ea-weak')!.linkLevel, 'possibly_same')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
