// 조치 지점 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 8절 cuts[])
//
// 조치 지점은 바꾸면 위협이 실제로 닫히는 설정이다. 경로 그림의 간선에서 고르지 않고, 다시 판정해서 찾는다.
//  1. 후보: 그 위협의 사람에서 접근이 퍼지는 방향으로 닿고, 대상까지 이어지는 노드 사이의 간선 전부(사람이 바뀔 수 있는 모든 경로)
//  2. 후보를 묶음으로 지우고 같은 연결 요소를 다시 판정한다. 같은 사람이 같은 대상에서 같은 접근을 다시 얻으면 그 사람은 열림.
//     같은 접근은 데이터 흐름으로 온 데이터 반출이면 데이터 반출, 그 밖은 같은 차원(읽기, 쓰기 이상)이다. 조직 밖 사람의 비인가 접근에 같이 붙은 데이터 반출은 차원으로 본다. 기준선이 바뀌어 비인가 접근이 권한 상승으로 바뀌어도 열림
//     간선을 지우면 접근은 줄기만 하므로, 묶음을 지워도 열린 사람은 묶음 안 어느 간선 하나를 지워도 열려 있다. 닫힌 사람이 있는 묶음만 반으로 나눠 다시 본다.
//     끝에 남는 간선 하나는 그 간선만 지운 판정이라 정확하다(닫힌 사람 수 closes)
//  3. 보안 담당자가 업무를 멈추지 않고 바꿀 설정만 조치 지점으로 낸다(remedyOf, 2026-12-02 결정).
//     자동화가 하는 일(효과), 트리거 자원의 호출, 중간 전달 구간, 자동화가 쓰는 토큰 교체, 트리거 자원에 대한 사람 권한,
//     신뢰하는 관리자의 권한, 대상 계정 자신은 닫혀도 내지 않는다
//  4. 하나로 다 안 닫히면, 가장 많이 닫는 간선을 지운 그래프에서 남은 사람을 닫는 간선을 다시 찾아 최대 3개까지 함께 지우는 조합을 찾는다.
//     함께 지운 판정으로 모두 닫힐 때만 낸다
//  퇴사 뒤 남은 활성 계정의 묶은 위협(assemble.ts mergeLeftover)은 그 계정의 간선을 모두 지운 판정으로 확인하고 계정 비활성화 하나만 낸다
// 조치는 간선 종류와 양 끝 노드 종류로만 정한다(SaaS 이름 없음). 화면은 action 코드와 객체 키로 문장을 만든다.
import type { ThreatCutV2, ThreatHop, ThreatV2 } from './contract'
import { Index, judge, others, sortEdges, type JudgeEdge, type JudgeGraph, type JudgedThreat, type TrustCheck } from './judge'
import { edgesFrom, edgesTo } from './edgeIndex'
import { THREAT_TYPES, VISIBILITY_SCOPED } from '../../ontology/generated'
import { EVERYONE } from '../v2/engine/relationEffects'
import { headcountOf } from './threatGap'

const EXFIL: string = THREAT_TYPES.find(t => t.id === 'data_exfiltration')!.name
const UNAUTH: string = THREAT_TYPES.find(t => t.id === 'unauthorized_access')!.name
/**
 * 판정 줄이 연 접근. 데이터 흐름으로 온 데이터 반출은 그 유형(x), 그 밖은 차원(읽기 r, 쓰기 이상 w). 유형 이름만으로는 읽기와 쓰기를 못 가른다.
 * 조직 밖 사람의 비인가 접근에 같이 붙은 데이터 반출(2026-12-07 결정)은 그 접근 자체라 차원으로만 본다. x 로 열면 다른 연동 지점의 같은 사람 줄이 겹쳐 닫히지 않는다.
 * 흐름 반출인지는 줄 전체가 아니라 판정이 표시한 flowOut 으로 가른다. 흐름 반출 읽기와 조직 밖 사람 쓰기가 한 줄로 합쳐져도 x 를 연다(적대적 검증)
 */
const opensOf = (x: JudgedThreat): string[] => {
  const x0 = x.flowOut || !x.types.includes(UNAUTH) ? ['x'] : []
  return x.types.flatMap(ty => (ty === EXFIL ? x0 : x.dim === 'rw' ? ['r', 'w'] : [x.dim]))
}

export type CutAction =
  | 'limit-callers'      // 호출: 사람 묶음(테넌트, 그룹, 누구나)이 연동 지점을 부를 수 있는 범위를 좁힘
  | 'remove-member'      // 소속: 그룹, 채널 구성원에서 뺌
  | 'reduce-grant'       // 권한: 사람의 대상 권한을 줄임
  | 'caller-identity'    // 실행 신원: 자동화가 도는 계정을 권한이 좁은 신원으로 교체(화면 「실행 신원 교체」)
  | 'fixed-identity'     // 실행 신원: 접속자 권한 대신 작성자 권한으로 실행(접속자 권한 자기 간선)
  | 'change-destination' // 데이터 흐름: 받는 곳을 바꿈(받는 곳으로 들어가는 마지막 구간)
  | 'remove-credential'  // 자격증명: 자원에 든(사람에게 드러난) 자격증명을 빼고 교체
  | 'make-private'       // 공개 범위: 테넌트 전체가 읽는 공개 채널을 비공개로 바꿈
  | 'disable-account'    // 퇴사 뒤 남은 활성 계정: 계정 비활성화

