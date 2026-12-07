// 탐지 경로 묶음(2026-12-05 결정). Threat 목록 묶음과 위협을 보는 순서(threatOrder.ts)가 같이 쓴다.
// 탐지 경로 모양이 같은 위협을 한 묶음으로 본다. 엔진은 연동 지점과 대상 한 쌍에 위협을 한 건만 내므로
// 경로가 완전히 같은 위협은 한 건뿐이다. 그래서 객체가 아니라 모양을 견준다.
// - 모양: 연동 지점 객체 종류, 대표 유형, 경로 간선마다 (간선 종류, 출발 객체 종류, 도착 객체 종류) 집합
// - 경로가 빈 추적성 상실은 간선 집합이 비어 연동 지점 종류와 유형만 견준다(그래프도 연동 지점으로 그려진다)
// - 대상 종류(threatTargetKind)도 견준다. 연동 지점과 유형이 같아도 대상 종류가 다르면 다른 묶음이다(2026-12-06)
// 묶음 머리 글은 「연동 지점 대표 이름으로 대상 종류 + 유형」, 조직 외부 주소로 나가는 반출은 「대상 종류에서 조직 외부 주소로 유형」. 대상이 없거나 연동 지점 자신이면(추적성 상실, 공개 파일) 「연동 지점 대표 이름 + 유형」.
// 대표 이름은 객체 종류만으로 정해 같은 묶음은 머리 글도 같다.
// 같은 연동 지점 객체에 위협이 2건 이상이면 모양 대신 그 객체로 묶고 머리 글은 객체 이름이다(2026-12-07, threatV2.groupByPoint).
// 대표 이름은 아래 표, 표에 없으면 SaaS 이름과 한국어 종류. 종류를 모르는 연동 지점은 그 객체 혼자 한 묶음이고 이름은 연동 지점 이름이다.
import type { FindingV2 } from '../model/findingV2'
import type { GraphStoreV2 } from '../model/graph'
import { collectorKindNoun, josa, kindNounFromKey } from '../utils/objectPhrase'
import { providerName } from './providers'

type Groupable = Pick<FindingV2, 'id' | 'title' | 'primaryType' | 'pathGroupKey' | 'pathGroupName' | 'threatPointKind' | 'threatTargetKind'>

interface EngineThreat {
  point: string
  target?: string
  targets?: readonly string[]
  primaryType: string
  path?: { hops: { kind: string; from: string; to: string }[] }
}

/** 대상 종류를 정하는 데 쓰는 칸 */
type TargetOf = Pick<EngineThreat, 'point' | 'target' | 'targets'>

/** 연동 지점과 대상의 대표 이름. 키는 「SaaS|객체 종류」(canonical provider, object_type) */
const POINT_KIND: Record<string, string> = {
  'atlassian|Project': 'Jira 프로젝트',
  'atlassian|spaces': 'Confluence 스페이스',
  'microsoft|DriveItem': 'Microsoft 365 파일',
  // 한국어 종류 낱말이 없는 종류는 SaaS 원래 이름(2026-12-06 결정)
  'okta|AuthenticatorBase': 'Okta Authenticator',
  'okta|EventHook': 'Okta EventHook',
  'okta|NetworkZone': 'Okta NetworkZone',
  'okta|TrustedOrigin': 'Okta TrustedOrigin',
  'okta|ProvisioningConnectionResponse': 'Okta ProvisioningConnection',
  'salesforce|Report': 'Salesforce Report',
  'atlassian|AutomationRule': 'Jira 자동화',
  'atlassian|DefaultWorkflow': 'Jira 워크플로',
  'github|workflow': 'GitHub Actions',
  'github|Workflow': 'GitHub Actions',
  'gws|Project': 'Apps Script',
  'gws|Deployment': 'Apps Script',
  'slack|200.workflows[*]': 'Slack 워크플로',
  'slack|200.workflows[*].steps[*]': 'Slack 워크플로',
  'salesforce|FlowDefinitionView': 'Salesforce Flow',
  'salesforce|FlowRecord': 'Salesforce Flow',
  'salesforce|FlowRecordVersion': 'Salesforce Flow',
  'salesforce|ApexClass': 'Salesforce Apex',
  'salesforce|GenAiPlannerDefinition': 'Agentforce',
  'salesforce|GenAiPlannerFunctionDef': 'Agentforce',
  'salesforce|GenAiPluginDefinition': 'Agentforce',
  'salesforce|GenAiFunctionDefinition': 'Agentforce',
  'aws|LambdaFunction': 'AWS Lambda',
}

