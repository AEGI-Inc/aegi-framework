import type { GraphStoreV2 } from '../../model/graph'
import type { IdentityLink } from '../../model/link'
import { levelGrade } from './identity'

/** Link 집합 안의 간선 하나. 실측 v2 는 meta.edges 의 간선, 간선이 없는 링크(v1·합성)는 두 계정을 잇는 집합 자체 */
export interface LinkVia {
  kind: 'link'
  /** link_id */
  ref: string
  a: string
  b: string
  level: IdentityLink['level']
  rule: string
  /** 공용 주소 의심 간선(shared_mailbox_suspected). level 이 강해도 약한 간선으로 센다(판정 linkPairGrade 와 같은 기준, 2026-11-18) */
  suspected?: true
}

interface RawEdge {
  a: string
  b: string
  level: IdentityLink['level']
  rule?: string
  shared_mailbox_suspected?: boolean
}

/** 링크 간선이 강한 근거인가. 공용 주소 의심 간선은 단계가 강해도 약하다(판정 identity.ts linkPairGrade 와 같은 기준) */
const strongEdge = (e: RawEdge) => levelGrade(e.level) === 'strong' && !e.shared_mailbox_suspected
const viaStrong = (v: LinkVia) => levelGrade(v.level) === 'strong' && !v.suspected

function edgesOf(link: IdentityLink): RawEdge[] {
  const raw = link.meta?.edges
  if (!Array.isArray(raw)) return []
  return raw.filter((e): e is RawEdge => !!e && typeof e.a === 'string' && typeof e.b === 'string' && typeof e.level === 'string' && e.level !== 'different')
}

/**
 * 간선을 적은 링크(실측 v2)인가. 적은 간선이 전부 different 거나 모양이 틀려(배열이 아님, 원소가 틀림) 쓸 간선이 없어도
 * v1·합성처럼 집합으로 잇지 않는다. 칸이 없거나 빈 배열이면 간선을 적지 않은 링크다
 */
function recordsEdges(link: IdentityLink): boolean {
  const raw = link.meta?.edges
  return raw !== undefined && raw !== null && !(Array.isArray(raw) && raw.length === 0)
}

/** 너비 우선으로 가장 짧은 경로의 간선들. 없으면 undefined */
function shortestPath(edges: RawEdge[], from: string, to: string): RawEdge[] | undefined {
  const prev = new Map<string, { node: string; edge: RawEdge }>()
  const seen = new Set([from])
  const queue = [from]
  while (queue.length) {
    const cur = queue.shift()!
    if (cur === to) break
    for (const e of edges) {
      const next = e.a === cur ? e.b : e.b === cur ? e.a : undefined
      if (!next || seen.has(next)) continue
      seen.add(next)
      prev.set(next, { node: cur, edge: e })
      queue.push(next)
    }
  }
  if (!prev.has(to)) return undefined
  const path: RawEdge[] = []
  for (let cur = to; cur !== from; ) {
    const step = prev.get(cur)!
    path.unshift(step.edge)
    cur = step.node
  }
  return path
}

/**
 * 한 링크 안에서 두 계정을 잇는 간선들 (허브를 거치면 둘 이상). 간선이 없는 링크(v1·합성)는 집합 자체를 간선 하나로 적는다.
 * 간선을 적었는데 쓸 간선이 없으면(전부 different) 잇지 않는다.
 * 경로의 단계는 가장 약한 간선이고, 약한 간선은 하나까지만 쓴다 (aegi-knowledge Link_Schema_v3 「두 계정 사이의 단계」).
 * strong 간선만으로 된 경로가 먼저다. 없으면 약한 간선 하나를 가운데 두고 양쪽을 strong 간선으로 잇는 가장 짧은 경로.
 * 약한 간선 둘 이상을 거쳐야 하면 잇지 않는다(10-29 결정 C2, 막힌 쌍 수는 linkPairCounts).
 * 이을 수 없으면 빈 배열.
 */
