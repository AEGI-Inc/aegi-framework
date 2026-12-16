// 위협 판정 V2(엔진 docs/spec/AEGI_THREAT_JUDGMENT_V2.md) 위협을 화면의 위협 모델로 옮긴다
//
// 화면의 위협은 엔진이 snap_findings 에 실은 새 위협 행(rule_id threat-v2)뿐이다. 없으면 위협은 0건이다.
// 경로(path.hops)와 사람(subjects)은 탐지 경로 그림(threatPathModel buildThreatV2Path)이 쓰도록 그대로 싣는다.
// 조치 후보(cuts)는 화면에 보이지 않고 AI 조치 도구(assistant/remediationTools.ts)가 근거로 읽도록 엔진 값 그대로 싣는다(2026-12-05).
// 판정 이유(reasons)는 판정 근거 확인 항목으로 옮긴다.
import { objectLabel } from '../detection/v2/scope'
import { collectorKindNoun, josa, kindNoun, kindNounFromKey, typeNoun } from '../utils/objectPhrase'
import type { EvidenceStore } from '../model/evidence'
import type { GraphStoreV2 } from '../model/graph'
import type { AccessLevelV2, FindingV2, ThreatAccessGapV2, ThreatCutV2, ThreatHeadcountV2, ThreatPathV2, ThreatSubjectV2, ThreatTypeNameV2 } from '../model/findingV2'
import { headcountText, subjectParticle } from './headcount'
import { providerName } from './providers'
import { OUTSIDE_NAME, pointKindName, pathGroupKey, targetKindName, targetsMixed, withoutKindPrefix } from './threatPathGroup'
import { everyoneKindAt, everyoneLabel, threatEveryoneLabel } from './everyone'
import type { Provider } from '../model/object'

export type ThreatTypeV2 = ThreatTypeNameV2

export interface ThreatV2 {
  id: string
  fingerprint: string
  point: string
  target: string
  targets: string[]
  primaryType: ThreatTypeV2
  types: ThreatTypeV2[]
  /** 확정 위협 안에서 미확정 경로에서만 나온 유형 */
  unconfirmedTypes?: ThreatTypeV2[]
  /** 확정 위협 안에서 어느 사람에게서도 확정되지 않은 수준(엔진 contract.ts, 2026-11-19). 유형 이름이 같아도 미확정 읽기, 쓰기가 보이게 한다 */
  unconfirmedLevels?: AccessLevelV2[]
  occurrence: '발생 가능' | '발생'
  certainty: '확정' | '미확정'
  reasons: string[]
  path?: { hops: ThreatPathV2['hops'] }
  subjects: ThreatSubjectV2[]
  /** 화면 인원(엔진 contract.ts, 2026-11-20). 누구나를 뺀 사람 수와 누구나 여부. 옛 게시 행과 추적성 상실에는 없다 */
  headcount?: ThreatHeadcountV2
  /** 조치 후보(엔진 cuts.ts). 형식은 model/findingV2.ts ThreatCutV2 */
  cuts?: ThreatCutV2[]
  /** 조치 지점을 계산하지 않은 이유(엔진 계약 cutsSkipped) */
  cutsSkipped?: 'budget' | 'scale' | 'off'
  /** Access Gap 벤(엔진 threatGap.ts). 비인가 접근, 권한 상승, 데이터 반출 위협에만 */
  accessGap?: ThreatAccessGapV2
  /**
   * 추적성 상실만(엔진 contract.ts, 2026-12-02). 감사 기록에 남는 실행 신원 runAs, 자동화 automations,
   * 그 이름으로 실행할 수 있는 사람 callers(부르는 자동화, 호출 자리 via), 화면 인원 headcount
   */
  trace?: {
    runAs: string[]
    automations: string[]
    callers: { person: string; automation: string; via?: { from: string; how: 'mem' | 'call' | 'level' | 'read' } }[]
    headcount: ThreatHeadcountV2
  }
}

export function isThreatV2(x: unknown): x is ThreatV2 {
  return !!x && typeof x === 'object' && typeof (x as ThreatV2).primaryType === 'string' && Array.isArray((x as ThreatV2).subjects)
}

