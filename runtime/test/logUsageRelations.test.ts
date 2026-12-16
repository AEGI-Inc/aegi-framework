import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { computeSnapshot } from '../engine/scripts/loader/engine.ts'
import { buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { relationKeysBetween } from '../engine/src/detection/v2/engine/usage.ts'
import { SAMPLE_DIR } from '../src/paths.ts'

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')
const readSample = (name: string) => JSON.parse(fs.readFileSync(path.join(SAMPLE_DATASET, name), 'utf8'))

/** 바꾸기 전 사건 대조가 만들던 관계 색인(관계마다 세 갈래 키) */
function oldRelIndex(graph: ReturnType<typeof buildGraphStoreV2>): Map<string, string[]> {
  const relIndex = new Map<string, string[]>()
  for (const [k, r] of graph.relationsByKey) {
    for (const key of [`${r.relationType}|${r.sourceKey}|${r.targetKey}`, `*|${r.sourceKey}|${r.targetKey}`, `*|${r.targetKey}|${r.sourceKey}`]) relIndex.set(key, [...(relIndex.get(key) ?? []), k])
  }
  return relIndex
}

test('relationKeysBetween: 관계 전부를 색인하던 것과 같은 키를 같은 순서로 낸다', () => {
  const objects = readSample('objects.json')
  const relations = readSample('relations.json') as any[]
  const clone = (r: any, key: string, patch: { type?: string; from?: string; to?: string }) => {
    const c = JSON.parse(JSON.stringify(r))
    c.fixture_key = key
    if (patch.type) c.canonical.relation_type = patch.type
    if (patch.from) c.canonical.references.source.value = patch.from
    if (patch.to) c.canonical.references.target.value = patch.to
    return c
  }
  const r0 = relations[0]
  const a = r0.canonical.references.source.value as string
  const b = r0.canonical.references.target.value as string
  const extra = [
    JSON.parse(JSON.stringify(r0)), // 같은 키의 행이 한 번 더(그래프에는 하나만 남는다)
    clone(r0, 'T-REVERSED', { type: 'member_of', from: b, to: a }), // 반대 방향, 다른 종류
    clone(r0, 'T-SAME-PAIR-OTHER-TYPE', { type: 'member_of' }), // 같은 두 끝, 다른 종류
    clone(r0, 'T-SELF', { to: a }), // 제자리 관계
    clone(r0, 'T-MOVED', { from: b, to: a }), // 아래에서 같은 키로 두 끝을 바꾼다
    clone(r0, 'T-MOVED', { from: a, to: b }), // 같은 키의 나중 행이 그래프에 남는다
  ]
  const graph = buildGraphStoreV2(objects, [...relations, ...extra], [])
  const old = oldRelIndex(graph)
  const pairs = new Set<string>()
  for (const r of graph.relationsByKey.values()) { pairs.add(`${r.sourceKey}\u0000${r.targetKey}`); pairs.add(`${r.targetKey}\u0000${r.sourceKey}`) }
  const types = [...new Set([...graph.relationsByKey.values()].map(r => r.relationType)), 'no_such_type']
  let compared = 0
  for (const p of pairs) {
    const [from, to] = p.split('\u0000')
    for (const type of types) {
      assert.deepEqual(relationKeysBetween(graph, type, from, to), old.get(`${type}|${from}|${to}`) ?? [], `${type}|${from}|${to}`)
      compared++
    }
    // '*' 는 두 방향을 다 낸다(바꾸기 전 색인은 같은 키를 두 번 담기도 했다. 쓰는 곳은 비었는지만 본다)
    assert.deepEqual(new Set(relationKeysBetween(graph, '*', from, to)), new Set(old.get(`*|${from}|${to}`) ?? []), `*|${from}|${to}`)
  }
  assert.ok(compared > 500)
  // 그래프에 남은 행(나중 행) 기준이다
  assert.deepEqual(relationKeysBetween(graph, r0.canonical.relation_type, b, a), [])
  assert.ok(relationKeysBetween(graph, r0.canonical.relation_type, a, b).includes('T-MOVED'))
  assert.deepEqual(relationKeysBetween(graph, r0.canonical.relation_type, a, a), ['T-SELF'])
})

test('사건 대조: 부여 사건이 가리킨 관계를 찾아 있음, 다른 종류로 있음, 출처를 적는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-log-usage-relations-'))
  try {
    for (const name of fs.readdirSync(SAMPLE_DATASET)) fs.copyFileSync(path.join(SAMPLE_DATASET, name), path.join(dir, name))
    const relations = readSample('relations.json') as any[]
    const r0 = relations[0]
    const from = r0.canonical.references.source.value as string
    const to = r0.canonical.references.target.value as string
    const type = r0.canonical.relation_type as string
    const provider = r0.canonical.provider as string
    const event = (id: string, at: string, effect: { relation_type: string; from: string; to: string }) => ({
      id, provider, event_type: 'aegi_test.relation_added', occurred_at: at, action: { verb: 'grant' },
      actor: null, targets: [], outcome: 'success',
      effects: [{ kind: 'relation_created', relation_type: effect.relation_type, refs: { from: effect.from, to: effect.to } }],
    })
    fs.writeFileSync(path.join(dir, 'activities.json'), JSON.stringify([
      event('ev-1', '2026-12-01T00:00:00Z', { relation_type: type, from, to }),
      event('ev-2', '2026-12-02T00:00:00Z', { relation_type: 'aegi_test_other', from, to }),
      event('ev-3', '2026-12-03T00:00:00Z', { relation_type: type, from: 'AEGI-TEST-NONE-A', to: 'AEGI-TEST-NONE-B' }),
    ]))
    const usage = computeSnapshot(dir, {}).logUsage!
    const grant = (t: string, f: string, g: string) => usage.grants.find(x => x.relation_type === t && x.from === f && x.to === g)
    assert.deepEqual([grant(type, from, to)?.present, grant(type, from, to)?.presentOtherType], [true, false])
    assert.deepEqual([grant('aegi_test_other', from, to)?.present, grant('aegi_test_other', from, to)?.presentOtherType], [false, true])
    assert.deepEqual([grant(type, 'AEGI-TEST-NONE-A', 'AEGI-TEST-NONE-B')?.present, grant(type, 'AEGI-TEST-NONE-A', 'AEGI-TEST-NONE-B')?.presentOtherType], [false, false])
    assert.deepEqual(usage.relations.get(r0.fixture_key)?.provenance, { granted_by: null, granted_at: '2026-12-01T00:00:00Z', evidence: ['ev-1'] })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
