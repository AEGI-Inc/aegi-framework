import type { CredentialBlast } from '../blast-radius/useBlastRadii'
import { blastPathTo, type BlastHop } from '../detection/v2/blastRadius'
import type { FindingV2 } from '../model/findingV2'
import { EVERYONE } from '../detection/v2/engine'
import { effectDetails, finalScore } from '../scenario-builder/pathRisk'
import { hopMethod, isExternal, type LinkMethod } from '../scenario-builder/saasLinks'
import type { PathStep, ScenarioGraph } from '../scenario-builder/scenarioGraph'
import { pathKey, type LeakPath, type UsePath } from './playgroundSearch'
import { cardFromLeak, cardFromUse, type Card } from './scenarioCard'
import { sameSaas } from './saasAlias'
import { ANY, type AssetKind, type ScenarioDef, type ViaStep } from './scenarioDef'

/**
 * 시나리오 실행: 그 회사 그래프에서 시나리오 모양(출발 종류 → 경유 방식 → 목표 자산)과 맞는 경로를 찾고 엔진 기준으로 판정한다.
 * 단계별 남은 수(출발 후보, 목표 후보, 이어지는 경로, 경유 일치, 위협)를 함께 돌려 「어디서 막혔나」를 보인다.
 */

export interface Funnel { label: string; count: number }
export interface RunResult { cards: Card[]; funnel: Funnel[]; truncated: boolean }

const MAX_HOPS = 5
const MAX_STATES = 20000
const MAX_PATHS = 300
const MAX_CARDS = 30

const TYPE_RULES: Partial<Record<AssetKind, RegExp>> = {
  repo: /repository|commit|pull-request|branch/i,
  message: /conversation|message|channel/i,
  file: /file|drive|space|page|document|folder/i,
  record: /customer|lead|contact|opportunity|record|case/i,
}

/** 목표 자산 종류 판정. 객체 종류 이름과 Interface 만 본다 */
export function assetMatcher(sg: ScenarioGraph, asset: AssetKind, saas: string): (k: string) => boolean {
  const ix = sg.engine.ix
  const ifaces = (k: string) => ix.node(k).interfaces as readonly string[]
  const kind = (k: string): boolean => {
    if (asset === 'any') return !ix.isTenant(k) && k !== EVERYONE
    if (asset === 'outside') return isExternal(sg, k) || ifaces(k).includes('Endpoint')
    if (asset === 'account') return ix.isPerson(k)
    if (asset === 'automation') return ifaces(k).includes('Automation')
    if (asset === 'secret') return ifaces(k).includes('Credential') || /vault|secret|item|password/i.test(sg.objectType(k))
    return TYPE_RULES[asset]!.test(sg.objectType(k)) || TYPE_RULES[asset]!.test(sg.typeLabel(k))
  }
  return k => kind(k) && (saas === ANY || asset === 'outside' || sameSaas(sg.provider(k), saas))
}

/** 출발 후보 */
export function startsOf(sg: ScenarioGraph, def: ScenarioDef): string[] {
  const ix = sg.engine.ix
  const out: string[] = []
  for (const [p, slot] of sg.entries()) {
    if (def.start.saas !== ANY && p !== def.start.saas) continue
    if (def.start.kind === 'person') for (const item of slot.people) out.push(item)
    if (def.start.kind === 'bot') for (const item of slot.bots) out.push(item)
    if (def.start.kind === 'group') for (const item of slot.groups.filter(k => k !== EVERYONE && !ix.isTenant(k))) out.push(item)
    if (def.start.kind === 'everyone') for (const item of slot.groups.filter(k => k === EVERYONE || ix.isTenant(k))) out.push(item)
  }
  return [...new Set(out)]
}

/** 출발에서 목표 자산까지 가는 경로 전부. 경로 만들기가 한 칸씩 보이는 후보(firstHops, nextFromHop)를 넓게 훑는다 */
export function pathsTo(sg: ScenarioGraph, entry: string, isTarget: (k: string) => boolean, budget: { states: number }): PathStep[][] {
  const out: PathStep[][] = []
  const queue: PathStep[][] = []
  for (const leg of sg.firstHops(entry, new Set([entry]))) {
    const s: PathStep[] = [{ key: entry }, { key: leg.to, via: leg }]
    if (isTarget(leg.to)) out.push(s)
    queue.push(s)
  }
  while (queue.length && out.length < MAX_PATHS) {
    if (++budget.states > MAX_STATES) break
    const steps = queue.shift()!
    const next = sg.nextFromHop(steps[steps.length - 1].key, new Set(steps.map(s => s.key)))
    for (const l of next.impacts) if (isTarget(l.to)) out.push([...steps, { key: l.to, via: l }])
    for (const l of next.hops) {
      const grown = [...steps, { key: l.to, via: l }]
      if (isTarget(l.to)) out.push(grown)
      if (grown.length - 1 < MAX_HOPS) queue.push(grown)
    }
  }
  return out
}

const fits = (want: ViaStep, method: LinkMethod, saas: string) => (want.method === ANY || want.method === method) && (want.saas === ANY || want.saas === saas)

