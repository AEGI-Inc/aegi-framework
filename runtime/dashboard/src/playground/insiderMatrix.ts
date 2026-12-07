import type { BlastHop } from '../detection/v2/blastRadius'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import type { LeakPath, UsePath } from './playgroundSearch'
import { ANY, type ScenarioDef } from './scenarioDef'

/**
 * 내부자 매트릭스. 방어자가 내부자 위협 시나리오를 쓰는 판.
 * 세로 = 그래서 무슨 일 (위협 유형 4개, aegi-knowledge threat_types.yaml).
 * 가로 = 무엇을 거쳐 (엔진 위협 판정 명세 V2 5절 파생 단계 7종을 3줄로 묶음. 묶음과 쉬운 이름은 팀 확인 전).
 * 근거 수는 기업데모/내부자_매트릭스_기법_연구_1126.md (knowledge 위협 399건, 시나리오 386건 낱말 분류, 겹침 포함).
 */

export type TacticId = 'unauthorized_access' | 'privilege_escalation' | 'data_exfiltration' | 'accountability_loss'
export type RowId = 'delegate' | 'token' | 'moved'
/** 엔진 파생 단계 */
type Step = 'run_as' | 'edit' | 'borrow' | 'cred' | 'flow' | 'effect'

export const TACTICS: Array<{ id: TacticId; name: string; plain: string; meaning: string }> = [
  { id: 'unauthorized_access', name: '비인가 접근', plain: '권한 없는 대상 접근', meaning: '접근이 없던 대상에 접근 획득' },
  { id: 'privilege_escalation', name: '권한 상승', plain: '보유 권한 초과 작업', meaning: '이미 있던 접근보다 높은 수준 획득' },
  { id: 'data_exfiltration', name: '데이터 반출', plain: '조직 외부 데이터 전달', meaning: '조직 안 데이터가 조직 외부 목적지로 흐름' },
  { id: 'accountability_loss', name: '추적성 상실', plain: '실제 실행자 기록 누락', meaning: '고정 실행 신원이 대신 동작해 대상 기록에 실제 호출자 없음' },
]

export const ROWS: Record<RowId, { name: string; sub: string; engine: string; attack: string; push: string }> = {
  delegate: { name: '자동화 대리 실행', sub: '호출, 편집 가능한 봇과 자동화의 고정 실행 신원', engine: '호출, 실행 신원, 자동화 편집, 접속자 권한 차용', attack: 'T1528, T1567, T1199', push: 'SAT1033 Shadow workflows, SAT1008 Automation workflow sharing, SAT1039 Webhooks' },
  token: { name: '보관 자격증명 사용', sub: '열람 가능한 자원 안의 타인 토큰, 키', engine: '자격 보관', attack: 'T1528, T1078.004, T1552', push: 'SAT1028 Password scraping, SAT1017 Ghost logins' },
  moved: { name: '자동화 전달 데이터', sub: '다른 SaaS로 복사, 게시된 사본', engine: '데이터 흐름, 효과', attack: 'T1567, T1567.004', push: 'SAT1039 Webhooks, SAT1033 Shadow workflows' },
}
export const ROW_ORDER: RowId[] = ['delegate', 'token', 'moved']
const ROW_OF: Record<Step, RowId> = { run_as: 'delegate', edit: 'delegate', borrow: 'delegate', cred: 'token', flow: 'moved', effect: 'moved' }

/** 근거 수: [knowledge 위협, 시나리오, 4회차 성립] */
type Ev = [number, number, number]
export interface Cell { tactic: TacticId; row: RowId; example: string; source: string; ev: Ev }
const c = (tactic: TacticId, row: RowId, example: string, source: string, ev: Ev): Cell => ({ tactic, row, example, source, ev })