export interface ThreatCut extends ThreatCutV2 {
  action: CutAction
  with?: { at: ThreatHop; action: CutAction }[]
}

/** 그래프마다 자동화가 그 신원으로 도는 노드(자동화에서 실행 신원 간선을 따라 닿는 노드, 자기 간선 제외. 사슬 끝까지) */
const RUN_AS = new WeakMap<JudgeGraph, ReadonlySet<string>>()
function runAsOf(g: JudgeGraph): ReadonlySet<string> {
  let s = RUN_AS.get(g)
  if (!s) {
    const next = new Map<string, string[]>()
    for (const e of g.edges) if (e.kind === '실행 신원' && e.from !== e.to) push(next, e.from, e.to)
    const seen = new Set<string>()
    const stack = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'auto').flatMap(k => next.get(k) ?? [])
    while (stack.length) { const k = stack.pop()!; if (seen.has(k)) continue; seen.add(k); for (const nxt of next.get(k) ?? []) stack.push(nxt) }
    s = seen
    RUN_AS.set(g, s)
  }
  return s
}

/** 그래프마다 트리거 자원(자동화를 부르는 내용 객체: 설문지, 시트, Jira 프로젝트 등) */
const TRIGGERS = new WeakMap<JudgeGraph, ReadonlySet<string>>()
function triggersOf(g: JudgeGraph): ReadonlySet<string> {
  let s = TRIGGERS.get(g)
  if (!s) {
    s = new Set(g.edges.filter(e => e.kind === '호출' && g.nodes[e.from]?.kind === 'res' && g.nodes[e.from]?.cls !== 'control' && g.nodes[e.to]?.kind === 'auto').map(e => e.from))
    TRIGGERS.set(g, s)
  }
  return s
}

const EVENT = new WeakMap<JudgeGraph, Map<string, boolean>>()
/**
 * 자원 이벤트(시트 수정, 이슈 생성)로만 도는 자동화. 부르는 곳이 모두 자원이고 처리 코드를 아는 자동화(봇 명령 같은 outsideLogic 아님).
 * 자동화가 그 계정으로 도는 주인이 직접 돌린 기록은 다른 사람이 부르는 길이 아니라 보지 않는다
 */
function eventDriven(g: JudgeGraph, a: string): boolean {
  let m = EVENT.get(g)
  if (!m) EVENT.set(g, (m = new Map()))
  let v = m.get(a)
  if (v === undefined) {
    const n = g.nodes[a]
    const own = new Set(edgesFrom(g, '실행 신원', a).map(e => e.to))
    const callers = edgesTo(g, '호출', a).filter(e => !own.has(e.from))
    v = n?.kind === 'auto' && !n.outsideLogic && callers.length > 0 && callers.every(e => g.nodes[e.from]?.kind === 'res')
    m.set(a, v)
  }
  return v
}

/** 자동화를 관리 수준으로 가진 사람(작성자, 주인). 작성자 권한 실행은 배포한 사람 권한으로 돈다(USER_DEPLOYING) */
const ownersOf = (g: JudgeGraph, auto: string): string[] =>
  edgesTo(g, '권한', auto).filter(e => e.level === 'admin' && g.nodes[e.from]?.kind === 'person').map(e => e.from)

/** 권한이 게시뿐인 신원(웹훅). 좁힐 권한이 없다 */
const postOnly = (g: JudgeGraph, id: string): boolean => {
  const gs = edgesFrom(g, '권한', id)
  return gs.length > 0 && gs.every(e => e.level === 'post')
}

/** 테넌트 전체 열람을 정하는 공개 범위 속성의 근거 id(edges.ts 공개 여부로 정해지는 열람) */
const VISIBILITY_REFS: ReadonlySet<string> = new Set(VISIBILITY_SCOPED.map(v => `${v.provider}.${v.objectType}.${v.property}`))

