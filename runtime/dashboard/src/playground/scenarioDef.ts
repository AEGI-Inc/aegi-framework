import type { LinkMethod } from '../scenario-builder/saasLinks'
import type { Result } from './playgroundSearch'
import type { Slots } from './slots'

/**
 * 시나리오 정의 (PoC). 환경의 객체가 아니라 종류로 쓴다: 출발 종류, 경유 연결 방식, 목표 자산 종류, 결과.
 * 실행하면 그 회사 그래프에서 이 모양과 맞는 경로를 찾는다(scenarioRun).
 * 데이터로 판단할 수 없는 조건(계정 상태, 행위 양 등)은 메모로만 남기고 실행 결과에 「판단 불가」로 보인다.
 */

export type StartKind = 'person' | 'bot' | 'group' | 'everyone' | 'token' | 'account'
export type AssetKind = 'any' | 'repo' | 'message' | 'file' | 'secret' | 'record' | 'account' | 'automation' | 'outside'
export const ANY = 'any'

export interface ViaStep { method: LinkMethod | typeof ANY; saas: string }

export interface ScenarioDef {
  id: string
  title: string
  /** 예시 시나리오(실제 사례 기반). 지우지 못하고 복사해서 고친다 */
  builtin?: boolean
  /** 출처나 배경 */
  source?: string
  /** 설명(자유 글): 배경, 중간 단계, 전제. 검사에는 안 쓰임 */
  desc?: string
  /** 기초틀 근거 종류: 실제 사례, 현업 제안, 발표 시나리오 */
  basis?: '실제 사례' | '현업 제안' | '발표 시나리오' | '팀 시나리오'
  /** 시작한 매트릭스 칸 (전술:기법, insiderMatrix cellKey) */
  cell?: string
  /** 일곱 칸(작성 원본). start, via, target, result, memo 는 실행용으로 여기서 바꿔 둔 것 */
  slots?: Slots
  /** 저장할 때의 기법 칸(실제 길에서 나온 것, 없으면 예상) */
  cells?: string[]
  start: { kind: StartKind; saas: string }
  via: ViaStep[]
  target: { asset: AssetKind; saas: string }
  result: Result
  /** 데이터로 판단할 수 없는 추가 조건 */
  memo: string
}

export const START_LABEL: Record<StartKind, string> = {
  person: '사람 계정 권한 사용',
  bot: '봇, 자동화 신원 권한 사용',
  group: '그룹 구성원 권한 사용',
  everyone: '누구나(로그인 없음, 조직 전체)',
  token: '토큰 유출',
  account: '소유 계정 탈취',
}
export const ASSET_LABEL: Record<AssetKind, string> = {
  any: '전체 자산',
  repo: '코드 저장소',
  message: '메시지, 채널',
  file: '파일, 문서',
  secret: '비밀값, 자격증명',
  record: '고객, 업무 레코드',
  account: '사람 계정',
  automation: '자동화',
  outside: '회사 밖 주소',
}
export const RESULT_LABEL: Record<Result, string> = { any: '전체', write: '변경', read: '열람' }
export const METHOD_CHOICES: Array<LinkMethod | typeof ANY> = [ANY, 'automation', 'oauth_app', 'credential', 'sso']

export const newScenario = (): ScenarioDef => ({
  id: `sc-${Date.now()}`,
  title: '새 시나리오',
  start: { kind: 'person', saas: ANY },
  via: [],
  target: { asset: 'any', saas: ANY },
  result: 'any',
  memo: '',
})