export const CELLS: Cell[] = [
  c('unauthorized_access', 'delegate', 'Jira 자동화 경유, 미참여 Slack 채널로 내용 전달', '시험 데이터 위협', [87, 191, 15]),
  c('unauthorized_access', 'token', '저장소 비밀 내 타인 Atlassian 토큰으로 Jira 호출', 'knowledge SC-ATL-12 (성립)', [116, 108, 8]),
  c('unauthorized_access', 'moved', 'Salesforce 비공개 영업 기회의 Confluence 게시와 열람', 'knowledge SC-ATL-06 (성립)', [25, 109, 9]),
  c('privilege_escalation', 'delegate', '자동화 경유 보유 권한 밖 수정', '일반 예시', [38, 48, 0]),
  c('privilege_escalation', 'token', '자원 내 관리자 토큰으로 설정 변경', '일반 예시', [29, 28, 0]),
  c('privilege_escalation', 'moved', '게시 전용 대상의 내용 열람', '엔진 명세 5절 규칙', [8, 10, 0]),
  c('data_exfiltration', 'delegate', '자동화 웹훅의 회사 밖 주소 전송', '시험 데이터 위협', [40, 32, 3]),
  c('data_exfiltration', 'token', '보관 토큰의 회사 밖 데이터 조회', '일반 예시', [19, 14, 2]),
  c('data_exfiltration', 'moved', '회사 밖 주소로의 자동화 전달', '일반 예시', [40, 31, 2]),
  c('accountability_loss', 'delegate', '대상 기록의 봇, 자동화 이름만 기재', '시험 데이터 위협', [7, 136, 11]),
  c('accountability_loss', 'token', '대상 기록의 토큰 주인 이름만 기재', 'knowledge SC-ATL-12 (성립)', [3, 64, 7]),
]

export const cellKey = (x: Pick<Cell, 'tactic' | 'row'>) => `${x.tactic}:${x.row}`
export const tacticOf = (name: string): TacticId | undefined => TACTICS.find(t => t.name === name)?.id
export const tacticName = (id: string) => TACTICS.find(t => t.id === id)?.name ?? id
export const cellLabel = (x: Cell) => `${TACTICS.find(t => t.id === x.tactic)?.name} › ${ROWS[x.row].name}`

/** 기초틀: 칸 → 새 시나리오. 경유와 결과(필요하면 목표)만 정하고 나머지는 전체 */
export function scenarioFromCell(x: Cell): ScenarioDef {
  const out = x.tactic === 'data_exfiltration'
  const result = x.tactic === 'privilege_escalation' ? 'write' : x.tactic === 'accountability_loss' ? 'any' : 'read'
  return {
    id: `sc-${Date.now()}`, cell: cellKey(x), title: cellLabel(x),
    source: `내부자 매트릭스: ${cellLabel(x)}`,
    start: { kind: 'person', saas: ANY },
    via: [{ method: x.row === 'token' ? 'credential' : 'automation', saas: ANY }],
    target: { asset: out ? 'outside' : 'any', saas: ANY }, result,
    memo: [x.row === 'moved' ? '자동화가 옮겨 둔 사본' : '', x.tactic === 'accountability_loss' ? '대상 기록에 실제 호출자 없음' : ''].filter(Boolean).join(', '),
  }
}

/** 경로 단계 → 가로줄. 판정 그래프 간선 종류(A 실행 신원, T 호출, F 데이터 흐름, E 효과)와 자격증명 객체 */
export function useRows(sg: ScenarioGraph, p: UsePath): RowId[][] {
  const ix = sg.engine.ix
  return p.steps.map(s => {
    const out = new Set<Step>()
    for (const h of s.via?.hops ?? []) {
      if (h.kinds.includes('A') || (h.kinds.includes('T') && (ix.has(h.to, 'Automation') || ix.has(h.to, 'Integration')))) out.add('run_as')
      if (h.kinds.includes('F')) out.add('flow')
      if (h.kinds.includes('E')) out.add('effect')
      if (ix.has(h.to, 'Credential')) out.add('cred')
    }
    return [...new Set([...out].map(x => ROW_OF[x]))]
  })
}
const LEAK_STEP: Partial<Record<BlastHop['kind'], Step>> = { holder: 'cred', owner_app: 'cred', acts_as: 'run_as', runs_as: 'run_as', automation_link: 'run_as', delivers_to: 'flow', delegated_write: 'effect' }
export const leakRows = (p: LeakPath): RowId[][] => [[], ...p.hops.map(h => { const s = LEAK_STEP[h.kind]; return s ? [ROW_OF[s]] : [] })]

/** 카드가 켜는 칸, 경로 순서대로. 판에 없는 조합은 뺀다 */
export function litCells(tactics: TacticId[], stepRows: RowId[][]): string[] {
  const has = new Set(CELLS.map(cellKey))
  const out: string[] = []
  for (const rows of stepRows) for (const row of rows) for (const t of tactics) { const k = `${t}:${row}`; if (has.has(k) && !out.includes(k)) out.push(k) }
  return out
}
