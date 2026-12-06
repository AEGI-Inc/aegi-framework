import { complianceForFinding } from '../compliance/findingCompliance'
import { getStandardResults } from '../config-findings/standardResultsStore'
import { nodeStandardFindings } from '../config-findings/nodeFindingsIndex'

/**
 * 시나리오 검사 → 컴플라이언스 기준 항목 (12/1).
 * 위협과 기준 항목은 직접 이어져 있지 않다(기준 항목은 설정 점검에만 연결). 그래서 객체를 거쳐 잇는다:
 *   맞은 엔진 위협의 연동 지점, 대상 객체 → 그 객체에 걸린 설정 점검 결과(판정 이력 standard_results) → 그 점검이 연결된 기준 항목(ISMS-P, ISO 27001, PIPA)
 * 새로 판단하지 않는다: 점검 결과와 점검 → 항목 연결은 컴플라이언스 화면이 쓰는 것을 그대로 읽는다.
 * 판정 이력이 없으면(로컬 개발 서버 기본값) loaded = false 로 남겨 화면이 「판정 결과 없음」을 말하게 한다.
 */
export interface CompItem {
  framework: string
  label: string
  controlId: string
  title: string
  /** 그 항목에 걸린 점검 중 가장 나쁜 결과(fail 우선) */
  status: string
  /** 그 결과를 낸 점검 id 와 글, 객체 이름 */
  check: string
  checkText: string
  object: string
}
export interface CompLink { loaded: boolean; items: CompItem[] }

const RANK: Record<string, number> = { fail: 0, unknown: 1, manual: 2, org_policy: 3, pass: 4, not_collected: 5 }
const MAX = 12

export function complianceOfObjects(objects: Array<{ key: string; name: string }>): CompLink {
  if (!getStandardResults()) return { loaded: false, items: [] }
  const best = new Map<string, CompItem>()
  for (const o of objects) {
    for (const nf of nodeStandardFindings(o.key)) {
      for (const ref of complianceForFinding(nf.findingId)) {
        const k = `${ref.framework}:${ref.controlId}`
        const cur = best.get(k)
        if (cur && (RANK[cur.status] ?? 9) <= (RANK[nf.status] ?? 9)) continue
        best.set(k, { framework: ref.framework, label: ref.label, controlId: ref.controlId, title: ref.title, status: nf.status, check: nf.findingId, checkText: nf.text, object: o.name })
      }
    }
  }
  const items = [...best.values()].sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.label.localeCompare(b.label) || a.controlId.localeCompare(b.controlId, undefined, { numeric: true }))
  return { loaded: true, items: items.slice(0, MAX) }
}