/** 가상 노드(mail:계정, outside:주소)를 화면 객체로. 메일 내용은 계정으로 보여 준다 */
export function objectKeyOf(key: string): string | undefined {
  if (key.startsWith('mail:')) return key.slice('mail:'.length)
  if (key.startsWith('outside') || key.startsWith('attr:')) return undefined
  return key
}

/**
 * 엔진 판정 이유(reasons) 를 판정 근거 칸의 확인 항목으로. 모르는 값 때문에 생긴 사유는 미확인, 약한 근거는 추정.
 * group 은 판정 근거 표의 행: 권한을 얻는 경로, 얻는 권한 수준, 미수집, 추정
 */
type Check = NonNullable<FindingV2['checks']>[number]
/** 같은 사람 계정 연결 근거의 엔진 사유. 오탐 판정 재사용(exceptions/falsePositiveHints.ts)이 쓴다 */
export const IDENTITY_REASON_KEYS = ['같은 사람 연결 약함'] as const

/** 엔진 사유의 화면 문구. 문구로 저장된 옛 기록을 사유로 되돌릴 때 쓴다 */
export function reasonLabel(key: string): string {
  return REASON[key]?.label ?? key
}

const REASON: Record<string, Pick<Check, 'label' | 'state' | 'group'>> = {
  '실행 신원': { label: '고정 실행 신원의 권한을 빌림', state: 'confirmed', group: 'route' },
  '자동화 편집': { label: '자동화를 고쳐 실행 신원 권한을 얻음', state: 'confirmed', group: 'route' },
  '자격 보관': { label: '보관된 자격증명을 읽을 수 있음', state: 'confirmed', group: 'route' },
  '데이터 흐름': { label: '데이터 흐름으로 사본을 봄', state: 'confirmed', group: 'route' },
  효과: { label: '자동 반영으로 대상을 바꿈', state: 'confirmed', group: 'route' },
  조건: { label: '규칙 조건으로 그룹을 얻음', state: 'confirmed', group: 'route' },
  '직접 공유': { label: '조직 외부 계정에 직접 공유', state: 'confirmed', group: 'route' },
  '쓰기 이상': { label: '실행 신원에 수정 권한 있음', state: 'confirmed', group: 'level' },
  '게시 전용': { label: '게시만 할 수 있는 권한으로 얻음', state: 'confirmed', group: 'level' },
  관리: { label: '관리 권한을 새로 얻음', state: 'confirmed', group: 'level' },
  // 제어 객체 관리로 그 아래 못 읽던 내용을 읽게 됨(엔진 판정 사유, 2026-11-19)
  '아래 내용 읽기': { label: '관리 권한으로 아래 내용을 새로 읽음', state: 'confirmed', group: 'level' },
  읽기: { label: '실행 신원이 읽기만 가짐', state: 'confirmed', group: 'level' },
  '호출자 모름': { label: '호출할 수 있는 사람 미수집', state: 'unknown', group: 'unknown' },
  '능력 범위 모름': { label: '자동화 동작 범위 미수집', state: 'unknown', group: 'unknown' },
  '결과 반환 모름': { label: '자동화 결과가 호출자에게 돌아가는지 미수집', state: 'unknown', group: 'unknown' },
  '직접 수준 모름': { label: '기존 권한 수준 미수집', state: 'unknown', group: 'unknown' },
  '조직 경계 모름': { label: '받는 쪽 조직 경계 미수집', state: 'unknown', group: 'unknown' },
  '실행 신원 수준 모름': { label: '실행 신원 권한 수준 미수집', state: 'unknown', group: 'unknown' },
  '실행 기록 없음': { label: '실행 기록 없음', state: 'inferred', group: 'inferred' },
  '실행 신원 연결 추정': { label: '실행 신원 연결이 추정됨', state: 'inferred', group: 'inferred' },
  '같은 사람 연결 약함': { label: '같은 사람 계정 연결이 약함', state: 'inferred', group: 'inferred' },
  // 연결 없는 계정이 다른 직원과 같은 사람일 수 있어 그 직원 권한과 합치면 사라지는 유형(엔진 demote)
}

/** 표에 없는 사유는 문구 그대로 확인 항목으로 두고 경로 행에 넣는다 */
const reasonCheck = (r: string): Pick<Check, 'label' | 'state' | 'group'> => REASON[r] ?? { label: r, state: 'confirmed', group: 'route' }

