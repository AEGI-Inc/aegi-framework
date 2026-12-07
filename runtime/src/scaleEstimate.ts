import type { RunRecord } from '../engine/scripts/collect/lib/store.ts'

/**
 * Okta 설정 수집 시간 근거: Okta 사용자 4,700명 규모에서 약 3시간 → 사용자 1명당 약 2.3초(범위 1.5~3초).
 */
export const OKTA_COLLECT_SECONDS_PER_USER = 2.3
export const OKTA_COLLECT_SECONDS_MIN_PER_USER = 1.5
export const OKTA_COLLECT_SECONDS_MAX_PER_USER = 3.0

/**
 * 분석 메모리 근거: 2026-12-07 합성 실측.
 * Okta 사용자 4,700, 그룹 멤버 35만, 앱 배정 11만(멤버+배정 46만 건)에서 정규화·판정 자식 약 3.7GB
 * → 멤버+배정 1건당 약 8KB, 사용자 수만 알 때는 사용자 1명당 약 0.8MB.
 */
export const ANALYSIS_MEM_KB_PER_LINK_RECORD = 8
export const ANALYSIS_MEM_MB_PER_USER = 0.8

const KB_PER_MB = 1024
const MB_PER_GB = 1024

export interface ProviderScaleSummary {
  provider: string
  runId: string
  recordCount: number
  durationMs: number
}

export interface OktaBreakdown {
  users: number
  groupMembers: number
  appAssignments: number
}

export interface CollectedScaleSummary {
  providers: ProviderScaleSummary[]
  okta: OktaBreakdown | null
  estimatedMemoryMb: number
}

export interface OktaUserEstimate {
  users: number
  collectMinHours: number
  collectMidHours: number
  collectMaxHours: number
  estimatedMemoryMb: number
}

function callDurationMs(startedAt?: string, finishedAt?: string): number {
  if (!startedAt || !finishedAt) return 0
  const s = Date.parse(startedAt)
  const f = Date.parse(finishedAt)
  if (!Number.isFinite(s) || !Number.isFinite(f) || f <= s) return 0
  return f - s
}

/**
 * 완료된 수집 실행 기록(`readRuns()` 결과)에서 SaaS 별 가장 최근 실행의 건수·소요 시간과 Okta 예상 분석 메모리를 계산한다.
 */
export function summarizeCollectedScale(runs: RunRecord[]): CollectedScaleSummary {
  const finished = runs.filter(r => Boolean(r.finished_at))
  const latestByProvider = new Map<string, ProviderScaleSummary>()
  let okta: OktaBreakdown | null = null

  for (let i = finished.length - 1; i >= 0; i--) {
    const run = finished[i]!
    const byProv = new Map<string, { recordCount: number; durationMs: number; calls: RunRecord['calls'] }>()
    for (const c of run.calls ?? []) {
      const cur = byProv.get(c.provider) ?? { recordCount: 0, durationMs: 0, calls: [] }
      cur.recordCount += c.record_count ?? 0
      cur.durationMs += callDurationMs(c.started_at, c.finished_at)
      cur.calls.push(c)
      byProv.set(c.provider, cur)
    }
    for (const [provider, agg] of byProv) {
      if (latestByProvider.has(provider)) continue
      latestByProvider.set(provider, {
        provider,
        runId: run.run_id,
        recordCount: agg.recordCount,
        durationMs: agg.durationMs,
      })
      if (provider === 'okta') {
        const countOf = (id: string) => agg.calls.filter(c => c.call_id === id).reduce((s, c) => s + (c.record_count ?? 0), 0)
        okta = {
          users: countOf('OK-02'),
          groupMembers: countOf('OK-03'),
          appAssignments: countOf('OK-07'),
        }
      }
    }
  }

  let estimatedMemoryMb = 0
  if (okta) {
    const linkRecords = okta.groupMembers + okta.appAssignments
    estimatedMemoryMb =
      linkRecords > 0
        ? (linkRecords * ANALYSIS_MEM_KB_PER_LINK_RECORD) / KB_PER_MB
        : okta.users * ANALYSIS_MEM_MB_PER_USER
  }

  const providers = [...latestByProvider.values()].sort((a, b) => a.provider.localeCompare(b.provider))
  return { providers, okta, estimatedMemoryMb }
}

/** Okta 사용자 수(`OK-02`)만으로 설정 수집 예상 시간(범위)과 예상 분석 메모리를 계산한다. */
export function estimateFromOktaUserCount(users: number): OktaUserEstimate {
  const count = Math.max(0, users)
  return {
    users: count,
    collectMinHours: (count * OKTA_COLLECT_SECONDS_MIN_PER_USER) / 3600,
    collectMidHours: (count * OKTA_COLLECT_SECONDS_PER_USER) / 3600,
    collectMaxHours: (count * OKTA_COLLECT_SECONDS_MAX_PER_USER) / 3600,
    estimatedMemoryMb: count * ANALYSIS_MEM_MB_PER_USER,
  }
}

export function formatDurationCompact(ms: number): string {
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 60) return `${totalSec}초`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return secs > 0 ? `${mins}분 ${secs}초` : `${mins}분`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}시간 ${remMins}분` : `${hours}시간`
}

/** 예상 분석 메모리 및 Okta 수집 시간 경고 줄을 만든다(기존 doctor 서식). */
export function formatEstimateWarnings(input: {
  estimatedMemoryMb: number
  heapLimitMb: number
  collectMinHours?: number
  collectMidHours?: number
  collectMaxHours?: number
}): string[] {
  const lines: string[] = []
  if (input.estimatedMemoryMb > input.heapLimitMb) {
    const estGb = (input.estimatedMemoryMb / MB_PER_GB).toFixed(1)
    const limitGb = (input.heapLimitMb / MB_PER_GB).toFixed(1)
    lines.push(
      `  ✗ 예상 분석 메모리 ${estGb}GB 가 한도 ${limitGb}GB 보다 큽니다. AEGI_MAX_HEAP_MB 를 늘리거나 메모리가 큰 PC 에서 실행하세요`,
    )
  }
  if (input.collectMidHours !== undefined && input.collectMidHours > 1) {
    const a = (input.collectMinHours ?? input.collectMidHours).toFixed(1)
    const b = (input.collectMaxHours ?? input.collectMidHours).toFixed(1)
    lines.push(
      `  · Okta 설정 수집만 약 ${a}~${b}시간 걸릴 수 있습니다(사용자별 조회 호출 때문). 수집 중 화면을 닫지 마세요`,
    )
  }
  return lines
}
