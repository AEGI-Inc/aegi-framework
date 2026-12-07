import type { ExceptionDataset } from './exception'

/**
 * 위협 위험도. AEGI 는 심각도를 판단하지 않는다(2026-12-04 결정). 기업 보안 담당자가 위협마다 직접 고르고 이유를 적는다.
 *
 * - critical, high, medium, low: 사람이 고른 단계. 이유가 반드시 있다
 * - unset: 미지정. 기록이 없는 위협도 미지정이다. 고른 단계를 미지정으로 되돌리면 이 값으로 남는다
 *
 * 처리 상태(handling.ts)처럼 위협 지문(fingerprintOf)에 붙여 두므로, 다시 수집해 위협 ID 가 바뀌어도 같은 구성의 위협이면 이어진다.
 * 실측 데이터셋은 D1 `threat_risk`(server/threatRisk.ts), 합성 데이터셋과 공개 데모는 이 브라우저에 둔다.
 */
export type RiskLevel = 'critical' | 'high' | 'medium' | 'low' | 'unset'

/** 높은 것부터. 목록 정렬과 거르기 칩 순서 */
export const RISK_LEVELS: RiskLevel[] = ['critical', 'high', 'medium', 'low', 'unset']

export const RISK_LABEL: Record<RiskLevel, string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  unset: '미지정',
}

/** 정렬 순위. 작을수록 위. 미지정은 맨 아래 */
export const riskRank = (level: RiskLevel | undefined): number => RISK_LEVELS.indexOf(level ?? 'unset')

export const MAX_RISK_ACTOR = 40
export const MAX_RISK_REASON = 300

export interface ThreatRiskEvent {
  at: string
  level: RiskLevel
  reason?: string
  actor?: string
}

export interface ThreatRisk {
  dataset: ExceptionDataset
  fingerprint: string
  /** 마지막으로 바꿀 때의 위협 ID 와 제목 */
  findingId: string
  title: string
  level: RiskLevel
  reason?: string
  updatedAt: string
  updatedBy?: string
  history: ThreatRiskEvent[]
}

/** 위험도를 바꾸는 요청 (화면에서 서버나 브라우저 저장소로) */
export interface ThreatRiskChange {
  fingerprint: string
  findingId: string
  title: string
  level: RiskLevel
  reason?: string
  /** 바꾼 사람 */
  actor: string
  /** 마지막으로 본 기록의 updatedAt. 그사이 다른 사람이 바꿨으면 거절한다 */
  expectedUpdatedAt?: string
}

/** 바꾸는 요청이 규칙에 맞는지. 맞으면 null */
export function riskChangeProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return '형식'
  const v = value as Record<string, unknown>
  for (const key of ['fingerprint', 'findingId', 'title', 'actor'] as const) {
    if (typeof v[key] !== 'string' || !(v[key] as string).trim()) return `${key} 없음`
  }
  if (!RISK_LEVELS.includes(v.level as RiskLevel)) return 'level'
  if ((v.actor as string).trim().length > MAX_RISK_ACTOR) return '처리자 이름이 김'
  if (v.reason !== undefined && typeof v.reason !== 'string') return '이유 형식'
  const reason = typeof v.reason === 'string' ? v.reason.trim() : ''
  if (reason.length > MAX_RISK_REASON) return '이유가 김'
  if (v.level !== 'unset' && !reason) return '이유 없음'
  if ((v.fingerprint as string).length > 600 || (v.title as string).length > 400) return '길이'
  return null
}

/** 요청을 적용한 새 기록. 처음이면 previous 없이 만든다 */
export function applyRiskChange(previous: ThreatRisk | undefined, change: ThreatRiskChange, dataset: ExceptionDataset, at: string): ThreatRisk {
  const actor = change.actor.trim()
  const reason = change.reason?.trim() || undefined
  return {
    dataset,
    fingerprint: change.fingerprint,
    findingId: change.findingId,
    title: change.title,
    level: change.level,
    reason,
    updatedAt: at,
    updatedBy: actor,
    history: [...(previous?.history ?? []), { at, level: change.level, actor, ...(reason ? { reason } : {}) }],
  }
}
