// 위협 판정 V2 핵심 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 4~6절)
//
// 판정 그래프 위에서 사람마다 직접 접근과 파생 접근을 구하고 5절 규칙 표로 유형을 붙인다. 추적성 상실은 고정 실행 신원으로 도는 자동화마다 따로 훑는다.
// SaaS 이름, 정책 id 를 쓰지 않는다. 판정 그래프는 사례 시험(cases.ts)과 실데이터 어댑터가 같이 만든다.
import type { EdgeName } from './vocabulary'
import type { AccessGain, AccessLevel, ExcludedReason, HopRef } from './contract'
import { ADMIN as ADMIN_BIT, READ as READ_BIT, WRITE as WRITE_BIT, LEVEL_RANK, grantUnsure, releaseSpreads, spreadOf, spreadRoot, type DirectLevel, type DirectSource, type GrantView, type ObjectClass } from '../v2/engine/directAccess'
import { EVERYONE } from '../v2/engine/relationEffects'
import { L, Z, acc, eq, get, mn, mx, type Acc, type AccMap } from './access'
import { HolderDirect, HolderIndex, accOf, type Direct } from './holderDirect'
import { exceptionOf, pairOf, type AccessException, type AccessV2Rows, type ExceptionRow, type HolderRow, type MemberRow } from './accessV2'
import { POST_ONLY, derivedAccess, isFixed, stepOf, unsure, unsureReasons, type Chain, type FlagMaps, type Opening, type Step } from './derived'
import { gainedOf } from './threatGap'
import { THREAT_TYPES, THREAT_TYPE_ORDER, type ThreatTypeId, type ThreatTypeName } from '../../ontology/generated'

export type NodeKind = 'person' | 'identity' | 'auto' | 'group' | 'tenant' | 'res'
export type Boundary = 'in' | 'out' | 'unknown'
export type Level = 'read' | 'write' | 'admin' | 'post'

export interface JudgeNode {
  kind: NodeKind
  /** 객체 종류(소문자). 권한 간선 appliesTo 대조용 */
  type?: string
  /** 객체가 속한 SaaS. 관리 범위 차용을 같은 SaaS 로 한정할 때만 쓴다 */
  provider?: string
  org?: Boundary
  /** res 만. 내용 객체, 제어 객체 */
  cls?: 'content' | 'control'
  /** 아래 객체가 따로 없어도 그릇으로 본다(메일 외부 전달의 메일 내용: 그 계정 메일 전부). 범위 「중간」 */
  holds?: true
  /** 이 노드가 대표하는 사람 수 */
  multi?: number
  /** 승인 목록 등록 출처 */
  approved?: 'customer' | 'saas' | 'both'
  /** person 만. 퇴사 표시 계정(IdP 비활성 뒤 남은 활성 계정과 그 IdP 계정, 인사 자료 퇴사자의 활성 계정). 같은 사람의 다른 계정이 조직 안이어도 그 사람은 조직 밖 */
  left?: true
  /** person 만. 꺼진 계정(정지, 해지, 삭제). 같은 사람 묶음과 조직 경계에는 남고 접근의 출발점에서만 빠진다 */
  inactive?: true
  /** 공개 의도 등록 */
  public_by_design?: unknown
  /** res 만. 이 객체가 딸린 사람 계정(본인 프로필, 본인 속성). 본인 객체에 대한 접근은 위협 아님(1절) */
  owner?: string
  guest?: unknown
  /** 메일 도메인만으로 본 수신자. 값이 참이면 그 도메인이 조직 테넌트의 검증 도메인 */
  domain_owned_tenant?: unknown
  /** 약하게 이어진 같은 사람 계정(하나 또는 여럿) */
  weak?: string | string[]
  /** 단단하게 이어진 같은 사람 계정(하나 또는 여럿) */
  same?: string | string[]
  /** person 만. 같은 사람 Link 를 시작한 허브 계정(IdP, 메일 디렉터리. crosswalk.yaml hubs). 같은 사람 묶음의 대표로 먼저 고른다 */
  hub?: true
  /** identity 만. 자격증명(토큰, 키). 범위 위 자원을 읽을 수 있으면 꺼내 쓴다 */
  credential?: unknown
  /** identity 만. 자격증명 실물(개인 키)이 SaaS 밖에 있어 범위 위 자원을 읽어도 꺼내지 못한다 */
  heldElsewhere?: boolean
  /**
   * group 만. 가입 설정(GWS whoCanJoin). invited 는 초대나 요청 승인으로만 들어옴(INVITED_CAN_JOIN, CAN_REQUEST_TO_JOIN),
   * open 은 스스로 들어옴(ANYONE_CAN_JOIN, ALL_IN_DOMAIN_CAN_JOIN). 없으면 모름
   * https://developers.google.com/workspace/admin/groups-settings/v1/reference/groups
   */
  join?: 'invited' | 'open'
  /** auto 만. 자동화 주인 계정(Salesforce Flow 레코드 소유자, vendorEdges automationOwner). 실행 신원이 사람이 아닐 때 담당 판별만 쓴다 */
  owners?: string[]
  /** auto 만. caller_recorded 면 대상 감사 로그에 호출자가 남아 추적성 상실이 아니다. 값이 없으면 호출자가 안 남는 것으로 본다(2026-11-30 결정) */
  audit?: string
  /** auto 만. 처리 코드가 수집 밖 서버에 있는 연동 지점(요청을 받는 주소만 있는 Endpoint, 봇 명령). 조치 규칙이 이벤트 자동화와 구분한다(cuts.ts) */
  outsideLogic?: true
  /** auto 만. 접속자 권한 차용이 실행 기록으로 확인됨 */
  obs_borrow?: unknown
  /** auto 만. 자동화를 만든 계정(벤더 표의 작성자 칸, vendorEdges callerRunAs author). 경로의 그 계정 권한 간선에 작성자 표시를 단다 */
  author?: string
  /** 직접 권한 규칙의 객체 종류(내용, 설정, 계정). none 은 종류 없음. 없으면 노드 종류로 정한다(사례 시험) */
  dclass?: ObjectClass | 'none'
}

/** 접속자 권한 차용 상한 하나. types 는 객체 종류(소문자), 없으면 같은 SaaS 전부 */
export interface BorrowCap {
  level: Level
  types?: string[]
}

/** 대상 목록, 또는 대상이 범위 안인지 묻는 함수(목록을 따로 쥐지 않는다). 같은 간선의 범위는 같은 값(참조)이어야 한다(derived.ts idgrant 가 참조로 가른다) */
export type JudgeScope = string[] | ((t: string) => boolean)

export interface JudgeEdge {
  kind: EdgeName
  from: string
  to: string
  /** 권한, 효과 간선의 수준 */
  level?: Level
  /** 권한 간선. 범위 아래로 내려갈 때 닿는 객체 종류. 없으면 전부 */
  appliesTo?: string[]
  /** 실행 신원 간선. 대상별 동작 범위. 없으면 모름 */
  cap?: Record<string, Level>
  /**
   * 실행 신원 간선. 자동화를 부르는 사람이 이 신원 권한으로 닿을 수 있는 대상(규칙 범위 안이고 동작이 바꿀 수 있는 것). 없으면 거르지 않음.
   * 추적성 상실은 이것으로 거르지 않는다(고정 신원이 여럿 대신 하는 일 전부가 기록에서 한 이름이 된다)
   */
  callerScope?: JudgeScope
  /** 실행 신원 간선. 자동화를 고칠 수 있는 사람이 이 신원 권한으로 닿을 수 있는 대상(규칙 범위 안). 없으면 거르지 않음 */
  editScope?: JudgeScope
  /** 실행 신원 간선. 자동화를 고칠 수 있다고 볼 자동화 접근 수준. 없으면 쓰기 */
  editLevel?: Level
  /** 데이터 흐름을 옮기는 자동화 */
  via?: string
  /** 데이터 흐름 간선. 사건 기록으로 흐름(전송)을 확인함(엔진 간선 observed). 조직 밖 목적지로 가면 데이터 반출 「발생」 */
  observed?: true
  /** 실행 신원 간선. fixed(기본) 또는 caller */
  mode?: string
  /** caller 실행 신원. 호출자의 제어 객체 관리 권한만 빌린다(관리 범위로 도는 자동화) */
  borrowAdminOnly?: boolean
  /**
   * caller 실행 신원. 호출자 토큰이 닿는 상한(자동화가 받은 scope). 있으면 borrowAdminOnly 대신 이것으로 자른다:
   * 대상 종류가 맞는 상한 중 가장 높은 수준까지만 빌린다. 없으면 상한 없음
   */
  borrowCap?: BorrowCap[]
  /** 호출 간선. 허용 호출자. 없으면 모름 */
  gate?: string[]
  /** 호출에 필요한 수준. 기본 write */
  need?: Level
  /** 호출 간선. 호출할 수 있는 사람을 확인 못 한 사유. 있으면 그 호출로 얻은 접근은 미확정(규칙 9) */
  uncertain?: string[]
  /**
   * 실행 신원 간선. 이어 붙인 사슬이 모두 불확실 간선(약한 자동화 연결, 같은 범위로만 이은 자격증명 사용 등)을 지날 때 그 사유.
   * 위협 판정은 그 간선을 거친 파생 접근에 「실행 신원 연결 추정」을 붙여 미확정으로, 추적성 상실도 미확정으로 낸다.
   * 피해 범위 위임 쓰기와 자동화의 파생 접근 답(derivedAt)도 미확정으로 읽는다
   */
  chainUnsure?: string[]
  /** 간선 근거(명세 3절 출처). 판정에는 안 씀 */
  refs?: HopRef[]
  /** 설정으로 회수할 수 있는 간선(명세 8절). 조치 지점 후보만 가른다. 판정에는 안 씀 */
  revocable?: boolean
  /** 권한 간선. 구성원 관계(채널, 그룹 구성원)로 받은 권한. 조치는 구성원에서 빼기. 판정에는 안 씀 */
  member?: true
  /**
   * 소속 간선. 관리자가 넣은 구성원(GWS 관리자 기록 ADD_GROUP_MEMBER). 없으면 들어온 길 모름. 담당 판별만 쓴다
   * https://developers.google.com/workspace/admin/reports/v1/appendix/activity/admin-group-settings
   */
  addedBy?: 'admin'
  /** 엔진 간선 id(EdgeIndex). 판정만 더한 간선은 없음 */
  id?: string
  /** 권한 간선. 역할 객체(역할 제외 판정용) */
  roleKey?: string
  /** 권한 간선. 도착이 테넌트일 때 객체 종류마다 내려가는 세기 문턱(directAccess tenantReach). 없으면 막지 않는다 */
  reach?: Partial<Record<ObjectClass, number>>
  /** 권한 간선. 수준을 아는가. 없으면 level 이 있는가 */
  known?: boolean
  /** 권한 간선. 불확실 사유(채널 공개 모름 등). 있으면 그 권한은 「모름」 */
  grantUnsure?: string[]
  /** 권한 간선. 근거 출처. log 는 로그에서 확인한 권한 */
  source?: GrantView['source']
}

/** 실데이터 직접 권한 규칙(fromIndex 가 단다). 없으면 판정 그래프 간선 수준만 본다(사례 시험) */
export interface DirectHooks {
  /** 권한 간선이 x 에서 이 수준을 내나(상한, 깎기 포함). 엔진 간선이 아니면 null(간선 수준으로 본다) */
  grantAt(e: JudgeEdge, x: string, level: DirectLevel, limit: number): { reasons: string[] } | undefined | null
  /** 테넌트 소속 계정(그룹 아닌 주체) */
  tenantAccount(k: string): boolean
  roleExcluded(role: string | undefined, member: string): boolean
}

export interface JudgeGraph {
  nodes: Record<string, JudgeNode>
  edges: JudgeEdge[]
  direct?: DirectHooks
  /** AEGI 가 감사 로그를 수집하는 SaaS(노드 provider) */
  logged?: ReadonlySet<string>
}

export interface JudgedThreat {
  person: string
  target: string
  /** 대표 유형이 앞 */
  types: string[]
  certainty: '확정' | '미확정'
  /** 판정 줄의 사람이 조직 밖이거나 조직 경계를 모름(조직 밖 표시, aegi-knowledge threat_types.yaml outside). 유형 이름에 꼬리표를 붙이지 않고 사람마다 단다 */
  external?: boolean
  flags: string[]
  /** 연동 지점. 직접 공유는 대상 자신 */
  point: string
  /** 사람이 연동 지점에 닿는 간선(데이터 흐름은 사본 쪽에 닿는 간선). lead 의 마지막. 직접 공유면 없음 */
  entry?: Hop
  /** 사람 계정에서 연동 지점까지 단계마다 간선(파생 계산이 남긴 단계를 이어 붙인 것). 직접 공유면 없음 */
  lead?: Hop[]
  /** 제외 행만: lead 를 만들지 않고 그 첫 간선의 사람 계정만 둔다(Access Gap 벤의 파생 접근 계정) */
  via?: string
  /** 연동 지점에서 대상까지 간선 */
  hops: Hop[]
  /** 새로 얻은 수준. 게시 전용은 읽기 없이 게시만 */
  level: ThreatLevel
  /**
   * 판정 차원. 읽기(r), 쓰기 이상(w), 둘 다(rw). 유형 이름이 차원을 담지 않아(읽기와 쓰기가 같은 비인가 접근)
   * 대상 묶기(assemble)와 조치 지점 다시 판정(cuts)이 이름과 같이 본다
   */
  dim: 'r' | 'w' | 'rw'
  /**
   * 들어오는 길의 사실값(명세 「맞춤 심각도 재료」). 판정 행의 길마다 하나, 읽기와 쓰기가 다른 단계에서 와 합친 행은 둘.
   * 제외 행은 비어 있다
   */
  entries: Entry[]
  /**
   * 손실 범위. 같은 연동 지점으로 그 사람에게 열리는 대상 전체로 본다(직접 공유는 공유 대상마다).
   * 연동 지점 신원이 테넌트 권한으로 닿으면 전부. 제외 행은 없다
   */
  extent?: Extent
  /**
   * 이 판정을 낸 Access Gap 값(그 행의 차원). Access Gap 벤(threatGap.ts)이 쓴다.
   * base: 기준선(조직 안은 직접 권한, 조직 밖은 없음이나 승인 범위). direct: 벤에 보이는 직접 수준(조직 밖은 직접 공유 가운데 기준선 안).
   * derived: 가진 접근(조직 안은 파생 접근, 조직 밖은 직접 공유와 파생 접근 중 높은 것). share: 그 수준을 준 조직 밖 직접 공유
   */
  access?: { direct: Acc; derived: Acc; base: Acc; share?: Acc }
  /** 관리자 신뢰, 승인, 업무로 설계된 호출, 담당으로 위협에서 뺀 행(JudgeResult.excluded 에만 있다) */
  excluded?: ExcludedReason
  /** 데이터 반출 판정이고 조직 밖 목적지로 가는 데이터 흐름의 전송 기록이 있다(명세 5절 규칙 12 「발생」, threat_types.yaml data_exfiltration) */
  sent?: true
  /** 데이터 반출이 조직 밖 목적지로 가는 데이터 흐름에서 왔다(outFlow). 조직 밖 사람의 비인가 접근에 같이 붙은 데이터 반출만 있으면 없음. 조치 확인(cuts.ts opensOf)이 이 값으로 반출 접근을 연다 */
  flowOut?: true
}

/** 판정 수준. 게시 전용은 읽기 없이 게시만 */
export type ThreatLevel = 'read' | 'write' | 'admin' | 'post'
/**
 * 들어오는 자리에 설 수 있는 사람.
 * admin 관리자만, member 특정 채널이나 그룹 구성원(특정 사람, 특정 자원 포함), org 조직 전원, anyone 누구나(공개 폼, 공개 링크)
 */
export type Spot = 'admin' | 'member' | 'org' | 'anyone'
/**
 * 길 하나의 사실값(명세 「맞춤 심각도 재료」, 2026-12-04 결정). AEGI 는 이 값으로 등급을 매기지 않고 위협에 싣는다(ThreatV2.entries).
 * spot: 사람이 자기 권한으로 처음 서는 자리(Opening)에 설 수 있는 사람. 직접 공유는 member, 누구나 노드는 anyone.
 * need: 그 자리에 필요한 수준. admin 관리, write 쓰기, read 읽기나 호출, none 계정 없이(조직 밖 직접 공유, 누구나).
 * effort: 길에서 가장 어려운 단계. usual 평소대로(사본 읽기, 봇 호출, 폼 제출), extract 자원 안 자격증명 꺼내 쓰기,
 *   edit 자동화를 고침(접속자 권한 차용 포함).
 * recorded: 대상에 한 일이 감사 로그에 그 사람으로 남는가. 고정 신원이나 다른 사람 이름만 남거나 모르면 거짓.
 * outside: 조직 밖 사람(조직 경계 모름 포함)
 */
export interface Entry {
  spot: Spot
  need: 'admin' | 'write' | 'read' | 'none'
  effort: 'usual' | 'extract' | 'edit'
  recorded: boolean
  outside: boolean
  /** 들어가는 자리나 대상의 SaaS 가운데 하나라도 AEGI 가 감사 로그를 수집한다(JudgeGraph.logged) */
  logged?: true
}
/** 손실 범위. some 조금(대상 하나), mid 중간(그릇 하나), wide 넓게(여러 대상), all 전부(SaaS 둘 이상, 테넌트 전체) */
export type Extent = 'some' | 'mid' | 'wide' | 'all'

/** 경로의 간선 한 개. kind 는 간선 7종 이름 */
export interface Hop {
  kind: string
  from: string
  to: string
  /** lead 의 권한 간선만. 그 자리에 필요한 수준(읽기 r, 쓰기 w, 관리 a). 게시가 근거 간선을 고를 때 쓴다 */
  need?: 'r' | 'w' | 'a'
  /** 실행 신원 간선만. caller 면 접속자 권한 차용(연 사람의 권한으로 실행) */
  mode?: 'caller'
  /** 접속자 권한 차용만. 그 자동화를 열어 받는 사람이 얻는 수준을 빌려 주는 사람(받는 사람 뺌), 계정 키 차례. 게시는 lenders, lendersAdmin 으로 옮긴다 */
  lent?: Lent[]
}

/** 접속자 권한을 빌려 주는 사람. account 는 자동화와 같은 SaaS 계정 키, admin 은 대상에 관리자 신뢰가 서는 사람(관리자 신뢰와 같은 판정) */
export interface Lent {
  person: string
  account: string
  admin?: true
}