/** 경유 조건을 경로 중간 단계에 순서대로 맞춘다(사이에 다른 단계가 끼어도 됨) */
function viaMatches(via: ViaStep[], seq: Array<{ method: LinkMethod; saas: string }>): boolean {
  let i = 0
  for (const s of seq) if (i < via.length && fits(via[i], s.method, s.saas)) i++
  return i === via.length
}

export function stepMethod(sg: ScenarioGraph, s: PathStep): LinkMethod {
  const hops = s.via?.hops ?? []
  const h = hops.find(x => x.to === s.key) ?? hops[hops.length - 1]
  return h ? hopMethod(sg, h) : 'other'
}

export const LEAK_METHOD: Partial<Record<BlastHop['kind'], LinkMethod>> = {
  sso: 'sso', acts_as: 'oauth_app', owner_app: 'oauth_app', runs_as: 'automation', delegated_write: 'automation', automation_link: 'automation', holder: 'credential',
}

/** 실행 옵션. 대조 시험처럼 자산 종류로 못 고르는 목표나 경로 조건을 직접 줄 때 */
export interface RunOptions { isTarget?: (k: string) => boolean; pathFilter?: (keys: string[]) => boolean }

export function runScenario(sg: ScenarioGraph, credentials: CredentialBlast[], findings: FindingV2[], def: ScenarioDef, opts: RunOptions = {}): RunResult {
  const isTarget = opts.isTarget ?? assetMatcher(sg, def.target.asset, def.target.saas)
  if (def.start.kind === 'token' || def.start.kind === 'account') return runLeak(sg, credentials, def, isTarget, opts)

  const starts = startsOf(sg, def)
  const budget = { states: 0 }
  let routes = 0, viaOk = 0
  const used: UsePath[] = []
  for (const entry of starts) {
    for (const steps of pathsTo(sg, entry, isTarget, budget)) {
      routes++
      const middle = steps.slice(1, -1).map(s => ({ method: stepMethod(sg, s), saas: sg.provider(s.key) }))
      if (!viaMatches(def.via, middle)) continue
      if (opts.pathFilter && !opts.pathFilter(steps.map(s => s.key))) continue
      viaOk++
      const effects = effectDetails(sg, steps).filter(e => def.result === 'any' || e.effect === def.result)
      used.push({ key: pathKey(steps.map(s => s.key)), steps, effects, score: effects.length ? finalScore(sg, steps) : null })
    }
  }
  const uniq = [...new Map(used.map(u => [u.key, u])).values()]
    .sort((a, b) => Number(!!b.effects.length) - Number(!!a.effects.length) || (b.score?.total ?? 0) - (a.score?.total ?? 0) || a.steps.length - b.steps.length)
  const threats = uniq.filter(u => u.effects.length).length
  return {
    cards: uniq.slice(0, MAX_CARDS).map(u => cardFromUse(sg, findings, u)),
    funnel: [
      { label: '출발할 수 있는 대상', count: starts.length },
      { label: '목표까지 이어지는 길', count: routes },
      { label: '그중 경유 조건에 맞는 길', count: viaOk },
      { label: '그중 원래 권한 밖 도달', count: threats },
    ],
    truncated: uniq.length > MAX_CARDS || budget.states > MAX_STATES,
  }
}

function runLeak(sg: ScenarioGraph, credentials: CredentialBlast[], def: ScenarioDef, isTarget: (k: string) => boolean, opts: RunOptions = {}): RunResult {
  const mode = def.start.kind === 'token' ? 'token' : 'account'
  const creds = credentials.filter(c => def.start.saas === ANY || c.provider === def.start.saas)
  const levelOk = (l?: string) => def.result === 'any' || (def.result === 'read' ? !!l && l !== 'use' : l === 'write' || l === 'admin')
  let routes = 0
  const paths: LeakPath[] = []
  for (const c of creds) {
    const radius = c[mode]
    for (const n of radius.nodes) {
      if (n.key === c.key || !isTarget(n.key)) continue
      const hops = blastPathTo(radius, n.key)
      if (!hops.length) continue
      routes++
      const seq = hops.slice(0, -1).map(h => ({ method: LEAK_METHOD[h.kind] ?? 'other' as LinkMethod, saas: sg.provider(h.to) }))
      if (!viaMatches(def.via, seq) || !levelOk(n.level)) continue
      if (opts.pathFilter && !opts.pathFilter([c.key, ...hops.map(h => h.to)])) continue
      paths.push({ key: pathKey([c.key, ...hops.map(h => h.to)]), credential: c.key, mode, hops, level: n.level, certainty: hops.every(h => h.certainty === 'confirmed') ? 'confirmed' : 'inferred' })
    }
  }
  return {
    cards: paths.slice(0, MAX_CARDS).map(p => cardFromLeak(sg, p)),
    funnel: [
      { label: '유출 가정 자격증명', count: creds.length },
      { label: '목표까지 닿는 범위', count: routes },
      { label: '그중 경유, 결과 조건에 맞는 것', count: paths.length },
      { label: '그중 원래 권한 밖 도달', count: paths.length },
    ],
    truncated: paths.length > MAX_CARDS,
  }
}
