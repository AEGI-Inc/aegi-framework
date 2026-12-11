import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { buildGraphStoreV2 } from '../../data/datasetStore.ts'
import type { EffectiveAccessRow } from './effectiveAccess/types.ts'
import { computeBlastRadius, listCredentials, PopQueue, type BlastCertainty, type BlastMode } from './blastRadius.ts'

/**
 * 합성 Okta 조직: 사람 계정 70, 그중 조직 관리 역할(USER_ADMIN)을 직접 받은 계정 3, 관리 역할 그룹 2, 앱 4, 자격증명 18.
 * 수집 원본을 정규화한 결과에서 피해 범위가 읽는 것(객체, 관계)만 남겼다. 값은 모두 합성이다.
 */
const FIXTURE = new URL('./__fixtures__/blast-okta-admins.json', import.meta.url)
/**
 * 경우마다 피해 범위 결과(JSON)의 sha256 앞 16자. 계산을 빠르게 고치기 전 코드로 만들었다.
 * 피해 범위 결과를 일부러 바꿨다면 `UPDATE_BLAST_EXPECTED=1` 로 이 시험을 한 번 돌려 다시 만든다.
 */
const EXPECTED = new URL('./__fixtures__/blast-okta-admins.expected.json', import.meta.url)

const load = () => {
  const { objects, relations } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  return buildGraphStoreV2(objects, relations, [])
}
const MODES: BlastMode[] = ['token', 'account']
/** 12 는 노드 상한에 걸리는 경우(관리자가 차지할 계정이 상한보다 많다) */
const MAX_NODES = [undefined, 12]

test('피해 범위 결과가 기대값과 같다 (관리자의 계정 차지, 노드 상한 포함)', () => {
  const graph = load()
  const got: Record<string, string> = {}
  let truncated = 0, takeover = 0
  for (const cred of listCredentials(graph)) for (const mode of MODES) for (const maxNodes of MAX_NODES) {
    const r = computeBlastRadius(cred.fixture_key, mode, { graph, maxNodes })
    if (r.notes.some(n => n.code === 'truncated')) truncated++
    if (r.hops.some(h => h.kind === 'takeover')) takeover++
    got[`${cred.fixture_key}|${mode}|${maxNodes ?? 'default'}`] = crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex').slice(0, 16)
  }
  // 이 데이터가 두 경로를 실제로 타는지 먼저 본다
  assert.ok(takeover > 0, '계정 차지 경로가 없다')
  assert.ok(truncated > 0, '노드 상한에 걸린 경우가 없다')
  if (process.env.UPDATE_BLAST_EXPECTED === '1') fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n')
  assert.deepEqual(got, JSON.parse(fs.readFileSync(EXPECTED, 'utf8')))
})

test('계정 차지는 SaaS 의 객체 전체를 그래프마다 한 번만 훑는다', () => {
  const graph = load()
  let scans = 0
  const byProvider = new Map(graph.objectsByProvider)
  const get = byProvider.get.bind(byProvider)
  byProvider.get = key => { scans++; return get(key) }
  ;(graph as { objectsByProvider: typeof byProvider }).objectsByProvider = byProvider
  for (const cred of listCredentials(graph)) for (const mode of MODES) computeBlastRadius(cred.fixture_key, mode, { graph })
  // 관리자 자격증명·역할·차지한 계정마다 다시 훑으면 큰 테넌트에서 자격증명 하나에 수십 초가 걸린다
  assert.equal(scans, 1)
})

