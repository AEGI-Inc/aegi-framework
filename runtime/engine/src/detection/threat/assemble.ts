// 위협 묶기 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 5절 규칙 10, 11, 12)
//
// 사람과 대상마다 나온 판정을 연동 지점과 대상 한 쌍에 한 건으로 묶는다. 유형은 키에서 뺀다.
// 대표 유형은 aegi-knowledge threat_types.yaml order 순서(데이터 반출, 권한 상승, 비인가 접근, 추적성 상실)의 첫 유형. 추적성 상실은 고정 실행 신원으로 도는 자동화(자격증명은 그 신원)마다 한 건.
import type { Entry, Extent, JudgeEdge, JudgeGraph, JudgeResult, JudgedThreat, JudgedTrace, Hop, Lent } from './judge'
import { HIDDEN } from './judge'
import { edgesFrom } from './edgeIndex'
import { addTo } from '../../utils/multimap'
import { THREAT_TYPES, THREAT_TYPE_ORDER } from '../../ontology/generated'
import { gainedOf, gapOf, headcountOf, mergeGaps } from './threatGap'
import type { AccessLevel, HopRef, ThreatHop, ThreatSubject, ThreatType, ThreatV2 } from './contract'
import type { BlastRadius } from '../v2/blastRadius'

/** 키 구분자. 객체 키에 「|」가 들어 있어 쓰지 않는 제어 문자를 쓴다 */
const SEP = ''

/** 대표 유형 순서(aegi-knowledge threat_types.yaml order) */
const ORDER: ThreatType[] = THREAT_TYPE_ORDER.map(id => THREAT_TYPES.find(t => t.id === id)!.name)

const LEVELS: AccessLevel[] = ['읽기', '쓰기', '관리']
/** 판정 줄이 새로 얻은 수준. 「아래 내용 읽기」는 읽기로 센다(2026-11-19 결정). Access Gap 값이 없으면 수준으로 본다 */
function levelsOf(t: JudgedThreat): Set<AccessLevel> {
  const a = t.access
  const out = new Set<AccessLevel>(a ? gainedOf(a.base, a.derived) : t.level === 'read' ? ['읽기'] : t.level === 'admin' ? ['쓰기', '관리'] : ['쓰기'])
  if (t.flags.includes(HIDDEN)) out.add('읽기')
  return out
}
/** 줄 묶음이 얻은 수준. sure 면 확정 줄만 */
const levelsIn = (rows: JudgedThreat[], sure: boolean): Set<AccessLevel> => new Set(rows.filter(r => !sure || r.certainty === '확정').flatMap(r => [...levelsOf(r)]))
/** all 가운데 sure 에 없는 수준(수준 순서) */
const minus = (all: Set<AccessLevel>, sure: Set<AccessLevel>): AccessLevel[] => LEVELS.filter(l => all.has(l) && !sure.has(l))

/** 짧고 안정된 문자열 해시 */
export function threatHash(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

const sortTypes = (ts: Iterable<ThreatType>) => [...new Set(ts)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))

/** 범위 위로 올라가는 사슬(자신 포함) */
function ancestors(parents: Map<string, string[]>, k: string): string[] {
  const out = [k]
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) for (const p of parents.get(out[i]) ?? []) if (!seen.has(p)) { seen.add(p); out.push(p) }
  return out
}

/**
 * 같은 연동 지점에서 같은 사람들이 같은 유형과 차원(읽기, 쓰기 이상)을 여러 대상에 얻으면 그 대상들의 공통 상위 범위 하나로 묶는다.
 * 규칙 10 「직접 공유는 가장 위의 공유 지점 하나」를 연동 경로에도 쓴 것. 공통 범위가 없으면 대상마다 한 건
 */
