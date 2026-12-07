import type { BlastHop } from '../detection/v2/blastRadius'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import type { LeakPath, UsePath } from './playgroundSearch'

/**
 * 길의 단계를 MITRE ATT&CK SaaS 매트릭스(attack.mitre.org/matrices/enterprise/cloud/saas, v20) 기법에 붙인다.
 * 대응은 PoC 임시값이다. 팀이 근거를 보고 정하기 전까지 화면에 「임시 대응」으로 보인다.
 * 매트릭스 칸과 분류는 matrix52.ts.
 */

const HOOK_TYPES = /hook/i
const STORAGE_TYPES = new Set(['File', 'Drive'])

/** 경로 한 단계(앞 칸 → 이 칸)의 기법 */
export function stepTechniques(sg: ScenarioGraph, step: UsePath['steps'][number]): string[] {
  if (!step.via) return ['T1078']
  const out = new Set<string>()
  const ix = sg.engine.ix
  for (const h of step.via.hops) {
    if (h.kinds.includes('T') && (ix.has(h.to, 'Automation') || ix.has(h.to, 'Integration'))) out.add('T1671')
    if (h.kinds.includes('A')) out.add('T1550.001')
    if (h.kinds.includes('F')) out.add(STORAGE_TYPES.has(sg.objectType(h.from)) ? 'T1530' : 'T1213')
    if (ix.has(h.to, 'Endpoint') || HOOK_TYPES.test(sg.objectType(h.to)) || HOOK_TYPES.test(sg.name(h.to))) out.add('T1567.004')
    if (h.kinds.some(k => k === 'E' || k === 'G') && (ix.isPerson(h.to) || ix.isGroupLike(h.to))) out.add('T1098')
  }
  return [...out]
}

/** 「주체 사용」 경로의 기법 */
export function useTechniques(sg: ScenarioGraph, p: UsePath): string[] {
  return [...new Set(p.steps.flatMap(s => stepTechniques(sg, s)))]
}

/** 단계마다 확인할 기록 종류. 엔진 간선 종류(호출 T, 실행 신원 A, 사본 이동 F, 권한 G)의 뜻을 따른다 */
const RECORD_BY_KIND: Record<string, string> = { T: '자동화 실행 기록', A: '실행 신원 활동 기록', F: '내용 전송 기록', E: '내용 변경 기록', G: '권한 변경 기록', M: '구성원 변경 기록' }
export function stepRecords(step: UsePath['steps'][number]): string[] {
  if (!step.via) return ['로그인, 호출 기록']
  return [...new Set(step.via.hops.flatMap(h => h.kinds.map(k => RECORD_BY_KIND[k]).filter(Boolean)))]
}

const LEAK_RECORD: Partial<Record<BlastHop['kind'], string>> = {
  holder: '토큰 인증 기록', owner_app: '앱 인증 기록', acts_as: '봇 활동 기록', delivers_to: '웹훅 전송 기록',
  member_of: '구성원 권한 사용 기록', role: '역할 권한 사용 기록', runs_as: '자동화 실행 기록', sso: 'SSO 로그인 기록',
  takeover: '계정 설정 변경 기록', effective_access: '접근 기록', delegated_write: '위임 쓰기 기록',
}
export const leakRecord = (h: BlastHop): string => LEAK_RECORD[h.kind] ?? '접근 기록'
export const leakHopTechnique = (h: BlastHop): string | undefined => LEAK_HOP[h.kind]

const LEAK_HOP: Partial<Record<BlastHop['kind'], string>> = {
  acts_as: 'T1550.001',
  delivers_to: 'T1567.004',
  takeover: 'T1098',
  runs_as: 'T1671',
}

/** 「무엇이 새면」 길의 기법 */
export function leakTechniques(p: LeakPath): string[] {
  const out = new Set<string>([p.mode === 'token' ? 'T1528' : 'T1078.004'])
  for (const h of p.hops) { const t = LEAK_HOP[h.kind]; if (t) out.add(t) }
  return [...out]
}