function reasonChecks(t: ThreatV2): Check[] {
  return [
    ...t.reasons.map((r, i) => ({ id: `reason-${i}`, key: r, ...reasonCheck(r), detail: '' })),
    // 확정 위협이어도 미확정 경로에서만 나온 유형은 「추정」, 미확인으로 보인다
    ...(t.unconfirmedTypes ?? []).map((ty, i) => ({ id: `unconfirmed-${i}`, key: `unconfirmed-type:${ty}`, label: `${ty} 추정`, state: 'unknown' as const, group: 'inferred' as const, detail: '' })),
    // 유형 이름이 같아도(쓰기는 확정 비인가 접근, 읽기는 미확정 비인가 접근) 미확정 판정 줄에서만 얻은 수준은 「읽기 추정」
    ...(t.unconfirmedLevels ?? []).map((lv, i) => ({ id: `unconfirmed-level-${i}`, key: `unconfirmed-level:${lv}`, label: `${lv} 추정`, state: 'unknown' as const, group: 'inferred' as const, detail: '' })),
  ]
}

/** 엔진 순서 그대로, 모두 막는 조합이 앞. AI 조치 도구가 이 순서로 조치 후보 번호를 붙인다 */
const sortedCuts = (t: ThreatV2) => [...(t.cuts ?? [])].sort((a, b) => Number(b.verified) - Number(a.verified))

/**
 * 위협 증적. 엔진이 경로 단계(path.hops)의 근거(refs)로 적은 관측과 증적 연결만 붙인다.
 * 증적 연결은 그 연결이 가리키는 관측도 함께 붙인다. 같은 객체에 걸린 기록이어도 엔진이 판정에 쓰지 않았으면 넣지 않는다
 */
function threatEvidence(t: ThreatV2, evidenceStore?: EvidenceStore): Pick<FindingV2, 'evidenceObservationIds' | 'evidenceLinkIds'> {
  if (!evidenceStore) return { evidenceObservationIds: [], evidenceLinkIds: [] }
  const obsIds = new Set<string>()
  const linkIds = new Set<string>()
  const addObservation = (id: string) => { if (evidenceStore.observationsById.has(id)) obsIds.add(id) }
  for (const ref of (t.path?.hops ?? []).flatMap(hop => hop.refs ?? [])) {
    if (ref.type === 'observation') addObservation(ref.id)
    if (ref.type !== 'evidence') continue
    const link = evidenceStore.evidenceLinksById.get(ref.id)
    if (!link) continue
    linkIds.add(link.id)
    for (const end of [link.from, link.to]) if (end.kind === 'observation') addObservation(end.id)
  }
  return { evidenceObservationIds: [...obsIds], evidenceLinkIds: [...linkIds] }
}