function collapseTargets(g: JudgeGraph, threats: JudgedThreat[]): Map<string, string> {
  const parents = new Map<string, string[]>()
  for (const e of g.edges) if (e.kind === '범위') { const l = parents.get(e.from); if (l) l.push(e.to); else parents.set(e.from, [e.to]) }
  const byTarget = new Map<string, Set<string>>()
  for (const t of threats) {
    const k = `${t.point}${SEP}${t.target}`
    if (!byTarget.has(k)) byTarget.set(k, new Set())
    byTarget.get(k)!.add(`${t.person}:${[...t.types].sort().join('+')}:${t.certainty}:${t.dim}`)
  }
  const sameShape = new Map<string, string[]>()
  for (const [k, v] of byTarget) {
    const [point, target] = [k.slice(0, k.indexOf(SEP)), k.slice(k.indexOf(SEP) + 1)]
    const shape = `${point}${SEP}${[...v].sort().join(',')}`
    const same = sameShape.get(shape)
    if (same) same.push(target)
    else sameShape.set(shape, [target])
  }
  const rep = new Map<string, string>()
  // 같은 연동 지점에서 한 테넌트의 다른 사람 계정 여럿을 대상으로 얻으면 테넌트 하나로 묶는다.
  // 사람마다 자기 계정은 대상에서 빠져 모양이 달라지므로 모양과 상관없이 묶는다
  const tenantOf = (t: string) => g.nodes[t]?.kind === 'person' ? edgesFrom(g, '소속', t).find(e => g.nodes[e.to]?.kind === 'tenant')?.to : undefined
  const people = new Map<string, string[]>()
  for (const k of byTarget.keys()) {
    const [point, target] = [k.slice(0, k.indexOf(SEP)), k.slice(k.indexOf(SEP) + 1)]
    const tenant = tenantOf(target)
    if (!tenant) continue
    const key = `${point}${SEP}${tenant}`
    const l = people.get(key); if (l) l.push(target); else people.set(key, [target])
  }
  for (const [key, targets] of people) if (targets.length > 1) for (const t of targets) rep.set(`${key.slice(0, key.indexOf(SEP))}${SEP}${t}`, key.slice(key.indexOf(SEP) + 1))
  // 공통 상위 범위가 없는 대상들이 한 SaaS 에 있고 그 SaaS 의 테넌트가 하나뿐이면 그 테넌트로 묶는다(#145)
  const tenantsOf = new Map<string, string[]>()
  for (const [k, n] of Object.entries(g.nodes)) if (n.kind === 'tenant' && n.provider) { const l = tenantsOf.get(n.provider); if (l) l.push(k); else tenantsOf.set(n.provider, [k]) }
  const soleTenant = (targets: string[]): string => {
    const provider = g.nodes[targets[0]]?.provider
    if (!provider || targets.some(t => g.nodes[t]?.provider !== provider)) return ''
    const tenants = tenantsOf.get(provider) ?? []
    return tenants.length === 1 ? tenants[0] : ''
  }
  for (const [shape, targets] of sameShape) {
    const point = shape.slice(0, shape.indexOf(SEP))
    let root = targets[0]
    if (targets.length > 1) {
      const chains = targets.map(t => ancestors(parents, t))
      root = chains[0].find(a => chains.every(c => c.includes(a))) ?? soleTenant(targets)
    }
    for (const t of targets) if (!rep.has(`${point}${SEP}${t}`)) rep.set(`${point}${SEP}${t}`, root || t)
  }
  return rep
}

/**
 * 묶인 대상이 공통 범위(테넌트)의 전부인가. 공통 범위 아래(범위 사슬, 테넌트 소속)에서 묶인 대상과 같은 종류인 객체가
 * 모두 묶인 대상이거나 판정 사람 자신의 것(같은 사람 계정, 그 사람이 주인인 객체)이면 전부다
 */
function coversAll(g: JudgeGraph, children: Map<string, string[]>, list: JudgedThreat[], root: string, members: Set<string>): boolean {
  const asList = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v])
  const persons = new Set(list.flatMap(t => [t.person, ...asList(g.nodes[t.person]?.same), ...asList(g.nodes[t.person]?.weak)]))
  const own = (k: string) => persons.has(k) || (!!g.nodes[k]?.owner && persons.has(g.nodes[k]!.owner!))
  const shape = (k: string) => `${g.nodes[k]?.kind}|${g.nodes[k]?.cls ?? ''}`
  const shapes = new Set([...members].map(shape))
  const under = new Set<string>()
  const queue = [root]
  for (let i = 0; i < queue.length; i++) for (const c of children.get(queue[i]) ?? []) if (!under.has(c)) { under.add(c); queue.push(c) }
  for (const e of g.edges) if (e.kind === '소속' && e.to === root && g.nodes[e.from]?.kind === 'person') under.add(e.from)
  return [...under].every(k => members.has(k) || own(k) || !shapes.has(shape(k)))
}

/** 대표 대상까지 경로. 간선마다 그 간선을 만든 그래프 간선의 근거를 붙인다(edgesFor).
 * 묶인 대상(공통 범위, 테넌트)의 경로에서 간선이 대상 하나에서 끝나거나 시작하면, 대상이 공통 범위의 일부일 때는 끝을 공통 범위로
 * 바꾸지 않고 대상마다 간선 하나로 나눈다. 바꾸면 그래프에 없는 간선(사이트 전체 권한 등)이 생긴다. 공통 범위의 전부면(coversAll)
 * 공통 범위 하나로 바꾸고 근거는 대상마다 찾아 합친다. 간선이 공통 범위 자체로 가면(조직 소속, 테넌트 전체 scope) 그대로 둔다(2026-12-07 결정) */