/**
 * 간선 하나를 조치 지점으로 낼 때의 조치. undefined 면 닫혀도 내지 않는다(2026-12-02 결정).
 *  효과: 자동화가 하는 일 자체라 내지 않는다
 *  호출: 사람 묶음(테넌트, 그룹, 누구나)이 부르는 것만. 트리거 자원(설문지, 시트, 채널)과 사람 한 명의 호출 기록은 업무 연결이라 내지 않는다
 *  데이터 흐름: 사람이 읽는 받는 곳(내용 객체, 받는 계정)으로 들어가는 마지막 구간만 목적지 변경. 자동화, 자격증명, 연동 지점 같은 제어 객체로 가는 앞 구간은 전달 경로라 내지 않는다.
 *    목적지 변경은 보내는 신원이 그 받는 곳에 가진 권한(웹훅의 게시 권한)도 함께 없앤 판정으로 확인한다(addCuts)
 *  실행 신원: 접속자 권한 자기 간선은 작성자 권한 실행. 작성자(그 자동화를 관리로 가진 사람)가 신뢰하는 관리자면 모든 접속자가 관리자 권한을 빌리게 되어 내지 않는다.
 *    자동화가 도는 계정, 토큰은 권한이 좁은 신원으로 바꾸는 실행 신원 교체. 같은 권한의 새 토큰으로 바꾸는 자격증명 교체는 접근이 남아 내지 않는다.
 *    게시만 하는 신원(웹훅)은 좁힐 권한이 없어 실행 신원 교체 대신 목적지 변경이 맡는다(2026-12-03 결정)
 *  공개 범위: 테넌트 전체 열람은 비공개 전환
 *  그 밖(소속, 권한, 범위): 설정으로 회수할 수 있는 간선(revocable)만. 구성원 관계로 받은 권한은 구성원에서 빼기.
 *  자원에 든 자격증명(사람에게 드러난 토큰)은 자동화가 쓰는 것이어도 빼고 교체한다.
 *  신뢰하는 관리자의 권한과 대상 계정 자신의 소속, 권한은 내지 않는다.
 *  트리거 자원(자동화를 부르는 내용 객체)에 대한 조직 안 사람과 사람 묶음(그룹, 테넌트)의 소속, 권한은 업무라 줄이면 일을 못 해 내지 않는다(2026-12-03 결정).
 *  조직 밖 사람이 공유받은 권한, 신원이나 토큰의 권한은 그대로 조치 대상이다.
 *  자동화 자신의 권한(자동화와, 자동화가 그 신원으로 도는 봇, 웹훅, 토큰, 주인 계정의 소속, 권한, 범위)은 줄이면 업무가 멈춰 내지 않는다.
 *  그 자리는 실행 신원 교체와 사용자 제한이 맡는다(2026-12-03 결정). accounts 는 그 위협의 사람 계정(같은 사람 포함)
 */
export function remedyOf(g: JudgeGraph, e: JudgeEdge, trusted: TrustCheck, targets: ReadonlySet<string>, accounts: ReadonlySet<string> = new Set()): CutAction | undefined {
  const from = g.nodes[e.from]
  const to = g.nodes[e.to]
  switch (e.kind) {
    case '효과': return undefined
    // 자원 이벤트로만 도는 자동화는 트리거 자원의 호출이 호출 제한(2026-12-07 결정). 트리거 자원의 직원 권한은 줄이지 않는다
    case '호출': return e.from === EVERYONE || from?.kind === 'tenant' || from?.kind === 'group' || (from?.kind === 'res' && eventDriven(g, e.to)) ? 'limit-callers' : undefined
    // 받는 곳 변경은 흐름의 마지막 구간만(2026-12-02 결정). 받은 곳이 다시 흘려보내면 중간 구간이다
    case '데이터 흐름': return ((to?.kind === 'res' && to.cls !== 'control') || to?.kind === 'person') && edgesFrom(g, '데이터 흐름', e.to).length === 0 ? 'change-destination' : undefined
    case '실행 신원':
      if (e.from === e.to) return e.mode === 'caller' && !ownersOf(g, e.from).some(p => trusted(p, e.from)) ? 'fixed-identity' : undefined
      // 자동화가 도는 계정, 토큰은 권한이 좁은 신원으로 교체(2026-12-03 결정). 게시만 하는 신원은 목적지 변경이 맡는다
      // 자원 이벤트로만 도는 자동화는 호출 제한만 낸다(2026-12-07 결정)
      if (from?.kind === 'auto') return postOnly(g, e.to) || eventDriven(g, e.from) ? undefined : 'caller-identity'
      // 같은 권한의 새 토큰으로 바꿔도 접근이 남는다. 자동화 사슬 밖 자격증명이 도는 토큰만 교체
      if (to?.credential || to?.kind === 'res') return runAsOf(g).has(e.from) ? undefined : 'remove-credential'
      // 토큰이 쓰는 계정처럼 자동화가 아닌 신원은 회수할 수 있거나 신뢰하는 관리자일 때만
      return e.revocable || trusted(e.to, e.from) ? 'caller-identity' : undefined
  }
  if (from?.kind === 'auto') return undefined
  // 자원에 든 자격증명은 자동화가 쓰는 토큰이어도 빼고 교체하면 그 자원을 읽는 사람 손에서 사라진다(자동화는 새 토큰으로 계속 돈다).
  // 자동화가 쓰는 토큰은 담은 곳이 사람이 읽는 자원일 때만
  if (e.kind === '범위' && from?.credential && (to?.kind === 'res' || !runAsOf(g).has(e.from))) return e.revocable ? 'remove-credential' : undefined
  // 그 위협의 사람 계정이 다른 자동화의 주인이어도 그 사람 자신의 권한은 조치 대상이다
  if (runAsOf(g).has(e.from) && !accounts.has(e.from)) return undefined
  if (e.kind === '권한' && from?.kind === 'tenant' && e.refs?.some(r => r.type === 'model' && VISIBILITY_REFS.has(r.id))) return 'make-private'
  if (!e.revocable) return undefined
  if ((e.kind === '소속' || e.kind === '권한') && (trusted(e.from, e.to) || targets.has(e.from))) return undefined
  // 트리거 자원에 대한 조직 안 사람과 사람 묶음(그룹, 테넌트)의 권한은 업무라 줄이지 않는다. 조직 밖 사람이 공유받은 것은 줄인다
  if ((e.kind === '소속' || e.kind === '권한') && triggersOf(g).has(e.to) && (from?.kind === 'group' || from?.kind === 'tenant' || (from?.kind === 'person' && from.org !== 'out' && from.org !== 'unknown'))) return undefined
  return e.kind === '소속' || e.member ? 'remove-member' : 'reduce-grant'
}

