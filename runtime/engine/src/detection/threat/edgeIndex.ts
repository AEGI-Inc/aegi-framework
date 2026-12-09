// 판정 그래프 간선 색인: 종류+출발/도착으로 찾는 반복 조회를 O(간선 수) 대신 O(결과 수)로 한다
// 간선 배열은 뒤에 붙기만 한다고 보고, 색인에 넣은 개수(n) 이후만 조회 때 이어서 넣는다
import type { JudgeEdge, JudgeGraph } from './judge'
import type { EdgeName } from './vocabulary'

/** 목록 뒤에 하나 더한다(복사 없이) */
export function addTo<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k)
  if (l) l.push(v)
  else m.set(k, [v])
}

interface Index {
  n: number
  from: Map<EdgeName, Map<string, JudgeEdge[]>>
  to: Map<EdgeName, Map<string, JudgeEdge[]>>
}

// 간선 배열 객체마다 색인 하나. edges 를 새 배열로 바꾸면 새 색인이 만들어진다
const INDEX = new WeakMap<JudgeEdge[], Index>()
const NONE: readonly JudgeEdge[] = []

function put(m: Map<EdgeName, Map<string, JudgeEdge[]>>, kind: EdgeName, key: string, e: JudgeEdge): void {
  let by = m.get(kind)
  if (!by) m.set(kind, (by = new Map()))
  addTo(by, key, e)
}

function indexOf(g: JudgeGraph): Index {
  const edges = g.edges
  let ix = INDEX.get(edges)
  // 배열이 줄었으면 처음부터 다시 만든다
  if (!ix || edges.length < ix.n) INDEX.set(edges, (ix = { n: 0, from: new Map(), to: new Map() }))
  for (; ix.n < edges.length; ix.n++) {
    const e = edges[ix.n]
    put(ix.from, e.kind, e.from, e)
    put(ix.to, e.kind, e.to, e)
  }
  return ix
}

/** kind 간선 중 from 에서 나가는 것(간선 삽입 순) */
export function edgesFrom(g: JudgeGraph, kind: EdgeName, from: string): readonly JudgeEdge[] {
  return indexOf(g).from.get(kind)?.get(from) ?? NONE
}

/** kind 간선 중 to 로 들어오는 것(간선 삽입 순) */
export function edgesTo(g: JudgeGraph, kind: EdgeName, to: string): readonly JudgeEdge[] {
  return indexOf(g).to.get(kind)?.get(to) ?? NONE
}

export function hasEdge(g: JudgeGraph, kind: EdgeName, from: string, to: string): boolean {
  for (const e of edgesFrom(g, kind, from)) if (e.to === to) return true
  return false
}