function pathTo(g: JudgeGraph, parents: Map<string, string[]>, children: Map<string, string[]>, outOf: Map<string, JudgeEdge[]>, byEnds: Map<string, JudgeEdge[]>, list: JudgedThreat[], rows: JudgedThreat[], target: string, members: Set<string>): ThreatV2['path']['hops'] {
  const src = list.find(t => t.target === target) ?? list[0]
  // 새 쓰기나 새 관리를 얻은 판정 줄이 있으면 쓰기 이상 권한 간선이, 아니면 읽기 권한 간선이 근거
  const need: Need = rows.some(t => gainsWrite(t).newW || gainsWrite(t).newA) ? 'w' : 'r'
  // 접속자 권한 차용 간선은 묶인 판정 줄 전부의 빌려 주는 사람(줄마다 받는 사람은 이미 뺌)을 자동화와 대상마다 모아 그린 간선이 닿는 대상들 것을 합친다
  const lent = new Map<string, Lent[]>()
  for (const r of rows) for (const h of r.hops) {
    if (!h.lent?.length) continue
    const k = `${h.from}${SEP}${h.to}`
    for (const x of h.lent) addTo(lent, k, x)
  }
  const hopOf = (h: Hop, from: string, to: string, tos: string[] = [to]): ThreatHop => {
    const refs = refsOf(tos.flatMap(x => edgesFor(g, parents, outOf, byEnds, h, x, need)))
    return {
      kind: h.kind, from, to, ...(refs.length ? { refs } : {}),
      ...(h.mode ? { mode: h.mode } : {}),
      ...(h.mode === 'caller' ? lentOf(tos.flatMap(x => lent.get(`${h.from}${SEP}${x}`) ?? [])) : {}),
    }
  }
  if (src.target === target) return src.hops.map(h => hopOf(h, h.from, h.to))
  const sorted = [...members].sort()
  if (coversAll(g, children, list, target, members)) {
    const swap = (k: string) => (k === src.target ? target : k)
    return src.hops.map(h => hopOf(h, swap(h.from), swap(h.to), h.to === src.target ? sorted : [h.to]))
  }
  const ownHop = (m: string, side: 'from' | 'to', h: Hop) => list.find(t => t.target === m)?.hops.find(x => x[side] === m) ?? h
  return src.hops.flatMap(h => {
    // 대상마다 그 대상 판정의 간선(반대쪽 끝이 다를 수 있다). 대상 키 차례
    if (h.to === src.target) return sorted.map(m => { const x = ownHop(m, 'to', h); return hopOf(x, x.from, m) })
    if (h.from === src.target) return sorted.map(m => { const x = ownHop(m, 'from', h); return hopOf(x, m, x.to) })
    return [hopOf(h, h.from, h.to)]
  })
}

/** 빌려 주는 사람을 게시 칸으로. 계정 키 차례, 모두 관리자 신뢰가 서면 관리자 표시 */
function lentOf(lent: readonly Lent[]): Pick<ThreatHop, 'lenders' | 'lendersAdmin'> {
  if (!lent.length) return {}
  return { lenders: [...new Set(lent.map(l => l.account))].sort(), ...(lent.every(l => l.admin) ? { lendersAdmin: true as const } : {}) }
}

/** 그래프 간선들의 근거. 같은 근거는 한 번, 종류와 id 차례 */
function refsOf(edges: JudgeEdge[]): HopRef[] {
  const all = edges.flatMap(e => e.refs ?? [])
  return [...new Map(all.map(r => [`${r.type}${SEP}${r.id}`, r])).values()].sort((a, b) => (a.type + a.id).localeCompare(b.type + b.id))
}

/** 사람 계정에서 연동 지점까지 길(판정 lead). 간선마다 근거를 붙인다. 권한 간선은 판정이 단 필요한 수준을 주는 간선을 먼저 찾는다(없으면 읽기) */
function leadOf(g: JudgeGraph, parents: Map<string, string[]>, outOf: Map<string, JudgeEdge[]>, byEnds: Map<string, JudgeEdge[]>, lead: readonly Hop[]): ThreatHop[] {
  return lead.map(h => {
    const refs = refsOf(edgesFor(g, parents, outOf, byEnds, h, h.to, h.need ?? 'r'))
    // 자동화를 만든 계정의 권한 간선(벤더 표의 작성자 칸)
    const author = h.kind === '권한' && !!h.from && g.nodes[h.to]?.author === h.from
    return {
      kind: h.kind, from: h.from, to: h.to, ...(refs.length ? { refs } : {}),
      ...(h.mode ? { mode: h.mode } : {}), ...(h.mode === 'caller' ? lentOf(h.lent ?? []) : {}),
      ...(author ? { author: true as const } : {}),
    }
  })
}

/**
 * 경로 간선 하나의 근거가 되는 그래프 간선. 같은 종류, 같은 출발에서 도착이나 그 상위 범위로 가는 간선 중 가장 가까운 범위의 것.
 * 권한은 수준이 있는 간선만(수준 없는 역할은 판정에 안 씀), 상위 범위 간선은 appliesTo 가 대상 종류를 덮을 때만.
 * 출발에 직접 없으면 소속을 따라 올라간 그룹(권한), 자동화 자신을 가리키는 접속자 권한 실행 신원, 자동화를 거치는 데이터 흐름(via)
 */
type Need = NonNullable<Hop['need']>
/** 권한 간선 수준이 판정에 필요한 수준(읽기, 쓰기 이상, 관리)을 주는가 */
const LEVEL_GIVES: Record<string, Need[]> = { read: ['r'], write: ['r', 'w'], admin: ['r', 'w', 'a'], post: ['w'] }