test('EA 행이 20만 개여도 출발 신원별로 묶어 쓰고, 자기 신원의 행만 본다', () => {
  const graph = load()
  const keys = [...graph.objectsByKey.keys()]
  const mkRow = (id: string, source: string, target: string, i: number): EffectiveAccessRow => ({
    id, effect: null, effect_query: 'test', references: { source, target }, level: i % 7 === 0 ? 'indeterminate' : 'computed',
    via: [], cut: [], undecomposed: [],
    source: { rule: 'x_member_grant', view_version: 1, computed_at: '2026-01-01T00:00:00Z', inputs_view_version: 1 },
    x_asked_by: { rule_id: 'test' },
  })
  // 그래프 안 신원마다 서로 다른 대상을 가리키는 여러 행을, 그래프에 없는 신원(합성 2,000개)의 행 사이사이에 섞는다
  const real: EffectiveAccessRow[] = []
  const all: EffectiveAccessRow[] = []
  const seen = new Set<string>()
  let n = 0
  for (let round = 0; round < 100; round++) {
    for (let k = 0; k < 2000; k++) all.push(mkRow(`f${n++}`, `ghost:${k}`, `ghost-target:${k}`, n))
    for (let j = 0; j < 4; j++) {
      // 출발 신원은 돌아가며, 같은 신원의 행이 입력 곳곳에 흩어지게 한다
      const source = keys[(round * 4 + j * 5 + (round % 3)) % keys.length]
      const target = keys[(n * 13 + 5) % keys.length]
      if (source === target || seen.has(`${source}|${target}`)) continue
      seen.add(`${source}|${target}`)
      const row = mkRow(`r${n++}`, source, target, n)
      real.push(row)
      all.push(row)
    }
  }
  assert.ok(all.length >= 200000)
  const byId = new Map(all.map(x => [x.id, x]))
  const started = Date.now()
  let viaEa = 0, multi = 0
  for (const cred of listCredentials(graph)) for (const mode of MODES) {
    const r = computeBlastRadius(cred.fixture_key, mode, { graph, eaRows: all })
    // 자기 신원의 행만 남긴 입력과 결과가 같다(차례도 같다)
    assert.deepEqual(r, computeBlastRadius(cred.fixture_key, mode, { graph, eaRows: real }))
    // 묶음 없이 입력을 직접 걸러 만든 기대값. 펼친 신원 k 의 행은 입력 차례대로 경로가 되고,
    // 경로가 안 된 행은 그 대상을 다른 경로가 이미 차지한 경우뿐이다(그래서 대상은 모두 결과 노드에 있다)
    const got = new Map<string, string[]>()
    for (const h of r.hops) if (h.kind === 'effective_access') {
      viaEa++
      const row = byId.get(h.eaRowId!)!
      assert.equal(row.references.source, h.from)
      assert.equal(row.references.target, h.to)
      got.set(h.from, [...(got.get(h.from) ?? []), h.eaRowId!])
    }
    const reached = new Set(r.nodes.map(x => x.key))
    for (const [k, ids] of got) {
      const want = all.filter(x => x.references.source === k && x.level !== 'denied')
      const wantIds = want.map(x => x.id)
      let at = 0
      for (const id of ids) {
        at = wantIds.indexOf(id, at)
        assert.ok(at >= 0, `차례가 입력과 다르다 ${cred.fixture_key}|${mode}|${k}|${id}`)
        at++
      }
      for (const x of want) assert.ok(reached.has(x.references.target), `행이 빠졌다 ${cred.fixture_key}|${mode}|${x.id}`)
      if (want.length > 1) multi++
    }
  }
  assert.ok(viaEa > 0, 'EA 행을 지나는 경로가 없다')
  assert.ok(multi > 0, '행이 여럿인 출발 신원이 경로에 없다')
  assert.ok(Date.now() - started < 10000, 'EA 행 묶음이 느리다')
})

test('펼칠 차례 큐는 안정 정렬 뒤 앞에서 꺼내는 것과 같은 순서로 나온다', () => {
  // 시드가 고정된 간단한 난수. 넣고 꺼내기를 섞어 매번 정렬해 꺼내는 기준 구현과 견준다
  let seed = 12345
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const order = (a: { certainty: BlastCertainty; depth: number }, b: { certainty: BlastCertainty; depth: number }) =>
    (a.certainty === b.certainty ? a.depth - b.depth : a.certainty === 'confirmed' ? -1 : 1)
  for (let round = 0; round < 50; round++) {
    const heap = new PopQueue<{ id: number; certainty: BlastCertainty; depth: number }>()
    const ref: Array<{ id: number; certainty: BlastCertainty; depth: number }> = []
    let id = 0
    let popped = 0
    for (let step = 0; step < 400; step++) {
      if (rand(3) > 0 || !ref.length) {
        const item = { id: id++, certainty: (rand(2) ? 'confirmed' : 'inferred') as BlastCertainty, depth: rand(5) }
        heap.push(item)
        ref.push(item)
      } else {
        ref.sort(order)
        assert.equal(heap.pop(), ref.shift())
        popped++
      }
      assert.equal(heap.length, ref.length)
    }
    while (ref.length) {
      ref.sort(order)
      assert.equal(heap.pop(), ref.shift())
      popped++
    }
    assert.equal(heap.pop(), undefined)
    assert.ok(popped > 100)
  }
})
