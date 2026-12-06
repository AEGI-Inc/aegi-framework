import type { CredentialBlast } from '../blast-radius/useBlastRadii'
import { blastPathTo } from '../detection/v2/blastRadius'
import { hopMethod, type LinkMethod } from '../scenario-builder/saasLinks'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import { LEAK_METHOD, assetMatcher, pathsTo, startsOf, stepMethod } from './scenarioRun'
import { ANY, newScenario, type StartKind } from './scenarioDef'
import type { Slots, Who } from './slots'

/**
 * 시나리오 원 그래프의 「이 회사 숫자」. 누가(종류, SaaS)가 정해지면 그 출발에서 이어지는 길을 한 번 모아 두고(Rec),
 * 다음 원 후보마다 그 길 묶음을 걸러 센다. 시나리오에 맞는 길이 있으면 그것이 답이다(엔진 위협 판정은 따로).
 * 판단(길 찾기)은 지금 화면 안에서 한다. 운영으로 가려면 엔진으로 옮겨야 한다(화면은 판단하지 않음 규칙).
 */

const METHOD_OF: Record<string, LinkMethod> = { automation: 'automation', app: 'oauth_app', token: 'credential', link: 'sso' }
const MAX_RECS = 40000

export interface Mid { key: string; method: LinkMethod; saas: string }
export interface Rec { start: string; keys: string[]; mids: Mid[]; target: string }
export interface Pool { starts: string[]; recs: Rec[]; truncated: boolean }

const startKind = (who: Who, means?: Slots['means']): StartKind =>
  who === 'outsider' ? (means === 'own' ? 'account' : 'token') : who === 'guest' ? 'person' : who

/** 누가(종류, SaaS)에서 이어지는 길 전부 */
export function poolOf(sg: ScenarioGraph, credentials: CredentialBlast[], who: Who, whoSaas: string, means?: Slots['means']): Pool {
  const kind = startKind(who, means)
  const recs: Rec[] = []
  if (kind === 'token' || kind === 'account') {
    const creds = credentials.filter(c => whoSaas === ANY || c.provider === whoSaas)
    for (const c of creds) {
      const radius = c[kind]
      for (const n of radius.nodes) {
        if (n.key === c.key) continue
        const hops = blastPathTo(radius, n.key)
        if (!hops.length) continue
        recs.push({ start: c.key, keys: [c.key, ...hops.map(h => h.to)], mids: hops.slice(0, -1).map(h => ({ key: h.to, method: LEAK_METHOD[h.kind] ?? 'other', saas: sg.provider(h.to) })), target: n.key })
        if (recs.length > MAX_RECS) return { starts: creds.map(c => c.key), recs, truncated: true }
      }
    }
    return { starts: creds.map(c => c.key), recs, truncated: false }
  }
  const starts = startsOf(sg, { ...newScenario(), start: { kind, saas: whoSaas } })
  const budget = { states: 0 }
  for (const entry of starts) {
    for (const steps of pathsTo(sg, entry, () => true, budget)) {
      recs.push({ start: entry, keys: steps.map(s => s.key), mids: steps.slice(1, -1).map(s => ({ key: s.key, method: stepMethod(sg, s), saas: sg.provider(s.key) })), target: steps[steps.length - 1].key })
    }
    if (recs.length > MAX_RECS) return { starts, recs, truncated: true }
  }
  return { starts, recs, truncated: budget.states > 20000 }
}

/** 무엇으로, 거쳐서 조건에 맞는 중간 지점(첫 번째). 자기 권한이면 중간 없이 바로 닿는 길만 */
export function viaPoint(r: Rec, s: Slots): Mid | null | false {
  const outsider = s.who === 'outsider'
  if (!s.means || (outsider && (s.means === 'token' || s.means === 'own'))) {
    if (s.viaSaas && s.viaSaas !== ANY) return r.mids.find(m => m.saas === s.viaSaas) ?? false
    return null
  }
  if (s.means === 'own') return r.mids.length === 0 ? null : false
  const want = METHOD_OF[s.means]
  return r.mids.find(m => m.method === want && (!s.viaSaas || s.viaSaas === ANY || m.saas === s.viaSaas)) ?? false
}

/** 칸 조건에 맞는 길. 정해지지 않은 칸은 거르지 않는다 */
export function matching(sg: ScenarioGraph, pool: Pool, s: Slots): Rec[] {
  const away = s.dest === 'outside' || s.dest === 'personal'
  const isAsset = s.asset ? assetMatcher(sg, s.asset, s.assetSaas ?? ANY) : null
  const isOut = assetMatcher(sg, 'outside', ANY)
  return pool.recs.filter(r => {
    if (viaPoint(r, s) === false) return false
    if (away) return isOut(r.target) && (!isAsset || s.asset === 'any' || r.keys.slice(1, -1).some(isAsset))
    if (isAsset && !isAsset(r.target)) return false
    return true
  })
}

export interface Tally { starts: number; mids: number; targets: number }
export function tally(sg: ScenarioGraph, pool: Pool, s: Slots): Tally {
  const recs = matching(sg, pool, s)
  const mids = new Set<string>()
  for (const r of recs) { const m = viaPoint(r, s); if (m) mids.add(m.key) }
  return { starts: new Set(recs.map(r => r.start)).size, mids: mids.size, targets: new Set(recs.map(r => r.target)).size }
}

