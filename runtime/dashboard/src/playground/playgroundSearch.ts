import type { CredentialBlast } from '../blast-radius/useBlastRadii'
import { blastPathTo, type BlastHop, type BlastLevel, type BlastMode } from '../detection/v2/blastRadius'
import { effectDetails, finalScore, type EffectDetail } from '../scenario-builder/pathRisk'
import type { PathStep, ScenarioGraph } from '../scenario-builder/scenarioGraph'

/**
 * 시나리오 놀이터 (PoC). 출발과 대상을 고르면 그 회사 그래프에서 길을 찾는다.
 * 판정은 새로 만들지 않는다. 「누가 쓰면」은 경로 만들기와 같은 판정(pathRisk effectDetails, finalScore)을,
 * 「무엇이 새면」은 Credentials 피해 범위(blastPathTo)를 그대로 쓴다. 여기서 새로 하는 것은 길 탐색뿐이다.
 */

export type Result = 'any' | 'write' | 'read'

export interface UsePath {
  /** 길 식별자: 지나는 노드 키 */
  key: string
  steps: PathStep[]
  score: ReturnType<typeof finalScore>
  effects: EffectDetail[]
}

export interface UseSearch {
  paths: UsePath[]
  /** 탐색 한도에 걸려 더 있을 수 있다 */
  truncated: boolean
}

const MAX_STATES = 20000

export const pathKey = (keys: string[]) => keys.join(' > ')

/** 출발에서 대상까지 홉을 따라 가는 길. 경로 만들기가 한 칸씩 보여 주는 후보(firstHops, nextFromHop)를 그대로 넓게 훑는다 */
export function findUsePaths(sg: ScenarioGraph, entry: string, target: string, result: Result, maxHops = 5, limit = 10): UseSearch {
  const found: PathStep[][] = []
  let states = 0
  let truncated = false
  const queue: PathStep[][] = []
  for (const leg of sg.firstHops(entry, new Set([entry]))) {
    const steps: PathStep[] = [{ key: entry }, { key: leg.to, via: leg }]
    if (leg.to === target) found.push(steps)
    else queue.push(steps)
  }
  while (queue.length) {
    if (++states > MAX_STATES) { truncated = true; break }
    const steps = queue.shift()!
    const at = steps[steps.length - 1].key
    const seen = new Set(steps.map(s => s.key))
    const next = sg.nextFromHop(at, seen)
    for (const l of next.impacts) if (l.to === target) found.push([...steps, { key: l.to, via: l }])
    for (const l of next.hops) {
      const grown = [...steps, { key: l.to, via: l }]
      if (l.to === target) found.push(grown)
      else if (grown.length - 1 < maxHops) queue.push(grown)
    }
  }
  const uniq = new Map<string, UsePath>()
  for (const steps of found) {
    const key = pathKey(steps.map(s => s.key))
    if (uniq.has(key)) continue
    const effects = effectDetails(sg, steps).filter(e => result === 'any' || e.effect === result)
    uniq.set(key, { key, steps, score: effects.length ? finalScore(sg, steps) : null, effects })
  }
  const paths = [...uniq.values()].sort((a, b) =>
    Number(!!b.effects.length) - Number(!!a.effects.length) || (b.score?.total ?? 0) - (a.score?.total ?? 0) || a.steps.length - b.steps.length)
  if (paths.length > limit) truncated = true
  return { paths: paths.slice(0, limit), truncated }
}

/** 출발에서 닿는 곳 전부 (대상 후보). findUsePaths 와 같은 탐색 */
export function reachableFrom(sg: ScenarioGraph, entry: string, maxHops = 5): string[] {
  const out = new Set<string>()
  let states = 0
  const queue: string[][] = []
  for (const leg of sg.firstHops(entry, new Set([entry]))) { out.add(leg.to); queue.push([entry, leg.to]) }
  while (queue.length && ++states <= MAX_STATES) {
    const keys = queue.shift()!
    const next = sg.nextFromHop(keys[keys.length - 1], new Set(keys))
    for (const l of next.impacts) out.add(l.to)
    for (const l of next.hops) {
      out.add(l.to)
      if (keys.length - 1 < maxHops) queue.push([...keys, l.to])
    }
  }
  out.delete(entry)
  return [...out]
}

export interface LeakPath {
  key: string
  credential: string
  mode: BlastMode
  hops: BlastHop[]
  level?: BlastLevel
  certainty: 'confirmed' | 'inferred'
}

/** 자격증명이 새면 대상까지 가는 길. 피해 범위가 이미 찾은 길을 읽기만 한다 */
export function findLeakPath(blast: CredentialBlast, mode: BlastMode, target: string): LeakPath | null {
  const radius = mode === 'token' ? blast.token : blast.account
  const node = radius.nodes.find(n => n.key === target)
  if (!node || node.key === blast.key) return null
  const hops = blastPathTo(radius, target)
  if (!hops.length) return null
  return {
    key: pathKey([blast.key, ...hops.map(h => h.to)]),
    credential: blast.key,
    mode,
    hops,
    level: node.level,
    certainty: hops.every(h => h.certainty === 'confirmed') ? 'confirmed' : 'inferred',
  }
}
