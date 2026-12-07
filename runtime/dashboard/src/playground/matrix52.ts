import { ANY, type ScenarioDef } from './scenarioDef'

/**
 * MITRE ATT&CK SaaS 매트릭스 v20 (attack.mitre.org/matrices/enterprise/cloud/saas): 전술 12, 칸 52.
 * 같은 기법이 여러 전술에 겹친다(정상 계정 4칸 등). 칸 분류는 기업데모/ATT&CK_SaaS_52칸_대조_1126.md 기준.
 * - path: 경로 질문으로 답함. 기초틀 있음
 * - cond: 경로로 답하지만 수집 객체나 가정에 기댐. 기초틀 있음
 * - behavior: 실제로 했는지 로그로만 앎. 회색, Event Board
 * - blind: AEGI 수집 범위 밖. 회색 빗금, 필요한 데이터 표시
 * 한국어 기법 이름은 임시 번역.
 */

export type CellKind = 'path' | 'cond' | 'behavior' | 'blind'

export interface Tactic { id: string; name: string }
export interface MatrixCell { id: string; name: string; tactic: string; kind: CellKind; note: string }

export const TACTICS: Tactic[] = [
  { id: 'initial-access', name: '초기 접근' },
  { id: 'execution', name: '실행' },
  { id: 'persistence', name: '지속' },
  { id: 'privilege-escalation', name: '권한 상승' },
  { id: 'stealth', name: '은닉' },
  { id: 'defense-impairment', name: '방어 약화' },
  { id: 'credential-access', name: '자격증명 접근' },
  { id: 'discovery', name: '탐색' },
  { id: 'lateral-movement', name: '내부 이동' },
  { id: 'collection', name: '수집' },
  { id: 'exfiltration', name: '반출' },
  { id: 'impact', name: '피해' },
]

const c = (tactic: string, id: string, name: string, kind: CellKind, note: string): MatrixCell => ({ id, name, tactic, kind, note })