export function threatV2ToFinding(t: ThreatV2, graph: GraphStoreV2, evidenceStore?: EvidenceStore): FindingV2 {
  const keys = [...new Set([t.point, t.target, ...t.targets].map(objectKeyOf).filter((k): k is string => !!k && graph.objectsByKey.has(k)))]
  const people = t.subjects.map(s => s.person).filter(k => graph.objectsByKey.has(k))
  const providers = [...new Set(keys.map(k => graph.objectsByKey.get(k)!.canonical.provider))] as Provider[]
  const everyone = threatEveryoneLabel(t.subjects, t.point, t.target, graph)
  const name = threatKeyName(graph, t.targets, everyone)
  const trace = t.primaryType === '추적성 상실'
  const { point, target, targetKind } = threatPhrases(t, graph, name)
  // 화면 인원은 엔진 headcount. 그 칸이 없는 옛 게시 행은 사람(subjects) 수를 적는다
  const count = t.headcount ? headcountText(t.headcount, everyone) : `${t.subjects.length}명`
  // 조직 외부 주소로 나가는 데이터 반출은 데이터가 나가는 쪽부터 쓴다(2026-12-06)
  const outbound = !!target && t.point.startsWith('outside')
  // 접속자 권한 차용(엔진 hop.mode caller): 연동 지점이 연 사람의 권한으로 돈다. 제목은 「접속자 권한으로 도는 X를 통해」,
  // 한 줄 설명은 권한을 빌려 주는 계정까지 적는다(2026-12-07 결정). 빌려 주는 계정을 모르면 「연 사람」
  const callerHops = (t.path?.hops ?? []).filter(h => h.mode === 'caller')
  const lenders = [...new Set(callerHops.flatMap(h => h.lenders ?? []))]
  const lentFrom = !callerHops.length ? undefined
    : !lenders.length ? '사람'
    : callerHops.every(h => !h.lenders?.length || h.lendersAdmin) ? `관리자 ${lenders.length}명` : `계정 ${lenders.length}개`
  const via = lentFrom ? `접속자 권한으로 도는 ${point}` : point
  const title = trace
    ? `${traceHead(t.point, graph, name)}의 호출자가 로그에서 누락`
    : outbound ? `${target}에서 ${josa(point, '으로/로')} ${t.primaryType}`
    : target ? `${josa(via, '을/를')} 통해 ${target} ${t.primaryType}` : `${via} ${t.primaryType}`
  const shownTypes = t.types.filter(ty => !t.unconfirmedTypes?.includes(ty)).join(', ')
  return {
    // 화면 주소와 AI 계획이 받는 위협 번호 모양(FND-영문3-16진수8)에 맞춘다
    id: `FND-THR-${t.id.replace(/^threat:/, '').slice(0, 8).toUpperCase()}`,
    ruleId: 'threat-v2',
    primaryType: t.primaryType,
    types: t.types,
    occurrence: t.occurrence,
    threatCertainty: t.certainty,
    threatPath: { point: t.point, target: t.target, hops: t.path?.hops ?? [] },
    threatPointLabel: name(t.point),
    threatPointKind: pointKindName(t.point, graph) ?? name(t.point),
    ...(!trace && targetKind ? { threatTargetKind: targetKind } : {}),
    ...(!trace && target ? { threatTargetLabel: target } : {}),
    pathGroupKey: pathGroupKey(t, graph),
    threatTargets: t.targets,
    threatSubjects: t.subjects,
    ...(t.headcount ? { threatHeadcount: t.headcount } : {}),
    ...(everyone ? { threatEveryone: everyone } : {}),
    title,
    status: 'open',
    summary: t.primaryType === '추적성 상실'
      ? '여러 사람이 같은 고정 신원으로 실행해 대상 기록에 실제 요청자가 남지 않을 수 있음'
      // 미확정 유형은 판정 근거에 따로 보이고 요약에는 확정 유형만 쓴다
      // 대상이 연동 지점 자신이면(공유 링크로 여는 파일) 경유 없이 「n명이 X에」(2026-12-07)
      : lentFrom && target ? `${count}${subjectParticle(count)} ${josa(point, '을/를')} 연 ${lentFrom}의 권한을 빌려 ${target}에 ${shownTypes}`
      : `${count}${subjectParticle(count)} ${target ? `${josa(point, '을/를')} 통해 ${target}` : point}에 ${shownTypes}`,
    impact: '',
    involvedObjectKeys: keys,
    involvedRelationKeys: [],
    involvedLinkIds: [],
    ...threatEvidence(t, evidenceStore),
    affectedIdentityKeys: people,
    providerSet: providers,
    // 정해진 조치는 보이지 않는다. 조치는 위협 상세의 AI 조치가 추천한다(2026-12-05 결정)
    remediation: [],
    ...(trace ? {} : { threatHeadline: { people: t.headcount?.people ?? t.subjects.length, count, point, target, types: t.types.filter(ty => !t.unconfirmedTypes?.includes(ty)), ...(lentFrom && target ? { lentFrom } : {}) } }),
    // 추적성 상실은 조치 후보가 없다(2026-12-02 결정). 재게시 전 행에 남은 것도 버린다
    threatCuts: t.primaryType === '추적성 상실' ? [] : sortedCuts(t),
    ...(t.cutsSkipped ? { threatCutsSkipped: t.cutsSkipped } : {}),
    ...(t.accessGap ? { threatAccessGap: t.accessGap } : {}),
    ...(t.trace ? { threatTrace: traceView(t.trace, graph, name) } : {}),
    fingerprint: t.fingerprint,
    checks: reasonChecks(t),
    controls: [],
  }
}