/** 직접 권한(judge.ts Index.direct, directAccess.ts)이 읽는 간선 종류 */
const DIRECT_KINDS: ReadonlySet<string> = new Set(['소속', '권한', '범위'])

/** 조합에 넣는 간선 수 상한 */
const MAX_WITH = 3
/** 위협 하나당 다시 판정 횟수 상한 */
export const MAX_REJUDGES_PER_THREAT = 200
/** 전체 검증 시간 상한 기본값(10분) */
const DEFAULT_CUTS_BUDGET_MS = 10 * 60 * 1000

class BudgetExceeded extends Error {}

/** 점에서 무방향으로 닿는 노드만 남긴 그래프. 판정은 연결 요소마다 따로라 결과가 같다 */
function componentOf(g: JudgeGraph, start: string, adj: Map<string, string[]>): JudgeGraph {
  const seen = new Set([start])
  const st = [start]
  while (st.length) for (const y of adj.get(st.pop()!) ?? []) if (!seen.has(y)) { seen.add(y); st.push(y) }
  const nodes: JudgeGraph['nodes'] = {}
  for (const k of seen) if (g.nodes[k]) nodes[k] = g.nodes[k]
  // 판정이 볼 간선 순서로 한 번 둔다. 지운 그래프는 이 순서를 지켜 다시 판정할 때 다시 정렬하지 않는다
  return { nodes, edges: sortEdges(g.edges.filter(e => seen.has(e.from))), ...(g.direct ? { direct: g.direct } : {}) }
}

function adjacency(g: JudgeGraph): Map<string, string[]> {
  const adj = new Map<string, string[]>()
  const link = (a: string, b: string) => { push(adj, a, b); push(adj, b, a) }
  for (const e of g.edges) { link(e.from, e.to); if (e.via) link(e.from, e.via); for (const p of e.gate ?? []) link(e.from, p) }
  for (const [k, n] of Object.entries(g.nodes)) for (const q of [...others(n.same), ...others(n.weak)]) link(k, q)
  return adj
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const l = m.get(k)
  if (l) l.push(v)
  else m.set(k, [v])
}

/** 간선 하나가 접근을 옮기는 방향. 데이터 흐름은 받는 쪽에서 보내는 쪽으로(읽기가 거슬러 감), 범위는 위에서 아래로 */
const ends = (e: JudgeEdge): [string, string] => (e.kind === '데이터 흐름' || e.kind === '범위' ? [e.to, e.from] : [e.from, e.to])

/** 같은 종류, 같은 양 끝 간선은 한 조치 지점(한 관계를 회수하면 같은 두 객체 사이 같은 종류 부여를 함께 본다) */
const hopKey = (e: { kind: string; from: string; to: string }) => `${e.kind}\u0000${e.from}\u0000${e.to}`

/**
 * 접근이 퍼지는 방향의 이웃. 판정 규칙에서 닿을 수 있는 쪽을 빠짐없이 넣는다(넓게 잡아도 후보가 늘 뿐 결과는 같다).
 *  데이터 흐름을 옮기는 자동화: 받는 쪽에서 그 자동화로(자동화의 실행 신원이 보내는 쪽을 읽어야 흐른다)
 *  접속자 권한 자동화: 그 자동화에서 호출자 계정으로(고친 사람이 호출자의 직접 접근을 빌린다)
 */
function arcs(g: JudgeGraph, callers: Map<string, Set<string>>): { fwd: Map<string, string[]>; bwd: Map<string, string[]> } {
  const fwd = new Map<string, string[]>()
  const bwd = new Map<string, string[]>()
  const arc = (a: string, b: string) => { push(fwd, a, b); push(bwd, b, a) }
  for (const e of g.edges) {
    const [a, b] = ends(e)
    arc(a, b)
    if (e.via) arc(e.to, e.via)
  }
  for (const [a, qs] of callers) for (const q of qs) for (const k of [q, ...others(g.nodes[q]?.same)]) arc(a, k)
  return { fwd, bwd }
}

function reach(starts: Iterable<string>, m: Map<string, string[]>): Set<string> {
  const seen = new Set(starts)
  const st = [...seen]
  while (st.length) for (const y of m.get(st.pop()!) ?? []) if (!seen.has(y)) { seen.add(y); st.push(y) }
  return seen
}

const toHop = (e: JudgeEdge): ThreatHop => ({ kind: e.kind, from: e.from, to: e.to })

