import type { FindingV2 } from '../model/findingV2'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'

/**
 * 기본 탐지: 엔진(위협 판정 V2)이 이 회사 데이터에서 찾은 위협을 판 칸(위협 유형 × 연동 지점 종류)에 놓는다.
 * 팀 시나리오(knowledge threat-mapping)는 engine #580 으로 엔진 연결선이 되어 이 기본 탐지에 들어가 있다.
 * 연동 지점 종류: 자격 보관 간선 = 보관된 토큰. 아니면 point 와 경로 간선 출발 객체의 interface 로
 *   Integration = 연동 앱, Automation = 봇·자동화, Credential = 보관된 토큰, Principal(사람 아닌 계정, 연합) = 계정 연결
 * 칸이 없는 것: 직접 공유만으로 생긴 위협(SaaS 하나 안의 설정), 연동 지점을 가릴 수 없는 위협(판 밖)
 */
const SHARE = /직접 공유/
const COL: Record<string, string> = { '비인가 접근': 'unauthorized_access', '권한 상승': 'privilege_escalation', '데이터 반출': 'data_exfiltration', '추적성 상실': 'accountability_loss' }

function kindOf(sg: ScenarioGraph, f: FindingV2): 'auto' | 'app' | 'cred' | 'link' | 'share' | null {
  const p = f.threatPath
  if (!p) return null
  if (p.hops.some(h => h.kind === '자격 보관')) return 'cred'
  const ix = sg.engine.ix
  const nodes = [p.point, ...p.hops.map(h => h.from)]
  for (const k of nodes) {
    if (ix.has(k, 'Integration')) return 'app'
    if (ix.has(k, 'Automation')) return 'auto'
    if (ix.has(k, 'Credential')) return 'cred'
  }
  if (ix.has(p.point, 'Principal') && !ix.isPerson(p.point) && !ix.isGroupLike(p.point)) return 'link'
  return null
}

export function cellsOfFinding(sg: ScenarioGraph, f: FindingV2): string[] {
  if (f.ruleId !== 'threat-v2') return []
  const subjects = f.threatSubjects ?? []
  // 공유, 링크(12/1): 모든 대상자가 직접 공유로만 닿는 위협(엔진 판정 사유 「직접 공유」)
  const shareOnly = subjects.length > 0 && subjects.every(s => !s.entry)
  if (shareOnly && !(f.checks ?? []).some(c => SHARE.test(c.key ?? c.label))) return []
  const kind = shareOnly ? 'share' : kindOf(sg, f)
  if (!kind) return []
  const types = f.types?.length ? f.types : f.primaryType ? [f.primaryType] : []
  return [...new Set(types.map(t => COL[t]).filter(Boolean).filter(c => c !== 'data_exfiltration' || kind === 'auto' || kind === 'app' || kind === 'share').filter(c => kind !== 'share' || c === 'unauthorized_access' || c === 'data_exfiltration').map(c => `${c}:${kind}`))]
}

/** 칸별 기본 탐지 위협 */
export function baseByCell(sg: ScenarioGraph, findings: FindingV2[]): Map<string, FindingV2[]> {
  const m = new Map<string, FindingV2[]>()
  for (const f of findings) for (const k of cellsOfFinding(sg, f)) m.set(k, [...(m.get(k) ?? []), f])
  return m
}
