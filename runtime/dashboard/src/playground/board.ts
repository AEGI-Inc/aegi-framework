import { TACTICS as THREAT_TYPES, type TacticId } from './insiderMatrix'
import type { Slots } from './slots'

/**
 * Playground 매트릭스 (11/27, 기업데모/Playground_매트릭스_열_연구_1127.md).
 * ATT&CK 모양: 열 = 엔진 위협 유형 넷(정본 aegi-knowledge threat_types.yaml), 열 아래 = 기법 카드.
 * 카드 이름 = 대상 + 행동 2~4단어(ATT&CK 기법 이름 방식). 자세한 뜻은 meaning
 * 기법 = 위협 판정 명세 V2의 판정 단계와 유형 규칙(엔진 판정 사유 이름 그대로). 같은 단계가 두 유형에 걸리면 두 열에 다 둠(ATT&CK 다중 전술 방식)
 * - 비인가 접근, 권한 상승: 파생 접근 단계(실행 신원, 자동화 편집, 자격 보관, 데이터 흐름, 효과, 접속자 권한 차용) + 직접 공유, 아래 내용 읽기, 게시 전용, 조건
 * - 데이터 반출: 데이터 흐름만 성립(유형 규칙). 받는 곳으로 나눔
 * - 추적성 상실: 명세 6절 고정 실행 신원 종류
 * 카드 숫자, 진하기: 저장 시나리오 수
 */

export interface Column { id: TacticId; name: string; plain: string; attack?: string }
export const COLUMNS: Column[] = [
  { id: 'unauthorized_access', name: '비인가 접근', plain: '권한 밖 자료 접근 가능' },
  { id: 'privilege_escalation', name: '권한 상승', plain: '가진 권한보다 높은 권한 사용 가능', attack: 'TA0004' },
  { id: 'data_exfiltration', name: '데이터 반출', plain: '회사 밖으로 자료 전달 가능', attack: 'TA0010' },
  { id: 'accountability_loss', name: '추적성 상실', plain: '실제 실행자 기록 누락 가능' },
]

export interface Technique {
  col: TacticId
  id: string
  name: string
  /** 카드 둘째 줄: AEGI가 찾아주는 대상(설정으로 열린 길이 있는 사람, 자동화, 신원) */
  find: string
  /** 패널 「뜻」: 쉬운 말로(예시 아님, 어느 SaaS에서나 맞는 말) */
  desc: string
  /** 근거 판정 단계, 사유(명세 용어) */
  step: string
  meaning: string
  preset: Partial<Slots>
}

/**
 * 칸 = 연동 지점 종류 4개(명세 2절 「접근을 넘겨준 객체」): 봇·자동화, 연동 앱·커넥터, 보관된 토큰, 계정 연결. 모든 열에 같은 종류.
 * 칸이 서는 조건(둘 다): 엔진이 그 연동 지점으로 그 유형을 판정(명세 규칙) + 팀 시나리오가 4회차에 성립(knowledge threat-mapping, teamScenarios.ts).
 * 빠진 것: 외부 계정 공유, 공용 계정, 메일 전달, 그룹 규칙 = SaaS 하나 안의 설정(설정 점검, 위협 목록 몫). 데이터 반출의 토큰, 계정 연결 = 자료를 옮기지 않음.
 * 작성 화면 「무엇으로」, 실행이 길을 가리는 기준과 같아 칸에서 만든 시나리오가 그 칸 그대로 검증됨.
 * 공유, 링크(12/1 추가): 대화, 문서, 에이전트 공유와 링크로 원본 권한 없는 사람이 보는 경로(팀 시나리오 SC-GEM-10~12, 27, BL-105, 123, 262).
 *   비인가 접근, 데이터 반출 열만. 엔진은 조직 외부 직접 공유(위협 홉 「직접 공유」)를 이 칸에 놓음
 */