export interface CutOptions {
  verify?: boolean
  /** verify 를 끈 이유. 주면 조치 지점을 계산할 위협마다 cutsSkipped 로 남긴다(조치 지점이 없는 것과 가린다) */
  skipped?: 'off' | 'scale'
  /** 앞선 전체 판정의 접속자 권한 자동화 호출자. 없으면 여기서 한 번 판정한다 */
  callers?: Map<string, Set<string>>
  /** 관리자 신뢰(JudgeResult.trusted). 계정이 신뢰받는 대상에 대한 그 계정의 소속, 권한은 줄이라고 하지 않는다 */
  trusted?: TrustCheck
  /** 퇴사 뒤 남은 활성 계정(boundary.ts). 이 계정으로 묶은 위협은 계정 비활성화로 확인한다 */
  leftover?: ReadonlySet<string>
  /** 다시 판정 그래프 범위(기본 threat: 위협 부분 그래프, component: 연결 요소 전체 — 시험 비교용) */
  scope?: 'threat' | 'component'
  /** 위협 하나당 다시 판정 횟수 상한(기본 MAX_REJUDGES_PER_THREAT) */
  maxRejudges?: number
  /** 전체 검증 시간 상한 ms(기본 AEGI_CUTS_BUDGET_MS 또는 10분) */
  budgetMs?: number
}