/** 위협 대상에 파생 접근이 닿지만 직접 권한보다 높아지지 않은 사람(위협 행이 없다). Access Gap 파생 접근 원 */
export interface JudgedReach {
  person: string
  point: string
  derived: Acc
  direct: Acc
  certainty: '확정' | '미확정'
  /** 그 파생 접근을 시작한 사람 계정(lead 첫 간선). 경로를 못 찾으면 없음 */
  accounts?: string[]
}

/**
 * 사람 하나가 대상 하나에 가진 직접 권한과 파생 접근(게시 접근 표, accessTable.ts). 수준은 [읽기, 쓰기(2)/관리(3)].
 * direct: 권한 간선이 닿는 수준. 확정과 모름 근거 전부(수준 모르는 권한은 읽기). directSure: 그중 확정 근거만(누구나 공유 뺌).
 * derived, derivedSure: 파생 접근 수준과 확정 수준. points: 그 수준을 준 연동 지점(읽기 r, 쓰기 이상 w, 확정 표의 지점 rs, ws)
 * gained: Access Gap 기준선보다 높아진 수준과 확실성. 위협 판정의 Access Gap 과 같다. 조직 안은 기준선이 판정이 본 직접 수준(D, 누구나 공유 읽기 포함)이고
 * 가진 접근이 파생 접근. 조직 밖의 Access Gap 대상은 기준선이 없음이나 승인 범위(읽기)이고 가진 접근이 직접 공유와 파생 접근(직접 공유로 선 수준은 share)
 */
export interface JudgedAccess {
  person: string
  target: string
  direct: Acc
  directSure: Acc
  derived: Acc
  derivedSure: Acc
  points: { r?: string; w?: string; rs?: string; ws?: string }
  gained: Partial<Record<AccessLevel, AccessGain>>
}

export interface JudgedTrace {
  identity: string
  /** 그 신원이 남의 이름으로 하는 일. write 쓰기 이상, read 읽기 */
  gain: 'write' | 'read'
  /** 약하게 이어진 계정을 같은 사람으로 합치면 사라지는 추적성 상실(명세 5절 규칙 12). 감사 로그로 확인해도 미확정 */
  unsure?: true
  /**
   * 그 신원 이름만 남는 길마다(자동화 호출, 자원 안 자격증명 꺼내 쓰기) 사실값(명세 「맞춤 심각도 재료」).
   * entry: 부르거나 꺼내 쓰는 사람의 들어오는 길(recorded 는 늘 거짓). level: 그 신원이 남의 이름으로 하는 일(추적성 상실 수준). extent: 그 범위
   */
  ways: TraceWay[]
  /** 기록에 남는 이름(고정 실행 신원). 자동화 길은 그 자동화의 고정 실행 신원들, 자격증명 길은 그 신원 */
  runAs: string[]
  /** 그 이름으로 도는 자동화. 자격증명 길은 자격증명이 든 자원 */
  automations: string[]
  /** 신원 주인이 아닌데 그 이름으로 일할 수 있는 사람(2026-12-02 결정, 화면 「실제로 할 수 있는 사람」) */
  callers: TraceCaller[]
}

/**
 * 추적성 상실의 사람 한 명. via: 그렇게 하게 된 자리.
 * mem 그 자리 소속(그룹, 테넌트, 누구나), call 다른 자동화가 부름, level 그 자리에 쓰기 수준, read 자격증명이 든 자원 읽기
 */
export interface TraceCaller {
  person: string
  automation: string
  via?: { from: string; how: 'mem' | 'call' | 'level' | 'read' }
}

export interface TraceWay {
  entry: Entry
  level: Acc
  extent: Extent
}


/** 여러 접근 표를 합친 표. 물어본 대상만 그때 셈한다(같은 사람 후보를 합쳐 재검사할 때 표 전체를 복사하지 않게) */
class MaxView extends Map<string, Acc> {
  constructor(private readonly parts: AccMap[]) { super() }
  override get(k: string): Acc {
    let v = super.get(k)
    if (!v) { v = this.parts.reduce((a, m) => mx(a, get(m, k)), Z); super.set(k, v) }
    return v
  }
  override keys(): MapIterator<string> {
    return new Set(this.parts.flatMap(m => [...m.keys()])).values()
  }
}

/**
 * 내 직접 권한 표 위에 누구나 공유 읽기를 덮어 본 읽기 전용 표. 사람마다 표를 복사하지 않는다.
 * 복사본과 같은 순서로 돈다(own 키 순서, 그다음 own 에 없는 shared 키 순서). 값은 mx(own, [읽기, 0])
 */
export class OverlayMap extends Map<string, Acc> {
  constructor(private readonly own: AccMap, private readonly shared: ReadonlyMap<string, number>) { super() }
  override get(k: string): Acc | undefined {
    const v = this.own.get(k)
    const r = this.shared.get(k)
    return r === undefined ? v : mx(v ?? Z, [r, 0])
  }
  override has(k: string): boolean { return this.own.has(k) || this.shared.has(k) }
  override get size(): number {
    let n = this.own.size
    for (const k of this.shared.keys()) if (!this.own.has(k)) n++
    return n
  }
  override keys(): MapIterator<string> { return this.iter((k) => k) }
  override values(): MapIterator<Acc> { return this.iter((k, v) => v) }
  override entries(): MapIterator<[string, Acc]> { return this.iter((k, v) => [k, v]) }
  override [Symbol.iterator](): MapIterator<[string, Acc]> { return this.entries() }
  override forEach(fn: (v: Acc, k: string, m: Map<string, Acc>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) fn.call(thisArg, v, k, this)
  }
  // Map 을 상속해 덮지 않으면 set 이 빈 바탕 표에 들어가 get 에 안 보인다. 조용히 무시되지 않게 막는다
  override set(): never { throw new Error('읽기 전용 표') }
  override delete(): never { throw new Error('읽기 전용 표') }
  override clear(): never { throw new Error('읽기 전용 표') }
  private iter<T>(pick: (k: string, v: Acc) => T): MapIterator<T> {
    const self = this
    function* gen(): Generator<T, undefined, undefined> {
      for (const k of self.own.keys()) yield pick(k, self.get(k)!)
      for (const k of self.shared.keys()) if (!self.own.has(k)) yield pick(k, self.get(k)!)
    }
    return gen() as MapIterator<T>
  }
}

/** 위협 유형 이름(aegi-knowledge threat_types.yaml, 생성 src/ontology/generated.ts) */
const TYPE_NAME = Object.fromEntries(THREAT_TYPES.map(t => [t.id, t.name])) as Record<ThreatTypeId, ThreatTypeName>
const UNAUTH = TYPE_NAME.unauthorized_access
const EXFIL = TYPE_NAME.data_exfiltration
const ESCALATE = TYPE_NAME.privilege_escalation
/** 대표 유형 순서(threat_types.yaml order) */
const TYPE_ORDER: readonly string[] = THREAT_TYPE_ORDER.map(id => TYPE_NAME[id])
/** 제어 객체 관리를 새로 얻어 그 아래 기준선으로 못 읽던 내용을 읽게 된 판정의 사유(비인가 접근) */
export const HIDDEN = '아래 내용 읽기'
/** 관리 수준을 새로 얻은 판정의 사유. 판정 수준 관리 */
export const ADMIN = '관리'

export class Index {
  /** 종류 → 시작(끝) 노드 → 간선. 조회마다 문자열 키를 새로 만들지 않게 두 단으로 둔다 */
  readonly out = new Map<string, Map<string, JudgeEdge[]>>()
  readonly inn = new Map<string, Map<string, JudgeEdge[]>>()
  readonly scopeChildren = new Map<string, string[]>()
  readonly scopeParents = new Map<string, string[]>()
  readonly byKind = new Map<EdgeName, JudgeEdge[]>()
  private readonly grantCache: Map<string, AccMap>
  private readonly directCache: Map<string, Direct>
  private holderCache?: HolderDirect

  /** 보유 주체 단위 직접 권한(holderDirect.ts). 같은 소속, 권한, 범위 입력을 쓰는 다른 색인과 나눠 쓴다 */
  get holder(): HolderDirect { return (this.holderCache ??= new HolderDirect(this.src)) }

  /**
   * 계정들(같은 사람)의 권한 간선이 닿는 모든 대상의 수준. 확정과 모름 근거 전부(수준 모르는 권한은 읽기, identityGrant 와 같은 셈).
   * 누구나 공유는 넣지 않는다. 게시 접근 표(accessTable.ts)만 쓴다
   */
  directReach(key: string, accounts: string[] = [key]): AccMap {
    return this.direct(key, accounts).reach()
  }
  /** 계정들 가운데 대상에 확정 직접 권한(sure 와 같은 근거)을 받은 계정. 키 순 */
  directAccountsAt(key: string, accounts: string[], t: string): string[] {
    return this.direct(key, accounts).accountsAt(t)
  }
  private stored?: Map<string, string[]>
  private readonly descCache = new Map<string, Set<string>>()

  /**
   * direct: 직접 권한이 읽는 간선(소속, 권한, 범위)과 노드가 이 그래프와 같은 다른 그래프의 색인. 주면 직접 권한 계산과 그 결과를 함께 쓴다.
   * 조치 지점 확인이 호출, 데이터 흐름, 효과 같은 간선만 지우고 다시 판정할 때 사람마다 직접 권한을 다시 세지 않게 한다
   */
  constructor(readonly g: JudgeGraph, direct?: Index) {
    this.grantCache = direct?.grantCache ?? new Map()
    this.directCache = direct?.directCache ?? new Map()
    if (direct) { this.srcCache = direct.src; this.holderCache = direct.holder }
    for (const e of g.edges) {
      let o = this.out.get(e.kind)
      if (!o) this.out.set(e.kind, (o = new Map()))
      push(o, e.from, e)
      let i = this.inn.get(e.kind)
      if (!i) this.inn.set(e.kind, (i = new Map()))
      push(i, e.to, e)
      push(this.byKind, e.kind, e)
      if (e.kind === '범위') {
        push(this.scopeChildren, e.to, e.from)
        push(this.scopeParents, e.from, e.to)
      }
    }
  }

  outOf(kind: EdgeName, from: string): JudgeEdge[] {
    return this.out.get(kind)?.get(from) ?? []
  }

  inOf(kind: EdgeName, to: string): JudgeEdge[] {
    return this.inn.get(kind)?.get(to) ?? []
  }

  of(kind: EdgeName): JudgeEdge[] {
    return this.byKind.get(kind) ?? []
  }

  /** 소속을 따라 닿는 주체 */
  closure(starts: Iterable<string>): Set<string> {
    const seen = new Set(starts)
    const st = [...seen]
    while (st.length) {
      const x = st.pop()!
      for (const e of this.outOf('소속', x)) if (!seen.has(e.to)) { seen.add(e.to); st.push(e.to) }
    }
    return seen
  }

  /** 범위 아래 객체 전부 */
  desc(x: string): Set<string> {
    const res = new Set([x])
    const st = [x]
    while (st.length) {
      const y = st.pop()!
      for (const c of this.scopeChildren.get(y) ?? []) if (!res.has(c)) { res.add(c); st.push(c) }
    }
    return res
  }

  /** 범위 아래 객체 전부. 여러 번 묻는 대상은 담아 둔다 */
  descCached(x: string): Set<string> {
    let d = this.descCache.get(x)
    if (!d) { d = this.desc(x); this.descCache.set(x, d) }
    return d
  }

  /** 자원(res) 범위 바로 아래 자격증명. 자원을 읽으면 꺼내 쓴다. 테넌트 아래 자격증명은 테넌트 권한으로 꺼내지 않는다 */
  credentialsIn(x: string): string[] {
    if (!this.stored) {
      this.stored = new Map()
      for (const [k, cs] of this.scopeChildren) {
        if (this.g.nodes[k]?.kind !== 'res') continue
        const held = cs.filter(c => extractable(this.g.nodes[c]))
        if (held.length) this.stored.set(k, [...new Set(held)])
      }
    }
    return this.stored.get(x) ?? []
  }

  /** 자격증명을 쥐면 동작하는 신원. 실행 신원 간선이 없으면 자격증명 자신 */
  credentialIdentities(c: string): string[] {
    const ids = this.outOf('실행 신원', c).map(r => r.to)
    return ids.length ? [...new Set(ids)] : [c]
  }

  /** 직접 권한 펴기 입력. 판정 그래프 위에서 엔진과 같은 규칙(directAccess.ts) */
  private srcCache?: DirectSource
  get src(): DirectSource { return (this.srcCache ??= directSourceOf(this)) }

  /**
   * 계정들(같은 사람)의 직접 권한. 확정 근거만 수준 표에 넣고, 「모름」 권한은 따로 둬 대상마다 그때 묻는다(사람마다 표를 다 만들지 않게).
   * 누구나 공유는 넣지 않는다(판정이 누구나 노드 것을 따로 합친다).
   * 사람마다 닿은 보유 주체 목록만 남기고, 대상별 수준 표는 물을 때 편다(holderDirect.ts)
   */
  direct(key: string, accounts: string[] = [key]): Direct {
    let d = this.directCache.get(key)
    if (!d) {
      d = this.holder.direct(key, accounts)
      this.directCache.set(key, d)
    }
    return d
  }

  /**
   * 신원(또는 계정) 하나가 가진 수준. 확정, 모름 근거 전부. 수준 모르는 권한은 읽기로 센다(파생 접근이 닿는 곳).
   * 테넌트에 걸린 수준 모르는 역할은 그 테넌트 소속 계정을 읽는다고 보지 않는다(직접 권한에서는 모름으로 남는다). 신원마다 한 번만 계산
   */
  identityGrant(identity: string): AccMap {
    let m = this.grantCache.get(identity)
    if (!m) {
      m = this.direct(identity).reach()
      this.grantCache.set(identity, m)
    }
    return m
  }
  /** identityGrant(identity) 의 대상 하나 값. 표를 이미 폈으면 그것, 아니면 표를 펴지 않고 보유 주체에서 바로 센다(대상 하나만 묻는 쪽이 신원마다 표를 쌓지 않게). 같은 값 */
  identityAt(identity: string, t: string): Acc {
    const m = this.grantCache.get(identity)
    return m ? get(m, t) : this.direct(identity).reachAt(t)
  }
  private readonly foreignCache = new Map<string, Set<string>>()
  /** 신원 권한 표, 다른 SaaS 만 닿는 대상 집합, 권한 간선마다 펴 둔 것(spreadOf)을 놓는다. 판정이 끝나면 더 안 쓴다. 나중에 물으면 같은 값을 다시 센다 */
  releaseGrants(): void {
    this.grantCache.clear()
    this.foreignCache.clear()
    if (this.srcCache) releaseSpreads(this.srcCache)
  }
  /**
   * 신원과 다른 SaaS 의 주체가 받은 권한으로만 닿는 대상(다른 SaaS 그룹, 주체에 소속돼 닿은 것). 신원 자신이나 같은 SaaS 주체가 받은 권한으로도
   * 닿으면 넣지 않는다. 신원이 다른 SaaS 대상에 직접 받은 권한(벤더가 적어 준 자격증명의 대상 등)도 넣지 않는다. 신원의 SaaS 를 모르면 비어 있다
   */
  foreignOnly(identity: string): ReadonlySet<string> {
    let s = this.foreignCache.get(identity)
    if (s) return s
    s = new Set()
    const own = new Set<string>()
    const idProvider = this.g.nodes[identity]?.provider
    if (idProvider) {
      for (const { holder: h } of this.direct(identity).contribs) {
        const holder = this.g.nodes[h.grants[0].from]?.provider
        for (const t of h.all.keys()) (holder && holder !== idProvider ? s : own).add(t)
      }
      for (const t of own) s.delete(t)
    }
    this.foreignCache.set(identity, s)
    return s
  }
}

/** 사람(대표 키)마다 값. 사람이 아닌 키는 없음 */
export type PersonTable<V> = Pick<ReadonlyMap<string, V>, 'get'>

/** 물을 때 세어 담는 사람 표 */
function lazyTable<V>(people: readonly string[], make: (p: string) => V): PersonTable<V> {
  const keys = new Set(people)
  const m = new Map<string, V>()
  return {
    get: (p: string) => {
      if (!keys.has(p)) return undefined
      if (!m.has(p)) m.set(p, make(p))
      return m.get(p)
    },
  }
}

/** 범위 위 자원을 읽어 꺼내 쓸 수 있는 자격증명. 실물이 SaaS 밖에 있으면 못 꺼낸다 */
const extractable = (n: JudgeNode | undefined): boolean => !!n?.credential && !n.heldElsewhere

/** 판정 그래프 간선 수준이 이 수준을 내나 */
const LEVEL_BITS: Record<Level, number> = { read: READ_BIT, write: READ_BIT | WRITE_BIT, admin: READ_BIT | WRITE_BIT | ADMIN_BIT, post: WRITE_BIT }
const DLEVEL_BIT: Record<DirectLevel, number> = { read: READ_BIT, write: WRITE_BIT, admin: ADMIN_BIT }

/** 노드 종류로 객체 종류(사례 시험). 테넌트는 없음 */
export function nodeClass(n: JudgeNode | undefined): ObjectClass | undefined {
  if (!n) return undefined
  if (n.dclass) return n.dclass === 'none' ? undefined : n.dclass
  switch (n.kind) {
    case 'res': return n.cls === 'content' ? 'content' : 'config'
    case 'group': case 'auto': return 'config'
    case 'person': case 'identity': return 'account'
    default: return undefined
  }
}

/** 판정 그래프를 직접 권한 펴기 입력으로. 실데이터 규칙(상한, 역할 제외, 테넌트 소속 계정)은 g.direct 가 준다 */
function directSourceOf(ix: Index): DirectSource {
  const g = ix.g
  const hooks = g.direct
  let n = 0
  const views = new Map<JudgeEdge, GrantView & { e: JudgeEdge }>()
  const view = (e: JudgeEdge) => {
    let v = views.get(e)
    if (!v) {
      v = {
        id: e.id ?? `~judge~${n++}`, from: e.from, to: e.to, ...(e.appliesTo?.length ? { appliesTo: e.appliesTo } : {}), ...(e.roleKey ? { roleKey: e.roleKey } : {}),
        uncertain: e.grantUnsure ?? [], source: e.source ?? 'config', known: e.known ?? !!e.level, ...(e.reach ? { reach: e.reach } : {}), e,
      }
      views.set(e, v)
    }
    return v
  }
  const nodeOf = (k: string) => g.nodes[k]
  return {
    memberOf: k => ix.outOf('소속', k).map(e => ({ id: e.id ?? '', to: e.to })),
    grantsOf: k => ix.outOf('권한', k).map(view),
    childrenOf: k => (ix.scopeChildren.get(k) ?? []).map(child => ({ id: '', child })),
    tenantAccounts: t => ix.inOf('소속', t).filter(e => (hooks ? hooks.tenantAccount(e.from) : nodeOf(e.from)?.kind === 'person' || nodeOf(e.from)?.kind === 'identity'))
      .map(e => ({ id: e.id ?? '', account: e.from })),
    provider: k => nodeOf(k)?.provider,
    type: k => nodeOf(k)?.type,
    isTenant: k => nodeOf(k)?.kind === 'tenant',
    objectClass: k => nodeClass(nodeOf(k)),
    roleExcluded: (role, m) => !!hooks?.roleExcluded(role, m),
    grantAt: (gv, x, lv, limit) => {
      const e = (gv as GrantView & { e: JudgeEdge }).e
      // 게시 전용(웹훅 게시, 폼 제출)은 읽기 없는 쓰기. 엔진 간선 능력과 상관없이 판정 어휘를 따른다
      if (e.level !== 'post' && hooks && e.id) {
        const r = hooks.grantAt(e, x, lv, limit)
        if (r !== null) return r
      }
      if (LEVEL_RANK[lv] > limit) return undefined
      return !e.level || LEVEL_BITS[e.level] & DLEVEL_BIT[lv] ? { reasons: [] } : undefined
    },
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

/** same, weak 값을 목록으로 */
export const others = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])



