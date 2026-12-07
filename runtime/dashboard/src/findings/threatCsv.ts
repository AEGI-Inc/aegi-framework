import type { FindingV2 } from '../model/findingV2'
import type { ThreatHandling } from '../model/handling'
import { HANDLING_LABEL } from '../model/handling'
import { scenarioTag } from './scenarioTags'
import { providerName } from './providers'
import { formatKst } from '../utils/time'
import { toCsv } from '../utils/csv'
import type { ThreatRow } from './threatRows'
import { RISK_LABEL, type ThreatRisk } from '../model/threatRisk'
import { SENSITIVITY_LABEL, type SensitivityKind } from '../model/objectSensitivity'

/**
 * 위협 목록 CSV. 경영 보고와 감사 자료에 고치지 않고 붙이도록, 화면의 거른 목록을 한 줄에 한 위협으로 적는다.
 * 열: ID, 분류, 제목, SaaS, 예외, 처리 상태, 담당자, 위험도, 위험도 이유, 개인정보 표시, 수집 시각
 * 설정 행은 엔진 위협에만 있는 예외, 위험도, 개인정보 표시 열을 비운다.
 */
export interface ThreatCsvContext {
  handling: Map<string, ThreatHandling>
  /** 예외 상태 글(「예외 처리됨」, 「일부 예외 1/17」). 없으면 빈 글 */
  exceptionOf: (finding: FindingV2) => string
  collectedAt?: string
  /** 설정 판정을 만든 시각(standard_results.generated_at) */
  configCollectedAt?: string
  /** 지문 → 위험도 기록. 기록이 없으면 미지정 */
  risk: Map<string, ThreatRisk>
  /** 위협의 경로 객체에 표시된 개인정보 종류 */
  piiOf: (finding: FindingV2) => SensitivityKind[]
}

const HEAD = ['ID', '분류', '제목', 'SaaS', '예외', '처리 상태', '담당자', '위험도', '위험도 이유', '개인정보 표시', '수집 시각']

export function threatCsv(rows: ThreatRow[], context: ThreatCsvContext): string {
  const engineAt = context.collectedAt ? formatKst(context.collectedAt) : ''
  const configAt = context.configCollectedAt ? formatKst(context.configCollectedAt) : ''
  return toCsv([
    HEAD,
    ...rows.map(row => {
      const finding = row.engine
      const handling = context.handling.get(row.fingerprint)
      const risk = finding ? context.risk.get(row.fingerprint) : undefined
      return [
        finding?.id ?? row.config?.findingId ?? row.key,
        scenarioTag(row.group === 'other' ? undefined : row.group).label,
        row.title,
        row.providers.map(providerName).join(' → '),
        finding ? context.exceptionOf(finding) : '',
        HANDLING_LABEL[handling?.state ?? 'new'],
        handling?.owner ?? '',
        finding ? RISK_LABEL[risk?.level ?? 'unset'] : '',
        risk?.reason ?? '',
        finding ? context.piiOf(finding).map(k => SENSITIVITY_LABEL[k]).join(', ') : '',
        row.source === 'config' ? configAt : engineAt,
      ]
    }),
  ])
}