export function addCuts(g: JudgeGraph, threats: ThreatV2[], opts: CutOptions = {}): void {
  if (!opts.verify) {
    for (const t of threats) {
      t.cuts = []
      if (opts.skipped && t.primaryType !== '추적성 상실') t.cutsSkipped = opts.skipped
    }
    return
  }
  const scope = opts.scope ?? 'threat'
  const maxRejudges = opts.maxRejudges ?? MAX_REJUDGES_PER_THREAT
  const envBudget = process.env.AEGI_CUTS_BUDGET_MS
  const budgetMs = opts.budgetMs ?? (envBudget !== undefined && envBudget !== '' && Number.isFinite(Number(envBudget)) ? Number(envBudget) : DEFAULT_CUTS_BUDGET_MS)
  const startedAt = Date.now()
  const whole = opts.callers && opts.trusted ? undefined : judge(g)
  const callers = opts.callers ?? whole!.callers
  const trusted = opts.trusted ?? whole!.trusted
  const adj = scope === 'component' ? adjacency(g) : undefined
  const comps = new Map<string, JudgeGraph>()
  const compOf = (k: string) => {
    let c = comps.get(k)
    if (!c) { c = componentOf(g, k, adj!); for (const n of Object.keys(c.nodes)) comps.set(n, c) }
    return c
  }
  const { fwd, bwd } = arcs(g, callers)

  // 부분 그래프 구성을 위한 그래프 색인(한 번만 생성)
  const edgesByFrom = new Map<string, JudgeEdge[]>()
  const edgesByTo = new Map<string, JudgeEdge[]>()
  const directFwd = new Map<string, string[]>()
  const directBwd = new Map<string, string[]>()
  const scopeChildren = new Map<string, string[]>()
  const sameAdj = new Map<string, string[]>()
  if (scope === 'threat') {
    for (const e of g.edges) {
      push(edgesByFrom, e.from, e)
      push(edgesByTo, e.to, e)
      if (DIRECT_KINDS.has(e.kind)) {
        const [a, b] = ends(e)
        push(directFwd, a, b)
        push(directBwd, b, a)
      }
      if (e.kind === '범위') push(scopeChildren, e.to, e.from)
    }
    for (const [k, n] of Object.entries(g.nodes)) {
      for (const q of others(n.same)) { push(sameAdj, k, q); push(sameAdj, q, k) }
    }
  }

  // 담당(stewardOf)의 tenantWide 판정 보조: 테넌트 전체 그룹이 아니면 테넌트마다 비소속 증인 1명만 넣는다
  const tenantWideMemo = new Map<string, { wide: boolean; witnesses: [string, string][] }>()
  const tenantWideInfo = (grp: string): { wide: boolean; witnesses: [string, string][] } => {
    let info = tenantWideMemo.get(grp)
    if (info) return info
    const mem = new Set((edgesByTo.get(grp) ?? []).filter(e => e.kind === '소속').map(e => e.from))
    const tenants = new Set<string>()
    for (const m of mem) for (const e of edgesByFrom.get(m) ?? []) if (e.kind === '소속' && g.nodes[e.to]?.kind === 'tenant') tenants.add(e.to)
    let wide = false
    const witnesses: [string, string][] = []
    for (const tn of tenants) {
      const tPersons = (edgesByTo.get(tn) ?? []).filter(e => e.kind === '소속' && g.nodes[e.from]?.kind === 'person')
      const nonMember = tPersons.find(e => !mem.has(e.from))
      if (!nonMember) { wide = true; break }
      witnesses.push([nonMember.from, tn])
    }
    info = { wide, witnesses: wide ? [] : witnesses }
    tenantWideMemo.set(grp, info)
    return info
  }

  /**
   * 위협 하나를 다시 판정할 최소 부분 그래프.
   * judge(g, { persons: accounts, keepAll: true, callers, threatsOnly: true, directFrom }) 가 읽는 모든 노드·간선을 포함한다:
   *  1. F ∩ B: 사람 계정에서 접근이 퍼져 대상에 닿는 모든 경로(파생 접근, 호출자 차용, 데이터 흐름 via, 범위 조상, 관리자 신뢰 테넌트)
   *  2. same(대칭·이행): 같은 사람 대표(hub/키 순)와 경계(left/org/approved/owner) 유지
   *  3. weak(및 그 same): 조직 안 사람의 약한 연결 기준선 합치기(demote)와 직접 수준 모름(unknownD) 유지
   *  4. EVERYONE(@everyone)과 직접 권한(소속·권한·범위): DE 기준선, 공개 접수(publicIntake), 제어 객체 아래 내용(hides = scopeChildren) 유지
   *  5. 담당(stewardOf): 자동화 owners 와 GWS 조직 단위·초대 그룹 소속 및 tenantWide 증인 유지
   */
  const threatSubgraph = (accounts: Set<string>, targets: Set<string>, F: Set<string>, B: Set<string>): JudgeGraph => {
    const subNodes = new Set<string>()
    for (const k of accounts) subNodes.add(k)
    for (const u of F) if (B.has(u)) subNodes.add(u)
    for (const t of targets) subNodes.add(t)

    // 제어 객체 아래 내용(gapsOf hides)을 위한 범위 자손
    const descTargets = reach(targets, scopeChildren)
    for (const x of descTargets) subNodes.add(x)

    // 약하게 이어진 사람과 그 same 계정
    const weakAccounts = new Set<string>()
    for (const k of accounts) {
      for (const q of others(g.nodes[k]?.weak)) {
        if (!g.nodes[q] || weakAccounts.has(q)) continue
        for (const sq of reach([q], sameAdj)) if (g.nodes[sq]) { weakAccounts.add(sq); subNodes.add(sq) }
      }
    }

    if (EVERYONE in g.nodes) subNodes.add(EVERYONE)

    // accounts/weak/EVERYONE 의 B ∪ descTargets 에 대한 직접 권한(소속·권한·범위) 경로
    const directStarts = new Set<string>([...accounts, ...weakAccounts, ...(EVERYONE in g.nodes ? [EVERYONE] : [])])
    const dF = reach(directStarts, directFwd)
    const directTargets = new Set<string>([...B, ...descTargets])
    const dB = reach(directTargets, directBwd)
    for (const u of dF) if (dB.has(u)) subNodes.add(u)

    // 담당(stewardOf) 판단에 쓰이는 자동화 owners 와 GWS 조직 단위·그룹
    const stewardPeople = new Set<string>()
    let hasAuto = false
    for (const u of [...subNodes]) {
      const n = g.nodes[u]
      if (n?.kind !== 'auto') continue
      hasAuto = true
      for (const ow of n.owners ?? []) {
        if (!g.nodes[ow]) continue
        for (const sow of reach([ow], sameAdj)) if (g.nodes[sow]) { stewardPeople.add(sow); subNodes.add(sow) }
      }
    }
    if (hasAuto) {
      for (const k of [...accounts, ...stewardPeople]) {
        for (const e of edgesByFrom.get(k) ?? []) {
          if (e.kind !== '소속') continue
          const toNode = g.nodes[e.to]
          if (toNode?.provider !== 'gws') continue
          if (toNode.type === 'orgunit') { subNodes.add(e.to); continue }
          if (toNode.kind === 'group' && (e.addedBy === 'admin' || toNode.join === 'invited')) {
            subNodes.add(e.to)
            const tw = tenantWideInfo(e.to)
            if (tw.wide) {
              for (const te of edgesByFrom.get(k) ?? []) if (te.kind === '소속' && g.nodes[te.to]?.kind === 'tenant') subNodes.add(te.to)
            } else {
              for (const [w, tn] of tw.witnesses) { subNodes.add(w); subNodes.add(tn) }
            }
          }
        }
      }
    }

    const nodes: JudgeGraph['nodes'] = {}
    for (const u of subNodes) if (g.nodes[u]) nodes[u] = g.nodes[u]
    const subEdges: JudgeEdge[] = []
    for (const u of subNodes) {
      for (const e of edgesByFrom.get(u) ?? []) if (subNodes.has(e.to)) subEdges.push(e)
    }
    return { nodes, edges: sortEdges(subEdges), ...(g.direct ? { direct: g.direct } : {}), ...(g.logged ? { logged: g.logged } : {}) }
  }

  // 다시 판정 결과를 (그래프, 판정할 계정, 지운 간선)마다 한 번만 낸다. 한 간선만 지운 판정은 묶음 나누기 끝과 남은 연동 지점 확인이,
  // 같은 사람의 다른 위협은 처음 묶음이 같은 그래프를 다시 판정한다. 판정은 입력이 같으면 결과가 같다
  // 직접 권한이 읽는 간선을 지우지 않은 다시 판정은 그래프 색인의 직접 권한 계산을 함께 쓴다(Index 의 direct)
  const rejudged = new Map<JudgeGraph, { no: Map<JudgeEdge, number>; rows: Map<string, JudgedThreat[]>; ix?: Index }>()
  // 간선을 지운 다시 판정 결과는 지금 위협을 처리하는 동안만 두고 다음 위협으로 넘어갈 때 비운다
  const threatRows = new Map<JudgeGraph, Map<string, JudgedThreat[]>>()
  let threatRejudgeCount = 0
  const rejudge = (comp: JudgeGraph, accounts: Set<string>, removed: Set<JudgeEdge>): JudgedThreat[] => {
    let c = rejudged.get(comp)
    if (!c) rejudged.set(comp, (c = { no: new Map(comp.edges.map((e, i) => [e, i])), rows: new Map() }))
    const no = c.no
    const k = `${[...accounts].sort().join('\u0001')}\u0002${[...removed].map(e => no.get(e)!).sort((a, b) => a - b).join(',')}`
    let cache = c.rows
    if (removed.size) {
      let m = threatRows.get(comp)
      if (!m) threatRows.set(comp, (m = new Map()))
      cache = m
    }
    let rows = cache.get(k)
    if (!rows) {
      if (threatRejudgeCount >= maxRejudges || Date.now() - startedAt > budgetMs) throw new BudgetExceeded()
      threatRejudgeCount++
      const directFrom = [...removed].some(e => DIRECT_KINDS.has(e.kind)) ? undefined : (c.ix ??= new Index(comp))
      rows = judge({ ...comp, edges: removed.size ? comp.edges.filter(e => !removed.has(e)) : comp.edges }, { persons: accounts, keepAll: true, callers, threatsOnly: true, directFrom }).threats
      cache.set(k, rows)
    }
    return rows
  }

  for (const t of threats) {
    threatRejudgeCount = 0
    try {
    // 추적성 상실은 조치 지점 대신 기록 이름과 실행 가능 인원(trace)을 보인다(2026-12-02 결정)
    if (t.primaryType === '추적성 상실') continue
    if (Date.now() - startedAt > budgetMs) {
      t.cuts = []
      t.cutsSkipped = 'budget'
      continue
    }
    const persons = [...new Set(t.subjects.map(s => s.person))]
    const accounts = scope === 'threat'
      ? reach(persons, sameAdj)
      : new Set(persons.flatMap(p => [p, ...others(g.nodes[p]?.same)]))
    const targets = new Set(t.targets)
    const of = persons.length
    const F = reach(accounts, fwd)
    const B = reach(targets, bwd)
    const comp = scope === 'threat' ? threatSubgraph(accounts, targets, F, B) : compOf(t.point)

    // 퇴사 뒤 남은 활성 계정: 그 계정에서 나가는 간선을 모두 지운 판정(계정 비활성화)으로 닫히는지 본다
    const own = t.path.hops[0]
    if (own && own.from === t.point && opts.leftover?.has(t.point)) {
      const removed = new Set(comp.edges.filter(e => e.from === t.point))
      const open = new Set(rejudge(comp, accounts, removed).filter(x => persons.includes(x.person) && targets.has(x.target)).map(x => x.person))
      const closed = new Set(persons.filter(p => !open.has(p)))
      t.cuts = [{ at: { kind: own.kind, from: own.from, to: own.to }, action: 'disable-account', closes: closed.size, of, closed: headcountOf(closed), verified: closed.size === of }] satisfies ThreatCut[]
      continue
    }

    // 1. 후보: 사람에서 퍼져 닿고 대상까지 이어지는 노드 사이의 간선, 같은 두 객체 사이 같은 종류는 한 묶음
    const hops = new Map<string, JudgeEdge[]>()
    for (const e of comp.edges) {
      const [a, b] = ends(e)
      if (F.has(a) && B.has(b)) push(hops, hopKey(e), e)
    }

    // 이 위협이 연 접근(지우기 전 판정에서 이 연동 지점의 판정 줄)
    const opened = new Set(rejudge(comp, accounts, new Set()).filter(x => x.point === t.point && persons.includes(x.person) && targets.has(x.target)).flatMap(opensOf))
    /** 이 간선들을 지우고 다시 판정해 아직 열린 판정. 연동 지점과 상관없이 같은 사람, 같은 대상, 겹치는 접근이면 열림 */
    const openThreats = (removed: Set<JudgeEdge>, who: string[]) => {
      const w = new Set(who)
      return rejudge(comp, accounts, removed).filter(x => w.has(x.person) && targets.has(x.target) && opensOf(x).some(k => opened.has(k)))
    }
    const openAfter = (removed: Set<JudgeEdge>, who: string[]): Set<string> => new Set(openThreats(removed, who).map(x => x.person))

    /** 2. 묶음을 지워 닫힌 사람이 있으면 반으로 나눈다. 끝에 남은 묶음 하나가 닫는 사람 */
    const closers = (base: Set<JudgeEdge>, keys: string[], who: string[]): Map<string, Set<string>> => {
      const out = new Map<string, Set<string>>()
      const split = (ks: string[], ws: string[]) => {
        if (!ks.length || !ws.length) return
        const removed = new Set([...base, ...ks.flatMap(k => hops.get(k)!)])
        const open = openAfter(removed, ws)
        const closed = ws.filter(p => !open.has(p))
        if (!closed.length) return
        if (ks.length === 1) { out.set(ks[0], new Set(closed)); return }
        const h = ks.length >> 1
        split(ks.slice(0, h), closed)
        split(ks.slice(h), closed)
      }
      split(keys, who)
      return out
    }

    // 3. 보안 담당자가 바꿀 설정만(remedyOf). 묶음의 간선이 모두 그래야 하고, 조치는 묶음의 첫 간선으로 정한다
    const action = new Map<string, CutAction>()
    for (const [k, es] of hops) {
      const acts = es.map(e => remedyOf(g, e, trusted, targets, accounts))
      if (acts.every(Boolean)) action.set(k, acts[0]!)
    }
    // 목적지 변경은 보내는 신원(사람 아님)이 그 받는 곳에 가진 권한도 함께 없앤다. 웹훅은 받는 채널에 게시 권한으로 들어간다(2026-12-03 결정)
    for (const [k, act] of action) {
      if (act !== 'change-destination') continue
      const es = hops.get(k)!
      const { from, to } = es[0]
      const sender = g.nodes[from]?.kind
      if (sender === 'person' || sender === 'group' || sender === 'tenant') continue
      for (const x of comp.edges) if (x.kind === '권한' && x.from === from && x.to === to && !es.includes(x)) es.push(x)
    }
    const revocable = [...action.keys()].sort()
    const single = closers(new Set(), revocable, persons)
    const cut = (keys: string[], closed: ReadonlySet<string>): ThreatCut => {
      const closes = closed.size
      const [head, ...rest] = keys.map(k => toHop(hops.get(k)![0]))
      const act = (h: ThreatHop) => action.get(hopKey(h))!
      // 다 안 닫히면 남은 사람이 어느 연동 지점으로 남는지 한 번 더 판정해 적는다
      const remain = closes < of
        ? [...new Set(openThreats(new Set(keys.flatMap(k => hops.get(k)!)), persons).map(x => x.point))].filter(p => p !== t.point).sort()
        : []
      return {
        at: head, action: act(head), ...(rest.length ? { with: rest.map(h => ({ at: h, action: act(h) })) } : {}), closes, of, closed: headcountOf(closed), verified: closes === of,
        ...(remain.length ? { remainVia: remain } : {}),
      }
    }
    const onPath = new Set(t.path.hops.map(hopKey))
    // 다 닫는 것, 많이 닫는 것, 경로 그림에 있는 것, 키 순
    const rank = (a: [string, Set<string>], b: [string, Set<string>]) =>
      b[1].size - a[1].size || Number(onPath.has(b[0])) - Number(onPath.has(a[0])) || (a[0] < b[0] ? -1 : 1)
    const sorted = [...single].sort(rank)
    const cuts = sorted.map(([k, c]) => cut([k], c))

    // 4. 하나로 다 안 닫히면 조합. 하나로 닫히는 사람이 아무도 없으면(모두 다른 길이 있음) 경로 그림의 간선을 먼저 끊어 보고 가장 많이 닫는 짝을 고른다
    let first: [string, Set<string>] | undefined = sorted[0]
    if (!first && revocable.length) {
      const entries = new Set(t.subjects.map(s => s.entry).filter(Boolean))
      const starts = revocable.filter(k => onPath.has(k) || (entries.has(hops.get(k)![0].kind) && hops.get(k)![0].to === t.point))
      let gain = 0
      for (const k of starts) {
        const best = [...closers(new Set(hops.get(k)!), revocable.filter(x => x !== k), persons)].sort(rank)[0]
        if (best && best[1].size > gain) { gain = best[1].size; first = [k, new Set()] }
      }
    }
    if (!cuts.some(c => c.verified) && first) {
      const head = first
      const chosen = [head[0]]
      let open = persons.filter(p => !head[1].has(p))
      while (open.length && chosen.length < MAX_WITH) {
        const base = new Set(chosen.flatMap(k => hops.get(k)!))
        const more = [...closers(base, revocable.filter(k => !chosen.includes(k)), open)].sort(rank)
        if (!more.length) break
        chosen.push(more[0][0])
        open = open.filter(p => !more[0][1].has(p))
      }
      if (chosen.length > 1) {
        const left = openAfter(new Set(chosen.flatMap(k => hops.get(k)!)), persons)
        // 조합은 모두 닫을 때만 낸다. 일부만 닫는 조합은 서로 상관없는 간선 묶음이 되기 쉬워 조치로 권하지 않는다
        if (!left.size) cuts.unshift(cut(chosen, new Set(persons)))
      }
    }
    t.cuts = cuts
    } catch (e) {
      if (e instanceof BudgetExceeded) {
        t.cuts = []
        t.cutsSkipped = 'budget'
      } else throw e
    } finally {
      threatRows.clear()
      if (scope === 'threat') rejudged.clear()
    }
  }
  // 같은 간선(조합)이 모두 닫는 다른 위협 수. 조치 하나로 함께 닫히는 위협을 보인다
  const sig = (c: ThreatCutV2) => [c.at, ...(c.with ?? []).map(w => w.at)].map(hopKey).sort().join('')
  const full = new Map<string, number>()
  for (const t of threats) for (const c of t.cuts ?? []) if (c.verified) full.set(sig(c), (full.get(sig(c)) ?? 0) + 1)
  for (const t of threats) for (const c of t.cuts ?? []) {
    const n = (full.get(sig(c)) ?? 0) - (c.verified ? 1 : 0)
    if (n > 0) c.alsoCloses = n
  }
}