function edgesFor(g: JudgeGraph, parents: Map<string, string[]>, outOf: Map<string, JudgeEdge[]>, byEnds: Map<string, JudgeEdge[]>, h: { kind: string; from: string; to: string }, to: string, need: Need): JudgeEdge[] {
  const chain = ancestors(parents, to)
  const fits = (e: JudgeEdge, at: string, strict: boolean) => e.kind === h.kind && e.to === at &&
    (e.kind !== '권한' || (!!e.level && (!strict || LEVEL_GIVES[e.level]?.includes(need)) &&
      (at === to || !e.appliesTo || e.appliesTo.includes(g.nodes[to]?.type ?? ''))))
  const hitBy = (strict: boolean) => (k: string) => {
    for (const at of chain) {
      const found = (byEnds.get(`${k}${SEP}${h.kind}${SEP}${at}`) ?? []).filter(e => fits(e, at, strict))
      if (found.length) return found
    }
    return []
  }
  // 필요한 수준을 주는 간선을 출발, 소속 그룹 순으로 먼저 찾고, 없으면 수준과 상관없이 찾는다
  let used: JudgeEdge[] = []
  for (const strict of h.kind === '권한' ? [true, false] : [false]) {
    const hit = hitBy(strict)
    used = hit(h.from)
    if (!used.length && h.kind === '권한') used = viaMembership(h.from, hit, outOf)
    if (used.length) break
  }
  // 접속자 권한 차용은 경로를 자동화에서 대상으로 그리지만 간선은 자동화 자신을 가리킨다
  if (!used.length && h.kind === '실행 신원') used = (outOf.get(h.from) ?? []).filter(e => e.kind === '실행 신원' && e.to === h.from && e.mode === 'caller')
  // 자동화를 거치는 데이터 흐름은 경로를 원본에서 자동화로 그리지만 간선은 원본에서 받는 곳으로 간다
  if (!used.length && h.kind === '데이터 흐름') used = (outOf.get(h.from) ?? []).filter(e => e.kind === '데이터 흐름' && e.via === h.to)
  return used
}

/**
 * 판정 경로 간선 하나를 만든 그래프 간선(게시 근거 찾기와 같은 규칙, edgesFor). 사건 기록 대조(v2/engine/usage.ts)가 근거 간선을 찾을 때 쓴다.
 * 권한 간선은 hop.need(없으면 읽기) 수준을 주는 간선을 먼저 찾는다
 */
export function hopEdges(g: JudgeGraph): (h: Hop) => JudgeEdge[] {
  const parents = new Map<string, string[]>()
  const outOf = new Map<string, JudgeEdge[]>()
  const byEnds = new Map<string, JudgeEdge[]>()
  const push = (m: Map<string, JudgeEdge[]>, k: string, e: JudgeEdge) => { const l = m.get(k); if (l) l.push(e); else m.set(k, [e]) }
  for (const e of g.edges) {
    if (e.kind === '범위') { const l = parents.get(e.from); if (l) l.push(e.to); else parents.set(e.from, [e.to]) }
    push(outOf, e.from, e)
    push(byEnds, `${e.from}${SEP}${e.kind}${SEP}${e.to}`, e)
  }
  return h => edgesFor(g, parents, outOf, byEnds, h, h.to, h.need ?? 'r')
}

/** 소속을 너비 우선으로 올라가 권한 간선이 있는 가장 가까운 그룹들. 그 소속 사슬 간선과 권한 간선 */
function viaMembership(start: string, hit: (k: string) => JudgeEdge[], outOf: Map<string, JudgeEdge[]>): JudgeEdge[] {
  const prev = new Map<string, JudgeEdge | null>([[start, null]])
  let frontier = [start]
  while (frontier.length) {
    const next: string[] = []
    for (const x of frontier) for (const e of outOf.get(x) ?? []) {
      if (e.kind !== '소속' || prev.has(e.to)) continue
      prev.set(e.to, e)
      next.push(e.to)
    }
    const found = next.filter(k => hit(k).length)
    if (found.length) {
      const out: JudgeEdge[] = []
      for (const k of found) {
        for (const e of hit(k)) out.push(e)
        for (let e = prev.get(k); e; e = prev.get(e.from)) out.push(e)
      }
      return out
    }
    frontier = next
  }
  return []
}

/*
 * 맞춤 심각도 재료(명세 「맞춤 심각도 재료」, 2026-12-04 결정). AEGI 는 위협에 등급을 매기지 않는다.
 * 기업이 세울 규칙이 쓸 사실값만 싣는다: 들어오는 길(entries)과 손실 범위(extent)
 */
