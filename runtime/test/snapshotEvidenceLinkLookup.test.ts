/**
 * 객체 상세 조회(viewObjectDetail)의 증거 연결을 snap_evidence_links 의 from_key/to_key 색인으로 찾는지 본다 (#95).
 * 관찰 쪽 색인(snap_observation_keys)은 #119 에서 들어왔고 여기서는 증거 연결만 본다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { loadSnapshot, setHead } from '../engine/scripts/loader/snapshot.ts'
import { inChunks } from '../dashboard/server/snapshotGraph.ts'
import { viewObjectDetail } from '../dashboard/server/snapshotView.ts'

function syntheticComputed(): { computed: ComputedSnapshot; keys: string[] } {
  const keys = Array.from({ length: 300 }, (_, i) => `im:okta:User:ev-u-${i}`)
  const objects = keys.map((key, i) => ({
    fixture_key: key,
    canonical: {
      provider: 'okta', object_type: 'User', interfaces: ['Principal'],
      identifiers: { primary: ['id'], id: { value: `ev-u-${i}` } },
      properties: { name: `User ${i}` }, source: { observations: [] },
    },
  }))
  const evidence_links: Array<Record<string, unknown>> = Array.from({ length: 1000 }, (_, i) => {
    const fromKey = keys[(i * 3) % keys.length]
    const toKey = keys[(i * 11 + 5) % keys.length]
    // 끝점이 문자열인 것과 { id } 객체인 것을 섞는다
    const from = i % 2 === 0 ? fromKey : { kind: 'object', id: fromKey }
    const to = i % 3 === 0 ? toKey : { kind: 'object', id: toKey }
    return { id: `ev-${i}`, from, to, kind: 'supports' }
  })
  // 양 끝이 같은 연결(UNION ALL 에서 두 번 나온다), id 없는 객체 끝점, 끝점 없음
  evidence_links.push({ id: 'ev-self', from: keys[0], to: { kind: 'object', id: keys[0] }, kind: 'supports' })
  evidence_links.push({ id: 'ev-noid', from: { kind: 'object' }, to: keys[1], kind: 'supports' })
  evidence_links.push({ id: 'ev-none', kind: 'supports' })
  const computed = {
    findings: [], threatsV2: [], blast: [], aggregates: [],
    datasetSha256: '9'.repeat(64), engineSha256: 'e'.repeat(64), inputsSha256: 'f'.repeat(64),
    files: { manifest: { created_at: '2026-12-09T00:00:00Z' }, objects, relations: [], links: [], observations: [], evidence_links },
  } as unknown as ComputedSnapshot
  return { computed, keys }
}

/** 바꾸기 전 조회(비교 기준): detail 의 끝점을 json_extract 로 본다 */
async function legacyEvidenceLinks(local: ReturnType<typeof openDb>, snapshotId: string, keys: string[]): Promise<unknown[]> {
  const rows = await inChunks(keys.slice(0, 50), async chunk => {
    const ph = chunk.map(() => '?').join(', ')
    return (await local.d1.prepare(
      `SELECT DISTINCT id, ord, detail FROM snap_evidence_links WHERE snapshot_id = ? AND (json_extract(detail, '$.from.id') IN (${ph}) OR json_extract(detail, '$.to.id') IN (${ph}) OR json_extract(detail, '$.from') IN (${ph}) OR json_extract(detail, '$.to') IN (${ph}))`,
    ).bind(snapshotId, ...chunk, ...chunk, ...chunk, ...chunk).all<{ id: string; ord: number; detail: string }>()).results
  })
  const map = new Map<string, { ord: number; detail: string }>()
  for (const r of rows) if (!map.has(r.id)) map.set(r.id, r)
  return [...map.values()].sort((a, b) => a.ord - b.ord).map(r => JSON.parse(r.detail))
}

test('1. 같은 결과: 키 1개·여러 개·50개 초과·양 끝이 같은 연결·없는 키에서 증거 연결이 옛 조회와 같다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { computed, keys } = syntheticComputed()
    const loaded = await loadSnapshot(local.exec, computed)
    await setHead(local.exec, loaded.id, 'test')
    const cases = [[keys[0]], [keys[0], keys[5], keys[17]], keys.slice(0, 65), [keys[1]], ['im:okta:User:does-not-exist']]
    let nonEmpty = 0
    for (const ks of cases) {
      const url = new URL(`https://aegi.example.test/api/measured/view/object?${ks.map(k => `key=${encodeURIComponent(k)}`).join('&')}`)
      const res = await viewObjectDetail(local.d1, url)
      assert.equal(res.status, 200)
      const actual = JSON.parse(res.body).evidence_links
      assert.deepEqual(actual, await legacyEvidenceLinks(local, loaded.id, ks))
      if (actual.length) nonEmpty++
    }
    assert.ok(nonEmpty >= 4)
    // 양 끝이 같은 연결은 한 번만 나온다
    const self = JSON.parse((await viewObjectDetail(local.d1, new URL(`https://aegi.example.test/x?key=${encodeURIComponent(keys[0])}`))).body).evidence_links
    assert.equal(self.filter((l: any) => l.id === 'ev-self').length, 1)
  } finally {
    local.close()
  }
})

test('2. 조회 계획: 증거 연결 조회가 snap_evidence_links 를 훑지 않고 from_key/to_key 색인을 탄다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { computed, keys } = syntheticComputed()
    const loaded = await loadSnapshot(local.exec, computed)
    const plan = local.db.prepare(`
      EXPLAIN QUERY PLAN
      SELECT id, ord, detail FROM snap_evidence_links WHERE snapshot_id = ? AND from_key IN (?, ?)
      UNION ALL
      SELECT id, ord, detail FROM snap_evidence_links WHERE snapshot_id = ? AND to_key IN (?, ?)
    `).all(loaded.id, keys[0], keys[1], loaded.id, keys[0], keys[1]) as Array<{ detail: string }>
    for (const row of plan) assert.ok(!row.detail.includes('SCAN snap_evidence_links'), row.detail)
    assert.ok(plan.some(r => r.detail.includes('idx_snap_evidence_links_from_key')), JSON.stringify(plan))
    assert.ok(plan.some(r => r.detail.includes('idx_snap_evidence_links_to_key')), JSON.stringify(plan))
  } finally {
    local.close()
  }
})

test('3. 색인 전에 적재한 스냅샷: 마이그레이션 0013 을 나중에 적용해도 같은 결과다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    local.db.exec('DROP INDEX idx_snap_evidence_links_from_key; DROP INDEX idx_snap_evidence_links_to_key;')
    local.db.exec("DELETE FROM schema_migrations WHERE name LIKE '0013%'")
    const { computed, keys } = syntheticComputed()
    const loaded = await loadSnapshot(local.exec, computed)
    await setHead(local.exec, loaded.id, 'test')
    const ran = await migrate(local)
    assert.ok(ran.some(f => f.includes('0013')), JSON.stringify(ran))
    const url = new URL(`https://aegi.example.test/x?${keys.slice(0, 10).map(k => `key=${encodeURIComponent(k)}`).join('&')}`)
    assert.deepEqual(JSON.parse((await viewObjectDetail(local.d1, url)).body).evidence_links, await legacyEvidenceLinks(local, loaded.id, keys.slice(0, 10)))
  } finally {
    local.close()
  }
})