/** 그래프 밖 특수 키의 종류와 화면 이름(threatKeyName 과 같은 말) */
export const OUTSIDE_NAME = '조직 외부 주소'
const SPECIAL_KIND: Record<string, string> = { outside: OUTSIDE_NAME, attr: '사용자 속성', '@everyone': '누구나' }

/** 수집 데이터 이름 앞에 붙어 오는 한국어 종류 낱말(「인증기 Password」). 제목에서는 대표 이름이 대신한다 */
const LABEL_PREFIX: Record<string, string> = {
  'okta|AuthenticatorBase': '인증기 ',
  'okta|EventHook': '이벤트 훅 ',
  'okta|NetworkZone': '네트워크 영역 ',
  'okta|TrustedOrigin': '신뢰 출처 ',
}

/** 키 앞쪽 이름공간이 canonical provider 와 다른 것(im:jira:..., im:confluence:...) */
const KEY_PROVIDER: Record<string, string> = { jira: 'atlassian', confluence: 'atlassian' }

/** 종류를 알 수 없는 키(그래프에도 없고 im 키 모양도 아님) */
const UNKNOWN = '?'

/**
 * 키의 객체 종류. 그래프 객체는 「SaaS|종류」, 그래프에 없는 im 키는 키 모양(im:SaaS:종류:id)에서 읽는다.
 * 메일함은 앞에 mail:, 조직 외부 주소, 사용자 속성, 누구나는 고정 종류다
 */
function typeIdOf(key: string, graph: GraphStoreV2): string {
  if (key.startsWith('mail:')) return `mail:${typeIdOf(key.slice('mail:'.length), graph)}`
  const object = graph.objectsByKey.get(key)
  if (object) return `${object.canonical.provider}|${object.canonical.object_type}`
  const parts = key.split(':')
  if (parts[0] === 'im' && parts.length >= 4) return `${KEY_PROVIDER[parts[1]] ?? parts[1]}|${parts[2]}`
  if (key.startsWith('outside')) return 'outside'
  if (key.startsWith('attr:')) return 'attr'
  return key === '@everyone' ? key : UNKNOWN
}

/** 종류 키(typeIdOf)의 대표 이름. 수집기 경로 종류(org-hook 등)는 낱말 맞추기보다 수집기 표를 먼저 본다 */
function kindNameOf(id: string): string | undefined {
  if (id === UNKNOWN) return undefined
  // 메일함은 그 계정 SaaS 의 메일함(Google Workspace 메일함)
  if (id.startsWith('mail:')) return [id.includes('|') ? providerName(id.slice('mail:'.length).split('|')[0]) : '', '메일함'].filter(Boolean).join(' ')
  if (POINT_KIND[id] || SPECIAL_KIND[id]) return POINT_KIND[id] ?? SPECIAL_KIND[id]
  const [provider, type] = id.split('|')
  // 한국어 종류 낱말이 없으면 SaaS 원래 종류 이름(읽을 수 있는 영어일 때)
  const noun = collectorKindNoun(provider, type) ?? kindNounFromKey(`im:${provider}:${type}:-`)?.kind ?? ''
  return [providerName(provider), noun || (type !== 'undefined' && /^[A-Za-z][A-Za-z ]*$/.test(type ?? '') ? type : '')].filter(Boolean).join(' ')
}

/** 이름 앞 한국어 종류 낱말을 뗀 이름. 대표 이름이 종류를 대신한다(「인증기 Password」는 「Password」) */
export function withoutKindPrefix(key: string, label: string, graph: GraphStoreV2): string {
  const prefix = LABEL_PREFIX[typeIdOf(key, graph)]
  return prefix && label.startsWith(prefix) ? label.slice(prefix.length) : label
}

