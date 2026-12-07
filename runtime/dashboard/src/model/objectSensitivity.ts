import type { ExceptionDataset } from './exception'

/**
 * 객체 개인정보 표시. 위협 경로의 대상과 경유 자원(파일, 시트, 채널, 개체 등)에 사람이 개인정보, 민감정보, 고유식별정보를 표시한다.
 *
 * - 객체 키(그래프 객체 키, 메일함은 `mail:<계정 키>`)에 붙인다. 한 위협에서 표시하면 같은 객체가 나오는 다른 위협에도 보이고, 다음 수집 뒤에도 남는다
 * - 개인정보 보호법상 민감정보와 고유식별정보는 개인정보에 속한다. 둘 중 하나를 표시하면 개인정보도 표시된다(2026-12-04 결정)
 * - 실측 데이터셋은 D1 `object_sensitivity`(server/objectSensitivity.ts), 합성 데이터셋과 공개 데모는 이 브라우저에 둔다
 */
export type SensitivityKind = 'personal' | 'sensitive' | 'uniqueId'

export const SENSITIVITY_KINDS: SensitivityKind[] = ['personal', 'sensitive', 'uniqueId']

export const SENSITIVITY_LABEL: Record<SensitivityKind, string> = {
  personal: '개인정보',
  sensitive: '민감정보',
  uniqueId: '고유식별정보',
}

export const MAX_SENSITIVITY_ACTOR = 40

export interface SensitivityFlags {
  personal: boolean
  sensitive: boolean
  uniqueId: boolean
}

export interface ObjectSensitivityEvent extends SensitivityFlags {
  at: string
  actor?: string
}

export interface ObjectSensitivity extends SensitivityFlags {
  dataset: ExceptionDataset
  objectKey: string
  /** 마지막으로 바꿀 때의 객체 이름과 SaaS. 객체가 다음 수집에서 사라져도 무엇이었는지 보이게 남긴다 */
  name: string
  provider?: string
  updatedAt: string
  updatedBy?: string
  history: ObjectSensitivityEvent[]
}

/** 표시를 바꾸는 요청 */
export interface ObjectSensitivityChange extends SensitivityFlags {
  objectKey: string
  name: string
  provider?: string
  actor: string
  /** 마지막으로 본 기록의 updatedAt. 그사이 다른 사람이 바꿨으면 거절한다 */
  expectedUpdatedAt?: string
}

/** 민감정보나 고유식별정보가 있으면 개인정보도 있다 */
export function normalizeFlags(flags: SensitivityFlags): SensitivityFlags {
  return { personal: flags.personal || flags.sensitive || flags.uniqueId, sensitive: flags.sensitive, uniqueId: flags.uniqueId }
}

/** 표시된 종류. 없으면 빈 목록 */
export function sensitivityKinds(flags: SensitivityFlags | undefined): SensitivityKind[] {
  return flags ? SENSITIVITY_KINDS.filter(kind => flags[kind]) : []
}

/** 바꾸는 요청이 규칙에 맞는지. 맞으면 null */
export function sensitivityChangeProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return '형식'
  const v = value as Record<string, unknown>
  for (const key of ['objectKey', 'name', 'actor'] as const) {
    if (typeof v[key] !== 'string' || !(v[key] as string).trim()) return `${key} 없음`
  }
  for (const kind of SENSITIVITY_KINDS) if (typeof v[kind] !== 'boolean') return kind
  if (v.provider !== undefined && (typeof v.provider !== 'string' || v.provider.length > 40)) return 'provider'
  if ((v.actor as string).trim().length > MAX_SENSITIVITY_ACTOR) return '처리자 이름이 김'
  if ((v.objectKey as string).length > 600 || (v.name as string).length > 400) return '길이'
  return null
}

/** 요청을 적용한 새 기록. 처음이면 previous 없이 만든다 */
export function applySensitivityChange(previous: ObjectSensitivity | undefined, change: ObjectSensitivityChange, dataset: ExceptionDataset, at: string): ObjectSensitivity {
  const actor = change.actor.trim()
  const flags = normalizeFlags(change)
  return {
    dataset,
    objectKey: change.objectKey,
    name: change.name,
    ...(change.provider ? { provider: change.provider } : {}),
    ...flags,
    updatedAt: at,
    updatedBy: actor,
    history: [...(previous?.history ?? []), { at, ...flags, actor }],
  }
}