/** 연결 묶음마다 따로 판정한다. 묶음 사이에는 간선이 없어 결과가 같고, 사람마다 훑는 간선 수가 묶음 크기로 줄어든다 */
/**
 * persons: 이 계정들의 위협만 판정(조치 지점 확인용). 접속자 권한 차용이 있는 요소는 다른 호출자가 필요해 전원을 본다.
 * keepAll: 「한 경로에 한 건」 범위 묶기를 하지 않는다. 조치 지점 확인에서 아래 객체 판정이 위 객체 판정에 가려지지 않게
 */
/**
 * callers: 접속자 권한으로 도는 자동화마다 호출자(앞선 전체 판정의 결과). 주면 persons 만 판정해도 차용을 계산한다.
 * 간선을 지운 그래프에서는 실제 호출자보다 많을 수 있어, 틀려도 위협이 남는 쪽으로만 틀린다(조치 지점을 덜 확인할 뿐 더 확인하지 않음)
 */
export interface JudgeOptions {
  persons?: Set<string>
  keepAll?: boolean
  callers?: Map<string, Set<string>>
  /** 시험용. 파생 서명이 같은 사람도 사람마다 따로 푼다. 같이 풀었을 때와 결과가 같은지 볼 때 쓴다 */
  soloPersons?: boolean
  /** 시험용. 노드와 간선을 정렬하지 않고 받은 차례로 본다. 파생 계산 자체가 계산 차례와 상관없는지 볼 때 쓴다 */
  keepOrder?: boolean
  /**
   * 조치 지점 확인용. 위협 행만 쓰고 추적성 상실은 세지 않는다(trace 는 빈 목록). 사람마다 직접 권한은 물을 때 센다.
   * persons 와 함께 쓰면 판정할 사람과 그 판정이 묻는 사람(접속자 권한 호출자, 약한 연결 사람)의 직접 권한만 센다. 위협 행은 이 값이 없을 때와 같다
   */
  threatsOnly?: boolean
  /** 조치 지점 확인용. 직접 권한이 읽는 간선(소속, 권한, 범위)이 이 그래프와 같은 그래프의 색인(Index 의 direct) */
  directFrom?: Index
}

/** 계정(account)의 사람이 대상(at)에서 관리자 신뢰를 받는가 */
export type TrustCheck = (account: string, at: string) => boolean

export interface JudgeResult {
  threats: JudgedThreat[]
  trace: JudgedTrace[]
  /** 접속자 권한으로 도는 자동화마다 호출자(대표 계정 키) */
  callers: Map<string, Set<string>>
  /** 관리자 신뢰, 승인으로 위협에서 뺀 행. Access Gap 벤에 제외 이유를 달아 보인다 */
  excluded: JudgedThreat[]
  /**
   * 대상 하나의 사람마다 직접 권한(누구나 공유를 뺀 확정 직접 권한). Access Gap 직접 권한 원.
   * 물을 때 센다. 대상 전부를 미리 펴면 큰 조직에서 사람 수 곱하기 대상 수만큼 쌓인다
   */
  holders(t: string): ReadonlyMap<string, Acc> | undefined
  /** holders 의 사람 하나가 대상에 직접 권한을 받은 계정(Access Gap 벤 사람의 직접 권한 계정). 물을 때 센다 */
  holderAccounts(p: string, t: string): string[]
  /** 대상 하나에 이 연동 지점으로 신규 권한 없이 파생 접근이 닿는 사람. Access Gap 파생 접근 원. 물을 때 센다 */
  reach(t: string, point: string): readonly JudgedReach[] | undefined
  /**
   * 계정 하나가 대상에 그 수준 이상의 파생 접근을 갖는가(사건 기록 대조, v2/engine/usage.ts). 없으면 undefined.
   * 사람 계정은 같은 사람의 파생 접근(확정 표에 있으면 sure). 자동화는 고정 실행 신원이 가진 권한(자동화가 자기 신원으로 한 일).
   * hops: 그 수준을 준 길(사람은 lead 와 마지막 단계 간선, 자동화는 실행 신원과 권한 간선)
   */
  derivedAt(account: string, cap: 'read' | 'write' | 'admin', t: string): DerivedAnswer | undefined
  /** 사람마다 직접 권한이나 파생 접근이 닿는 모든 대상(게시 접근 표). 물을 때 센다. 조치 지점 확인처럼 일부 사람만 판정한 결과에는 쓰지 않는다 */
  access(): Iterable<JudgedAccess>
  /**
   * 게시 접근 표 v2(accessV2.ts): 같은 값을 보유 주체 줄, 소속 줄, 예외 줄로 낸다. 한꺼번에 만들지 않고 하나씩 낸다.
   * access() 의 줄 = 사람의 보유 주체 수준 최댓값 + 예외 줄. 조치 지점 확인처럼 일부 사람만 판정한 결과에는 쓰지 않는다
   */
  accessV2(): AccessV2Rows
  /** accessV2() 가 내는 값을 판정 상태와 떼어 낸 조각(내부용). 여러 성분을 합칠 때 쓴다 */
  accessV2Part?(shared?: Map<string, AccessException>): DetachedAccessV2
  /** 사람(대표 계정 키)의 계정. 같은 사람 묶음(4절) 전부, 키 순. 사람이 아니면 그 키 하나 */
  accountsOf(p: string): readonly string[]
  /** 계정(account)의 사람이 대상(at)에서 관리자 신뢰를 받는가(같은 SaaS, 관리하는 테넌트 안). 조치 지점은 그 간선의 권한을 줄이라고 하지 않는다(cuts.ts) */
  trusted: TrustCheck
  /**
   * Access Gap 벤을 다 만든 뒤 더 쓰지 않는 것을 놓는다: 제외 행 목록(excluded)과 대상별 보유 주체 역색인.
   * 놓은 뒤 holders 를 물으면 역색인을 다시 만들어 같은 값을 준다. excluded 는 비운 채로 남는다
   */
  releaseGapRows(): void
}

/** JudgeResult.derivedAt 의 답 */
export interface DerivedAnswer {
  sure: boolean
  hops: Hop[]
  /**
   * 그 수준을 준 판정 행의 연동 지점과 사람(대표 키). 판정 행(JudgedThreat)의 point, person 과 같다.
   * 자동화는 person 없이 point 가 자기 키(추적성 상실의 identity). 사건 기록이 위협 「발생」을 정할 때 쓴다(scripts/loader/engine.ts occurredOf)
   */
  point: string
  person?: string
}

const cmpStr = (a: string | undefined, b: string | undefined): number => { const x = a ?? '', y = b ?? ''; return x < y ? -1 : x > y ? 1 : 0 }
/** 간선의 정해진 순서. 종류, 출발, 도착, 옮기는 자동화, 수준, 필요 수준, 실행 방식이 같으면 간선 전체 */
const edgeCmp = (a: JudgeEdge, b: JudgeEdge): number =>
  cmpStr(a.kind, b.kind) || cmpStr(a.from, b.from) || cmpStr(a.to, b.to) || cmpStr(a.via, b.via) || cmpStr(a.level, b.level) ||
  cmpStr(a.need, b.need) || cmpStr(a.mode, b.mode) || (a === b ? 0 : cmpStr(JSON.stringify(a), JSON.stringify(b)))

/** 게시 접근 표 v2 를 판정 상태와 떼어 낸 조각: 보유 주체 표(all, sure), 소속 줄, 예외 줄, 계정 묶음 */
export interface DetachedAccessV2 {
  holders: Array<{ key: string; all: AccMap; sure: AccMap }>
  members: MemberRow[]
  exceptions: ExceptionRow[]
  accounts: Record<string, string[]>
}

/** 나눠 쓰려고 기억하는 예외 칸 수 상한. 서로 다른 내용이 이보다 많으면 나머지는 따로 둔다 */
const SHARED_EXCEPTIONS = 100_000
/** 내용이 같은 예외 칸을 한 벌만 둔다(#228: 합성 데이터 Slack 70만 줄에 서로 다른 내용 1,348개). 나눠 쓰는 값이라 얼린다 */
function shareException(shared: Map<string, AccessException>, row: AccessException): AccessException {
  const key = JSON.stringify(row)
  const had = shared.get(key)
  if (had) return had
  if (shared.size < SHARED_EXCEPTIONS) shared.set(key, Object.freeze(row))
  return row
}

/**
 * 조각들로 접근 표 v2 줄을 낸다. 모듈 수준 함수라 판정 함수(judge, judgeComponent)의 변수를 붙잡지 않는다.
 * 클로저는 같은 함수의 문맥을 같이 쥐므로, 판정 안에서 만든 생성기를 내보내면 판정 상태 전부가 살아 있게 된다
 */
function detachedAccessV2(parts: DetachedAccessV2[]): AccessV2Rows {
  return {
    holders: function* (): Generator<HolderRow> {
      for (const part of parts) {
        for (const { key, all, sure } of part.holders) {
          for (const t of all.keys()) {
            const ds = get(sure, t)
            const d = mx(get(all, t), ds)
            if (d[0] || d[1]) yield { holder: key, target: t, direct: pairOf(d), directSure: pairOf(ds) }
          }
          for (const [t, ds] of sure) {
            if (all.has(t) || (!ds[0] && !ds[1])) continue
            yield { holder: key, target: t, direct: pairOf(ds), directSure: pairOf(ds) }
          }
        }
      }
    },
    members: function* () { for (const part of parts) yield* part.members },
    exceptions: function* () { for (const part of parts) yield* part.exceptions },
    accounts: () => Object.fromEntries(parts.flatMap(part => Object.entries(part.accounts)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))),
  }
}

/**
 * 간선을 정해진 순서로 둔다. 이미 그 순서면 그대로 돌려준다.
 * 유형, 확실성, 이유, hops 는 계산 차례와 상관없게 고르지만, 경로 앞부분(lead)은 조건을 처음 세운 단계를 따라 계산 차례를 탄다.
 * 판정이 간선과 노드를 이 순서로 보면 같은 그래프는 입력 순서와 상관없이 같은 경로를 낸다(#443 5단계)
 */
export function sortEdges(edges: JudgeEdge[]): JudgeEdge[] {
  for (let i = 1; i < edges.length; i++) if (edgeCmp(edges[i - 1], edges[i]) > 0) return [...edges].sort(edgeCmp)
  return edges
}

export function judge(g: JudgeGraph, opts: JudgeOptions = {}): JudgeResult {
  // 입력 순서와 상관없게 노드는 키 순, 간선은 sortEdges 순으로 본다
  const keys = opts.keepOrder ? Object.keys(g.nodes) : Object.keys(g.nodes).sort()
  const edges = opts.keepOrder ? g.edges : sortEdges(g.edges)
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    let c = x
    while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n }
    return r
  }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }
  for (const k of keys) parent.set(k, k)
  const link = (a: string, b: string) => { if (parent.has(a) && parent.has(b)) union(a, b) }
  for (const e of edges) {
    link(e.from, e.to)
    if (e.via) link(e.from, e.via)
    for (const p of e.gate ?? []) link(e.from, p)
  }
  for (const k of keys) {
    const n = g.nodes[k]
    for (const q of others(n.same)) link(k, q)
    for (const q of others(n.weak)) link(k, q)
  }
  const parts = new Map<string, JudgeGraph>()
  for (const k of keys) {
    const r = find(k)
    if (!parts.has(r)) parts.set(r, { nodes: {}, edges: [], ...(g.direct ? { direct: g.direct } : {}), ...(g.logged ? { logged: g.logged } : {}) })
    parts.get(r)!.nodes[k] = g.nodes[k]
  }
  for (const e of edges) if (parent.has(e.from)) parts.get(find(e.from))!.edges.push(e)
  const threats: JudgedThreat[] = []
  const trace: JudgedTrace[] = []
  const callers = new Map<string, Set<string>>()
  const excluded: JudgedThreat[] = []
  /** 대상이 든 묶음의 판정. Access Gap 원천을 물을 때 그 묶음에 묻는다 */
  const compOf = new Map<string, JudgeResult>()
  /** 관리자 신뢰 확인에 쓰는 값만 묶음마다 모은다. 확인 함수가 묶음 판정 전체를 붙잡지 않게 한다 */
  const trustAll = new Map<string, readonly ReadonlySet<string>[]>()
  const comps: JudgeResult[] = []
  /** 사람이 없는 묶음. 판정할 위협은 없지만 자동화의 파생 접근은 묻는다(사건 기록 대조). 물을 때 색인을 한 번 만든다 */
  const autoOnly = new Map<string, JudgeGraph>()
  const autoIx = new Map<JudgeGraph, Index>()
  for (const part of parts.values()) {
    if (!Object.values(part.nodes).some(n => n.kind === 'person')) {
      for (const k of Object.keys(part.nodes)) if (part.nodes[k].kind === 'auto') autoOnly.set(k, part)
      continue
    }
    const r = judgeComponent(part, opts)
    comps.push(r)
    // 결과가 수십만 건이면 push(...) 가 인자 수 한도를 넘는다(#405)
    for (const t of r.threats) threats.push(t)
    for (const t of r.trace) trace.push(t)
    for (const [a, qs] of r.callers) callers.set(a, qs)
    for (const t of r.excluded) excluded.push(t)
    // 합친 목록이 원소를 쥐므로 묶음 쪽 목록은 비운다(아래에서 묶음 결과의 이 목록을 읽지 않는다)
    r.threats = []
    r.trace = []
    r.excluded = []
    for (const k of Object.keys(part.nodes)) compOf.set(k, r)
    for (const [k, v] of trustBy.get(r.trusted) ?? []) trustAll.set(k, v)
  }
  // 파생 계산 차례와 상관없게 사람, 대상, 유형, 확실성 순으로 둔다(게시 위협 순서가 이 순서를 따른다)
  const key = (t: JudgedThreat) => `${t.person}\u0001${t.target}\u0001${t.types.join('+')}\u0001${t.certainty}`
  const order = (xs: JudgedThreat[]) => xs.map(t => [key(t), t] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(x => x[1])
  const orderedThreats = order(threats)
  const orderedExcluded = order(excluded)
  return {
    threats: orderedThreats, trace, callers, excluded: orderedExcluded,
    holders: t => compOf.get(t)?.holders(t), holderAccounts: (p, t) => compOf.get(t)?.holderAccounts(p, t) ?? [], reach: (t, point) => compOf.get(t)?.reach(t, point),
    derivedAt: (account, cap, t) => {
      const r = compOf.get(account)
      if (r) return r.derivedAt(account, cap, t)
      const part = autoOnly.get(account)
      if (!part) return undefined
      let ix = autoIx.get(part)
      if (!ix) autoIx.set(part, (ix = new Index(part)))
      return autoDerivedAt(ix, account, cap, t)
    },
    access: function* () {
      for (const r of comps) yield* r.access()
    },
    accessV2: () => {
      const shared = new Map<string, AccessException>()
      return detachedAccessV2(comps.map(r => r.accessV2Part!(shared)))
    },
    accountsOf: p => compOf.get(p)?.accountsOf(p) ?? [p],
    trusted: trustCheckOf(trustAll),
    releaseGapRows: () => {
      orderedExcluded.length = 0
      for (const r of comps) r.releaseGapRows()
    },
  }
}

/** 관리자 신뢰 확인. 계정마다 그 사람이 관리하는 테넌트 범위(대상 집합)만 쥔다 */
const trustCheckOf = (by: ReadonlyMap<string, readonly ReadonlySet<string>[]>): TrustCheck => (a, at) => !!by.get(a)?.some(s => s.has(at))
/** 판정 결과의 확인 함수 → 그 함수가 쥔 계정별 범위. 바깥 판정이 묶음 결과를 쥐지 않고 값만 모은다 */
const trustBy = new WeakMap<TrustCheck, ReadonlyMap<string, readonly ReadonlySet<string>[]>>()