export const CELLS: MatrixCell[] = [
  c('initial-access', 'T1566', '피싱', 'blind', '메일, 링크 내용'),
  c('initial-access', 'T1195', '공급망 침해', 'cond', '공급사 침해 자체는 못 봄. 설치된 연동 앱, 토큰 유출 가정으로 근사'),
  c('initial-access', 'T1199', '신뢰 관계', 'path', '외부 협력사, 게스트, 외부 연동 앱 출발'),
  c('initial-access', 'T1078', '정상 계정', 'path', '사람 계정 출발'),
  c('execution', 'T1059.009', '클라우드 API 명령', 'behavior', 'API 호출 기록(감사 로그)'),
  c('execution', 'T1699', '직접 프롬프트 주입', 'behavior', '대화 내용 기록'),
  c('execution', 'T1698', '간접 프롬프트 주입', 'cond', 'AI 에이전트 객체 수집 시'),
  c('execution', 'T1677', '파이프라인 오염 실행', 'cond', 'CI 자동화(GitHub workflow) 수집 시'),
  c('execution', 'T1648', '서버리스 실행', 'path', '자동화 경유'),
  c('execution', 'T1072', '배포 도구', 'blind', '기기 배포 도구 정보'),
  c('persistence', 'T1098', '계정 조작', 'path', '계정에 닿는 권한, 변경'),
  c('persistence', 'T1671', '앱 연동', 'path', 'OAuth 앱, 연동 경유'),
  c('persistence', 'T1136', '계정 생성', 'path', '조직 관리 권한 도달'),
  c('persistence', 'T1546', '이벤트 트리거 실행', 'path', '자동화 트리거 경유'),
  c('persistence', 'T1556', '인증 과정 변경', 'cond', '인증 설정(정책, 인증 요소) 수집 시'),
  c('persistence', 'T1078', '정상 계정', 'path', '사람 계정 출발'),
  c('privilege-escalation', 'T1098', '계정 조작', 'path', '계정에 닿는 권한, 변경'),
  c('privilege-escalation', 'T1546', '이벤트 트리거 실행', 'path', '자동화 실행 신원으로 더 큰 권한 사용'),
  c('privilege-escalation', 'T1078', '정상 계정', 'path', '사람 계정 출발'),
  c('stealth', 'T1078', '정상 계정', 'path', '사람 계정 출발'),
  c('stealth', 'T1696', '자동화 방지 우회', 'blind', 'CAPTCHA 기록'),
  c('stealth', 'T1211', '취약점 이용 은닉', 'blind', '취약점 정보'),
  c('stealth', 'T1684', '사칭', 'behavior', '메시지 발송, 앱 동의, 비밀번호 초기화 기록'),
  c('defense-impairment', 'T1687', '취약점 이용 방어 약화', 'blind', '취약점 정보'),
  c('defense-impairment', 'T1556', '인증 과정 변경', 'cond', '인증 설정(정책, 인증 요소) 수집 시'),
  c('credential-access', 'T1110', '무차별 대입', 'behavior', '로그인 실패 기록'),
  c('credential-access', 'T1606', '웹 자격증명 위조', 'blind', 'SAML 서명 키, 토큰 위조 흔적'),
  c('credential-access', 'T1556', '인증 과정 변경', 'cond', '인증 설정(정책, 인증 요소) 수집 시'),
  c('credential-access', 'T1621', 'MFA 요청 폭탄', 'behavior', 'MFA 요청 기록'),
  c('credential-access', 'T1528', '앱 토큰 탈취', 'path', '토큰 유출 가정'),
  c('credential-access', 'T1697', '앱 전용 비밀번호 탈취', 'blind', '앱 전용 비밀번호 목록'),
  c('credential-access', 'T1539', '세션 쿠키 탈취', 'cond', '탈취 자체는 못 봄. 계정 탈취 가정으로 근사'),
  c('credential-access', 'T1552.008', '메시지 속 자격증명', 'blind', '메시지 내용 속 비밀값 검사'),
  c('discovery', 'T1087', '계정 탐색', 'behavior', '조회 기록 (조회 기록 없는 SaaS 많음)'),
  c('discovery', 'T1538', '클라우드 대시보드', 'behavior', '조회 기록'),
  c('discovery', 'T1526', '클라우드 서비스 탐색', 'behavior', '조회 기록'),
  c('discovery', 'T1201', '비밀번호 정책 탐색', 'behavior', '조회 기록'),
  c('discovery', 'T1069', '권한 그룹 탐색', 'behavior', '조회 기록'),
  c('lateral-movement', 'T1534', '내부 피싱', 'behavior', '메시지 발송 기록'),
  c('lateral-movement', 'T1072', '배포 도구', 'blind', '기기 배포 도구 정보'),
  c('lateral-movement', 'T1080', '공유 콘텐츠 오염', 'path', '여럿이 읽는 자원에 쓰기'),
  c('lateral-movement', 'T1550', '다른 인증 수단 사용', 'path', '토큰 유출 가정, 봇 계정, SSO'),
  c('collection', 'T1119', '자동 수집', 'path', '자동화의 사본 이동'),
  c('collection', 'T1530', '클라우드 저장소 데이터', 'path', '파일, 드라이브 도달'),
  c('collection', 'T1213', '정보 저장소 데이터', 'path', '메시지, 위키, 저장소, CRM 도달'),
  c('exfiltration', 'T1700', 'AI 이용 반출', 'cond', 'AI 에이전트, 커넥터 수집 시'),
  c('exfiltration', 'T1048', '다른 프로토콜 반출', 'blind', '네트워크 기록'),
  c('exfiltration', 'T1567', '웹 서비스 반출', 'path', '회사 밖 주소 도달'),
  c('exfiltration', 'T1537', '클라우드 계정 이전', 'path', '조직 외부 공유'),
  c('impact', 'T1531', '계정 접근 제거', 'path', '계정 관리 권한 도달'),
  c('impact', 'T1657', '금전 탈취', 'blind', '결제 정보'),
  c('impact', 'T1496', '자원 탈취', 'blind', '사용량, 과금 정보'),
]

export const cellKey = (x: MatrixCell) => `${x.tactic}:${x.id}`
export const cellName = (id: string) => CELLS.find(x => x.id === id)?.name ?? id