/** 결과 묶음: 중간 지점(봇, 자동화, 토큰 등)별 출발 수와 대상 수. 자기 권한이면 한 묶음 */
export interface Group { mid: string | null; starts: string[]; targets: string[]; sample: string[] }
export function groupsOf(sg: ScenarioGraph, pool: Pool, s: Slots): Group[] {
  const m = new Map<string, { mid: string | null; starts: Set<string>; targets: Set<string>; sample: string[] }>()
  for (const r of matching(sg, pool, s)) {
    const v = viaPoint(r, s)
    const k = v ? v.key : '_direct'
    const g = m.get(k) ?? { mid: v ? v.key : null, starts: new Set(), targets: new Set(), sample: r.keys }
    g.starts.add(r.start); g.targets.add(r.target)
    if (r.keys.length < g.sample.length) g.sample = r.keys
    m.set(k, g)
  }
  return [...m.values()].map(g => ({ mid: g.mid, starts: [...g.starts], targets: [...g.targets], sample: g.sample })).sort((a, b) => b.starts.length - a.starts.length || b.targets.length - a.targets.length)
}

/** 누가(종류, SaaS)의 출발 수. 외부인은 유출 가정 자격증명 수 */
export function startCount(sg: ScenarioGraph, credentials: CredentialBlast[], who: Who, whoSaas: string): number {
  if (who === 'outsider') return credentials.filter(c => whoSaas === ANY || c.provider === whoSaas).length
  return startsOf(sg, { ...newScenario(), start: { kind: startKind(who), saas: whoSaas } }).length
}

export const poolKey = (who: Who, whoSaas: string, means?: Slots['means']) => `${who}|${whoSaas}|${who === 'outsider' ? (means === 'own' ? 'account' : 'token') : ''}`

/**
 * 시나리오가 이 회사에서 되는지. 길이 없다고 다 「불가」가 아니다: 필요한 데이터가 없으면 「확인 불가」(수집 필요).
 * - SaaS 를 골랐는데 그 SaaS 객체가 수집에 없음
 * - 출발(누가)이 0: 그런 대상이 없는지, 수집이 안 됐는지 가를 수 없음
 * - 게스트: 수집 데이터에서 게스트를 따로 가리지 않음
 * - 무엇으로(자동화, 연동 앱, 토큰, 계정 연결) 종류의 객체나 간선이 수집에 없음 (거쳐서 SaaS 를 골랐으면 그 SaaS 안에서)
 * - 대상(무엇을) 종류의 객체가 수집에 없음
 */
export type Missing = { why: 'saas'; saas: string } | { why: 'start' } | { why: 'guest' } | { why: 'means' } | { why: 'asset' }
export type Verdict = { kind: 'yes'; tally: Tally } | { kind: 'no' } | { kind: 'unknown'; missing: Missing }

export function collectedSaas(sg: ScenarioGraph): Set<string> {
  const out = new Set<string>()
  for (const k of sg.graph.objectsByKey.keys()) { const p = sg.provider(k); if (p) out.add(p) }
  return out
}

export function verdictOf(sg: ScenarioGraph, saas: Set<string>, pool: Pool | null, s: Slots): Verdict {
  for (const v of [s.whoSaas, s.viaSaas, s.assetSaas]) if (v && v !== ANY && !saas.has(v)) return { kind: 'unknown', missing: { why: 'saas', saas: v } }
  if (s.who === 'guest') return { kind: 'unknown', missing: { why: 'guest' } }
  if (!pool || pool.starts.length === 0) return { kind: 'unknown', missing: { why: 'start' } }
  const iface = s.means === 'automation' ? 'Automation' : s.means === 'app' ? 'Integration' : s.means === 'token' && s.who !== 'outsider' ? 'Credential' : null
  // 계정 연결: SSO, 같은 사람 연결 같은 간선이 그래프에 하나도 없으면 판단 불가(수집 필요)
  if (s.means === 'link') {
    const inVia = (k: string) => !s.viaSaas || s.viaSaas === ANY || sg.provider(k) === s.viaSaas
    if (!sg.allHops().some(h => hopMethod(sg, h) === 'sso' && (inVia(h.from) || inVia(h.to)))) return { kind: 'unknown', missing: { why: 'means' } }
  }
  if (iface) {
    const inVia = (k: string) => !s.viaSaas || s.viaSaas === ANY || sg.provider(k) === s.viaSaas
    if (![...sg.graph.objectsByKey.keys()].some(k => inVia(k) && (sg.engine.ix.node(k).interfaces as readonly string[]).includes(iface))) return { kind: 'unknown', missing: { why: 'means' } }
  }
  if (s.asset && s.asset !== 'any') {
    const isAsset = assetMatcher(sg, s.asset, s.assetSaas ?? ANY)
    if (![...sg.graph.objectsByKey.keys()].some(isAsset)) return { kind: 'unknown', missing: { why: 'asset' } }
  }
  const t = tally(sg, pool, s)
  return t.starts ? { kind: 'yes', tally: t } : { kind: 'no' }
}