/** 그래프 밖 특수 키(누구나, 메일함, 조직 외부 주소, 사용자 속성). 이름에 이미 무엇인지 들어 있어 종류를 붙이지 않는다 */
const isSpecialKey = (k: string) => k === '@everyone' || k.startsWith('mail:') || k.startsWith('outside') || k.startsWith('attr:')

/** 사람 계정 이름이 메일 주소면 @ 앞만 쓴다(admin@example.com 은 admin) */
function shortName(k: string, graph: GraphStoreV2, name: (k: string) => string): string {
  const label = name(k)
  const o = graph.objectsByKey.get(objectKeyOf(k) ?? k)
  return o?.canonical.interfaces?.includes('Principal') && /^[^@\s]+@\S+$/.test(label) ? label.split('@')[0] : label
}

/** 「Slack 채널 #helpdesk」. 이름에 종류 끝 낱말이 이미 있으면(공유 드라이브 SYNTHDRI…) 이름만 */
function withKind(kind: string | undefined, label: string): string {
  if (!kind) return label
  return label.includes(kind.slice(kind.lastIndexOf(' ') + 1)) ? label : `${kind} ${label}`
}

/** 제목에서 빼는 이름 끝 괄호. 수집기 설명 「(목록에 없는 스크립트)」(2026-12-07 결정). 「(사본)」은 이름이 같은 자동화를 가르므로 남긴다 */
const TITLE_NOISE = /\s*\(목록에 없는 스크립트\)$/

/**
 * 제목에 넣는 고유 이름. 큰따옴표로 감싼다(2026-12-07 결정). 수집 못 한 객체는 「미수집 "id"」.
 * 그래프에 없는 키는 「자동화 1234…」처럼 종류와 짧은 id 라 감싸지 않는다
 */
function quotedName(k: string, label: string, graph: GraphStoreV2): string {
  // 메시지는 이름 대신 「#채널 날짜 메시지」로 부르는 설명이라 감싸지 않는다
  if (!graph.objectsByKey.has(objectKeyOf(k) ?? k) || nounOf(k, graph) === '메시지') return label
  const clean = label.replace(TITLE_NOISE, '')
  const missing = /^미수집 (.+)$/.exec(clean)
  return missing ? `미수집 "${missing[1]}"` : `"${clean}"`
}

/** 웹훅 이름은 받는 주소(hook trial-….okta.com)라 제목에 쓰지 않고 종류만 쓴다(2026-12-07 결정) */
const isWebhook = (k: string, graph: GraphStoreV2) => !isSpecialKey(k) && nounOf(k, graph) === '웹훅'

/**
 * 추적성 상실 제목 앞부분. 「"SEC 이슈 알림" 자동화」. 이름에 종류 낱말이 이미 있으면 이름만.
 * Apps Script 는 이름의 「스크립트」도 종류 낱말로 본다
 */
function traceHead(k: string, graph: GraphStoreV2, name: (k: string) => string): string {
  if (isSpecialKey(k)) return name(k)
  if (isWebhook(k, graph)) return pointKindName(k, graph) ?? '웹훅'
  const label = quotedName(k, shortName(k, graph, name), graph)
  const noun = nounOf(k, graph)
  if (!noun) return label
  const words = [noun, ...(noun.startsWith('Apps Script') ? ['스크립트'] : [])]
  return words.some(w => label.includes(w)) ? label : `${label} ${noun}`
}

/** 키의 한글 종류 낱말(자동화, 슬래시 명령, 스크립트, 앱). 모르면 빈 문자열 */
function nounOf(k: string, graph: GraphStoreV2): string {
  if (isSpecialKey(k)) return ''
  const key = objectKeyOf(k) ?? k
  const o = graph.objectsByKey.get(key)
  if (o) return typeNoun(o) || collectorKindNoun(String(o.canonical.provider), String(o.canonical.object_type)) || kindNoun(o)
  return kindNounFromKey(key)?.kind ?? ''
}

/**
 * 위협 제목 조각(2026-12-06 결정). 연동 지점은 「종류 이름」(Salesforce 계정 aegiadmin), 대상은 「종류 이름」이나 「종류 n개」.
 * 대상이 여럿이고 종류가 섞이면 대상을 담은 객체 하나로 「Salesforce 조직 "AEGI Inc."」(2026-12-07 결정). 대상이 연동 지점 자신이면 대상은 빈 글이다
 */