function judgeComponent(g: JudgeGraph, opts: JudgeOptions): JudgeResult {
  const ix = new Index(g, opts.directFrom)
  const node = (k: string): JudgeNode | undefined => g.nodes[k]
  const accounts = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'person').sort()

  // 같은 사람(4절): 단단한 연결로 이어진 계정 묶음을 한 사람으로 판정한다. 연결은 대칭, 이행으로 본다.
  // 대표는 허브 계정(Link 를 시작한 IdP, 메일 디렉터리 계정) 가운데 가장 작은 키, 허브가 없으면 가장 작은 키다.
  // 키 순서만 보면 새 SaaS 가 붙을 때 그 계정 키가 앞서면 대표가 바뀌어, 다른 SaaS 의 접근 표와 위협의 사람 키까지 바뀐다
  const up = new Map(accounts.map(k => [k, k]))
  const root = (x: string): string => { let r = x; while (up.get(r) !== r) r = up.get(r)!; return r }
  const before = (a: string, b: string): boolean => {
    const ha = node(a)!.hub === true, hb = node(b)!.hub === true
    return ha !== hb ? ha : a < b
  }
  for (const k of accounts) for (const q of others(node(k)!.same)) {
    if (!up.has(q)) continue
    const a = root(k), b = root(q)
    if (a !== b) { const [win, lose] = before(a, b) ? [a, b] : [b, a]; up.set(lose, win) }
  }
  const rep = new Map(accounts.map(k => [k, root(k)]))
  const members = new Map<string, string[]>()
  for (const k of accounts) push(members, rep.get(k)!, k)
  const P = [...members.keys()]
  const accountsOf = (p: string) => members.get(p) ?? [p]
  const isMember = (p: string, k: string) => rep.get(k) === p
  /** 접근의 출발점이 되는 계정. 꺼진 계정으로는 로그인할 수 없어 그 계정이 받은 권한, 소속을 사람의 접근으로 보지 않는다 */
  const live = new Map(P.map(p => [p, accountsOf(p).some(k => node(k)?.inactive) ? accountsOf(p).filter(k => !node(k)?.inactive) : accountsOf(p)]))
  const liveOf = (p: string) => live.get(p) ?? [p]
  /** 약하게 이어진 다른 사람(대표 키) */
  const weakOf = new Map(P.map(p => [p, [...new Set(accountsOf(p).flatMap(k => others(node(k)!.weak))
    .filter(q => rep.has(q)).map(q => rep.get(q)!))].filter(q => q !== p).sort()]))

  const autos = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'auto')
  const borrowing = g.edges.some(e => e.kind === '실행 신원' && e.mode === 'caller')
  const only = opts.persons
  /** 파생 접근과 분류를 계산할 사람. 접속자 권한 차용이 있으면 다른 호출자도 필요해 전원. 호출자를 받았으면 그 사람들만 */
  const PJ = only && (!borrowing || opts.callers) ? P.filter(p => accountsOf(p).some(k => only.has(k))) : P

  // 직접 권한(directAccess.ts): 같은 사람의 모든 계정이 소속, 권한, 범위로 닿는 곳. 확정 근거만 넣는다.
  // 수준 모르는 권한, 불확실 간선, 상한을 확인 못 한 권한은 「모름」이라 넣지 않고, 거기 닿는 판정은 아래에서 미확정(8절 「모름」).
  // 누구나 공유는 모든 사람의 직접 권한이다(공개 문서). 조직 밖 수신자 판정은 누구나 노드가 따로 낸다(Dself)
  // 사람 키는 대표 계정 키라 계정 하나짜리 신원 키와 겹칠 수 있다. 사람은 따로 담는다
  // 전체 판정은 사람 순서대로 미리 센다. 조치 지점 확인(threatsOnly)은 다시 판정마다 판정할 몇 사람만 보므로 물을 때 센다
  const table = <V>(make: (p: string) => V): PersonTable<V> => (opts.threatsOnly ? lazyTable(P, make) : new Map(P.map(p => [p, make(p)])))
  const DP = table<Direct>(p => ix.direct(`person~${p}`, liveOf(p)))
  const everyone = EVERYONE in g.nodes ? (DP.get(EVERYONE) ?? ix.direct(EVERYONE)) : undefined
  // 누구나 공유는 사람 하나라 표를 그대로 둔다(모든 사람의 기준선에 덮어 본다)
  const DE: AccMap = everyone?.build() ?? new Map()
  const Dself = table<AccMap>(p => DP.get(p)!.sure)
  // 대상 → 보유 주체 → 사람 역색인. 대상마다 사람 전원의 직접 권한 표를 훑지 않는다
  const holderIndex = new HolderIndex(P, p => DP.get(p)!)
  const rankOf = new Map(P.map((p, i) => [p, i] as const))
  const deRead = new Map([...DE].filter(([, l]) => l[0]).map(([t, l]) => [t, l[0]] as const))
  const D = table<AccMap>(p => {
    const own = Dself.get(p)!
    if (!DE.size || p === EVERYONE) return own
    // 누구나 공유는 읽기만 합친다(공개 문서). 누구나 게시(폼 제출)를 쓰기로 합치면 파생으로 얻은 진짜 편집이 새 쓰기로 안 잡힌다
    // 표를 복사하지 않고 덮어 본다(읽기 전용, 아래에서 D 를 고치는 곳 없음)
    return deRead.size ? new OverlayMap(own, deRead) : own
  })
  /**
   * 관리자 신뢰(2026-11-16 결정, 2026-12-07 같은 SaaS 로 되돌림): 테넌트에서 설정 관리까지 받은 조직 안 관리자가 그 SaaS 안에서 얻는 파생 접근은 위협이 아니다.
   * 관리자는 원래 못 보는 데이터를 보거나 못 가는 길을 쓰는 나쁜 짓을 하지 않는다고 본다. 다른 SaaS 대상은 그대로 본다(GCP 관리자가 GitHub 저장소에 닿는 길). 추적성 상실은 그대로.
   * 관리자: 테넌트 권한 간선이 설정 객체까지 관리로 내려가고(테넌트 범위 문턱) 그 권한이 확정. 채널, 저장소 같은 그릇 관리자는 일반 사용자
   */
  const trustMemo = new Map<string, string[]>()
  const adminTenants = (p: string): string[] => {
    let ts = trustMemo.get(p)
    if (ts) return ts
    ts = []
    for (const gv of DP.get(p)!.grants()) {
      if (node(gv.to)?.kind !== 'tenant' || grantUnsure(gv) || (gv.reach?.config ?? Infinity) < LEVEL_RANK.admin) continue
      const r = spreadRoot(ix.src, gv)
      if (r && !r.reasons.length && r.bits & ADMIN_BIT) ts.push(gv.to)
    }
    trustMemo.set(p, (ts = [...new Set(ts)]))
    return ts
  }
  const tenantMembers = new Map<string, Set<string>>()
  const membersOf = (a: string) => tenantMembers.get(a) ?? tenantMembers.set(a, new Set(ix.inOf('소속', a).map(e => e.from))).get(a)!
  /** 테넌트 아래 같은 SaaS 객체. 하위 테넌트로는 내려가지 않는다(직접 권한과 같은 경계) */
  const ownDesc = new Map<string, Set<string>>()
  const tenantDesc = (a: string): Set<string> => {
    let d = ownDesc.get(a)
    if (d) return d
    d = new Set([a])
    const st = [a]
    while (st.length) for (const c of ix.scopeChildren.get(st.pop()!) ?? []) {
      if (d.has(c) || node(c)?.kind === 'tenant' || node(c)?.provider !== node(a)?.provider) continue
      d.add(c); st.push(c)
    }
    ownDesc.set(a, d)
    return d
  }
  /** 조직 안 관리자가 자기가 관리하는 테넌트 안 대상(같은 SaaS)에서만. 조직 밖 사람(퇴사 뒤 남은 계정 포함)의 판정은 관리자여도 그대로 */
  const trusted = (p: string, t: string): boolean => p !== EVERYONE && boundary(p) === 'in' &&
    adminTenants(p).some(a => node(a)?.provider === node(t)?.provider && (tenantDesc(a).has(t) || membersOf(a).has(t)))

  /** 직접 수준을 모르는 대상인가 */
  const unknownD = (p: string, t: string) => !!DP.get(p)?.unknownAt(t) || !!everyone?.unknownAt(t)

  // 파생 접근(derived.ts): 사람마다 파생 수준, 판정 이유와 연동 지점, 호출자
  const { tables, cellOf, dvAt, column, inv, callVia, idgrant, lead: leadOf, chain: chainOf, stepHops } = derivedAccess({ g, ix, PJ, autos, accountsOf: liveOf, isMember, Dself, callers: opts.callers, solo: opts.soloPersons })

  const accountBoundary = (k: string): Boundary => {
    const nd = node(k)!
    let org = nd.org ?? 'in'
    if (nd.guest) org = 'out'
    if ('domain_owned_tenant' in nd) org = nd.domain_owned_tenant ? 'in' : 'out'
    return org
  }
  /**
   * 같은 사람 계정 중 하나라도 조직 안이면 조직 안 사람. 아니면 모름이 하나라도 있으면 모름.
   * 퇴사 표시 계정이 하나라도 있으면 조직 밖. 이미 꺼진 다른 계정이 조직 안으로 남아 있어도 퇴사자를 조직 안 관리자로 신뢰하지 않는다(2026-12-03 결정)
   */
  const boundary = (p: string): Boundary => {
    if (accountsOf(p).some(k => node(k)?.left)) return 'out'
    const bs = accountsOf(p).map(accountBoundary)
    return bs.includes('in') ? 'in' : bs.includes('unknown') ? 'unknown' : 'out'
  }

  /** 승인 범위(승인 목록에 있는 조직 밖 사람의 기준선). 승인은 읽기만 가린다(사례 N20, 2026-11-18 결정) */
  const APPROVED_SCOPE: Acc = acc(1, 0)
  const allowedOf = (p: string): Acc => (accountsOf(p).some(k => node(k)!.approved !== undefined) ? APPROVED_SCOPE : Z)
  /**
   * 조직 밖 사람의 직접 공유(누구나 공유를 뺀 확정 직접 권한). 읽기 없는 게시도 넣는다(쓰기 차원의 유형만).
   * 누구나 노드의 읽기 없는 게시(공개 폼 응답)는 넣지 않는다(2026-11-18 결정)
   */
  const shareOf = (p: string, t: string): Acc => { const s = get(Dself.get(p), t); return p === EVERYONE && s[0] < 1 ? Z : s }
  const lower = mn
  /**
   * Access Gap 대상 분류. 본인 객체(같은 사람 계정에 딸린 객체, 1절), 조직 밖 객체, 분류 없는 노드는 대상이 아니다.
   * 계정과 그룹, 신원은 제어 객체(규칙 3). 다른 사람 계정도 제어 객체지만 읽기는 프로필 내용(profile). 같은 사람 계정은 뺀다.
   * 약하게 이어진 사람 계정은 조직 안 사람만 뺀다. 조직 밖 계정은 직원 계정과 이어져도 같은 사람으로 보지 않아 그 직원 프로필을 읽으면 비인가 접근(2026-11-18 결정)
   */
  const gapClass = (p: string, t: string, own: (k: string) => boolean): { cls: 'content' | 'control'; profile: boolean } | undefined => {
    const tn = node(t)
    if (!tn || tn.org === 'out' || (tn.owner && own(tn.owner))) return undefined
    const profile = tn.kind === 'person' && !own(t) && (boundary(p) !== 'in' || !weakOf.get(p)!.includes(rep.get(t) ?? t))
    const cls = tn.kind === 'res' ? tn.cls : tn.kind === 'group' || tn.kind === 'identity' || profile ? 'control' : undefined
    return cls ? { cls, profile } : undefined
  }
  /**
   * Access Gap 한 줄(8절 「Access Gap」, 2026-11-18 결정). 유형은 이 줄만 읽고 가른다(typesOf).
   * base 기준선: 조직 안은 직접 권한 D(누구나 공유 읽기 포함). 조직 밖은 승인 목록 밖이면 없음(사내에 공유할 수 있는 권한이 밖에 공유해도 된다는 뜻은 아님),
   *   승인 목록 안이면 승인 범위(읽기). 조직 경계 모름은 조직 밖으로 본다
   * have, haveSure: 기준선과 비교할 가진 접근(전체 표, 확정 표). 조직 안은 파생 접근. 조직 밖은 직접 공유와 파생 접근 중 높은 것
   * share: 조직 밖 사람의 직접 공유 수준(조직 안은 없음). held: 벤에 보이는 직접 수준(조직 밖은 직접 공유 가운데 기준선 안)
   * open: 공개 의도 등록. hides: 제어 객체 아래 기준선으로 못 읽는 내용 객체가 있는가(관리를 얻으면 자기를 구성원으로 넣어 읽음). 물을 때 센다
   */
  type Gap = { t: string; cls: 'content' | 'control'; profile: boolean; open: boolean; base: Acc; held: Acc; share: Acc; have: Acc; haveSure: Acc; hides: () => boolean }
  /**
   * 사람 하나의 Access Gap 줄. Dp: 조직 안 사람의 기준선(같은 사람 후보를 합쳐 재검사할 때는 합친 표).
   * also: 같은 사람이라고 가정해 보는 다른 사람(대표 키). 그 사람 계정과 거기 딸린 객체도 본인 것으로 본다. only: 이 대상만 본다
   */
  const gapsOf = (p: string, Dp: AccMap, also: ReadonlySet<string> = new Set(), only?: ReadonlySet<string>): Gap[] => {
    const inside = boundary(p) === 'in'
    // 그 사람의 표 전체를 한 번 합쳐 쓴다(파생 표 묶음 참조)
    const { dv, dvs } = tables(p)!
    const own = (k: string) => isMember(p, k) || also.has(rep.get(k) ?? k)
    const allowed = inside ? Z : allowedOf(p)
    const out: Gap[] = []
    const scan = (t: string) => {
      if (only && !only.has(t)) return
      const c = gapClass(p, t, own)
      if (!c) return
      const v = get(dv, t)
      const vs = get(dvs, t)
      const open = !!node(t)!.public_by_design
      // 조직 밖 사람의 기준선은 승인 범위라 승인 목록 안이면 아래 내용도 기준선으로 읽는다
      const hides = () => allowed[0] < 1 && [...ix.descCached(t)].some(x => x !== t && node(x)?.cls === 'content' && !node(x)?.public_by_design && get(Dp, x)[0] < 1)
      if (inside) {
        const d = get(Dp, t)
        out.push({ t, ...c, open, base: d, held: d, share: Z, have: v, haveSure: vs, hides })
        return
      }
      const share = shareOf(p, t)
      out.push({ t, ...c, open, base: allowed, held: lower(share, allowed), share, have: mx(share, v), haveSure: mx(share, vs), hides })
    }
    for (const t of dv.keys()) scan(t)
    // 조직 밖 사람은 직접 공유로만 닿는 대상도 본다. 누구나 공유는 누구나 노드가 낸다(Dself 에 없음)
    if (!inside) for (const t of Dself.get(p)!.keys()) if (!dv.has(t)) scan(t)
    return out
  }
  /**
   * 유형 규칙(5절 규칙 4, 5, aegi-knowledge threat_types.yaml, 2026-11-19 결정). Access Gap 한 줄의 기준선과 가진 접근 수준 v 만 읽는다.
   * r, w: 읽기 경로, 쓰기 이상 경로의 유형. hid: 제어 객체 관리를 새로 얻고 그 아래 기준선으로 못 읽던 내용이 있다(관리를 얻으면 자기를 구성원으로 넣어 읽음).
   * 기준선에 읽기, 쓰기, 관리가 모두 없으면 비인가 접근, 있으면 권한 상승(게시 전용만 있던 사람이 읽기를 얻어도, 승인 목록의 조직 밖 사람이 승인 범위를 넘어도). 조직 안과 밖이 같다.
   * 내용 객체와 다른 사람 프로필은 새 읽기부터 센다(조직 밖 사람이 공개 의도 등록을 읽는 것은 뺌). 새 쓰기, 새 관리는 대상과 상관없이 센다.
   * hid 면 쓰기 이상 경로에 비인가 접근도 붙인다. 조직 밖 목적지에 닿는 데이터 흐름으로 얻은 읽기의 데이터 반출은 classify 가 가른다(outFlow)
   * 조직 밖으로 확인된 사람(org 'out', 퇴사 계정과 누구나 포함)의 비인가 접근에는 읽기, 쓰기, 관리 모두 데이터 반출을 같이 붙인다. 조직 안 객체를 조직 밖 사람이 다루게 되어 데이터가 경계를 넘는다.
   * 조직 경계 모름, 권한 상승에는 붙이지 않는다(2026-12-07 결정, aegi-knowledge threat_types.yaml data_exfiltration).
   * withExfil: 승인 제외 줄은 승인 범위 안의 읽기라 false(옛 유형 그대로)
   */
  const typesOf = (org: Boundary, g: Gap, v: Acc, withExfil = true): { r: string[]; w: string[]; hid: boolean } => {
    const inside = org === 'in'
    const d = g.base
    const newR = d[0] < 1 && v[0] >= 1
    const newW = d[1] < 2 && v[1] >= 2
    const newA = d[1] < 3 && v[1] >= 3
    const kind = d[0] < 1 && d[1] < 2 ? UNAUTH : ESCALATE
    const ty = withExfil && org === 'out' && kind === UNAUTH ? [kind, EXFIL] : [kind]
    const hid = g.cls === 'control' && newA && g.hides()
    const r = (g.cls === 'content' || g.profile) && (inside || !g.open) && newR ? ty : []
    const w = newW || newA ? [...new Set([...ty, ...(hid ? [UNAUTH] : [])])] : []
    return { r, w, hid }
  }
  /**
   * 그 읽기가 조직 밖 목적지에 닿는 데이터 흐름으로 왔는가. 읽기를 준 마지막 단계가 데이터 흐름이고, 그 단계부터 끊기지 않고 이어지는
   * 데이터 흐름 단계(자동화를 거쳐 여러 번 흐르는 것) 가운데 사본 쪽이 조직 밖인 것이 있다. 앞에 다른 단계(자격증명 꺼내 쓰기 등)를 거친
   * 흐름은 그 데이터의 흐름이 아니라 보지 않는다. f: 그 읽기의 판정 이유, sure: 확정 표
   */
  const outFlow = (p: string, f: Set<string> | undefined, sure: boolean): boolean => {
    const st = stepOf(f)
    return st?.kind === '데이터 흐름' && flowRun(chainOf(p, st, sure).steps).some(outStep)
  }
  /** 사슬 첫 단계(판정 단계)부터 끊기지 않고 이어지는 데이터 흐름 단계 */
  const flowRun = (steps: readonly Step[]): Step[] => {
    const run: Step[] = []
    for (const s of steps) { if (s.kind !== '데이터 흐름') break; run.push(s) }
    return run
  }
  /** 사본 쪽이 조직 밖인 데이터 흐름 단계 */
  const outStep = (s: Step) => s.kind === '데이터 흐름' && node(s.at)?.org === 'out'
  /** 데이터 반출 판정 줄의 그 반출이 조직 밖 목적지로 가는 데이터 흐름에서 왔는가(읽기와 쓰기가 다른 단계에서 와 합친 줄은 두 단계를 다 본다) */
  const flowOutOf = (th: ThreatRow): Pick<JudgedThreat, 'flowOut'> =>
    baseTypes([th.label]).includes(EXFIL) && (th.orig ?? [th.st, th.so]).some(st => st?.kind === '데이터 흐름' && flowRun(chainOf(th.p, st, th.sure).steps).some(outStep)) ? { flowOut: true } : {}
  /**
   * 데이터 반출 판정 줄의 조직 밖으로 가는 흐름에 전송 기록이 있는가. 같은 두 끝의 데이터 흐름 간선 가운데 하나라도 기록이 있으면.
   * 흐름 자체가 추정인 간선(불확실, 입력 추정 등)은 사건 기록이 있어도 전송 기록으로 세지 않는다(2026-11-19 결정)
   */
  const sentOf = (th: ThreatRow): Pick<JudgedThreat, 'sent'> => {
    if (!baseTypes([th.label]).includes(EXFIL)) return {}
    // 읽기와 쓰기가 다른 단계에서 와 합친 줄은 두 단계를 다 본다
    const hit = (th.orig ?? [th.st, th.so]).some(st => !!st && flowRun(chainOf(th.p, st, th.sure).steps).some(s => outStep(s) && !!s.edge && ix.outOf('데이터 흐름', s.edge.from).some(e => e.to === s.edge!.to && e.observed && !e.uncertain?.length)))
    return hit ? { sent: true } : {}
  }

  /** dim: 그 판정이 읽기(r), 쓰기 이상(w), 둘 다(rw)의 경로에서 왔는지 */
  /** got: 이 판정을 준 가진 접근 수준(그 행의 차원만), base: Access Gap 기준선, dl: 벤에 보이는 직접 수준, sh: 그 행 차원의 직접 공유 수준(조직 밖) */
  /** ex: 승인으로 위협에서 뺀 행, st: 이 판정의 수준을 준 마지막 파생 단계(경로 복원), sure: 확정 표의 행 */
  /** so: 읽기와 쓰기가 다른 단계에서 와 합친 rw 행에서 경로(st)로 고르지 않은 다른 단계. 들어오는 길은 두 단계를 다 싣는다 */
  /** parts: rw 행을 이룬 읽기 행과 쓰기 행. 같은 사람 후보로 한 차원만 사라지면(demote) 그 차원의 행으로 나눈다 */
  type Row = { t: string; ty: string[]; f: Set<string>; dim: 'r' | 'w' | 'rw'; got: Acc; base: Acc; dl: Acc; sh: Acc; ex?: '승인됨'; st?: Step; so?: Step; sure: boolean; parts?: [Row, Row] }
  /** 쓰기 이상 차원을 가진 행(rw 행은 그 쓰기 행도). 사유 「관리」, 「아래 내용 읽기」를 단다 */
  const writeRows = (rows: Row[]): Row[] => rows.flatMap(r => (r.dim === 'w' ? [r] : r.dim === 'rw' ? [r, r.parts![1]] : []))
  const pointOf = (f: Set<string> | undefined) => [...(f ?? [])].find(x => x.startsWith('@'))
  /**
   * 읽기와 쓰기 판정이 같은 연동 지점, 같은 확실성이면 한 건, 아니면 두 건. der: 그 표의 파생 접근 수준.
   * 직접 공유가 그 차원의 가장 높은 수준을 주면 대상 자신이 연동 지점(직접 공유). 아니면 파생 경로의 이유와 연동 지점.
   * 읽기 행은 읽기 수준만, 쓰기 행은 쓰기 차원만 싣는다. 두 차원이 다른 연동 지점에서 오면 각 벤은 자기 지점의 수준만 본다
   */
  /** 차원마다 가장 높은 수준을 준 경로(직접 공유면 대상 자신이 연동 지점). 읽기 없는 직접 공유 쓰기는 게시 전용. der: 그 표의 파생 접근 수준 */
  const srcOf = (g: Gap, fl: FlagMaps, der: Acc) => {
    const sR = g.share[0] >= 1 && g.share[0] >= der[0]
    const sW = g.share[1] >= 2 && g.share[1] >= der[1]
    const shared = (post = false) => new Set(['직접 공유', ...(post ? [POST_ONLY] : []), `@${g.t}`])
    const fR = sR ? shared() : fl.r.get(g.t) ?? new Set<string>()
    const fW = sW ? shared(g.share[0] < 1) : fl.w.get(g.t) ?? new Set<string>()
    return { sR, sW, fR, fW }
  }
  const rowsOf = (g: Gap, tyR: string[], tyW: string[], fl: FlagMaps, der: Acc, sure: boolean): Row[] => {
    const { t } = g
    const got = mx(g.share, der)
    const { sR, sW, fR, fW } = srcOf(g, fl, der)
    const sh = acc(sR ? g.share[0] : 0, sW ? g.share[1] : 0)
    const at = { base: g.base, dl: g.held, sure }
    const rRow: Row = { t, ty: tyR, f: new Set(fR), dim: 'r', got: [got[0], 0], sh: [sh[0], 0], ...at, st: stepOf(fR) }
    const wRow: Row = { t, ty: tyW, f: new Set(fW), dim: 'w', got: [0, got[1]], sh: [0, sh[1]], ...at, st: stepOf(fW) }
    if (tyR.length && tyW.length && pointOf(fR) === pointOf(fW) && unsure(fR) === unsure(fW)) {
      const st = firstStep(rRow.st, wRow.st)
      return [{ t, ty: [...new Set([...tyR, ...tyW])], f: new Set([...fR, ...fW]), dim: 'rw', got, sh, ...at, st, so: st === wRow.st ? rRow.st : wRow.st, parts: [rRow, wRow] }]
    }
    return [...(tyR.length ? [rRow] : []), ...(tyW.length ? [wRow] : [])]
  }
  /**
   * Access Gap 줄(gapsOf)을 유형 규칙(typesOf)으로 가른다. 판정 행은 Access Gap 값(기준선, 가진 접근, 직접 공유)을 그대로 싣는다.
   * also, only: gapsOf 와 같다
   */
  const classify = (p: string, Dp: AccMap, also?: ReadonlySet<string>, only?: ReadonlySet<string>): Row[] => {
    const res: Row[] = []
    const org = boundary(p)
    const inside = org === 'in'
    const approved = !inside && allowedOf(p) === APPROVED_SCOPE
    const { dv, dvs, fl, fls } = tables(p)!
    for (const g of gapsOf(p, Dp, also, only)) {
      const v = get(dv, g.t)
      const vs = get(dvs, g.t)
      // 확정 표로 서는 유형은 확정 경로의 이유로 내고, 전체 표에서만 서는 유형은 모름 경로의 이유로 낸다(미확정)
      const s = typesOf(org, g, g.haveSure)
      const a = eq(g.haveSure, g.have) ? s : typesOf(org, g, g.have)
      // 조직 밖 목적지에 닿는 데이터 흐름으로 얻은 읽기는 데이터 반출. 받는 사람에게 그 읽기의 비인가 접근, 권한 상승을 붙이지 않는다.
      // 공개 의도로 등록한 내용은 밖으로 흘러도 누가 읽든 데이터 반출이 아니다(2026-11-19 결정)
      const sR = s.r.length && !g.open && outFlow(p, srcOf(g, fls, vs).fR, true) ? [EXFIL] : s.r
      const aR = a.r.length && !g.open && outFlow(p, srcOf(g, fl, v).fR, false) ? [EXFIL] : a.r
      const sure = rowsOf(g, sR, s.w, fls, vs, true)
      // 미확정 경로에서만 서는 유형. 「아래 내용 읽기」는 확정 쓰기 판정과 이름이 같아도(비인가 접근) 미확정 경로에서만 서면 따로 낸다
      const more = rowsOf(g, aR.filter(x => !sR.includes(x)), a.w.filter(x => !s.w.includes(x) || (x === UNAUTH && a.hid && !s.hid)), fl, v, false)
      // 관리 수준을 새로 얻은 쓰기 판정은 사유 「관리」(판정 수준 관리). 확정 판정은 확정 수준으로 가른다
      const admin = (rows: Row[], lv: Acc) => { if (lv[1] >= 3 && g.base[1] < 3) for (const r of writeRows(rows)) r.f.add(ADMIN) }
      admin(sure, g.haveSure)
      admin(more, g.have)
      // 제어 객체 관리로 그 아래 못 읽던 내용을 읽게 된 비인가 접근은 사유 「아래 내용 읽기」
      const hidden = (rows: Row[], on: boolean) => { if (on) for (const r of writeRows(rows)) if (r.ty.includes(UNAUTH)) r.f.add(HIDDEN) }
      hidden(sure, s.hid)
      hidden(more, a.hid)
      for (const r of sure) res.push(r)
      for (const r of more) res.push(r)
      // 승인 범위 안의 읽기는 위협이 아니다. 기준선이 없을 때 서는 읽기 유형을 승인됨으로 Access Gap 벤에 남긴다
      // 조직 밖 목적지에 닿는 데이터 흐름으로 얻은 읽기는 위협 판정과 같이 데이터 반출로 남긴다
      if (approved) {
        const g0 = { ...g, base: Z }
        const eS0 = typesOf(org, g0, g.haveSure, false).r
        const eS = eS0.length && !g.open && outFlow(p, srcOf(g0, fls, vs).fR, true) ? [EXFIL] : eS0
        const eA0 = typesOf(org, g0, g.have, false).r
        const eA = eA0.length && !g.open && outFlow(p, srcOf(g0, fl, v).fR, false) ? [EXFIL] : eA0
        const ex = eS.length ? rowsOf(g0, eS, [], fls, vs, true) : rowsOf(g0, eA, [], fl, v, false)
        for (const r of ex) res.push({ ...r, ex: '승인됨' })
      }
    }
    // 받는 쪽 조직 경계를 모르면 유형 전체를 미확정으로 두고 사유를 남긴다
    return org === 'unknown' ? res.map(r => ({ ...r, ty: [`미확정:${labelOf(r.ty)}`], f: new Set([...r.f, '조직 경계 모름']) })) : res
  }

  /**
   * 같은 사람일 수도 있는 사람(also)의 직접 권한을 기준선에 합친 Access Gap 으로 다시 판정한다. 새 접근이 남는 차원(읽기, 쓰기 이상)은 그대로,
   * 사라지는 차원은 미확정(flag). 대상만이 아니라 차원마다 본다. 같은 대상에 쓰기가 남아도 이미 읽던 대상의 읽기는 사라진다.
   * 합친 기준선에서 유형만 바뀌고(비인가 접근이 권한 상승으로) 새 접근이 남으면 그대로 둔다. 유형은 그 사람 기준선대로(2026-11-19 결정). 조직 안 사람만 부른다.
   * 「아래 내용 읽기」도 차원처럼 본다(h). 합친 기준선으로 아래 내용을 이미 읽으면 쓰기 줄은 그 사유 없이 확정, 아래 내용 읽기는 미확정 비인가 접근(2026-11-19 결정)
   */
  const demote = (p: string, rows: Row[], also: string[], flag: string): Row[] => {
    if (!also.length || !rows.length) return rows
    const Dm = new MaxView([D.get(p)!, ...also.map(q => D.get(q)!)])
    const kept = new Map<string, Set<'r' | 'w' | 'h'>>()
    for (const r of classify(p, Dm, new Set(also), new Set(rows.map(r => r.t)))) if (!r.ex) {
      let k = kept.get(r.t)
      if (!k) kept.set(r.t, (k = new Set()))
      for (const d of DIMS[r.dim]) k.add(d)
      if (r.f.has(HIDDEN)) k.add('h')
    }
    const unsureOf = (r: Row): Row => ({ ...r, ty: [`미확정:${labelOf(r.ty)}`], f: new Set([...r.f, flag]) })
    return rows.flatMap(r => {
      const lost = DIMS[r.dim].filter(d => !kept.get(r.t)?.has(d))
      if (!lost.length) return [r]
      if (r.ty.some(x => x.startsWith('미확정'))) return [{ ...r, f: new Set([...r.f, flag]) }]
      // 읽기와 쓰기가 합쳐진 줄에서 한 차원만 사라지면 남는 차원의 줄과 사라진 차원의 미확정 줄로 나눈다
      if (lost.length < DIMS[r.dim].length) {
        const [rRow, wRow] = r.parts!
        return lost[0] === 'r' ? [wRow, unsureOf(rRow)] : [rRow, unsureOf(wRow)]
      }
      return [unsureOf(r)]
    }).flatMap(r => {
      if (!r.f.has(HIDDEN) || kept.get(r.t)?.has('h') || r.ty.some(x => x.startsWith('미확정'))) return [r]
      // 아래 내용 읽기만 사라짐: 그 사유로 붙은 비인가 접근(기준선이 있던 사람)과 사유를 빼고, 아래 내용 읽기는 미확정으로 따로 낸다
      const own = r.base[0] < 1 && r.base[1] < 2 ? UNAUTH : ESCALATE
      const strip = (x: Row): Row => {
        const f = new Set(x.f)
        f.delete(HIDDEN)
        return { ...x, ty: own === UNAUTH ? x.ty : x.ty.filter(y => y !== UNAUTH), f }
      }
      const w = r.dim === 'rw' ? r.parts![1] : r
      const keptRow = { ...strip(r), ...(r.parts ? { parts: [r.parts[0], strip(r.parts[1])] as [Row, Row] } : {}) }
      return [keptRow, { ...w, ty: [`미확정:${UNAUTH}`], f: new Set([...w.f, flag]) }]
    })
  }
  /** 판정 줄의 수준. 읽기 경로면 읽기, 쓰기 경로면 관리, 게시 전용, 쓰기 순. 읽기와 쓰기가 합쳐진 줄의 게시 전용은 읽기로 본다 */
  const levelOf = (r: Row): ThreatLevel =>
    r.dim === 'r' ? 'read' : r.f.has(ADMIN) ? 'admin' : r.f.has(POST_ONLY) ? (r.dim === 'rw' ? 'read' : 'post') : 'write'
  /**
   * lv: 판정 수준. got, base, dl, sh: 그 판정을 낸 Access Gap 값(Row 와 같음, 벤이 쓴다).
   * dim: 읽기(r), 쓰기 이상(w), 둘 다(rw). 유형 이름이 차원을 담지 않아(읽기와 쓰기가 같은 비인가 접근) 판정 한 건을 가를 때 이름과 같이 본다
   */
  /** orig: 고리 정리(rooted)로 단계를 옮긴 행의 원래 단계(st, so) */
  type ThreatRow = { p: string; t: string; label: string; dim: Row['dim']; f: string[]; lv: ThreatLevel; got: Acc; base: Acc; dl: Acc; sh: Acc; st?: Step; so?: Step; sure: boolean; orig?: [Step | undefined, Step | undefined] }
  let threats: ThreatRow[] = []
  /** 관리자 신뢰, 승인, 업무로 설계된 호출, 담당으로 뺀 행 */
  const exRows: (ThreatRow & { ex: ExcludedReason })[] = []
  const labelOf = (ty: string[]) => [...ty].sort((a, b) => rank(a) - rank(b)).join('+')
  const rowOf = (p: string, r: Row): ThreatRow => ({ p, t: r.t, label: labelOf(r.ty), dim: r.dim, f: [...r.f].sort(), lv: levelOf(r), got: r.got, base: r.base, dl: r.dl, sh: r.sh, st: r.st, ...(r.so && r.so !== r.st ? { so: r.so } : {}), sure: r.sure })
  /**
   * 공개 접수 창구(2026-12-02 결정): 누구나가 응답만 넣는 자원(폼 제출, 읽기 없는 게시)으로 자동화를 부르는 것은 설계된 업무다.
   * 그 길로 얻은 접근은 위협이 아니다. 응답이 흘러간 곳을 권한 없는 사람이 보는 것은 그 사람의 판정으로 따로 잡힌다.
   * 누구나가 그 자원에 게시 말고 다른 권한(쓰기, 관리)도 가지면 응답만 넣는 창구가 아니라 그대로 본다
   */
  const publicIntake = (p: string, st: Step | undefined, sure: boolean): boolean => {
    if (p !== EVERYONE || !st) return false
    const [first, call] = leadOf(p, st, sure)
    if (first?.kind !== '권한' || first.from !== EVERYONE || call?.kind !== '호출' || call.from !== first.to) return false
    const grants = g.edges.filter(e => e.kind === '권한' && e.from === EVERYONE && e.to === first.to)
    return grants.length > 0 && grants.every(e => e.level === 'post')
  }
  /** 대상이 내용 객체(자격증명 아닌 res)인 행. 제어 객체(그룹, 계정, 설정)와 자격증명은 업무로 보지 않는다 */
  const contentTarget = (r: Row): boolean => {
    const tn = node(r.t)
    return tn?.kind === 'res' && tn.cls === 'content' && !tn.credential
  }
  /** 내용 객체이고 관리 수준이 아닌 행. 공개 접수는 관리 수준을 업무로 보지 않는다 */
  const contentRow = (r: Row): boolean => !r.f.has(ADMIN) && contentTarget(r)
  /**
   * 담당(2026-12-04 결정): 자동화를 고쳐 그 실행 신원 권한을 얻는 조직 안 사람이 자동화 주인과 같은 팀이면 주인 업무를 맡는 사람이다.
   * 주인은 실행 신원이 사람이면 그 사람, 아니면(Salesforce Flow 의 Named Credential 등) 자동화 주인 계정(owners)이 한 사람일 때 그 사람이다.
   * 같은 팀은 같은 GWS 조직 단위(상위, 하위 단위는 아님)나, 둘 다 믿을 수 있게 들어간 같은 GWS 그룹이다.
   * 조직 단위 배치는 관리자 작업이라 소속만으로 근거다(관리자 신뢰). 그룹은 관리자가 넣었거나(addedBy) 초대, 요청 승인으로만 들어오는 그룹(join invited)일 때만 믿는다.
   * 스스로 들어오는 그룹이나 들어온 길을 모르는 소속은 근거가 아니다(스스로 들어왔으면 고의일 수 있음). 테넌트 사람 계정 전부가 든 그룹은 팀이 아니다.
   * 내용 객체(자격증명 아님)는 관리 수준까지 뺀다(주인 파일은 대개 관리 수준). 제어 객체(그룹, 계정, 설정)와 자격증명은 그대로 본다.
   * 인사 부서와 가입 시각은 보지 않는다
   */
  const orgUnitsOf = (k: string): string[] =>
    ix.outOf('소속', k).filter(e => node(e.to)?.type === 'orgunit' && node(e.to)?.provider === 'gws').map(e => e.to)
  const wholeTenant = new Map<string, boolean>()
  const tenantWide = (grp: string): boolean => {
    let v = wholeTenant.get(grp)
    if (v === undefined) {
      const mem = new Set(ix.inOf('소속', grp).map(e => e.from))
      const tenants = new Set([...mem].flatMap(k => ix.outOf('소속', k).filter(e => node(e.to)?.kind === 'tenant').map(e => e.to)))
      v = [...tenants].some(t => ix.inOf('소속', t).filter(e => node(e.from)?.kind === 'person').every(e => mem.has(e.from)))
      wholeTenant.set(grp, v)
    }
    return v
  }
  const teamsOf = (p: string): Set<string> => new Set(accountsOf(p).flatMap(k => ix.outOf('소속', k)
    .filter(e => node(e.to)?.kind === 'group' && node(e.to)?.provider === 'gws' && (e.addedBy === 'admin' || node(e.to)?.join === 'invited') && !tenantWide(e.to))
    .map(e => e.to)))
  /** 자동화 편집 단계의 주인. 실행 신원이 사람이면 그 사람, 아니면 자동화 주인 계정이 한 사람일 때 그 사람 */
  const ownerOf = (st: Step): string | undefined => {
    if (st.identity && node(st.identity)?.kind === 'person') return rep.get(st.identity)
    const ps = new Set((node(st.point)?.owners ?? []).filter(k => rep.has(k)).map(k => rep.get(k)!))
    return ps.size === 1 ? [...ps][0] : undefined
  }
  const stewardOf = (p: string, st: Step): boolean => {
    const q = ownerOf(st)
    if (!q || q === p) return false
    const ous = new Set(accountsOf(q).flatMap(orgUnitsOf))
    if (accountsOf(p).some(k => orgUnitsOf(k).some(o => ous.has(o)))) return true
    const mine = teamsOf(q)
    return [...teamsOf(p)].some(x => mine.has(x))
  }
  /**
   * 업무로 설계된 호출이면 그 사유. 읽기와 쓰기가 합쳐진 행은 차원마다 본다(designedRows).
   * 공개 접수는 확정된 읽기(부른 결과를 돌려받음)만 그대로 보고 동작 범위 모름은 뺀다(2026-12-02 결정, 설문지 접수).
   * 자원 이벤트로 도는 자동화의 정해진 쓰기도 그 자동화를 부를 수 있는 사람이 대상 권한이 없으면 위협이다(2026-12-07 결정). 담당은 자동화 편집으로 얻은 내용 객체 접근을 관리 수준까지 뺀다
   */
  const designedOf = (p: string, r: Row): ExcludedReason | undefined => {
    const steps = [r.st, r.so].filter((s): s is Step => !!s)
    if (!steps.length) return undefined
    if (contentTarget(r) && boundary(p) === 'in' && steps.every(s => s.kind === '자동화 편집' && stewardOf(p, s))) return '담당'
    if (!contentRow(r)) return undefined
    if ((r.dim === 'w' || !r.sure) && steps.every(s => publicIntake(p, s, r.sure))) return '공개 접수'
    return undefined
  }
  const designedRows = (p: string, r: Row): { keep: Row[]; ex: [Row, ExcludedReason][] } => {
    if (r.dim !== 'rw') {
      const why = designedOf(p, r)
      return why ? { keep: [], ex: [[r, why]] } : { keep: [r], ex: [] }
    }
    const [rRow, wRow] = r.parts!
    const wr = designedOf(p, rRow)
    const ww = designedOf(p, wRow)
    if (!wr && !ww) return { keep: [r], ex: [] }
    return { keep: [...(wr ? [] : [rRow]), ...(ww ? [] : [wRow])], ex: [...(wr ? [[rRow, wr] as [Row, ExcludedReason]] : []), ...(ww ? [[wRow, ww] as [Row, ExcludedReason]] : [])] }
  }
  for (const p of PJ) {
    const all = classify(p, D.get(p)!)
    for (const r of all) if (r.ex || trusted(p, r.t)) exRows.push({ ...rowOf(p, r), ex: r.ex ?? '관리자' })
    let res = all.filter(r => !r.ex && !trusted(p, r.t)).flatMap(r => {
      const d = designedRows(p, r)
      for (const [x, why] of d.ex) exRows.push({ ...rowOf(p, x), ex: why })
      return d.keep
    })
    // 조직 밖 사람의 기준선은 직접 권한과 상관없이 없음이나 승인 범위라 직접 수준 모름이 판정을 바꾸지 않는다.
    // 개인 계정이 직원 계정과 이어져도 조직 밖 계정이라 같은 사람 연결도 보지 않는다(2026-11-18 결정)
    if (boundary(p) === 'in') {
      const weak = weakOf.get(p)!
      // 직접 수준을 모르는 대상(수준 없는 역할, 불확실 간선, 상한 모름)에서 나온 판정은 새 접근인지 모르므로 미확정(8절 「모름」). 약한 연결 사람 것도 본다
      const unknownHere = (t: string) => unknownD(p, t) || weak.some(q => unknownD(q, t))
      res = res.map(r => (!r.ty.some(x => x.startsWith('미확정')) && unknownHere(r.t)
        ? { ...r, ty: [`미확정:${r.ty.join('+')}`], f: new Set([...r.f, '직접 수준 모름']) } : r))
      res = demote(p, res, weak, '같은 사람 연결 약함')
    }
    for (const r of res) threats.push(rowOf(p, r))
  }

  /**
   * 고리 정리(2026-12-07 결정). 판정 행의 lead 가 파생 단계로 그 대상에 이미 섰으면(대상에 닿은 뒤 다른 연동 지점을 거쳐 대상으로 돌아옴)
   * 그 행의 단계는 처음 대상에 선 단계다. 그 단계의 연동 지점을 끊으면 뒤 길도 끊긴다.
   * 수준, 유형, 확실성, 이유는 원래 행 그대로 둔다. 직접 권한이나 소속으로 선 자리, 서로 거치지 않는 다른 연동 지점의 길, 조직 밖으로 가는 데이터 흐름으로 얻은 행은 옮기지 않는다.
   * 범위 묶기(한 경로에 한 건)보다 먼저 한다. 묶기가 옮기기 전 연동 지점으로 묶으면 옮기지 않을 행이 옮길 행에 가려진다
   */
  /** 대상 위 범위 사슬(대상 빼고 가까운 차례). 대상마다 한 번 */
  const scopeMemo = new Map<string, string[]>()
  const scopeChain = (t: string): string[] => {
    let out = scopeMemo.get(t)
    if (!out) {
      out = []
      const seen = new Set([t])
      for (let i = -1; i < out.length; i++) for (const q of ix.scopeParents.get(i < 0 ? t : out[i]) ?? []) if (!seen.has(q)) { seen.add(q); out.push(q) }
      scopeMemo.set(t, out)
    }
    return out
  }
  const rootOf = (p: string, t: string, st: Step | undefined, sure: boolean): { st?: Step; sure: boolean } => {
    // 조직 밖 목적지로 가는 데이터 흐름으로 얻은 행은 받는 곳 위협에 남긴다. 데이터 반출의 대상은 받는 곳이다(2026-12-07 결정)
    if (st?.kind === '데이터 흐름' && flowRun(chainOf(p, st, sure).steps).some(outStep)) return { st, sure }
    const seen = new Set<Step>()
    while (st && !seen.has(st)) {
      seen.add(st)
      // 대상이나 그 위 범위(범위 사슬)에 선 자리. 위 범위에 섰으면 그 수준이 대상까지 내려와 그 차원의 판정 행 단계가 있을 때만 옮긴다
      const reached = chainOf(p, st, sure).reached
      let a = reached.get(t)
      let above = false
      if (!a) for (const k of scopeChain(t)) { a = reached.get(k); if (a) { above = true; break } }
      if (!a || seen.has(a.step)) break
      // 그 자리에 선 차원(lead 가 필요로 한 차원)의 판정 행 단계로 옮겨 그 행의 위협에 합친다. 같은 수준을 주는 단계가 여럿이면
      // 자취(처음 세운 단계)와 판정 행(이유 묶음 순서)이 다른 단계를 골라, 자취 단계로 옮기면 그 사람 행이 없는 위협이 새로 생긴다.
      // 판정 행 단계는 lead 위에 없을 수 있다. 그 단계가 이미 본 단계면 자취의 단계
      const c = cellOf(p, t)
      const fl = c && (a.sure ? c.fls : c.fl)
      const own = stepOf((a.d === 0 ? fl?.r : fl?.w)?.get(t))
      if (above && (!own || seen.has(own))) break
      st = own && !seen.has(own) ? own : a.step
      sure = a.sure
    }
    return { st, sure }
  }
  /** 고리 정리를 한 연동 지점. 이유 묶음의 연동 지점(@)이 고리면 처음 대상에 선 단계의 연동 지점 */
  const pointAt = (p: string, t: string, f: Set<string> | undefined, sure: boolean): string | undefined => {
    const st = stepOf(f)
    const r = st && rootOf(p, t, st, sure).st
    return r && r !== st ? r.point : pointOf(f)?.slice(1)
  }
  /**
   * 고리 정리를 한 판정 행. 단계와 연동 지점 이유(@)를 처음 대상에 선 단계로 바꾼다. 확정 표 여부(sure)는 행 그대로(전체 자취는 모든 단계를 따라간다).
   * 원래 단계는 orig 에 남긴다. 데이터 반출의 조직 밖 흐름과 전송 기록은 실제로 지난 길(원래 단계)로 본다
   */
  const rooted = <T extends ThreatRow>(th: T): T => {
    const r = rootOf(th.p, th.t, th.st, th.sure)
    if (!r.st || r.st === th.st) return th
    const so = th.so && rootOf(th.p, th.t, th.so, th.sure).st
    const out: T = { ...th, st: r.st, f: [...th.f.filter(f => !f.startsWith('@')), `@${r.st.point}`].sort(), orig: [th.st, th.so] }
    if (so && so !== r.st) out.so = so
    else delete out.so
    return out
  }

  threats = threats.map(rooted)

  // 한 경로에 한 건: 같은 연동 지점에서 범위 위 객체가 같은 판정을 가지면 아래 객체는 뺀다. 다른 연동 지점의 경로는 가리지 않는다
  if (!opts.keepAll) {
    // 직접 공유는 연동 지점이 대상 자신이라 가장 위의 공유 지점 하나로 묶는다(규칙 10)
    const pt = (f: string[]) => (f.includes('직접 공유') ? '직접 공유' : f.find(x => x.startsWith('@')) ?? '')
    // 게시 전용 판정은 같은 이름의 실제 쓰기 판정을 가리지 않는다(위 범위에 게시, 아래 대상에 쓰기)
    const kd = (f: string[]) => `${pt(f)}|${f.includes(POST_ONLY) ? 'post' : ''}`
    // 사람, 이름, 차원, 연동 지점이 같은 판정의 대상. 관리 수준을 새로 얻은 판정의 대상은 따로
    const group = threats.map(th => `${th.p}|${th.label}|${th.dim}|${kd(th.f)}`)
    const targetsOf = new Map<string, Set<string>>()
    const adminOf = new Map<string, Set<string>>()
    const add = (m: Map<string, Set<string>>, k: string, t: string) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(t) }
    threats.forEach((th, i) => { add(targetsOf, group[i], th.t); if (th.f.includes(ADMIN)) add(adminOf, group[i], th.t) })
    // 관리 수준을 새로 얻은 아래 대상은 관리가 없는 위 범위 판정에 가려지지 않는다(관리 판정을 잃지 않게)
    threats = threats.filter((th, i) => {
      const parents = ix.scopeParents.get(th.t)
      if (!parents) return true
      const same = targetsOf.get(group[i])!
      const admin = th.f.includes(ADMIN) ? adminOf.get(group[i]) : undefined
      return !parents.some(par => same.has(par) && (!th.f.includes(ADMIN) || !!admin?.has(par)))
    })
  }

  // 들어오는 길 사실값과 손실 범위(명세 「맞춤 심각도 재료」)
  /** 테넌트(조직 전원). 테넌트가 받은 권한은 범위 아래로 내려가 위 객체(사이트, 프로젝트)에 걸린 권한도 조직 전원 것이다 */
  const tenants = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'tenant').sort()
  /** 테넌트가 받은 권한 간선. 사람 직접 권한이 이미 펴 둔 것이라 자리마다 그 간선 펴기만 본다(테넌트 전체 표를 만들지 않음). 수준 모르는 권한은 읽기 */
  const tenantGrants = tenants.flatMap(a => ix.src.grantsOf(a))
  const tenantAtMemo = new Map<string, Acc>()
  const tenantAt = (x: string): Acc => {
    let v = tenantAtMemo.get(x)
    if (!v) {
      v = Z
      for (const gv of tenantGrants) {
        const r = spreadOf(ix.src, gv).get(x)
        if (r?.bits) v = mx(v, gv.known ? accOf(r.bits) : L.read)
      }
      tenantAtMemo.set(x, v)
    }
    return v
  }
  /**
   * 자리 x 에 설 수 있는 사람(규모). d, lim: 그 자리에 필요한 차원과 수준. call: 그 자리에서 부르는 자동화.
   * 부르는 간선이 모두 구성원 제한(gate)이면 특정 구성원. 누구나 노드이거나 누구나 노드가 그 수준을 가지면 누구나.
   * 테넌트이거나 테넌트가 그 수준(부르는 자리면 부르는 데 필요한 수준)을 가지면 조직 전원.
   * 그룹이나 계정이 부르는 자리는 그 소속만 선다(그 주체를 읽을 수 있어도 들어가지 못한다).
   * 관리가 필요한 자리를 테넌트가 관리로 갖지 않으면 관리자만. 그 밖은 특정 채널이나 그룹 구성원. 같은 자리는 한 번만 센다
   */
  const spotMemoAt = new Map<string, Spot>()
  const spotAt = (x: string, d: 0 | 1, lim: number, call?: string): Spot => {
    const key = `${x}\u0001${d}${lim}\u0001${call ?? ''}`
    let s = spotMemoAt.get(key)
    if (!s) spotMemoAt.set(key, (s = spotOf(x, d, lim, call)))
    return s
  }
  const spotOf = (x: string, d: 0 | 1, lim: number, call?: string): Spot => {
    const calls = call ? ix.outOf('호출', x).filter(e => e.to === call) : []
    if (calls.length && calls.every(e => !!e.gate?.length)) return 'member'
    if (x === EVERYONE) return 'anyone'
    if (node(x)?.kind === 'tenant') return 'org'
    if (call && node(x)?.kind !== 'res') return 'member'
    if (everyone && get(DE, x)[d] >= lim) return 'anyone'
    const t = tenantAt(x)
    if (d === 1 && lim >= 3) return t[1] >= 3 ? 'org' : 'admin'
    return t[d] >= lim ? 'org' : 'member'
  }
  const SPOT_RANK: Record<Spot, number> = { admin: 0, member: 1, org: 2, anyone: 3 }
  const wider = (a: Spot | undefined, b: Spot): Spot => (!a || SPOT_RANK[b] > SPOT_RANK[a] ? b : a)
  /** 자동화 a 를 부를 수 있는 사람. 부르는 자리 가운데 가장 넓은 것. 다른 자동화가 부르면 그 자동화를 부르는 자리. 처음 부른 값만 담는다(고리 안 값은 잘린다) */
  const spotMemo = new Map<string, Spot>()
  const callSpot = (a: string, seen?: Set<string>): Spot => {
    if (!seen) {
      const hit = spotMemo.get(a)
      if (hit) return hit
      const s = callSpot(a, new Set())
      spotMemo.set(a, s)
      return s
    }
    seen.add(a)
    let best: Spot | undefined
    for (const e of ix.inOf('호출', a)) {
      // 부르는 조건은 파생 계산과 같다(쓰기 이상이 필요하면 쓰기)
      const need = L[e.need ?? 'write']
      const d: 0 | 1 = need[1] >= 2 ? 1 : 0
      best = wider(best, node(e.from)?.kind === 'auto' ? (seen.has(e.from) ? 'member' : callSpot(e.from, seen)) : spotAt(e.from, d, d ? 2 : need[0], a))
    }
    return best ?? 'member'
  }
  /** 대상에 한 일이 감사 로그에 그 사람으로 남는가. 사본을 읽는 데이터 흐름은 그 사본을 읽은 길을 본다. 호출은 자동화가 호출자를 남기고 사람이 직접 부를 때만 */
  const recordedOf = (c: Chain): boolean => {
    for (let i = 0; i < c.steps.length; i++) {
      const st = c.steps[i]
      if (st.kind === '데이터 흐름' && st.need !== 'call') {
        if (i + 1 < c.steps.length) continue
        return c.open.how === 'level'
      }
      if (st.need === 'call' && (st.kind === '실행 신원' || st.kind === '효과' || st.kind === '데이터 흐름')) return node(st.at)?.audit === 'caller_recorded' && !c.relayed.has(st)
      return false
    }
    return false
  }
  /** 길에서 가장 어려운 단계. 자동화를 고침(접속자 권한 차용은 자동화를 고쳐 다른 호출자 권한을 빌린다), 자원 안 자격증명 꺼내 쓰기, 평소대로 */
  const effortOf = (c: Chain): Entry['effort'] =>
    c.steps.some(s => s.kind === '자동화 편집' || s.kind === '접속자 권한 차용') ? 'edit' : c.steps.some(s => s.kind === '자격 보관') ? 'extract' : 'usual'
  /** 그 자리에 필요한 수준(기회). 부르기와 읽기는 read */
  const needAt = (o: Opening): Entry['need'] => (o.how === 'call' || o.d === 0 ? 'read' : o.lim >= 3 ? 'admin' : 'write')
  /** 범위가 그릇인가(범위 아래 객체가 있다) */
  const container = (t: string) => (ix.scopeChildren.get(t)?.length ?? 0) > 0 || !!node(t)?.holds
  /**
   * 범위 요약. n: 대상 수(둘부터는 2), one: 대상이 하나면 그 대상, pv: SaaS, all: 테넌트를 담음.
   * 요약끼리 합쳐도 대상 목록을 다시 훑지 않는다(같은 신원으로 도는 자동화가 많다)
   */
  type Span = { n: number; one?: string; pv: ReadonlySet<string>; all: boolean }
  const NO_SPAN: Span = { n: 0, pv: new Set(), all: false }
  const spanOf = (ts: Iterable<string>): Span => {
    let n = 0
    let one: string | undefined
    const pv = new Set<string>()
    let all = false
    for (const t of ts) {
      if (node(t)?.kind === 'tenant') all = true
      if (n < 2) { n++; one = n === 1 ? t : undefined }
      const v = node(t)?.provider
      if (v) pv.add(v)
    }
    return { n, ...(one !== undefined ? { one } : {}), pv, all }
  }
  const joinSpan = (a: Span, b: Span): Span => {
    const n = !a.n ? b.n : !b.n ? a.n : a.n >= 2 || b.n >= 2 || a.one !== b.one ? 2 : 1
    const one = n === 1 ? a.one ?? b.one : undefined
    return { n, ...(one !== undefined ? { one } : {}), pv: new Set([...a.pv, ...b.pv]), all: a.all || b.all }
  }
  /** 범위. 테넌트를 담거나 SaaS 가 둘 이상이면 전부, 여럿이면 넓게, 그릇 하나면 중간, 그 밖은 조금 */
  const extentOf = (s: Span): Extent => (s.all || s.pv.size >= 2 ? 'all' : s.n >= 2 ? 'wide' : s.n === 1 && container(s.one!) ? 'mid' : 'some')
  /** 들어가는 자리나 대상 가운데 AEGI 가 감사 로그를 수집하는 SaaS 가 있으면 logged */
  const logOn = (keys: (string | undefined)[], pv?: ReadonlySet<string>): { logged?: true } => {
    const L = g.logged
    if (!L?.size) return {}
    const hit = keys.some(k => { const v = k ? node(k)?.provider : undefined; return !!v && L.has(v) }) || [...(pv ?? [])].some(v => L.has(v))
    return hit ? { logged: true } : {}
  }

  // 추적성 상실: 고정 실행 신원으로 도는 자동화마다(자원 안 자격증명은 그 신원마다)
  /** 사람 p 가 자동화 a 를 부르게 된 자리. 모르면 칸 없음 */
  const viaOf = (p: string, a: string): Pick<TraceCaller, 'via'> => { const v = callVia(p, a); return v ? { via: v } : {} }
  const traces = new Map<string, JudgedTrace>()
  const traceGain = (lv: Acc): JudgedTrace['gain'] => (lv[1] >= 2 ? 'write' : 'read')
  /** lvW: 약하게 이어진 계정을 같은 사람으로 합쳐 다시 센 수준. 그 수준에서 사라지면 미확정. 같은 건이 확정으로도 나오면 확정 */
  /** way: 이 길의 사실값. 같은 건이 여러 길로 나오면 길을 모두 남긴다 */
  const addTrace = (identity: string, lv: Acc, lvW: Acc, way: TraceWay, who: Pick<JudgedTrace, 'runAs' | 'automations' | 'callers'>) => {
    const t: JudgedTrace = { identity, gain: traceGain(lv), ...(eq(lvW, Z) || traceGain(lvW) !== traceGain(lv) ? { unsure: true as const } : {}), ways: [way], ...who }
    const k = `${t.identity}|${t.gain}`
    const cur = traces.get(k)
    const merged = (c: JudgedTrace): Pick<JudgedTrace, 'runAs' | 'automations' | 'callers'> => ({
      runAs: [...new Set([...c.runAs, ...who.runAs])],
      automations: [...new Set([...c.automations, ...who.automations])],
      callers: [...c.callers, ...who.callers.filter(x => !c.callers.some(y => y.person === x.person && y.automation === x.automation))],
    })
    if (cur && !cur.unsure) { cur.ways.push(way); Object.assign(cur, merged(cur)); return }
    traces.set(k, cur ? { ...t, ways: [...cur.ways, way], ...merged(cur) } : t)
  }
  // 자동화마다 그 자동화를 부르는 사람으로 센다(6절 조건 2, 2026-12-07 결정. 전에는 같은 고정 실행 신원으로 도는 자동화들의 호출자를 합침).
  // 신원 주인이 아닌 호출자가 한 명이라도 있으면 그 사람이 한 일이 주인 이름으로 남는다(2026-11-17 결정).
  // 여러 사람을 대표하는 노드(공유 계정)는 주인이어도 다른 사람이 섞여 주인이 아닌 호출자로 본다.
  // weak: 약하게 이어진 사람도 주인으로 본다(합쳐서 사라지는지 보려고)
  /**
   * 신원 주인(대표 사람 키). 사람 계정이면 그 사람. 자격증명, 토큰처럼 사람 계정이 아닌 신원이 사람 계정으로 돌면(계정의 API 토큰)
   * 기록에 그 계정 이름이 남아 그 사람도 주인. 자동화, 앱은 자기 이름으로 남아 거쳐 가지 않는다. 봇, 앱, 사람으로 돌지 않는 키는 주인 없음
   */
  const ownerMemo = new Map<string, Set<string>>()
  const ownersOf = (id: string): Set<string> => {
    let o = ownerMemo.get(id)
    if (o) return o
    o = new Set()
    const seen = new Set([id])
    const st = [id]
    while (st.length) {
      const x = st.pop()!
      const r = rep.get(x)
      if (r) { o.add(r); continue }
      if (node(x)?.kind !== 'identity') continue
      for (const e of ix.outOf('실행 신원', x)) if (isFixed(e) && !seen.has(e.to)) { seen.add(e.to); st.push(e.to) }
    }
    ownerMemo.set(id, o)
    return o
  }
  // large-data-ok: 한 사람(p)이 가진 SaaS 계정 수(소수)만 계산
  const multi = (p: string) => Math.max(...accountsOf(p).map(k => node(k)?.multi ?? 1))
  const notOwner = (p: string, id: string, weak = false) => {
    if (multi(p) >= 2) return true
    const own = ownersOf(id)
    return !own.has(p) && !(weak && weakOf.get(p)!.some(q => own.has(q)))
  }
  // 6절: 호출자 전원이 이미 직접 읽을 수 있는 대상과 공개 대상은 읽기 단계에서 뺀다. 쓰기 이상은 그대로 센다
  const traceLevel = (t: string, l: Acc, callers: readonly string[]): Acc => {
    if (l[0] < 1) return l
    // 누구나 공유는 넣지 않는다(추적성 상실은 직접 권한 규칙 바뀜과 상관없이 그대로)
    const known = node(t)?.public_by_design || (callers.length > 0 && callers.every(p => get(Dself.get(p), t)[0] >= 1))
    return known ? [0, l[1]] : l
  }
  /** 신원 권한 표 하나의 추적성 상실 수준(lv)과 그 수준이 걸린 대상의 범위 요약(span). 같은 표와 같은 호출자면 한 번만 센다(같은 신원으로 도는 자동화가 많다) */
  const levelMemo = new Map<AccMap, Map<string, { lv: Acc; span: Span }>>()
  const traceOver = (gr: AccMap, callers: readonly string[]): { lv: Acc; span: Span } => {
    const key = JSON.stringify(callers)
    let m = levelMemo.get(gr)
    if (!m) levelMemo.set(gr, (m = new Map()))
    let o = m.get(key)
    if (!o) {
      let lv: Acc = Z
      const ts: string[] = []
      for (const [t, l] of gr) {
        const x = traceLevel(t, l, callers)
        if (eq(x, Z)) continue
        lv = mx(lv, x)
        ts.push(t)
      }
      m.set(key, (o = { lv, span: spanOf(ts) }))
    }
    return o
  }
  // 조치 지점 확인(threatsOnly)은 위협 행만 쓴다. 자원 안 자격증명 판정이 모든 사람의 직접 권한을 물어 건너뛴다
  if (!opts.threatsOnly) {
    // 자동화마다 따로 본다(2026-12-07 결정). 같은 고정 실행 신원으로 도는 다른 자동화와 그 호출자는 그 자동화의 위협에 있다.
    // 조건 2(신원 주인이 아닌 호출자), 수준, 부르는 자리는 이 자동화를 부르는 사람만으로 센다
    for (const a of autos) {
      const fx = ix.outOf('실행 신원', a).filter(isFixed)
      if (!fx.length) continue
      const callers = [...inv.get(a)!].sort()
      let lv: Acc = Z
      let lvW: Acc = Z
      let span = NO_SPAN
      let outside = false
      // 신원마다 조건 2를 보고, 조건을 채운 신원의 권한만 수준에 넣는다(주인만 부르는 신원의 권한은 주인 이름으로 남아 상실이 아니다)
      const ids: string[] = []
      for (const r of fx) {
        if (!callers.some(p => notOwner(p, r.to))) continue
        ids.push(r.to)
        const o = traceOver(idgrant(r, true)[0], callers)
        lv = mx(lv, o.lv)
        span = joinSpan(span, o.span)
        if (callers.some(p => boundary(p) !== 'in')) outside = true
        // 사슬이 약하면 그 신원으로 도는지 모른다. 확정 수준에 넣지 않아 미확정
        if (!r.chainUnsure?.length && callers.some(p => notOwner(p, r.to, true))) lvW = mx(lvW, o.lv)
      }
      if (!eq(lv, Z) && node(a)?.audit !== 'caller_recorded') {
        // 누구나 노드가 부르면 누구나
        const spot: Spot = callers.includes(EVERYONE) ? 'anyone' : callSpot(a)
        const people: TraceCaller[] = callers.filter(p => fx.some(r => notOwner(p, r.to))).map(p => ({ person: p, automation: a, ...viaOf(p, a) }))
        addTrace(a, lv, lvW, { entry: { spot, need: 'read', effort: 'usual', recorded: false, outside, ...logOn([a], span.pv) }, level: lv, extent: extentOf(span) },
          { runAs: fx.map(r => r.to).filter((k, i, all) => all.indexOf(k) === i), automations: [a], callers: people })
      }
    }
    // 자원 안에 든 자격증명: 자원을 읽는 사람 가운데 신원 주인이 아닌 사람이 있으면 그 신원 이름만 남는다
    const scopes = ix.of('범위').filter(e => extractable(node(e.from)) && node(e.to)?.kind === 'res')
    // 자원마다 읽는 사람을 한 번에 모은다. 범위 간선마다 사람 전원을 훑으면 간선 수와 사람 수의 곱이 된다(#464)
    const readers = new Map<string, string[]>(scopes.map(e => [e.to, []]))
    // 파생 수준은 대상마다 그 대상을 가진 묶음만 접어 묻는다(dvAt). 사람 표 전체를 합치지 않는다(파생 표 묶음 참조)
    for (const [t, list] of readers) {
      const lv = dvAt(t)
      // 직접 수준은 대상에 닿는 보유 주체에서 사람을 풀어 본다(사람마다 표를 펴지 않는다)
      const direct = holderIndex.at(t)
      for (const p of P) if (mx(direct.get(p) ?? Z, lv(p) ?? Z)[0] >= 1) list.push(p)
    }
    for (const list of readers.values()) list.sort()
    for (const e of scopes) {
      const holders = readers.get(e.to)!
      for (const id of ix.credentialIdentities(e.from)) {
        if (!holders.some(p => notOwner(p, id))) continue
        const { lv, span } = traceOver(ix.identityGrant(id), holders)
        const via = ix.outOf('실행 신원', e.from).filter(r => r.to === id)
        const weakChain = via.length > 0 && via.every(r => r.chainUnsure?.length)
        if (eq(lv, Z) || node(id)?.audit === 'caller_recorded') continue
        // 꺼내 쓰는 사람은 자원을 읽는 사람(규모는 자원을 읽을 수 있는 사람). 누구나 노드가 읽으면 누구나
        const spot = holders.includes(EVERYONE) ? 'anyone' : spotAt(e.to, 0, 1)
        const entry: Entry = { spot, need: 'read', effort: 'extract', recorded: false, outside: holders.some(p => boundary(p) !== 'in'), ...logOn([e.to], span.pv) }
        addTrace(id, lv, !weakChain && holders.some(p => notOwner(p, id, true)) ? lv : Z, { entry, level: lv, extent: extentOf(span) },
          { runAs: [id], automations: [e.from], callers: holders.filter(p => notOwner(p, id)).map(p => ({ person: p, automation: e.from, via: { from: e.to, how: 'read' as const } })) })
      }
    }
  }

  /**
   * 판정 하나의 경로. 파생 계산이 남긴 마지막 단계(연동 지점에서 대상까지)와, 그 단계에 서기까지 앞 단계를 이어 붙인 lead.
   * 직접 공유는 대상을 실제로 읽을 수 있는 같은 사람 계정의 권한 간선 하나
   */
  const routeOf = (th: ThreatRow, flags: string[], point: string): Pick<JudgedThreat, 'entry' | 'hops' | 'lead'> => {
    // 계정이 하나면 바로 그 계정. 여럿일 때만 계정마다 권한을 펼친다(테넌트 전체 권한이 있으면 비싸다)
    if (flags.includes('직접 공유')) {
      const accts = liveOf(th.p)
      const from = accts.length > 1 ? accts.find(k => ix.identityAt(k, th.t)[0] >= 1) ?? th.p : accts[0] ?? th.p
      return { hops: [{ kind: '권한', from, to: th.t }] }
    }
    if (!th.st) return { hops: [{ kind: '권한', from: point, to: th.t }] }
    const lead = withLenderRoles(leadOf(th.p, th.st, th.sure))
    // 판정 줄이 새로 얻은 가장 높은 차원(쓰기가 새로 오르면 쓰기, 아니면 읽기)의 수준을 빌려 주는 사람
    const d: 0 | 1 = th.got[1] > th.base[1] ? 1 : 0
    return { lead, entry: lead[lead.length - 1], hops: stepHops(th.st, th.t, { p: th.p, d, lim: Math.max(1, th.got[d]), sure: th.sure }).map(withLenderRole) }
  }
  /** 접속자 권한을 빌려 주는 사람마다 그 간선의 대상에 관리자 신뢰가 서는지 단다(관리자 신뢰 규칙 trusted 그대로) */
  const withLenderRole = (h: Hop): Hop =>
    h.lent?.length ? { ...h, lent: h.lent.map(l => (trusted(l.person, h.to) ? { ...l, admin: true as const } : l)) } : h
  /** 판정 lead 는 같은 사람, 같은 단계면 한 배열이다(게시가 배열마다 근거를 한 번 찾는다). 바뀐 간선이 없으면 그 배열 그대로 */
  const leadRoles = new WeakMap<readonly Hop[], Hop[]>()
  const withLenderRoles = (lead: Hop[]): Hop[] => {
    if (!lead.some(h => h.lent?.length)) return lead
    let out = leadRoles.get(lead)
    if (!out) leadRoles.set(lead, (out = lead.map(withLenderRole)))
    return out
  }

  /**
   * 판정 행 길 하나의 사실값(명세 「맞춤 심각도 재료」). 사람이 자기 권한으로 처음 서는 자리(chain open)로 설 수 있는 사람과 필요한 수준을,
   * 단계로 들어가는 방법을, 대상에 한 일을 누구 이름으로 남기는지를 본다. 직접 공유는 공유받은 것 말고 더 필요한 접근이 없다(계정 없이).
   * 누구나 노드는 계정 없이 누구나 서고 이름이 남지 않는다. 단계가 없는 행(생기지 않아야 한다)은 특정 구성원, 읽기, 평소대로, 이름 모름으로 본다
   */
  const entryOf = (th: ThreatRow, flags: string[], st: Step | undefined): Entry => {
    const outside = boundary(th.p) !== 'in'
    const anyone = th.p === EVERYONE
    const lg = logOn([th.t, st?.at])
    if (flags.includes('직접 공유')) return { spot: anyone ? 'anyone' : 'member', need: 'none', effort: 'usual', recorded: !anyone, outside, ...lg }
    if (!st) return { spot: anyone ? 'anyone' : 'member', need: anyone ? 'none' : 'read', effort: 'usual', recorded: false, outside, ...lg }
    const c = chainOf(th.p, st, th.sure)
    const effort = effortOf(c)
    if (anyone) return { spot: 'anyone', need: 'none', effort, recorded: false, outside, ...lg }
    const o = c.open
    return { spot: spotAt(o.at, o.d, o.lim, o.how === 'call' ? o.to : undefined), need: needAt(o), effort, recorded: recordedOf(c), outside, ...(lg.logged ? lg : logOn([o.at])) }
  }
  /** 신원이 테넌트에 걸린 권한으로 닿는 곳. 신원마다 한 번 */
  const tenantMemo = new Map<string, Set<string>>()
  const tenantReach = (id: string): Set<string> => {
    let s = tenantMemo.get(id)
    if (!s) {
      s = new Set()
      for (const gv of ix.direct(id).grants()) if (node(gv.to)?.kind === 'tenant') for (const [t, r] of spreadOf(ix.src, gv)) if (r.bits) s.add(t)
      tenantMemo.set(id, s)
    }
    return s
  }
  /** 단계의 신원(실행 신원, 자동화 편집, 자격 보관)이 테넌트 권한으로 대상 t 에 닿는가(범위 전부) */
  const tenantWideAt = (st: Step | undefined, t: string) => !!st?.identity && tenantReach(st.identity).has(t)

  /** 조직 밖 표시. 조직 경계 모름도 조직 밖으로 본다 */
  const outsideOf = (p: string): Pick<JudgedThreat, 'external'> => (boundary(p) !== 'in' ? { external: true } : {})
  const accessOf = (th: ThreatRow): JudgedThreat['access'] => ({ direct: th.dl, derived: th.got, base: th.base, ...(th.sh[0] || th.sh[1] ? { share: th.sh } : {}) })
  const seen = new Set<string>()
  const out: JudgedThreat[] = []
  /** 사람, 연동 지점마다 판정 행의 대상과 테넌트 전체에 닿는가(범위는 같은 연동 지점으로 그 사람에게 열리는 대상 전체로 본다). ext: 묶음마다 한 번 센 범위 */
  const opened = new Map<string, Map<string, { ts: Set<string>; all: boolean; ext?: Extent }>>()
  // 같은 사람, 대상, 이름, 차원, 확실성의 판정은 한 건. 수준은 그중 가장 높은 것.
  // 확실성도 본다: 미확정 경로에서만 서는 「아래 내용 읽기」는 확정 쓰기 판정과 이름, 차원이 같아도 따로 낸다(classify)
  const keyOf = (th: ThreatRow) => `${th.p}|${th.t}|${th.label}|${th.dim}|${unsure(th.f) ? '?' : ''}`
  const LV_RANK: Record<ThreatLevel, number> = { post: 0, read: 1, write: 2, admin: 3 }
  const topLevel = new Map<string, ThreatLevel>()
  for (const th of threats) {
    const key = keyOf(th)
    const cur = topLevel.get(key)
    if (!cur || LV_RANK[th.lv] > LV_RANK[cur]) topLevel.set(key, th.lv)
  }
  for (const th of threats) {
    const key = keyOf(th)
    if (seen.has(key)) continue
    seen.add(key)
    const point = th.f.find(f => f.startsWith('@'))?.slice(1) ?? th.t
    const parsed = parseLabel(th.label)
    if (unsure(th.f)) parsed.certainty = '미확정'
    const flags = th.f.filter(f => !f.startsWith('@'))
    const path = routeOf(th, flags, point)
    // 읽기와 쓰기가 다른 단계에서 와 합친 행은 두 길을 다 싣는다
    const entries = [entryOf(th, flags, th.st), ...(th.so ? [entryOf(th, flags, th.so)] : [])]
    let byPoint = opened.get(th.p)
    if (!byPoint) opened.set(th.p, (byPoint = new Map()))
    let o = byPoint.get(point)
    if (!o) byPoint.set(point, (o = { ts: new Set(), all: false }))
    o.ts.add(th.t)
    if (tenantWideAt(th.st, th.t) || tenantWideAt(th.so, th.t)) o.all = true
    out.push({ person: th.p, target: th.t, ...parsed, ...outsideOf(th.p), flags, point, ...path, level: topLevel.get(key)!, dim: th.dim, entries, access: accessOf(th), ...sentOf(th), ...flowOutOf(th) })
  }
  for (const t of out) {
    const o = opened.get(t.person)!.get(t.point)!
    t.extent = (o.ext ??= o.all ? 'all' : extentOf(spanOf(o.ts)))
  }
  // 제외 행은 위협이 있는 대상만 남긴다(Access Gap 은 위협을 따른다)
  const targets = new Set(out.map(t => t.target))
  const excluded: JudgedThreat[] = exRows.filter(th => targets.has(th.t)).map(rooted).map(th => {
    const parsed = parseLabel(th.label)
    if (unsure(th.f)) parsed.certainty = '미확정'
    const point = th.f.find(f => f.startsWith('@'))?.slice(1) ?? th.t
    // 제외 행은 위협이 아니라 경로와 들어오는 길을 따지지 않는다. Access Gap 벤의 접근 계정만 경로 첫 간선에서 읽는다
    const from = th.st ? leadOf(th.p, th.st, th.sure)[0]?.from : undefined
    const via = from && accountsOf(th.p).includes(from) ? from : undefined
    return { person: th.p, target: th.t, ...parsed, ...outsideOf(th.p), flags: th.f.filter(f => !f.startsWith('@')), point, hops: [], level: th.lv, dim: th.dim, entries: [], access: accessOf(th), excluded: th.ex, ...(via ? { via } : {}) }
  })
  // 제외 행은 위 목록을 만든 뒤 쓰지 않는다. 결과 함수들이 이 문맥을 쥐므로 행을 비운다
  exRows.length = 0
  /**
   * 사람 p, 대상 t 의 Access Gap 기준선(gapsOf 와 같음). base: 기준선, held: 벤에 보이는 직접 수준, share: 조직 밖 직접 공유.
   * 조직 밖 사람의 기준선이 승인 범위가 되는 곳은 Access Gap 대상(gapClass)만. 그 밖의 대상(본인 객체, 조직 밖 객체)은 조직 안과 같다
   */
  const baseAt = (p: string, t: string): { base: Acc; held: Acc; share: Acc } => {
    if (boundary(p) === 'in' || !gapClass(p, t, k => isMember(p, k))) { const d = get(D.get(p), t); return { base: d, held: d, share: Z } }
    const allowed = allowedOf(p)
    const share = shareOf(p, t)
    return { base: allowed, held: lower(share, allowed), share }
  }
  // Access Gap 직접 권한 원: 대상에 확정 직접 권한(누구나 공유 뺌)이 기준선 안에 있는 사람. 승인 목록 밖 조직 밖 사람의 직접 공유는 원 밖
  const holders = (t: string): ReadonlyMap<string, Acc> | undefined => {
    let m: Map<string, Acc> | undefined
    const direct = holderIndex.at(t)
    // 사람 순서(P)대로
    const order = [...direct.keys()].sort((a, b) => rankOf.get(a)! - rankOf.get(b)!)
    for (const p of order) {
      let l: Acc | undefined = direct.get(p)
      if (l && boundary(p) !== 'in' && gapClass(p, t, k => isMember(p, k))) l = lower(l, allowedOf(p))
      if (l && (l[0] >= 1 || l[1] >= 2)) (m ??= new Map()).set(p, l)
    }
    return m
  }
  const holderAccounts = (p: string, t: string): string[] => ix.directAccountsAt(`person~${p}`, [...liveOf(p)], t)
  // Access Gap 파생 접근 원: 대상에 이 연동 지점으로 파생 접근이 닿지만 그 지점에서 기준선보다 높아진 권한이 없는 사람.
  // 신규 권한이 있는 사람은 위협 행이나 제외 행이 맡는다. 차원마다 가장 높은 수준을 준 경로의 연동 지점만 본다
  const reach = (t: string, point: string): JudgedReach[] => {
    const out: JudgedReach[] = []
    // 대상 하나를 사람 전원에게 묻는다. 그 대상을 가진 표만 접는다(표마다 대상 역색인)
    const col = column(t)
    for (const p of PJ) {
      const c = col(p)
      if (!c) continue
      const fr = c.r
      const fw = c.w
      const r = pointAt(p, t, fr, false) === point && fr
      const w = pointAt(p, t, fw, false) === point && fw
      if (!r && !w) continue
      const derived: Acc = [r ? c.v0 : 0, w ? c.v1 : 0]
      const b = baseAt(p, t)
      if (gainedOf(b.base, derived).length) continue
      const own = accountsOf(p)
      // 연동 지점은 전체 표(확정, 모름 전부)의 단계라 lead 도 확정 자취만 따르지 않는다. 같은 사람 계정이 아니면(자취가 끊긴 경우) 싣지 않는다
      const accounts = [...new Set([r, w].flatMap(f => {
        const st = f ? stepOf(f) : undefined
        const from = st ? leadOf(p, st, false)[0]?.from : undefined
        return from && own.includes(from) ? [from] : []
      }))].sort()
      out.push({ person: p, point, derived, direct: b.held, certainty: (r && unsure(r)) || (w && unsure(w)) ? '미확정' : '확정', ...(accounts.length ? { accounts } : {}) })
    }
    return out
  }
  const callers = new Map<string, Set<string>>()
  for (const a of autos) if (ix.outOf('실행 신원', a).some(r => r.mode === 'caller')) callers.set(a, new Set(inv.get(a)!))
  const derivedAt = (account: string, cap: 'read' | 'write' | 'admin', t: string): DerivedAnswer | undefined => {
    const d: 0 | 1 = cap === 'read' ? 0 : 1
    const lim = cap === 'read' ? 1 : cap === 'write' ? 2 : 3
    if (node(account)?.kind === 'auto') return autoDerivedAt(ix, account, cap, t)
    const p = rep.get(account)
    const c = p ? cellOf(p, t) : undefined
    if (!p || !c || get(c.dv, t)[d] < lim) return undefined
    const sure = get(c.dvs, t)[d] >= lim
    const fl = sure ? c.fls : c.fl
    const f = (d === 0 ? fl.r : fl.w).get(t)
    const st = stepOf(f)
    const need = d === 0 ? 'r' as const : lim >= 3 ? 'a' as const : 'w' as const
    // 연동 지점은 판정 행과 같은 규칙(이유의 「@」 값, 고리면 처음 대상에 선 단계의 연동 지점, 없으면 대상). 간선은 실제로 지난 길 전부
    return { sure, point: pointAt(p, t, f, sure) ?? t, person: p, hops: st ? [...withLenderRoles(leadOf(p, st, sure)), ...stepHops(st, t, { p, d, lim, sure }).map(withLenderRole).map(h => (h.kind === '권한' && h.to === t ? { ...h, need } : h))] : [] }
  }
  /**
   * 신규 권한(기준선보다 높아진 수준, gainedOf)을 위협 판정과 같은 Access Gap 으로 가른다(baseAt, gapsOf).
   * 조직 안: 기준선은 D(확정 직접 권한과 누구나 공유 읽기), 가진 접근은 파생 접근. 미확정은 확정 경로로는 안 서는 수준(경로 모름 사유),
   *   직접 수준 모름(약하게 이어진 사람 것 포함), 약하게 이어진 사람의 직접 권한을 합치면 사라지는 수준(demote).
   * 조직 밖의 Access Gap 대상: 기준선은 없음이나 승인 범위, 가진 접근은 직접 공유와 파생 접근. 미확정은 경로 모름 사유와 조직 경계 모름.
   *   직접 공유로 선 수준은 share
   */
  const gainOf = (p: string, t: string, x: Acc, xs: Acc, fl: FlagMaps | undefined): JudgedAccess['gained'] => {
    const org = boundary(p)
    if (org !== 'in' && gapClass(p, t, k => isMember(p, k))) {
      const allowed = allowedOf(p)
      const share = shareOf(p, t)
      const lv = gainedOf(allowed, mx(share, x))
      if (!lv.length) return {}
      const sureLv = gainedOf(allowed, mx(share, xs))
      const shareLv = gainedOf(allowed, share)
      const gained: JudgedAccess['gained'] = {}
      for (const l of lv) {
        const reasons = [
          ...(sureLv.includes(l) ? [] : unsureReasons(l === '읽기' ? fl?.r.get(t) : fl?.w.get(t))),
          ...(org === 'unknown' ? ['조직 경계 모름'] : []),
        ]
        gained[l] = { certainty: !sureLv.includes(l) || reasons.length ? '미확정' : '확정', ...(reasons.length ? { reasons } : {}), ...(shareLv.includes(l) ? { share: true as const } : {}) }
      }
      return gained
    }
    const dj = get(D.get(p), t)
    const lv = gainedOf(dj, x)
    if (!lv.length) return {}
    const sureLv = gainedOf(dj, xs)
    const weak = weakOf.get(p)!
    const unknown = unknownD(p, t) || weak.some(q => unknownD(q, t))
    const kept = (also: string[]) => (also.length ? gainedOf(also.reduce((m, q) => mx(m, get(D.get(q), t)), dj), x) : lv)
    const keptWeak = kept(weak)
    const outside = org === 'unknown'
    const gained: JudgedAccess['gained'] = {}
    for (const l of lv) {
      const reasons = [
        ...(sureLv.includes(l) ? [] : unsureReasons(l === '읽기' ? fl?.r.get(t) : fl?.w.get(t))),
        ...(unknown ? ['직접 수준 모름'] : []),
        ...(keptWeak.includes(l) ? [] : ['같은 사람 연결 약함']),
        ...(outside ? ['조직 경계 모름'] : []),
      ]
      gained[l] = !sureLv.includes(l) || reasons.length ? { certainty: '미확정', ...(reasons.length ? { reasons } : {}) } : { certainty: '확정' }
    }
    return gained
  }
  /** 사람 하나의 대상 하나에서 파생 접근을 준 연동 지점 */
  const pointsOf = (p: string, t: string, x: Acc, xs: Acc, fl: FlagMaps | undefined, fls: FlagMaps | undefined): JudgedAccess['points'] => {
    const points: JudgedAccess['points'] = {}
    // 판정 행과 같은 고리 정리
    if (x[0]) points.r = pointAt(p, t, fl?.r.get(t), false)
    if (x[1]) points.w = pointAt(p, t, fl?.w.get(t), false)
    if (xs[0]) points.rs = pointAt(p, t, fls?.r.get(t), true)
    if (xs[1]) points.ws = pointAt(p, t, fls?.w.get(t), true)
    for (const k of Object.keys(points) as Array<keyof typeof points>) if (points[k] === undefined) delete points[k]
    return points
  }
  const access = function* (): Generator<JudgedAccess, void> {
    for (const p of P) {
      const all = ix.directReach(`person~${p}`, liveOf(p))
      const sure = DP.get(p)!.table()
      // 표 전체를 사람 하나씩 합쳐 쓴다(파생 표 묶음 참조). 파생을 계산하지 않은 사람은 표가 없다
      const tb = tables(p)
      const dv = tb?.dv, dvs = tb?.dvs, fl = tb?.fl, fls = tb?.fls
      const targets = new Set([...all.keys(), ...sure.keys(), ...(dv?.keys() ?? [])])
      for (const t of targets) {
        const ds = get(sure, t)
        const d = mx(get(all, t), ds)
        const x = get(dv, t), xs = get(dvs, t)
        if (!d[0] && !d[1] && !x[0] && !x[1]) continue
        yield { person: p, target: t, direct: d, directSure: ds, derived: x, derivedSure: xs, points: pointsOf(p, t, x, xs, fl, fls), gained: gainOf(p, t, x, xs, fl) }
      }
    }
  }
  // 판정 상태(파생 표, 기억 표, 색인)를 붙잡지 않는 조각으로 떼어 낸다. 보유 주체 표(all, sure), 소속 줄, 예외 줄, 계정 묶음만 담는다
  const accessV2Part = (shared = new Map<string, AccessException>()): DetachedAccessV2 => {
    // 보유 주체마다 한 번: 닿는 대상과 수준(확정과 모름 근거 전부 direct, 확정만 directSure)
    const holders: DetachedAccessV2['holders'] = []
    const seen = new Set<object>()
    for (const p of P) {
      for (const { holder } of DP.get(p)!.contribs) {
        if (seen.has(holder)) continue
        seen.add(holder)
        holders.push({ key: holder.key, all: holder.all, sure: holder.sure })
      }
    }
    const members: MemberRow[] = []
    for (const p of P) {
      const cs = DP.get(p)!.contribs
      for (let i = 0; i < cs.length; i++) members.push({ person: p, ord: i, account: cs[i].account, holder: cs[i].holder.key })
    }
    // 보유 주체로 만들 수 없는 값: 파생 접근, 연동 지점, 신규 권한. 신규 권한은 파생 접근이 있거나(조직 안),
    // 조직 밖 사람이 직접 공유(share)로 선 수준이 있을 때만 생기므로 그 대상만 본다
    const exceptions: ExceptionRow[] = []
    for (const p of P) {
      const tb = tables(p)
      const dv = tb?.dv, dvs = tb?.dvs, fl = tb?.fl, fls = tb?.fls
      const targets = new Set<string>(dv?.keys() ?? [])
      if (boundary(p) !== 'in') for (const t of DP.get(p)!.table().keys()) targets.add(t)
      for (const t of targets) {
        const x = get(dv, t), xs = get(dvs, t)
        const gained = gainOf(p, t, x, xs, fl)
        // 파생 접근이 없고 신규 권한도 없는 대상은 줄이 직접 권한뿐이다(보유 주체 줄로 풀린다)
        if (!x[0] && !x[1] && !Object.keys(gained).length) continue
        const row = exceptionOf({ derived: x, derivedSure: xs, points: pointsOf(p, t, x, xs, fl, fls), gained })
        if (row) exceptions.push({ person: p, target: t, row: shareException(shared, row) })
      }
    }
    const accounts = Object.fromEntries(P.filter(p => accountsOf(p).length > 1).sort().map(p => [p, [...accountsOf(p)].sort()]))
    return { holders, members, exceptions, accounts }
  }
  const accessV2 = (): AccessV2Rows => detachedAccessV2([accessV2Part()])
  // 신원 권한 표는 판정이 끝나면 놓는다(규모가 크면 신원마다 한 벌씩 쌓인다). 조치 지점 확인은 이 색인의 표를 나눠 쓰므로 그때는 놓지 않는다
  if (!opts.directFrom) ix.releaseGrants()
  // 조치의 관리자 신뢰도 판정과 같은 규칙: 계정의 사람이 그 대상의 테넌트(같은 SaaS)를 관리할 때만. 같은 SaaS 의 다른 테넌트(다른 GCP 프로젝트) 권한은 조치 대상
  // 판정하는 사람마다 관리하는 테넌트 안 대상(같은 SaaS)을 미리 모은다. 결과가 직접 권한 표, 파생 표 같은 판정 중간 값을 붙잡지 않는다
  const trustScope = new Map<string, Set<string>>()
  const scopeOfTenant = (a: string): Set<string> => {
    let sc = trustScope.get(a)
    if (!sc) {
      sc = new Set(tenantDesc(a))
      for (const m of membersOf(a)) if (node(m)?.provider === node(a)?.provider) sc.add(m)
      trustScope.set(a, sc)
    }
    return sc
  }
  const trustByAccount = new Map<string, Set<string>[]>()
  for (const p of PJ) {
    if (p === EVERYONE || boundary(p) !== 'in') continue
    const ts = adminTenants(p)
    if (!ts.length) continue
    const scopes = ts.map(scopeOfTenant)
    for (const k of accountsOf(p)) trustByAccount.set(k, scopes)
  }
  const trustedAt = trustCheckOf(trustByAccount)
  trustBy.set(trustedAt, trustByAccount)
  return { threats: out, trace: [...traces.values()], callers, excluded, holders, holderAccounts, reach, derivedAt, access, accessV2, accessV2Part, accountsOf, trusted: trustedAt, releaseGapRows: () => holderIndex.release() }
}