const EXTENT_RANK: Record<Extent, number> = { some: 0, mid: 1, wide: 2, all: 3 }
const widest = (a: Extent, b: Extent | undefined): Extent => (b && EXTENT_RANK[b] > EXTENT_RANK[a] ? b : a)
/** 들어오는 길 목록. 값이 같은 길은 한 번만, 처음 나온 순서 */
function uniqueEntries(list: readonly Entry[]): Entry[] {
  const seen = new Map<string, Entry>()
  for (const e of list) {
    const k = [e.spot, e.need, e.effort, e.recorded, e.outside, !!e.logged].join('|')
    if (!seen.has(k)) seen.set(k, e)
  }
  return [...seen.values()]
}

/** 판정 줄이 새로 얻은 쓰기(게시 전용 포함), 관리. Access Gap 값이 없으면 수준으로 본다 */
function gainsWrite(t: JudgedThreat): { newW: boolean; newA: boolean } {
  const a = t.access
  return { newW: a ? a.base[1] < 2 && a.derived[1] >= 2 : t.level !== 'read', newA: a ? a.base[1] < 3 && a.derived[1] >= 3 : t.level === 'admin' }
}

/**
 * 자격증명 피해 범위(blastRadius, 토큰 권한만 가정)의 손실 범위. 조직 단위 권한에 닿거나 SaaS 둘 이상으로 퍼지면 전부,
 * 권한(읽기, 쓰기, 관리)을 얻는 객체가 여럿이면 넓게, 그 밖은 조금
 */
export function blastExtent(b: BlastRadius): Extent {
  if (b.crossProvider || b.providers.length >= 2 || b.nodes.some(n => n.tenantWide)) return 'all'
  const reached = b.nodes.filter(n => n.via !== null && (n.level === 'read' || n.level === 'write' || n.level === 'admin'))
  return reached.length >= 2 ? 'wide' : 'some'
}

/** 위협의 사실값. 들어오는 길은 판정 줄 모두에서, 손실 범위는 가장 넓은 것. 대상이 자격증명이면 피해 범위(credentialExtent)와 견줘 넓은 쪽 */
function factsOf(g: JudgeGraph, rows: readonly JudgedThreat[], credentialExtent?: ReadonlyMap<string, Extent>): Pick<ThreatV2, 'entries' | 'extent'> {
  let extent: Extent = 'some'
  for (const t of rows) extent = widest(widest(extent, t.extent), g.nodes[t.target]?.credential ? credentialExtent?.get(t.target) : undefined)
  return { entries: uniqueEntries(rows.flatMap(t => t.entries)), extent }
}

/**
 * 사건 기록이 쓰임을 확인한 판정 행의 열쇠(assemble 의 observed). 사람(대표 키)이 이 연동 지점으로 얻은 파생 접근으로 그 대상에 한 일.
 * 추적성 상실은 열쇠가 신원 키 하나다(자동화가 고정 실행 신원으로 한 일)
 */
export const usedKey = (point: string, person: string, target: string): string => `${point}${SEP}${person}${SEP}${target}`

/**
 * observed: 사건 기록이 쓰임을 확인한 열쇠(usedKey, 추적성 상실은 신원 키). 위협의 판정 행 하나라도 들어 있거나 데이터 반출 판정 행에 전송 기록(sent)이 있으면 「발생」(명세 5절 규칙 12).
 * gap: 판정의 제외 행, 직접 권한과 그 계정, 닿기만 하는 사람(JudgeResult.excluded, holders, holderAccounts, reach). 주면 Access Gap 벤에 넣는다.
 * credentialExtent: 자격증명마다 피해 범위의 손실 범위(blastExtent). 대상이 자격증명인 위협의 손실 범위에 쓴다
 * leftover: 퇴사 뒤 남은 활성 계정. 주면 그런 사람만 있는 위협을 사람마다 나눠 mergeLeftover 에 넘긴다
 */