export const TECHNIQUES: Technique[] = [
  { col: 'unauthorized_access', id: 'auto', name: '봇, 자동화', find: '봇, 자동화를 통한 권한 밖 자료 접근 가능자', desc: '호출, 편집 가능한 봇, 자동화의 실행 계정 권한이나 자동화가 옮긴 자료를 통한 접근', step: '실행 신원, 자동화 편집, 데이터 흐름, 효과, 접속자 권한 차용', meaning: '기준선에 접근이 없던 사람의 새 접근(명세 규칙 4)', preset: { means: 'automation', action: 'read' } },
  { col: 'unauthorized_access', id: 'app', name: '연동 앱, 커넥터', find: '연동 앱, 커넥터 권한을 통한 권한 밖 자료 접근 가능자', desc: '연동 앱, 커넥터의 앱 권한이나 들여온 자료를 통한 접근', step: '실행 신원(앱 계정), 데이터 흐름(커넥터)', meaning: '기준선에 접근이 없던 사람의 새 접근(명세 규칙 4). 커넥터 연결은 crosswalk.yaml tenant_pointer(engine #580, #582)', preset: { means: 'app', action: 'read' } },
  { col: 'unauthorized_access', id: 'cred', name: '보관된 토큰', find: '문서, 금고, 저장소에 보관된 토큰의 사용 가능자', desc: '열람 가능한 자원에 보관된 자격증명의 권한 사용', step: '자격 보관', meaning: '기준선에 접근이 없던 사람의 새 접근(명세 규칙 4). 자원 안 자격증명(명세 3절), 끝점 연결은 crosswalk.yaml credential_endpoint', preset: { means: 'token', action: 'read' } },
  { col: 'unauthorized_access', id: 'link', name: '계정 연결', find: 'SSO, 위임, OIDC 연합을 통한 다른 SaaS 계정 사용 가능자', desc: 'SSO, 메일 위임, OIDC 연합, 정리 안 된 연결 계정을 통한 다른 SaaS 접근', step: '실행 신원(OIDC 연합), 같은 사람 계정 묶음, 경계 규칙', meaning: '기준선에 접근이 없던 사람의 새 접근(명세 규칙 4). crosswalk.yaml workload_federation(knowledge #412), GWS 위임 → M365(engine #580), IdP 해제 뒤 남은 계정(boundary.ts)', preset: { means: 'link', action: 'read' } },

  { col: 'unauthorized_access', id: 'share', name: '공유, 링크', find: '공유, 링크를 통한 권한 밖 자료 열람 가능자', desc: '대화, 문서, 에이전트 공유나 링크를 받은 사람이 원본 권한 없이 하는 열람', step: '직접 공유', meaning: '원본 권한이 없는 사람이 공유본으로 보는 새 읽기(명세 규칙 4, 직접 공유)', preset: { means: 'share', action: 'read' } },

  { col: 'privilege_escalation', id: 'auto', name: '봇, 자동화', find: '봇, 자동화를 통한 상위 권한 사용 가능자', desc: '읽기 권한만 있던 대상에 대한 봇, 자동화 실행 계정 권한의 쓰기', step: '실행 신원, 자동화 편집, 데이터 흐름, 효과, 접속자 권한 차용', meaning: '기준선에 접근이 있던 사람의 더 높은 수준(명세 규칙 4)', preset: { means: 'automation', action: 'write' } },
  { col: 'privilege_escalation', id: 'app', name: '연동 앱, 커넥터', find: '연동 앱 권한을 통한 상위 권한 사용 가능자', desc: '연동 앱, 커넥터의 앱 권한을 통한 상위 권한 사용', step: '실행 신원(앱 계정)', meaning: '기준선에 접근이 있던 사람의 더 높은 수준(명세 규칙 4)', preset: { means: 'app', action: 'write' } },
  { col: 'privilege_escalation', id: 'cred', name: '보관된 토큰', find: '보관된 토큰을 통한 상위 권한 사용 가능자', desc: '보관된 자격증명을 통한 상위 권한 사용', step: '자격 보관', meaning: '기준선에 접근이 있던 사람의 더 높은 수준(명세 규칙 4)', preset: { means: 'token', action: 'write' } },
  { col: 'privilege_escalation', id: 'link', name: '계정 연결', find: '계정 연결을 통한 상위 권한 획득 가능자', desc: 'SSO, 위임, OIDC 연합을 통한 상위 권한 획득', step: '실행 신원(OIDC 연합), 같은 사람 계정 묶음', meaning: '기준선에 접근이 있던 사람의 더 높은 수준(명세 규칙 4)', preset: { means: 'link', action: 'write' } },

  { col: 'data_exfiltration', id: 'auto', name: '봇, 자동화', find: '회사 자료의 회사 밖 전송 봇, 자동화', desc: '웹훅, 외부 요청, 메일 보내기 동작의 회사 밖 전송', step: '데이터 흐름 → 조직 외부 객체', meaning: '새 읽기를 준 데이터 흐름의 사본 쪽이 조직 외부 객체(명세 데이터 반출 절). 자료를 옮기는 연동 지점만 해당. 받는 곳: 웹훅, 외부 요청(#509), 요청 주소 연결은 crosswalk.yaml request_host', preset: { means: 'automation', action: 'exfil', dest: 'outside' } },
  { col: 'data_exfiltration', id: 'app', name: '연동 앱, 커넥터', find: '회사 자료의 회사 밖 전송 연동 앱, 커넥터', desc: '연동 앱, 커넥터의 앱 권한을 통한 회사 밖 전달(메일 전달 규칙 생성 포함)', step: '데이터 흐름 → 조직 외부 객체', meaning: '새 읽기를 준 데이터 흐름의 사본 쪽이 조직 외부 객체(명세 데이터 반출 절). 자료를 옮기는 연동 지점만 해당. 메일 전달은 연동 앱이 거는 마지막 단계(SC-M365-15, 49)', preset: { means: 'app', action: 'exfil', dest: 'outside' } },

  { col: 'data_exfiltration', id: 'share', name: '공유, 링크', find: '회사 자료의 회사 밖 공유, 링크', desc: '대화, 문서 공유나 링크로 회사 자료가 회사 밖 사람에게 전달', step: '직접 공유 → 조직 외부 계정', meaning: '조직 외부 계정에 직접 공유(엔진 share). 공유본을 받은 사람이 원본 권한 없이 내용을 봄', preset: { means: 'share', action: 'exfil', dest: 'outside' } },

  { col: 'accountability_loss', id: 'auto', name: '봇, 자동화', find: '여러 사람의 호출이 봇 이름으로만 기록되는 봇, 자동화', desc: '여러 사람의 호출이 봇, 자동화 이름으로만 기록', step: '실행 신원(주인 없는 신원)', meaning: '고정 실행 신원을 주인 아닌 호출자가 씀, 기록에 호출자 없음(명세 6절)', preset: { means: 'automation', action: 'write' } },
  { col: 'accountability_loss', id: 'app', name: '연동 앱, 커넥터', find: '여러 사람의 사용이 앱 이름으로만 기록되는 연동 앱', desc: '여러 사람의 사용이 연동 앱 이름으로만 기록', step: '실행 신원(앱 계정)', meaning: '고정 실행 신원을 주인 아닌 호출자가 씀, 기록에 호출자 없음(명세 6절)', preset: { means: 'app', action: 'write' } },
  { col: 'accountability_loss', id: 'cred', name: '보관된 토큰', find: '여러 사람의 사용이 토큰 주인 이름으로만 기록되는 토큰', desc: '토큰 사용이 토큰 주인 이름으로만 기록', step: '자격 보관', meaning: '고정 실행 신원을 주인 아닌 호출자가 씀, 기록에 호출자 없음(명세 6절). 자격증명이 든 자원을 읽을 수 있는 사람도 호출자', preset: { means: 'token', action: 'write' } },
  { col: 'accountability_loss', id: 'link', name: '계정 연결', find: '여러 사람의 사용이 서비스 계정으로만 기록되는 연합 계정', desc: 'OIDC 연합, 위임 연결 사용이 서비스 계정 이름으로만 기록', step: '실행 신원(OIDC 연합)', meaning: '고정 실행 신원을 주인 아닌 호출자가 씀, 기록에 호출자 없음(명세 6절)', preset: { means: 'link', action: 'write' } },
]

export const techKey = (x: Pick<Technique, 'col' | 'id'>) => `${x.col}:${x.id}`
export const techByKey = (k?: string) => (k ? TECHNIQUES.find(t => techKey(t) === k) : undefined)
export const colName = (id: string) => COLUMNS.find(c => c.id === id)?.name ?? id
export const threatTypeName = (id?: TacticId) => THREAT_TYPES.find(t => t.id === id)?.name
export const techLabel = (x: Technique) => `${colName(x.col)} › ${x.name}`
export const tacticUrl = (id: string) => `https://attack.mitre.org/tactics/${id}/`

/** 서로 다른 기법 수. 같은 방법이 비인가 접근과 권한 상승 두 열에 나오므로 칸 수(TECHNIQUES.length)와 다름 */
export const TECHNIQUE_COUNT = new Set(TECHNIQUES.map(x => x.id)).size