/** 경로 카드의 기법(하위 기법 포함)을 매트릭스 칸 기법으로 맞춤. T1550.001 → T1550 */
export function toCellId(technique: string): string | null {
  if (CELLS.some(x => x.id === technique)) return technique
  const parent = technique.split('.')[0]
  return CELLS.some(x => x.id === parent) ? parent : null
}

type Template = Pick<ScenarioDef, 'start' | 'via' | 'target' | 'result'> & { memo?: string }
const any = { saas: ANY }

/** 칸별 기초틀. 정하지 않은 부분은 전체. 0인 칸 원인 확인(11/26)에 따라 앱 연동, 계정 조작, 계정 접근 제거는 유출 가정 출발 */
const TEMPLATES: Record<string, Template> = {
  T1195: { start: { kind: 'token', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any', memo: '공급사 침해로 연동 토큰 유출 가정' },
  T1199: { start: { kind: 'everyone', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any', memo: '외부 협력사, 게스트 출발 (출발 종류 없음, 누구나로 근사)' },
  T1078: { start: { kind: 'person', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any' },
  T1698: { start: { kind: 'everyone', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'any', ...any }, result: 'any', memo: '누구나 쓸 수 있는 내용을 AI 에이전트가 읽고 행동' },
  T1677: { start: { kind: 'person', saas: 'github' }, via: [{ method: 'automation', saas: 'github' }], target: { asset: 'any', ...any }, result: 'any' },
  T1648: { start: { kind: 'person', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'any', ...any }, result: 'any' },
  T1098: { start: { kind: 'account', ...any }, via: [], target: { asset: 'account', ...any }, result: 'any' },
  T1671: { start: { kind: 'token', ...any }, via: [{ method: 'oauth_app', saas: ANY }], target: { asset: 'any', ...any }, result: 'any' },
  T1136: { start: { kind: 'account', ...any }, via: [], target: { asset: 'account', ...any }, result: 'write', memo: '조직 관리 권한으로 계정 생성' },
  T1546: { start: { kind: 'person', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'any', ...any }, result: 'any' },
  T1556: { start: { kind: 'person', ...any }, via: [], target: { asset: 'any', ...any }, result: 'write', memo: '목표: 인증 설정(정책, 인증 요소). 엔진이 설정 변경 권한을 아직 안 만듦' },
  T1528: { start: { kind: 'token', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any' },
  T1539: { start: { kind: 'account', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any', memo: '세션 쿠키 탈취를 계정 탈취로 근사' },
  T1080: { start: { kind: 'person', ...any }, via: [], target: { asset: 'file', ...any }, result: 'write' },
  T1550: { start: { kind: 'token', ...any }, via: [], target: { asset: 'any', ...any }, result: 'any' },
  T1119: { start: { kind: 'person', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'any', ...any }, result: 'read' },
  T1530: { start: { kind: 'person', ...any }, via: [], target: { asset: 'file', ...any }, result: 'read' },
  T1213: { start: { kind: 'person', ...any }, via: [], target: { asset: 'record', ...any }, result: 'read' },
  T1700: { start: { kind: 'person', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'outside', ...any }, result: 'read', memo: '경유 자동화가 AI 에이전트, 커넥터인 경우' },
  T1567: { start: { kind: 'person', ...any }, via: [{ method: 'automation', saas: ANY }], target: { asset: 'outside', ...any }, result: 'read' },
  T1537: { start: { kind: 'person', ...any }, via: [], target: { asset: 'outside', ...any }, result: 'read', memo: '조직 외부 계정으로 공유' },
  T1531: { start: { kind: 'account', ...any }, via: [], target: { asset: 'account', ...any }, result: 'write' },
}

/** 칸 → 기초틀이 채워진 새 시나리오 */
export function scenarioFromCell(x: MatrixCell): ScenarioDef | null {
  const t = TEMPLATES[x.id]
  if (!t) return null
  const tactic = TACTICS.find(y => y.id === x.tactic)?.name ?? ''
  return {
    id: `sc-${Date.now()}`,
    cell: cellKey(x),
    title: `${x.name} (${tactic})`,
    source: `ATT&CK 칸: ${tactic} ${x.name} ${x.id}. ${x.note}`,
    start: { ...t.start }, via: t.via.map(v => ({ ...v })), target: { ...t.target }, result: t.result, memo: t.memo ?? '',
  }
}

/** 기법 한 줄 설명 (MITRE ATT&CK 원문 요지, 임시 번역). 정확한 정의는 attackUrl 원문 */
const DESC: Record<string, string> = {
  T1566: '메일, 메시지의 링크나 첨부로 계정 정보 탈취 또는 실행 유도',
  T1195: '공급사 소프트웨어, 연동 앱을 침해해 고객 환경에 접근',
  T1199: '협력사, 위탁사처럼 접근 권한을 받은 제3자를 거친 침입',
  T1078: '이미 있는 정상 계정의 권한을 그대로 쓴 접근',
  'T1059.009': '클라우드 서비스 API, CLI로 명령 실행',
  T1699: 'AI에 직접 넣은 악의적 지시로 AI 동작 조작',
  T1698: 'AI가 읽는 문서, 메시지에 숨긴 지시로 AI 동작 조작',
  T1677: 'CI/CD 파이프라인 설정이나 코드를 바꿔 원하는 명령 실행',
  T1648: '서버리스 함수, 자동화 규칙을 만들거나 바꿔 코드 실행',
  T1072: '기업 소프트웨어 배포 도구로 여러 기기에 명령 실행',
  T1098: '계정의 권한, 역할, 인증 수단을 바꿔 접근 유지나 확대',
  T1671: '권한이 큰 연동 앱을 조직에 등록해 접근 유지',
  T1136: '새 계정을 만들어 접근 유지',
  T1546: '특정 이벤트에 걸린 자동 실행(트리거, 웹훅)으로 코드 실행',
  T1556: '인증 정책, MFA, SSO 설정을 바꿔 인증 우회',
  T1696: 'CAPTCHA 같은 자동화 방지 장치 우회',
  T1211: '소프트웨어 취약점을 이용한 탐지 회피',
  T1684: '경영진, 협력사, 헬프데스크를 사칭한 사회공학',
  T1687: '소프트웨어 취약점을 이용한 보안 기능 무력화',
  T1110: '비밀번호를 반복 대입해 계정 탈취',
  T1606: 'SAML 토큰, 쿠키 같은 웹 자격증명을 위조해 인증',
  T1621: 'MFA 승인 요청을 반복 발송해 사용자 승인 유도',
  T1528: 'OAuth 토큰, 앱 접근 토큰 탈취',
  T1697: 'MFA를 거치지 않는 앱 전용 비밀번호 탈취',
  T1539: '로그인된 세션 쿠키를 훔쳐 인증 없이 접속',
  'T1552.008': '채팅, 메시지에 남은 비밀번호와 키 수집',
  T1087: '조직의 계정, 사용자 목록 조회',
  T1538: '관리 콘솔, 대시보드로 환경 정보 조회',
  T1526: '사용 중인 클라우드 서비스와 연동 목록 조회',
  T1201: '비밀번호 정책 조회',
  T1069: '그룹과 권한 구성 조회',
  T1534: '탈취한 내부 계정으로 동료에게 피싱 메시지 발송',
  T1080: '여럿이 쓰는 파일, 저장소에 악성 내용 심기',
  T1550: '토큰, 쿠키 같은 다른 인증 수단으로 비밀번호 없이 접근',
  T1119: '스크립트, 자동화로 데이터 자동 수집',
  T1530: '클라우드 저장소의 파일, 객체 수집',
  T1213: '위키, 메시지, 코드 저장소, CRM 같은 정보 저장소의 데이터 수집',
  T1700: 'AI 에이전트, 커넥터를 거친 데이터 반출',
  T1048: '주 통신 경로가 아닌 다른 프로토콜로 데이터 반출',
  T1567: '웹훅, 외부 웹 서비스로 데이터 반출',
  T1537: '데이터를 외부 클라우드 계정으로 옮기거나 공유',
  T1531: '계정 삭제, 비밀번호 변경, 권한 회수로 정상 사용자 접근 차단',
  T1657: '결제, 송금 조작으로 금전 탈취',
  T1496: '계정의 컴퓨팅 자원, 서비스 무단 사용',
}
export const cellDesc = (id: string) => DESC[id] ?? ''
export const attackUrl = (id: string) => `https://attack.mitre.org/techniques/${id.replace('.', '/')}/`