/**
 * 자동화가 고정 실행 신원의 직접 권한으로 대상에 닿는가(사람과 상관없다). 확실: 실행 신원 사슬이 확실하고 신원의 확정 권한이 그 수준.
 * 수준 모르는 역할처럼 신원 권한에 「모름」이 닿으면 수준이 모자라도 미확정으로 답한다
 */
function autoDerivedAt(ix: Index, account: string, cap: 'read' | 'write' | 'admin', t: string): DerivedAnswer | undefined {
  const d: 0 | 1 = cap === 'read' ? 0 : 1
  const lim = cap === 'read' ? 1 : cap === 'write' ? 2 : 3
  const need = d === 0 ? 'r' as const : lim >= 3 ? 'a' as const : 'w' as const
  let best: DerivedAnswer | undefined
  for (const r of ix.outOf('실행 신원', account)) {
    if (!isFixed(r)) continue
    const has = ix.identityAt(r.to, t)[d] >= lim
    if (!has && !ix.direct(r.to).unknownAt(t)) continue
    const sure = has && !r.chainUnsure?.length && get(ix.direct(r.to).sure, t)[d] >= lim
    if (best && (best.sure || !sure)) continue
    best = { sure, point: account, hops: [{ kind: '실행 신원', from: account, to: r.to }, { kind: '권한', from: r.to, to: t, need }] }
  }
  return best
}