export function assemble(g: JudgeGraph, threats: JudgedThreat[], traces: JudgedTrace[], observed: ReadonlySet<string> = new Set(), gap?: Partial<Pick<JudgeResult, 'excluded' | 'holders' | 'holderAccounts' | 'reach'>>, credentialExtent?: ReadonlyMap<string, Extent>, leftover?: ReadonlySet<string>): ThreatV2[] {
  const rep = collapseTargets(g, threats)
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  for (const e of g.edges) if (e.kind === '범위') {
    const l = parents.get(e.from); if (l) l.push(e.to); else parents.set(e.from, [e.to])
    const c = children.get(e.to); if (c) c.push(e.from); else children.set(e.to, [e.from])
  }
  const outOf = new Map<string, JudgeEdge[]>()
  /** 출발, 종류, 도착으로 찾는 간선 색인. 근거 찾기가 출발 노드의 간선 수에 비례하지 않게 */
  const byEnds = new Map<string, JudgeEdge[]>()
  const push = (m: Map<string, JudgeEdge[]>, k: string, e: JudgeEdge) => { const l = m.get(k); if (l) l.push(e); else m.set(k, [e]) }
  for (const e of g.edges) {
    push(outOf, e.from, e)
    push(byEnds, `${e.from}${SEP}${e.kind}${SEP}${e.to}`, e)
  }
  const groups = new Map<string, JudgedThreat[]>()
  const members = new Map<string, Set<string>>()
  /** 사람마다 미확정 판정에서만 나온 유형. 확정 판정과 합쳐질 때 확정으로 올리지 않으려고 따로 센다 */
  const unsureOnly = new Map<JudgedThreat, Set<string>>()
  /** 사람마다 합치기 전 판정 줄. 사실값과 Access Gap 벤의 사람별 수준을 이 줄로 본다 */
  const rowsOf = new Map<JudgedThreat, JudgedThreat[]>()
  /** 판정은 같은 사람, 같은 단계의 lead 를 한 배열로 돌려준다. 근거는 배열마다 한 번만 찾는다 */
  const leadMemo = new Map<readonly Hop[], ThreatHop[]>()
  const leadHops = (lead: readonly Hop[]): ThreatHop[] => {
    let hops = leadMemo.get(lead)
    if (!hops) leadMemo.set(lead, (hops = leadOf(g, parents, outOf, byEnds, lead)))
    return hops
  }
  const groupKey = (t: JudgedThreat) => `${t.point}${SEP}${rep.get(`${t.point}${SEP}${t.target}`) ?? t.target}`
  for (const t0 of threats) {
    const t = { ...t0, types: [...t0.types], flags: [...t0.flags] }
    const key = groupKey(t)
    if (!members.has(key)) members.set(key, new Set())
    members.get(key)!.add(t.target)
    const same = groups.get(key)?.find(x => x.person === t.person)
    if (same) {
      // 공통 범위로 묶인 대상, 읽기와 쓰기 경로처럼 같은 사람의 판정이 겹치면 유형과 확실성을 합친다.
      // 확정과 미확정이 섞이면 사람은 확정이고, 미확정 판정에서만 나온 유형은 따로 남긴다
      const uc = unsureOnly.get(same) ?? new Set<string>()
      if (same.certainty === '확정' && t.certainty === '미확정') for (const ty of t.types) { if (!same.types.includes(ty)) uc.add(ty) }
      else if (same.certainty === '미확정' && t.certainty === '확정') { for (const ty of same.types) if (!t.types.includes(ty)) uc.add(ty); for (const ty of t.types) uc.delete(ty) }
      else if (t.certainty === '확정') for (const ty of t.types) uc.delete(ty)
      unsureOnly.set(same, uc)
      rowsOf.get(same)!.push(t0)
      same.types = [...new Set([...same.types, ...t.types])]
      if (t.certainty === '확정') same.certainty = '확정'
      same.flags = [...new Set([...same.flags, ...t.flags])]
      continue
    }
    rowsOf.set(t, [t0])
    const list = groups.get(key)
    if (list) list.push(t)
    else groups.set(key, [t])
  }
  // 제외 행은 같은 연동 지점과 대상의 위협이 있을 때만 그 벤에 들어간다(Access Gap 은 위협을 따른다)
  const exRows = new Map<string, JudgedThreat[]>()
  for (const t of gap?.excluded ?? []) {
    const key = groupKey(t)
    if (!groups.has(key)) continue
    const l = exRows.get(key)
    if (l) l.push(t)
    else exRows.set(key, [t])
  }
  const out: ThreatV2[] = []
  const build = (key: string, list: JudgedThreat[], targets: ReadonlySet<string>): ThreatV2 => {
    const point = list[0].point
    const target = key.slice(point.length + 1)
    const subjects: ThreatSubject[] = list.map(t => {
      const uc = t.certainty === '확정' ? [...(unsureOnly.get(t) ?? [])] as ThreatType[] : []
      const own = rowsOf.get(t)!
      const all = levelsIn(own, false)
      const ul = t.certainty === '확정' ? minus(all, levelsIn(own, true)) : []
      return {
        person: t.person, types: sortTypes(t.types as ThreatType[]), certainty: t.certainty,
        levels: LEVELS.filter(l => all.has(l)),
        ...(uc.length ? { unconfirmedTypes: sortTypes(uc) } : {}),
        ...(ul.length ? { unconfirmedLevels: ul } : {}),
        // 조직 밖 표시는 사람 기준(threat_types.yaml outside, 2026-11-19 결정). 조직 안 사람이 조직 밖 상자로 받는 데이터 반출에는 붙이지 않는다
        outside: !!t.external, ...(t.entry ? { entry: t.entry.kind } : {}),
        ...(t.lead?.length ? { lead: leadHops(t.lead) } : {}),
      }
    })
    const types = sortTypes(subjects.flatMap(s => s.types))
    const certain = subjects.some(s => s.certainty === '확정')
    // 확정 위협이면 어느 사람에게서든 확정된 유형만 대표가 될 수 있다
    const sure = new Set(subjects.filter(s => s.certainty === '확정').flatMap(s => s.types.filter(ty => !s.unconfirmedTypes?.includes(ty))))
    const unconfirmedTypes = certain ? types.filter(ty => !sure.has(ty)) : []
    // 수준도 같다: 어느 확정 사람의 확정 줄에서도 얻지 않은 수준
    const sureLevels = new Set(list.filter(t => t.certainty === '확정').flatMap(t => [...levelsIn(rowsOf.get(t)!, true)]))
    const unconfirmedLevels = certain ? minus(new Set(list.flatMap(t => [...levelsIn(rowsOf.get(t)!, false)])), sureLevels) : []
    const primary = certain ? types.find(ty => sure.has(ty)) ?? types[0] : types[0]
    const reasons = [...new Set(list.flatMap(t => t.flags))].sort()
    const fingerprint = threatHash(`${point}|${target}`)
    const rows = list.flatMap(t => rowsOf.get(t)!)
    const accessGap = gapOf(rows, exRows.get(key) ?? [], [...targets], gap?.holders, gap?.reach, point, gap?.holderAccounts)
    return {
      id: `threat:${fingerprint}`, fingerprint, point, target, targets: [...targets].sort(),
      primaryType: primary, types,
      ...(unconfirmedTypes.length ? { unconfirmedTypes } : {}),
      ...(unconfirmedLevels.length ? { unconfirmedLevels } : {}),
      // 사건 기록이 쓰임을 확인했거나 데이터 반출의 조직 밖 전송 기록이 있으면 발생
      occurrence: rows.some(r => r.sent || observed.has(usedKey(point, r.person, r.target))) ? '발생' : '발생 가능',
      certainty: certain ? '확정' : '미확정',
      reasons,
      path: { hops: pathTo(g, parents, children, outOf, byEnds, list, rows, target, targets) },
      subjects,
      headcount: headcountOf(list.map(t => t.person)),
      ...(accessGap ? { accessGap } : {}),
      ...factsOf(g, rows, credentialExtent),
    }
  }
  for (const [key, list] of groups) {
    // 사람이 모두 퇴사 뒤 남은 계정으로 직접 받은 대상이면 사람마다 나눈다. 그래야 mergeLeftover 가 계정마다 한 건으로 묶는다.
    // 게스트처럼 다른 사람이 섞인 위협은 나누지 않는다(2026-12-02 결정)
    if (leftover?.size && list.length > 1 && list.every(t => t.flags.includes('직접 공유'))) {
      const each = list.map(t => build(key, [t], new Set(rowsOf.get(t)!.map(r => r.target))))
      if (each.every(t => leftoverAccountOf(t, leftover))) { for (const t of each) out.push(t); continue }
    }
    out.push(build(key, list, members.get(key)!))
  }
  for (const tr of traces) {
    const fingerprint = threatHash(`${tr.identity}|추적성 상실`)
    // 호출자가 감사 로그에 남는 신원(caller_recorded)은 판정이 내지 않는다. 로그를 수집하지 못한 신원도 확정(6절, 2026-11-30 결정).
    // 약하게 이어진 계정을 합치면 사라지는 건과 약한 사슬로만 닿는 건은 미확정(5절 규칙 12)
    const sure = !tr.unsure
    out.push({
      id: `threat:${fingerprint}`, fingerprint, point: tr.identity, target: tr.identity, targets: [tr.identity],
      primaryType: '추적성 상실', types: ['추적성 상실'],
      occurrence: observed.has(tr.identity) ? '발생' : '발생 가능',
      certainty: sure ? '확정' : '미확정',
      reasons: tr.gain === 'write' ? ['쓰기 이상'] : ['읽기'],
      path: { hops: [] },
      subjects: [],
      trace: { runAs: tr.runAs, automations: tr.automations, callers: tr.callers, headcount: headcountOf(tr.callers.map(c => c.person)) },
      entries: uniqueEntries(tr.ways.map(w => w.entry)),
      extent: tr.ways.reduce<Extent>((e, w) => widest(e, w.extent), 'some'),
    })
  }
  return out
}