export function threatPhrases(t: Pick<ThreatV2, 'point' | 'target' | 'targets'>, graph: GraphStoreV2, name: (k: string) => string): { point: string; target: string; targetKind?: string } {
  const phrase = (k: string) => {
    // 메일함은 「Google Workspace 메일함 계정」
    if (k.startsWith('mail:') && graph.objectsByKey.has(k.slice('mail:'.length))) {
      const account = k.slice('mail:'.length)
      return `${pointKindName(k, graph)} ${quotedName(account, shortName(account, graph, name), graph)}`
    }
    if (isSpecialKey(k)) return name(k)
    const key = objectKeyOf(k) ?? k
    // 이름 없는 드라이브 루트 폴더는 「사용자 내 드라이브」처럼 이미 무엇인지 보이는 이름이다
    if (driveRootLabel(key, t.targets, graph)) return name(k)
    const kind = pointKindName(k, graph)
    if (kind && isWebhook(k, graph)) return kind
    return withKind(kind, quotedName(k, withoutKindPrefix(key, shortName(k, graph, name), graph), graph))
  }
  const point = phrase(t.point)
  if (!t.target || t.target === t.point) return { point, target: '' }
  const targetKind = targetKindName(t, graph)
  const n = t.targets.length
  const target = n > 1
    ? targetsMixed(t, graph) ? phrase(t.target)
      : targetKind ? `${targetKind} ${n}개` : `${isSpecialKey(t.target) ? name(t.target) : quotedName(t.target, name(t.target), graph)} 안 ${n}개`
    : phrase(t.target)
  return { point, target, ...(targetKind ? { targetKind } : {}) }
}

/**
 * 엔진 키를 화면 이름으로. 누구나는 이 위협의 누구나 이름, 메일함은 「계정 메일함」, 조직 외부 주소는 「조직 외부 주소」,
 * 사용자 속성(attr:계정:속성)은 그 계정의 속성 이름. 위협 제목과 AI 조치 도구가 같은 이름을 쓴다
 */
export function threatKeyName(graph: GraphStoreV2, targets: readonly string[], everyone?: string): (k: string) => string {
  return (k: string) => {
    if (k === '@everyone') return everyone ?? '누구나'
    // 사용자 속성(attr:계정:속성)은 그 계정의 속성 이름으로
    if (k.startsWith('attr:')) {
      const rest = k.slice('attr:'.length)
      const owner = rest.replace(/:[^:]*$/, '')
      const attr = rest.slice(owner.length + 1)
      return `${graph.objectsByKey.has(owner) ? objectLabel(owner, graph) : owner} ${attr} 속성`
    }
    const key = objectKeyOf(k)
    if (key && graph.objectsByKey.has(key)) {
      if (k.startsWith('mail:')) return `${objectLabel(key, graph)} 메일함`
      return driveRootLabel(key, targets, graph) ?? objectLabel(key, graph)
    }
    if (k.startsWith('outside')) return OUTSIDE_NAME
    const parsed = kindNounFromKey(key ?? k)
    if (parsed) {
      const shortId = parsed.id.length > 8 ? `${parsed.id.slice(0, 8)}…` : parsed.id
      return parsed.kind ? `${parsed.kind} ${shortId}` : shortId
    }
    return k.length > 8 && !k.includes(' ') ? `${k.slice(0, 8)}…` : k
  }
}

/**
 * 추적성 상실 실행 가능 인원 표. 호출 자리는 소속(mem), 다른 자동화 호출(call), 권한(level), 자격증명 읽기(read).
 * 누구나는 호출 자리로 들어온 길을 부른다(everyone.ts). 응답자 범위를 모르는 설문이면 설문 응답자
 */
