// 간선 색인 시험: 선형 조회와 같은 간선이 같은 순서로 나오는지, 100만 간선에서 빠른지
import test from 'node:test'
import assert from 'node:assert/strict'
import type { JudgeEdge, JudgeGraph } from '../../src/detection/threat/judge'
import { edgesFrom, edgesTo, hasEdge } from '../../src/detection/threat/edgeIndex'
import { addTo } from '../../src/utils/multimap'

const KINDS = ['권한', '실행 신원', '호출', '소속', '데이터 흐름'] as const

function rng(seed: number): () => number {
  let s = seed
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
}

const graph = (edges: JudgeEdge[]): JudgeGraph => ({ nodes: {}, edges })

test('addTo: 목록이 없으면 만들고 있으면 뒤에 붙인다', () => {
  const m = new Map<string, number[]>()
  addTo(m, 'a', 1)
  const first = m.get('a')
  addTo(m, 'a', 2)
  addTo(m, 'b', 3)
  assert.deepEqual(m.get('a'), [1, 2])
  assert.equal(m.get('a'), first)
  assert.deepEqual(m.get('b'), [3])
})

test('선형 조회와 같은 간선이 같은 순서로 나온다(추가, 새 배열, 줄어듦 포함)', () => {
  const r = rng(7)
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]
  const ids = Array.from({ length: 40 }, (_, i) => `n${i}`)
  const mk = (): JudgeEdge => ({ kind: pick(KINDS), from: pick(ids), to: pick(ids) })
  const g = graph(Array.from({ length: 3000 }, mk))
  const check = () => {
    const kind = pick(KINDS)
    const a = pick(ids)
    const b = pick(ids)
    assert.deepEqual([...edgesFrom(g, kind, a)], g.edges.filter(e => e.kind === kind && e.from === a))
    assert.deepEqual([...edgesTo(g, kind, b)], g.edges.filter(e => e.kind === kind && e.to === b))
    assert.equal(hasEdge(g, kind, a, b), g.edges.some(e => e.kind === kind && e.from === a && e.to === b))
    for (const x of edgesFrom(g, kind, a)) assert.ok(g.edges.includes(x))
  }
  for (let i = 0; i < 600; i++) {
    if (r() < 0.5) g.edges.push(mk())
    check()
  }
  // 새 배열로 바꾸면 새 색인
  g.edges = g.edges.filter(e => e.kind !== '호출')
  for (let i = 0; i < 100; i++) check()
  assert.equal(edgesFrom(g, '호출', ids[0]).length, 0)
  // 줄어들면 다시 만든다
  g.edges.length = Math.floor(g.edges.length / 2)
  for (let i = 0; i < 100; i++) check()
  // 줄어든 뒤 다시 늘어도 맞다
  for (let i = 0; i < 200; i++) { g.edges.push(mk()); check() }
})

test('100만 간선에서 조회 5,000번씩이 10초 안에 끝난다', () => {
  const N = 1_000_000
  const edges: JudgeEdge[] = new Array(N)
  for (let i = 0; i < N; i++) edges[i] = { kind: KINDS[i % KINDS.length], from: `f${i % 50_000}`, to: `t${i % 70_000}` }
  const g = graph(edges)
  const t0 = Date.now()
  let hits = 0
  for (let i = 0; i < 5000; i++) {
    hits += edgesFrom(g, KINDS[i % KINDS.length], `f${i}`).length
    if (hasEdge(g, KINDS[i % KINDS.length], `f${i}`, `t${i}`)) hits++
  }
  const ms = Date.now() - t0
  assert.ok(hits > 0)
  assert.ok(ms < 10_000, `${ms}ms`)
})