/** 묶을 위협(사람 한 명, 직접 공유, 간선 하나)이면 그 남은 활성 계정 */
function leftoverAccountOf(t: ThreatV2, leftover: ReadonlySet<string>): string | undefined {
  const from = t.path.hops[0]?.from
  return t.primaryType !== '추적성 상실' && t.subjects.length === 1 && t.path.hops.length === 1 && t.reasons.includes('직접 공유') && from && leftover.has(from) ? from : undefined
}

/**
 * 퇴사 뒤 남은 활성 계정(IdP 비활성, 다른 SaaS 계정 활성. boundary.ts)이 직접 받은 권한은 대상마다 따로 내지 않고 계정마다 한 건으로 묶는다(2026-12-02 결정).
 * 조치는 대상마다 권한을 줄이는 것이 아니라 그 계정 비활성화 하나다(cuts.ts disable-account).
 * 묶는 위협: 사람 한 명, 직접 공유, 경로가 그 계정에서 대상으로 가는 간선 하나. 연동 지점을 거친 위협은 그대로 둔다.
 * 묶은 위협의 연동 지점은 그 계정, 대표 대상은 계정이 속한 같은 SaaS 테넌트, 경로는 그 소속 간선.
 * Access Gap 벤은 묶은 위협들의 벤을 합친다(threatGap.ts mergeGaps). 파생 접근 원은 그 사람, 직접 권한 원은 묶인 대상의 직접 권한 보유자(gap). 권한 없는 접근자 합계에서 퇴사자가 빠지지 않게(2026-12-03 결정)
 */