function traceView(tr: NonNullable<ThreatV2['trace']>, graph: GraphStoreV2, name: (k: string) => string): NonNullable<FindingV2['threatTrace']> {
  const providerOf = (k: string) => String(graph.objectsByKey.get(objectKeyOf(k) ?? k)?.canonical.provider ?? 'external')
  const isPrincipal = (k: string) => !!graph.objectsByKey.get(objectKeyOf(k) ?? k)?.canonical.interfaces?.includes('Principal')
  type Caller = NonNullable<ThreatV2['trace']>['callers'][number]
  const kindOf = (c: Caller) => (c.via ? everyoneKindAt(objectKeyOf(c.via.from) ?? c.via.from, graph, c.via.how === 'call' ? '호출' : undefined) : undefined)
  const everyoneName = (c: Caller) => { const k = kindOf(c); return k ? everyoneLabel([k]) : '누구나' }
  const viaText = (c: Caller) => {
    const v = c.via
    if (!v) return ''
    if (c.person === '@everyone' && kindOf(c) === 'form') return `${name(v.from)} 응답`
    // 호출 자리가 사람 계정(Principal)이면 그 계정으로 직접 부른다. 그룹, 워크스페이스면 그 소속
    if (v.how === 'mem') return isPrincipal(v.from) ? `${providerName(providerOf(v.from))} 계정으로 호출` : `${name(v.from)} 소속`
    if (v.how === 'call') return `${name(v.from)} 호출`
    if (v.how === 'read') return `${name(v.from)} 읽기`
    return `${name(v.from)} 권한`
  }
  const kinds = tr.callers.filter(c => c.person === '@everyone').map(kindOf).filter((k): k is NonNullable<typeof k> => !!k)
  return {
    runAs: tr.runAs.map(k => ({ key: k, label: name(k), provider: providerOf(k) })),
    people: tr.callers.map(c => ({
      key: c.person,
      label: c.person === '@everyone' ? everyoneName(c) : name(c.person),
      provider: c.person === '@everyone' ? 'external' : providerOf(c.person),
      via: viaText(c),
      automation: name(c.automation),
      automationKey: c.automation,
      ...(c.via ? { viaKey: c.via.from } : {}),
    })),
    count: headcountText(tr.headcount, everyoneLabel(kinds)),
  }
}

/** 서버 번들 위협 목록. 새 위협 행만 쓰고, 없으면 0건이다 */
export function pickFindings(details: unknown[], graph: GraphStoreV2, evidenceStore?: EvidenceStore): FindingV2[] {
  const threats = details.filter(isThreatV2)
  return groupByPoint(threats, threats.map(t => threatV2ToFinding(t, graph, evidenceStore)), graph)
}

/**
 * 같은 연동 지점 객체(같은 자동화)에서 위협이 2건 이상 나오면 Threat 목록에서 그 객체로 묶는다(2026-12-07 결정).
 * 나머지는 경로 모양 묶음(pathGroupKey) 그대로다. 수집한 객체가 아닌 연동 지점(조직 외부 주소, 메일함 등)은 묶지 않는다
 */
export function groupByPoint(threats: readonly ThreatV2[], findings: FindingV2[], graph: GraphStoreV2): FindingV2[] {
  const count = new Map<string, number>()
  for (const t of threats) if (graph.objectsByKey.has(t.point)) count.set(t.point, (count.get(t.point) ?? 0) + 1)
  return findings.map((f, i) => {
    const t = threats[i]
    if ((count.get(t.point) ?? 0) < 2) return f
    return { ...f, pathGroupKey: `point#${t.point}`, pathGroupName: threatPhrases(t, graph, threatKeyName(graph, t.targets)).point }
  })
}

/* 드라이브 루트 폴더(id 가 0A 로 시작해 Uk9PVA 로 끝남)는 파일 목록의 parents 로만 들어와 이름이 없다.
   공유 드라이브면 그 드라이브 이름, 아니면 아래 파일 소유자의 「내 드라이브」로 부른다 */
const DRIVE_ROOT = /^im:gws:File:(0A[\w-]+Uk9PVA)$/
export function driveRootLabel(key: string, children: readonly string[], graph: GraphStoreV2): string | undefined {
  const id = DRIVE_ROOT.exec(key)?.[1]
  if (!id || objectLabel(key, graph) !== id) return undefined
  const drive = graph.objectsByKey.get(`im:gws:Drive:${id}`)
  if (drive) return objectLabel(`im:gws:Drive:${id}`, graph)
  for (const child of children) {
    const refs = graph.objectsByKey.get(child)?.canonical.references
    if (!refs?.parent?.targets?.some(r => r.value === key)) continue
    const owner = String(refs.owner?.targets?.[0]?.value ?? '')
    if (owner && graph.objectsByKey.has(owner)) return `${objectLabel(owner, graph)} 내 드라이브`
  }
  return '내 드라이브 루트 폴더'
}
