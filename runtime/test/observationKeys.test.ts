/**
 * 객체 상세의 관찰 조회: 게시가 관찰의 객체 키마다 색인 행(snap_observation_keys)을 쓰고, 조회는 그 색인으로 찾는다.
 * 색인 전에 게시한 스냅샷(counts 에 snap_observation_keys 가 없다)은 옛 방식으로 같은 결과를 낸다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { loadSnapshot, setHead, snapshotRows } from '../engine/scripts/loader/snapshot.ts'
import { viewObjectDetail } from '../dashboard/server/snapshotView.ts'

const object = (key: string) => ({ fixture_key: key, canonical: { provider: 'okta', object_type: 'User', interfaces: ['Principal'], properties: {}, source: { observations: [] } } })
const obs = (id: string, objectKeys: string[]) => ({ id, kind: 'api', objectKeys, attributes: { n: id } })
const KEYS = ['okta:User:a', 'okta:User:b', 'okta:User:c']
const OBSERVATIONS = [
  obs('o1', ['okta:User:a']),
  obs('o2', ['okta:User:b', 'okta:User:a', 'okta:User:a']),
  obs('o3', ['okta:User:c']),
  obs('o4', []),
]
const computed = () => ({
  findings: [], threatsV2: [], blast: [], aggregates: [],
  datasetSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64), inputsSha256: 'c'.repeat(64),
  files: { manifest: { created_at: '2026-12-08T00:00:00Z' }, objects: KEYS.map(object), relations: [], links: [], observations: OBSERVATIONS, evidence_links: [] },
}) as unknown as ComputedSnapshot

const observationsOf = async (d1: Parameters<typeof viewObjectDetail>[0], keys: string[]) => {
  const res = await viewObjectDetail(d1, new URL(`http://x/view/object?${keys.map(k => `key=${encodeURIComponent(k)}`).join('&')}`))
  assert.equal(res.status, 200)
  return (JSON.parse(res.body) as { observations: Array<{ id: string }> }).observations.map(o => o.id)
}

test('게시는 관찰의 객체 키마다 색인 행을 하나씩 쓴다 (관찰 안에서 겹치는 키는 한 번)', () => {
  const { rows } = snapshotRows(computed()).snap_observation_keys
  assert.deepEqual(rows.map(r => [r[2], r[3]]), [['okta:User:a', 'o1'], ['okta:User:b', 'o2'], ['okta:User:a', 'o2'], ['okta:User:c', 'o3']])
})

test('객체 상세는 색인으로 관찰을 찾고, 색인 없는 옛 스냅샷도 같은 결과를 낸다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { id } = await loadSnapshot(local.exec, computed())
    await setHead(local.exec, id, 'test')

    const cases = [['okta:User:a'], ['okta:User:b'], ['okta:User:a', 'okta:User:c'], ['okta:User:none']]
    const keyed = []
    for (const keys of cases) keyed.push(await observationsOf(local.d1, keys))
    assert.deepEqual(keyed, [['o1', 'o2'], ['o2'], ['o1', 'o2', 'o3'], []])

    // 색인으로 찾는다: 색인 행을 지우면 관찰이 나오지 않는다
    const saved = await local.exec.query<Record<string, unknown>>('SELECT * FROM snap_observation_keys WHERE snapshot_id = ?', [id])
    await local.exec.query('DELETE FROM snap_observation_keys WHERE snapshot_id = ?', [id])
    assert.deepEqual(await observationsOf(local.d1, ['okta:User:a']), [])

    // 옛 스냅샷: counts 에 색인 표가 없으면 관찰 전체를 훑어 같은 결과를 낸다
    await local.exec.query("UPDATE graph_snapshots SET counts = json_remove(counts, '$.snap_observation_keys') WHERE id = ?", [id])
    const scanned = []
    for (const keys of cases) scanned.push(await observationsOf(local.d1, keys))
    assert.deepEqual(scanned, keyed)
    assert.equal(saved.length, 4)

    const plan = await local.exec.query<{ detail: string }>(
      'EXPLAIN QUERY PLAN SELECT DISTINCT o.id, o.ord, o.detail FROM snap_observation_keys k JOIN snap_observations o ON o.snapshot_id = k.snapshot_id AND o.id = k.observation_id WHERE k.snapshot_id = ? AND k.object_key IN (?)',
      [id, 'okta:User:a'],
    )
    assert.ok(plan.some(r => r.detail.includes('idx_sobk_key')), plan.map(r => r.detail).join(' | '))
    assert.ok(plan.every(r => !/^SCAN/.test(r.detail)), plan.map(r => r.detail).join(' | '))
  } finally {
    local.close()
  }
})