/** 연동 지점이나 대상의 대표 이름. 객체 종류만으로 정한다. 종류를 모르면 undefined(부르는 쪽이 객체 이름을 쓴다) */
export function pointKindName(key: string, graph: GraphStoreV2): string | undefined {
  return kindNameOf(typeIdOf(key, graph))
}

/**
 * 대상 종류 키. 대상이 여러 개면 모두 같은 종류일 때 그 종류, 섞여 있으면 대상을 담은 객체(target) 종류다.
 * 대상이 연동 지점 자신이거나 없으면 undefined
 */
function targetTypeId(t: TargetOf, graph: GraphStoreV2): string | undefined {
  if (!t.target || t.target === t.point) return undefined
  const targets = t.targets?.length ? t.targets : [t.target]
  const ids = [...new Set(targets.map(k => typeIdOf(k, graph)))]
  return ids.length === 1 && ids[0] !== UNKNOWN ? ids[0] : typeIdOf(t.target, graph)
}

/** 대상 종류 대표 이름(Slack 채널, GitHub 저장소). 대상이 연동 지점 자신이거나 종류를 모르면 undefined */
export function targetKindName(t: TargetOf, graph: GraphStoreV2): string | undefined {
  const id = targetTypeId(t, graph)
  return id ? kindNameOf(id) : undefined
}

/** 대상이 여러 개이고 종류가 섞였는가. 섞였으면 제목에 대상을 담은 객체 하나를 적는다 */
export function targetsMixed(t: TargetOf, graph: GraphStoreV2): boolean {
  const targets = t.targets ?? []
  return targets.length > 1 && new Set(targets.map(k => typeIdOf(k, graph))).size > 1
}

/** 엔진 위협 하나의 탐지 경로 묶음 키. 종류를 모르는 연동 지점은 객체 키를 넣어 혼자 한 묶음이다 */
export function pathGroupKey(t: EngineThreat, graph: GraphStoreV2): string {
  const point = typeIdOf(t.point, graph)
  const shape = [...new Set((t.path?.hops ?? []).map(h => `${h.kind}|${typeIdOf(h.from, graph)}|${typeIdOf(h.to, graph)}`))].sort().join('||')
  const target = t.primaryType === '추적성 상실' ? '' : targetTypeId(t, graph) ?? ''
  return [point === UNKNOWN ? `${UNKNOWN}${t.point}` : point, t.primaryType, shape, target].join('#')
}

/** 위협의 묶음 키. 화면 위협은 threatV2ToFinding 이 늘 키를 싣고, 키가 없으면 위협 id 라 혼자 한 묶음이다 */
export const pathGroupKeyOf = (f: Groupable): string => f.pathGroupKey ?? f.id

/** 영어로 끝나 받침을 글자로 알 수 없는 대표 이름의 「으로/로」. Apps Script 는 「스크립트」로 읽어 「로」 */
const WITH_RO: Record<string, string> = { 'Apps Script': 'Apps Script로' }

/** 묶음 머리 글이자 순서를 정하는 이름. 「Jira 자동화로 Slack 채널 비인가 접근」. 대상 종류가 없으면 「Jira 자동화 추적성 상실」, 키가 없으면 위협 제목 */
export function pathGroupLabel(f: Groupable): string {
  if (!f.pathGroupKey) return f.title
  // 같은 연동 지점 객체로 묶은 묶음은 그 객체 이름(threatV2.groupByPoint)
  if (f.pathGroupName) return f.pathGroupName
  if (!f.threatTargetKind || !f.threatPointKind) return `${f.threatPointKind} ${f.primaryType}`
  // 조직 외부 주소로 나가는 데이터 반출은 데이터가 나가는 쪽부터(Google Workspace 메일함에서 조직 외부 주소로 데이터 반출)
  if (f.threatPointKind === OUTSIDE_NAME) return `${f.threatTargetKind}에서 ${josa(OUTSIDE_NAME, '으로/로')} ${f.primaryType}`
  return `${WITH_RO[f.threatPointKind] ?? josa(f.threatPointKind, '으로/로')} ${f.threatTargetKind} ${f.primaryType}`
}