/** 판정 줄 차원이 담는 차원 */
const DIMS = { r: ['r'], w: ['w'], rw: ['r', 'w'] } as const

/** 판정 유형 이름들. 미확정 표시를 떼고 합친 이름(a+b)을 나눈다 */
const baseTypes = (ty: string[]): string[] => ty.flatMap(x => x.replace(/^미확정:/, '').split('+'))

/**
 * 읽기와 쓰기가 한 판정으로 합쳐지면 이 순서로 앞선 단계를 경로로 쓴다(옛 경로 복원이 이유 이름을 본 순서).
 * 순서가 같으면 쓰기 단계. 읽기만 준 신원은 쓰기를 설명하지 못한다
 */
const STEP_ORDER: Record<Step['kind'], number> = { '실행 신원': 0, '자동화 편집': 0, '자격 보관': 1, '데이터 흐름': 2, 효과: 3, '접속자 권한 차용': 4 }
const firstStep = (r?: Step, w?: Step): Step | undefined => (!r ? w : !w ? r : STEP_ORDER[r.kind] < STEP_ORDER[w.kind] ? r : w)

/** 대표 유형 순서(threat_types.yaml order). 미확정 표시가 붙은 합친 이름은 그 안의 가장 앞선 유형으로 센다 */
function rank(type: string): number {
  const i = TYPE_ORDER.findIndex(n => type.includes(n))
  return i < 0 ? TYPE_ORDER.length : i
}

function parseLabel(label: string): Pick<JudgedThreat, 'types' | 'certainty'> {
  let certainty: JudgedThreat['certainty'] = '확정'
  let t = label
  if (t.startsWith('미확정:')) { certainty = '미확정'; t = t.slice('미확정:'.length) }
  return { types: t.split('+'), certainty }
}