export function mergeLeftover(g: JudgeGraph, threats: ThreatV2[], leftover: ReadonlySet<string>, gap?: Partial<Pick<JudgeResult, 'holders' | 'holderAccounts'>>): ThreatV2[] {
  if (!leftover.size) return threats
  const groups = new Map<string, ThreatV2[]>()
  const accountOf = (t: ThreatV2) => leftoverAccountOf(t, leftover)
  for (const t of threats) {
    const a = accountOf(t)
    if (a) addTo(groups, a, t)
  }
  if (!groups.size) return threats
  const merged = new Map<string, ThreatV2>()
  for (const [account, list] of groups) {
    const provider = g.nodes[account]?.provider
    const member = edgesFrom(g, '소속', account).find(e => g.nodes[e.to]?.kind === 'tenant' && g.nodes[e.to]?.provider === provider)
    const target = member?.to ?? account
    const hop: ThreatHop = member ? { kind: '소속', from: account, to: target, ...(member.refs?.length ? { refs: member.refs } : {}) } : list[0].path.hops[0]
    // 사람마다 유형과 수준을 합친다. 확정 미확정은 어느 위협에서든 확정이면 확정, 미확정 유형과 수준은 나온 모든 위협에서 미확정일 때만
    const subs = list.flatMap(t => t.subjects)
    const persons = [...new Set(subs.map(s => s.person))]
    const onlyUnsure = <T extends string>(all: T[], has: (x: T) => boolean[]): T[] => all.filter(x => { const v = has(x); return v.length > 0 && v.every(Boolean) })
    const subjects: ThreatSubject[] = persons.map(p => {
      const own = subs.filter(s => s.person === p)
      const types = sortTypes(own.flatMap(s => s.types))
      const levels = LEVELS.filter(l => own.some(s => s.levels.includes(l)))
      const uTypes = onlyUnsure(types, ty => own.filter(s => s.types.includes(ty)).map(s => s.certainty !== '확정' || !!s.unconfirmedTypes?.includes(ty)))
      const uLevels = onlyUnsure(levels, l => own.filter(s => s.levels.includes(l)).map(s => s.certainty !== '확정' || !!s.unconfirmedLevels?.includes(l)))
      const certain = own.some(s => s.certainty === '확정')
      return {
        person: p, types, certainty: certain ? '확정' : '미확정', levels,
        ...(certain && uTypes.length ? { unconfirmedTypes: uTypes } : {}),
        ...(certain && uLevels.length ? { unconfirmedLevels: uLevels } : {}),
        outside: own.some(s => s.outside),
      }
    })
    const types = sortTypes(list.flatMap(t => t.types))
    const certain = list.some(t => t.certainty === '확정')
    const uTypes = onlyUnsure(types, ty => list.filter(t => t.types.includes(ty)).map(t => t.certainty !== '확정' || !!t.unconfirmedTypes?.includes(ty)))
    const levels = LEVELS.filter(l => subjects.some(s => s.levels.includes(l)))
    const uLevels = onlyUnsure(levels, l => list.filter(t => t.subjects.some(s => s.levels.includes(l))).map(t => t.certainty !== '확정' || !!t.unconfirmedLevels?.includes(l)))
    const fingerprint = threatHash(`${account}|${target}`)
    const accessGap = mergeGaps(list.map(t => t.accessGap), new Set(persons), [...new Set(list.flatMap(t => t.targets))], gap?.holders, gap?.holderAccounts)
    merged.set(account, {
      id: `threat:${fingerprint}`, fingerprint, point: account, target, targets: [...new Set(list.flatMap(t => t.targets))].sort(),
      primaryType: certain ? types.find(ty => !uTypes.includes(ty)) ?? types[0] : types[0], types,
      ...(certain && uTypes.length ? { unconfirmedTypes: uTypes } : {}),
      ...(certain && uLevels.length ? { unconfirmedLevels: uLevels } : {}),
      occurrence: list.some(t => t.occurrence === '발생') ? '발생' : '발생 가능',
      certainty: certain ? '확정' : '미확정',
      reasons: [...new Set(list.flatMap(t => t.reasons))].sort(),
      path: { hops: [hop] },
      subjects,
      headcount: headcountOf(persons),
      ...(accessGap ? { accessGap } : {}),
      // 맞춤 심각도 재료: 묶은 위협의 길을 모으고 범위는 넓은 쪽
      entries: uniqueEntries(list.flatMap(t => t.entries)),
      extent: list.reduce<Extent>((e, t) => widest(e, t.extent), 'some'),
    })
  }
  const out: ThreatV2[] = []
  for (const t of threats) {
    const a = accountOf(t)
    if (!a) out.push(t)
    else if (merged.has(a)) { out.push(merged.get(a)!); merged.delete(a) }
  }
  return out
}
