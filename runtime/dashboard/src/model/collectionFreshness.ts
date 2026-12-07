import type { GraphStoreV2 } from './graph'
import type { CoverageCall } from '../detection/v2/engine/types'
import { daysAgo } from '../utils/time'

/**
 * SaaS마다 마지막 수집 시각과 상태(정상, 갱신 지연, 미수집).
 * 수집 기록이 있으면 정상(7일 초과 시 갱신 지연), 덜 받은 호출(missedCalls)은 따로 센다.
 */

/** 마지막 수집이 이 날수보다 오래되면 오래됨 */
export const STALE_DAYS = 7

export type CollectionState = 'ok' | 'stale' | 'none'

export const COLLECTION_STATE_LABEL: Record<CollectionState, string> = {
  ok: '정상',
  stale: '갱신 지연',
  none: '미수집',
}

export interface CallStats {
  total: number
  full: number
  partial: number
  failed: number
}

export interface ProviderCollection {
  /** 가장 늦은 수집 시각 (ISO). 없으면 빈 문자열 */
  latest: string
  /** 오늘이면 0 */
  daysAgo: number | null
  state: CollectionState
  missedCalls: { callId: string; completeness: 'failed' | 'partial' | 'best_effort'; reasons: string[] }[]
  callStats?: CallStats
}

const precomputedLatest = new WeakMap<GraphStoreV2, Record<string, string>>()

export function registerLatestCollected(graph: GraphStoreV2, map: Record<string, string>): void {
  precomputedLatest.set(graph, map)
}

/** SaaS별 가장 늦은 수집 시각 */
export function latestCollectedByProvider(graph: GraphStoreV2): Map<string, string> {
  const pre = precomputedLatest.get(graph)
  if (pre) return new Map(Object.entries(pre))
  const latest = new Map<string, string>()
  const bump = (provider: string | undefined, at: string | undefined) => {
    if (!provider || !at) return
    if (at > (latest.get(provider) ?? '')) latest.set(provider, at)
  }
  for (const object of graph.objectsByKey.values()) {
    for (const observation of object.canonical.source?.observations ?? []) bump(object.canonical.provider, observation.collected_at)
    bump(object.canonical.provider, object.canonical.source?.collected_at)
  }
  for (const relation of graph.relationsByKey.values()) bump(relation.provider, relation.source?.collected_at)
  return latest
}

/** 수집 기록이 있으면 정상, 7일 넘으면 갱신 지연, 없으면 미수집. 완결성은 상태에 쓰지 않는다. */
export function collectionState(latest: string, now: Date, calls: CoverageCall[] = []): ProviderCollection {
  const days = daysAgo(latest, now)
  let state: CollectionState
  if (!latest) state = 'none'
  else if (days !== null && days > STALE_DAYS) state = 'stale'
  else state = 'ok'

  let fullCount = 0
  let partialCount = 0
  let failedCount = 0
  const missedCalls: ProviderCollection['missedCalls'] = []
  for (const call of calls) {
    if (call.completeness === 'full') {
      fullCount++
    } else if (call.completeness === 'failed') {
      failedCount++
      missedCalls.push({
        callId: call.call_id,
        completeness: call.completeness,
        reasons: call.reasons ?? [],
      })
    } else if (call.completeness === 'partial' || call.completeness === 'best_effort') {
      partialCount++
      missedCalls.push({
        callId: call.call_id,
        completeness: call.completeness,
        reasons: call.reasons ?? [],
      })
    }
  }
  missedCalls.sort((a, b) => {
    const aFail = a.completeness === 'failed' ? 0 : 1
    const bFail = b.completeness === 'failed' ? 0 : 1
    if (aFail !== bFail) return aFail - bFail
    return a.callId.localeCompare(b.callId)
  })

  const callStats: CallStats = {
    total: calls.length,
    full: fullCount,
    partial: partialCount,
    failed: failedCount,
  }

  return { latest, daysAgo: days, state, missedCalls, callStats }
}

/** 「28일 전」, 오늘이면 「오늘」 */
export function daysAgoText(days: number | null): string {
  if (days === null) return ''
  return days === 0 ? '오늘' : `${days}일 전`
}

export type PartialReasonCategory = 'stopped' | 'timeLimit' | 'limit' | 'network' | 'rateLimit'

export interface PartialCallEntry {
  provider: string
  callId: string
  completeness: 'failed' | 'partial' | 'best_effort'
  reasons: string[]
  categories: PartialReasonCategory[]
}

export interface PartialCollectionSummary {
  total: number
  counts: Record<PartialReasonCategory, number>
  calls: PartialCallEntry[]
}

/** 수집 호출의 덜 받은 사유 문자열을 5가지 분류로 나눈다(새·옛 접두어 모두 지원). */
export function classifyCollectionReason(reason: string): PartialReasonCategory | null {
  if (reason === 'stopped' || reason.startsWith('stopped:') || reason === 'interrupted_run' || reason.startsWith('interrupted_run:')) {
    return 'stopped'
  }
  if (reason.startsWith('time_limit:')) return 'timeLimit'
  if (
    reason.startsWith('limit:fanout=') ||
    reason.startsWith('limit:max_pages=') ||
    reason === 'fanout_limit' ||
    reason.startsWith('fanout_limit:') ||
    reason.startsWith('max_pages:') ||
    reason.includes(':max_pages:')
  ) {
    return 'limit'
  }
  if (reason === 'network_interrupted' || reason.startsWith('network_interrupted:')) return 'network'
  if (reason.startsWith('audit_rate_limited:')) return 'rateLimit'
  return null
}

/** SaaS별 수집 상태에서 일부만 받은 호출과 사유별 건수를 집계한다. */
export function summarizePartialCalls(collection: Map<string, ProviderCollection>): PartialCollectionSummary {
  const counts: Record<PartialReasonCategory, number> = {
    stopped: 0,
    timeLimit: 0,
    limit: 0,
    network: 0,
    rateLimit: 0,
  }
  const calls: PartialCallEntry[] = []
  for (const [provider, info] of collection.entries()) {
    for (const c of info.missedCalls) {
      const cats = new Set<PartialReasonCategory>()
      for (const r of c.reasons) {
        const cat = classifyCollectionReason(r)
        if (cat) cats.add(cat)
      }
      if (cats.size === 0) continue
      for (const cat of cats) counts[cat]++
      calls.push({
        provider,
        callId: c.callId,
        completeness: c.completeness,
        reasons: c.reasons,
        categories: [...cats],
      })
    }
  }
  return { total: calls.length, counts, calls }
}