export function linkVias(link: IdentityLink, from: string, to: string): LinkVia[] {
  if (from === to) return []
  const edges = edgesOf(link)
  if (!edges.length) {
    const members = new Set(link.set.map(m => m.object_key))
    if (recordsEdges(link) || !members.has(from) || !members.has(to) || link.level === 'different') return []
    return [{ kind: 'link', ref: link.link_id, a: from, b: to, level: link.level, rule: link.source?.method ?? 'unknown' }]
  }
  const toVia = (e: RawEdge): LinkVia => ({ kind: 'link', ref: link.link_id, a: e.a, b: e.b, level: e.level, rule: e.rule ?? link.source?.method ?? 'unknown', ...(e.shared_mailbox_suspected ? { suspected: true as const } : {}) })
  const strongEdges = edges.filter(strongEdge)
  const strong = shortestPath(strongEdges, from, to)
  if (strong) return strong.map(toVia)
  const strongPath = (x: string, y: string) => (x === y ? [] : shortestPath(strongEdges, x, y))
  let best: RawEdge[] | undefined
  for (const weak of edges) {
    if (strongEdge(weak)) continue
    for (const [x, y] of [[weak.a, weak.b], [weak.b, weak.a]] as Array<[string, string]>) {
      const head = strongPath(from, x)
      const tail = strongPath(y, to)
      if (head && tail && (!best || head.length + 1 + tail.length < best.length)) best = [...head, weak, ...tail]
    }
  }
  return best ? best.map(toVia) : []
}

/** 링크 안 계정 쌍을 linkVias 로 나눈 수. 키와 이름은 없고 막힌 쌍의 SaaS 짝만 있다 */
export interface LinkPairCounts {
  links: number
  pairs: number
  /** strong 간선만으로 이어진다 */
  strong: number
  /** 약한 간선 하나를 지나 이어진다 */
  one_weak: number
  /** 간선으로는 이어지는데 약한 간선 둘 이상을 거쳐야 해서 linkVias 가 잇지 않는다 */
  blocked: number
  /** 간선으로도 이어지지 않는다 */
  unconnected: number
  /** 막힌 쌍의 SaaS 짝 (provider-provider, 문자 코드순) */
  blocked_by_providers: Record<string, number>
}

/**
 * 링크 안 계정 쌍마다 linkVias 가 어떻게 잇는지 센다. 약한 간선 둘 이상을 거치는 쌍은 막는다(Relation 담당 10-29 결정 C2,
 * aegi-knowledge#106 이 Link_Schema_v3 「정한 것」에 적는다). 그 결정의 다시 볼 조건이 blocked 다 — 0 이 아니면 다시 본다.
 * 정규화 실행 보고서(runner-report.json identity_link_pairs)가 이 수를 남긴다.
 * 사람 링크와 자동화 링크를 센다. 그룹 링크와 different 링크는 같은 주체 묶음이 아니라 세지 않는다(identityVias 와 같다).
 */
export function linkPairCounts(links: IdentityLink[]): LinkPairCounts {
  const out: LinkPairCounts = { links: 0, pairs: 0, strong: 0, one_weak: 0, blocked: 0, unconnected: 0, blocked_by_providers: {} }
  const byProviders = new Map<string, number>()
  for (const link of links) {
    if (link.level === 'different' || link.meta?.kind === 'group') continue
    out.links += 1
    const members = [...new Map(link.set.map(m => [m.object_key, m.provider])).entries()]
    const edges = edgesOf(link)
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const [a, pa] = members[i]
        const [b, pb] = members[j]
        out.pairs += 1
        const vias = linkVias(link, a, b)
        if (vias.length) {
          if (vias.some(v => !viaStrong(v))) out.one_weak += 1
          else out.strong += 1
        } else if (edges.length && shortestPath(edges, a, b)) {
          out.blocked += 1
          const key = [pa, pb].sort().join('-')
          byProviders.set(key, (byProviders.get(key) ?? 0) + 1)
        } else out.unconnected += 1
      }
    }
  }
  for (const key of [...byProviders.keys()].sort()) out.blocked_by_providers[key] = byProviders.get(key)!
  return out
}

/** 계정 둘을 잇는 링크 via. 같은 링크에 없으면 빈 배열. 그룹 링크는 '같은 그룹'이지 같은 주체가 아니라 건너지 않는다 */
export function identityVias(from: string, to: string, graph: GraphStoreV2): LinkVia[] {
  for (const id of graph.linkIdsByObject.get(from) ?? []) {
    const link = graph.linksById.get(id)
    if (!link || link.level === 'different' || link.meta?.kind === 'group' || !link.set.some(m => m.object_key === to)) continue
    const vias = linkVias(link, from, to)
    if (vias.length) return vias
  }
  return []
}
