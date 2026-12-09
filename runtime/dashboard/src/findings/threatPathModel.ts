import type { FindingV2, ThreatHopV2, ThreatSubjectV2 } from '../model/findingV2'
import type { GraphStoreV2 } from '../model/graph'
import type { EvidenceObservation, FindingEvidenceLink } from '../model/evidence'
import type { FixtureObject, Provider } from '../model/object'
import type { ResolvedRelation } from '../model/relation'
import { kindNoun, objectName } from '../utils/objectPhrase'
import { relationLabel } from '../semantic-graph/edgeExplain'
import { RANK, roleRelationCapability } from '../detection/v2/engine/accessModel'
import { observationKindLabel } from './observationKind'
import { sortProviders } from './providers'
import { driveRootLabel } from './threatV2'

/*
 * 탐지 경로 그림의 뼈대.
 *
 * 관측 경로와 잠재 경로는 같은 판(SaaS 상자 × 단계 칸)에 그린다. 칸은 「시작」(누가, 어디서),
 * 「경유」(어떤 연동을 거쳐, 누구 권한으로), 「대상」(어디에 닿았나) 순이고, SaaS 마다 상자가
 * 하나다. 상자 사이를 건너는 선이 곧 SaaS 경계를 넘는 구간이라 따로 「핵심 경로」 표시를 달지 않는다.
 *
 * 잠재 경로는 관측 경로를 그대로 두고 구조상 가능한 선을 더한다. 두 보기에서
 * 같은 객체는 같은 자리에 있어, 탭을 바꿔도 눈이 따라간다.
 *
 * 대시보드는 판정하지 않는다. 그림에 오르는 것은 Finding 이 넘긴 객체, 증적,
 * 관계뿐이고, 그래프에서 더 찾는 것은 그 객체들 사이의 관계(실행 계정, 전달 위치 등)다.
 */

export type PathMode = 'observed' | 'possible'

/** 칸. 0 시작, 1 경유, 2 대상, 3 도착 */
export type PathRole = 'actor' | 'source' | 'via' | 'as' | 'target' | 'affected' | 'reader' | 'external'

export interface ThreatPathNode {
  id: string
  /** 눌렀을 때 고를 객체 키. 사람은 이 경로에 쓰인 계정 */
  refId: string
  role: PathRole
  column: number
  /** 같은 칸 안에서의 순서 */
  rank: number
  lane: string
  label: string
  sub: string
  objectType?: string
  interfaces?: string[]
  /** 관측된 선이 닿는 노드 */
  observed: boolean
  /** 이 위협의 대상(Finding 이 고른 대상) */
  isTarget: boolean
  /** 안에 든 기록(메시지, 커밋). 따로 점을 찍지 않고 담긴 곳 아래에 센다 */
  contents?: string
  /** 마우스를 올리면 보이는 글(사람 묶음의 이름 목록) */
  title?: string
  /** 위협 인원(빨간 고리) */
  tone?: 'threat'
  /** 이름 아래 칩. 위협 인원은 새로 얻는 수준(쓰기 획득) */
  chip?: string
  x: number
  y: number
}

export interface ThreatPathEdge {
  id: string
  from: string
  to: string
  kind: 'observed' | 'possible' | 'relation' | 'identity'
  label?: string
  /** 관측 시각(KST 문자열). 여럿이면 처음 ~ 끝 */
  time?: string
  /** 관측된 차례 */
  step?: number
  /** 이 선을 눌렀을 때 고를 것(증적, 관계) */
  refIds: string[]
  /** 선 이름의 전체 문장(줄인 이름일 때) */
  title?: string
}

export interface ThreatPathLane {
  id: string
  provider?: Provider
  label: string
  top: number
  height: number
}

export interface ThreatPathColumn {
  label: string
  x: number
}

export interface ThreatPathLayout {
  nodes: ThreatPathNode[]
  edges: ThreatPathEdge[]
  lanes: ThreatPathLane[]
  columns: ThreatPathColumn[]
  width: number
  height: number
  /** 위협 판정 V2 경로(buildThreatV2Path). 그림이 노드 이름 뒤를 흰 바탕으로 막아 선이 이름을 가리지 않게 한다 */
  variant?: 'v2'
}

/* ---------- 배치 치수(px) ---------- */
/** 왼쪽 여백. SaaS 이름은 상자 위 테두리에 얹어 따로 칸을 두지 않는다 */
export const LANE_GUTTER = 36
export const COLUMN_WIDTH = 300
/** 시작 칸은 이름이 점 왼쪽에 붙어 더 넓다. 사람 점과 다음 칸 사이에 선 이름 자리가 남는다 */
const FIRST_COLUMN_WIDTH = 380
const HEADER_HEIGHT = 40
const LANE_PAD = 34
/** SaaS 상자 머리(이름표) 자리 */
const LANE_HEAD = 30
/** SaaS 상자 사이 틈. 줄을 건너는 선이 이 틈을 지나며 SaaS 경계가 보인다 */
const LANE_GAP = 20
/** 아래에 이름 두 줄이 붙는 노드 한 칸 */
const ROW_BELOW = 136
/** 옆에 이름이 붙는 노드(사람 목록) 한 칸 */
const ROW_SIDE = 60
/** 옆에 이름과 칩이 붙는 노드 한 칸. 이름, 종류, 칩 세 줄 */
const ROW_SIDE_CHIP = 76
export const NODE_RADIUS = 20
const MAX_PEOPLE = 8
/** 위협 대상이 이보다 많으면 같은 종류끼리 노드 하나로 접는다(#145) */
const MAX_TARGETS = 8

const ARTIFACT_TYPES = /^(message|commit|pull request)$/i
const VIA_TYPES = /project|slash command|webhook|oauth2client|app installation|^bot$|workflow|grouprule|token|forwarding/i
const RUN_AS_RELATIONS = new Set(['runs_as', 'acts_as'])
/** 그림에 같이 올릴 관계. 자리를 설명하는 것만 고른다 */
const CONTEXT_RELATIONS = new Set(['runs_as', 'acts_as', 'receives_into', 'has_role_on', 'member_of', 'registered_in', 'permits', 'applies_to', 'authenticates_with', 'owned_by'])
/** 행위자 쪽에서 일어나는 기록. 이름을 첫 선에 단다. 나머지(전송, 변경, 설정)는 대상에 닿는 선에 단다 */
const ACTOR_SIDE_KINDS = new Set(['agent_run', 'slash_request', 'credential_use', 'request_log'])
const EVIDENCE_SHORT: Record<string, string> = {
  attributed_as: '기록된 계정',
  context_used_by: '연결됨',
  correlates_by: '시각 대조',
  observed_as: '기록',
  produced: '결과',
  requested_via: '요청',
}

const kst = (iso?: string) => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const k = new Date(date.getTime() + 9 * 3600 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())} ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`
}

function timeRange(times: string[]): string {
  const sorted = times.filter(Boolean).sort()
  if (!sorted.length) return ''
  const first = kst(sorted[0])
  const last = kst(sorted[sorted.length - 1])
  if (first === last) return first
  // 같은 날이면 끝 시각만 줄여 적는다
  return first.slice(0, 5) === last.slice(0, 5) ? `${first} ~ ${last.slice(6)}` : `${first} ~ ${last}`
}

interface Draft {
  id: string
  refId: string
  role: PathRole
  provider: string
  label: string
  sub: string
  objectType?: string
  interfaces?: string[]
  observed: boolean
  isTarget: boolean
  contents: Map<string, number>
  title?: string
  tone?: 'threat'
  chip?: string
}

export function buildThreatPath(
  mode: PathMode,
  finding: FindingV2,
  graph: GraphStoreV2,
  evidenceLinks: FindingEvidenceLink[],
  observationsById: Map<string, EvidenceObservation>
): ThreatPathLayout {
  const observations = finding.evidenceObservationIds
    .map(id => observationsById.get(id))
    .filter((obs): obs is EvidenceObservation => Boolean(obs))

  /* ---------- 실행 계정(웹앱이 누구 권한으로 도는가, 커밋이 누구로 남았나) ---------- */
  const asAccounts = new Set<string>()
  for (const link of evidenceLinks) if (link.evidenceType === 'attributed_as' && link.to.kind === 'object') asAccounts.add(link.to.id)

  /* ---------- 그림에 올릴 객체 ---------- */
  const observedKeys = new Set<string>()
  for (const link of evidenceLinks) {
    if (link.from.kind === 'object') observedKeys.add(link.from.id)
    if (link.to.kind === 'object') observedKeys.add(link.to.id)
  }
  for (const obs of observations) for (const key of obs.objectKeys) observedKeys.add(key)

  const candidate = new Set<string>(observedKeys)
  if (mode === 'possible') for (const key of finding.involvedObjectKeys) candidate.add(key)

  const objectOf = (key: string) => graph.objectsByKey.get(key)
  const typeOf = (key: string) => String(objectOf(key)?.canonical.object_type ?? '')
  const isArtifact = (key: string) => ARTIFACT_TYPES.test(typeOf(key))
  const isUserAccount = (key: string) => {
    const obj = objectOf(key)
    if (!obj) return false
    return obj.canonical.interfaces.includes('Principal') && /user|account|member/i.test(obj.canonical.object_type)
  }
  const isVia = (key: string) => {
    const obj = objectOf(key)
    if (!obj) return false
    if (VIA_TYPES.test(obj.canonical.object_type)) return true
    if (obj.canonical.object_type === 'Application') return true
    return obj.canonical.interfaces.some(i => i === 'Integration' || i === 'Endpoint' || i === 'Automation' || i === 'Credential')
  }

  // 연동이 누구 권한으로 도는지는 Finding 에 없어도 그래프에서 한 번만 찾아 붙인다
  for (const key of [...candidate]) {
    if (!isVia(key)) continue
    for (const relation of graph.outgoingRelationsByObject.get(key) ?? []) {
      if (!RUN_AS_RELATIONS.has(relation.relationType) || !graph.objectsByKey.has(relation.targetKey)) continue
      asAccounts.add(relation.targetKey)
      candidate.add(relation.targetKey)
    }
  }

  /* 담긴 기록(메시지, 커밋)은 담긴 곳에 모은다 */
  const containerOf = new Map<string, string>()
  for (const key of candidate) {
    if (!isArtifact(key)) continue
    const container = (graph.outgoingRelationsByObject.get(key) ?? []).find(rel => rel.relationType === 'contained_in')?.targetKey
    if (container && graph.objectsByKey.has(container)) {
      containerOf.set(key, container)
      candidate.add(container)
    }
  }

  /* 실행 기록에 같이 적힌 사람: 증적이 그 사람에서 시작하는 계정 */
  const evidenceSources = new Set(evidenceLinks.filter(l => l.from.kind === 'object' && l.to.kind === 'observation').map(l => l.from.id))
  const producedTargets = new Set(evidenceLinks.filter(l => l.evidenceType === 'produced' && l.to.kind === 'object').map(l => l.to.id))
  const contextSources = new Set(evidenceLinks.filter(l => l.evidenceType === 'context_used_by' && l.from.kind === 'object').map(l => l.from.id))

  /* ---------- 역할 ---------- */
  const nodeIdOf = new Map<string, string>()
  const drafts = new Map<string, Draft>()

  const roleOf = (key: string): PathRole | null => {
    if (asAccounts.has(key)) return 'as'
    if (isUserAccount(key)) {
      if (producedTargets.has(key)) return 'affected'
      if (evidenceSources.has(key)) return 'actor'
      return null
    }
    if (isVia(key)) return 'via'
    if (contextSources.has(key)) return 'source'
    if ([...containerOf.values()].includes(key)) return 'target'
    return null
  }

  const addDraft = (key: string, role: PathRole) => {
    nodeIdOf.set(key, key)
    if (drafts.has(key)) return
    const obj = objectOf(key)
    drafts.set(key, {
      id: key,
      refId: key,
      role,
      provider: String(obj?.canonical.provider ?? 'external'),
      label: objectName(graph, key),
      sub: kindNoun(obj),
      objectType: obj?.canonical.object_type,
      interfaces: obj?.canonical.interfaces,
      observed: false,
      isTarget: false,
      contents: new Map(),
    })
  }

  for (const key of candidate) {
    if (!graph.objectsByKey.has(key)) continue
    if (containerOf.has(key)) continue
    const role = roleOf(key)
    if (role) addDraft(key, role)
  }
  // 담긴 기록은 담긴 곳의 노드로 이어 붙인다
  for (const [artifact, container] of containerOf) {
    const id = nodeIdOf.get(container)
    if (!id) continue
    nodeIdOf.set(artifact, id)
    const noun = kindNoun(objectOf(artifact)) || '기록'
    const draft = drafts.get(id)!
    if (observedKeys.has(artifact) || mode === 'possible') draft.contents.set(noun, (draft.contents.get(noun) ?? 0) + 1)
  }

  const columnOf = (role: PathRole) =>
    role === 'actor' || role === 'source' ? 0 : role === 'via' || role === 'as' ? 1 : role === 'reader' || role === 'external' ? 3 : 2
  // 같은 칸 안 순서: 명령, 토큰(들어가는 곳) → 스크립트 → 앱 → 웹훅(나가는 곳) → 실행 계정
  const rankOf = (draft: Draft) => {
    if (draft.role === 'as') return 5
    const type = (draft.objectType ?? '').toLowerCase()
    if (/slash command|endpoint|token|credential/.test(type)) return 0
    if (/project|workflow|grouprule/.test(type)) return 1
    if (/webhook/.test(type)) return 3
    return 2
  }

  // 메일 자동 전달처럼 조직 외부로 나가는 곳은 객체가 없다. 설정 값의 주소로 점을 하나 둔다
  const externalEdges: Array<{ from: string; to: string; obs: EvidenceObservation }> = []
  for (const obs of observations) {
    const address = obs.attributes?.emailAddress
    if (typeof address !== 'string' || !address.includes('@')) continue
    const id = `external:${address}`
    if (drafts.has(id)) continue
    drafts.set(id, { id, refId: obs.id, role: 'external', provider: 'external', label: address, sub: '조직 외부 주소', observed: true, isTarget: false, contents: new Map() })
    for (const key of obs.objectKeys) {
      const from = nodeIdOf.get(key)
      if (from) externalEdges.push({ from, to: id, obs })
    }
  }

  /* ---------- 선 ---------- */
  type EdgeDraft = ThreatPathEdge & { times: string[]; kinds: Map<string, number> }
  const edges = new Map<string, EdgeDraft>()
  const touch = (from: string, to: string, kind: ThreatPathEdge['kind'], refId: string) => {
    const id = `${from}|${to}`
    const existing = edges.get(id) ?? edges.get(`${to}|${from}`)
    if (existing) {
      if (!existing.refIds.includes(refId)) existing.refIds.push(refId)
      if (kind === 'observed' && existing.kind !== 'observed') existing.kind = 'observed'
      return existing
    }
    const edge: EdgeDraft = { id, from, to, kind, refIds: [refId], times: [], kinds: new Map() }
    edges.set(id, edge)
    return edge
  }

  const order = (ids: string[]) =>
    [...new Set(ids)]
      .filter(id => drafts.has(id))
      .sort((a, b) => {
        const da = drafts.get(a)!
        const db = drafts.get(b)!
        return columnOf(da.role) - columnOf(db.role) || rankOf(da) - rankOf(db)
      })

  // 기록 하나에 같이 적힌 객체를 칸 순서로 잇는다
  const evidenceNeighbors = new Map<string, Set<string>>()
  const near = (a: string, b: string) => {
    if (!evidenceNeighbors.has(a)) evidenceNeighbors.set(a, new Set())
    evidenceNeighbors.get(a)!.add(b)
  }
  for (const link of evidenceLinks) {
    near(link.from.id, link.to.id)
    near(link.to.id, link.from.id)
  }

  for (const obs of observations) {
    // 기록에 적힌 객체 + 증적이 그 기록에서 이어 가는 객체(두 걸음까지)
    const keys = new Set(obs.objectKeys)
    for (const first of evidenceNeighbors.get(obs.id) ?? []) {
      if (observationsById.has(first)) continue
      keys.add(first)
      for (const second of evidenceNeighbors.get(first) ?? []) if (!observationsById.has(second)) keys.add(second)
    }
    const ids = order([...keys].map(key => nodeIdOf.get(key)).filter((id): id is string => Boolean(id)))
    if (ids.length < 2) continue
    const groups: string[][] = []
    for (const id of ids) {
      const column = columnOf(drafts.get(id)!.role)
      const last = groups[groups.length - 1]
      if (last && columnOf(drafts.get(last[0])!.role) === column) last.push(id)
      else groups.push([id])
    }
    const chain: Array<[string, string]> = []
    groups.forEach((group, index) => {
      // 경유 칸 안에서는 연동 → 실행 계정 순으로 잇는다
      if (columnOf(drafts.get(group[0])!.role) === 1) for (let i = 1; i < group.length; i++) chain.push([group[i - 1], group[i]])
      const next = groups[index + 1]
      if (!next) return
      const exits = columnOf(drafts.get(group[0])!.role) === 1 ? [group[group.length - 1]] : group
      for (const from of exits) chain.push([from, next[0]])
    })
    if (!chain.length) continue
    // 기록 이름은 사람에서 나가는 선이나 대상에 닿는 선에만 단다. 작성자가 자기 웹앱을 연 기록처럼
    // 둘 다 없으면 선만 빨갛게 하고 이름은 관계(실행 계정)를 쓴다
    const startsAtActor = columnOf(drafts.get(chain[0][0])!.role) === 0
    const endsAtTarget = columnOf(drafts.get(chain[chain.length - 1][1])!.role) >= 2
    const labelAt = ACTOR_SIDE_KINDS.has(obs.kind)
      ? (startsAtActor ? 0 : endsAtTarget ? chain.length - 1 : -1)
      : (endsAtTarget ? chain.length - 1 : startsAtActor ? 0 : -1)
    chain.forEach(([from, to], index) => {
      const edge = touch(from, to, 'observed', obs.id)
      if (index === labelAt) {
        edge.kinds.set(obs.kind, (edge.kinds.get(obs.kind) ?? 0) + 1)
        if (obs.occurredAt) edge.times.push(obs.occurredAt)
      }
      drafts.get(from)!.observed = true
      drafts.get(to)!.observed = true
    })
  }

  // 객체끼리 바로 잇는 증적(커밋 → 기록된 계정, 시트 → 붙은 스크립트)
  for (const link of evidenceLinks) {
    if (link.from.kind !== 'object' || link.to.kind !== 'object') continue
    const from = nodeIdOf.get(link.from.id)
    const to = nodeIdOf.get(link.to.id)
    if (!from || !to || from === to) continue
    const [a, b] = order([from, to])
    if (!a || !b) continue
    const edge = touch(a, b, 'observed', link.id)
    if (!edge.label) {
      edge.label = EVIDENCE_SHORT[link.evidenceType] ?? link.evidenceType
      edge.title = link.label
    }
    drafts.get(a)!.observed = true
    drafts.get(b)!.observed = true
  }

  for (const { from, to, obs } of externalEdges) {
    const edge = touch(from, to, 'observed', obs.id)
    edge.kinds.set(obs.kind, (edge.kinds.get(obs.kind) ?? 0) + 1)
    if (obs.occurredAt) edge.times.push(obs.occurredAt)
    drafts.get(from)!.observed = true
  }

  // 그림에 오른 객체 사이의 관계(실행 계정, 전달 위치, 권한)
  const relationKeys = new Set(finding.involvedRelationKeys)
  for (const [key, id] of nodeIdOf) {
    for (const relation of graph.outgoingRelationsByObject.get(key) ?? []) {
      const other = nodeIdOf.get(relation.targetKey)
      if (!other || other === id) continue
      if (!CONTEXT_RELATIONS.has(relation.relationType) && !relationKeys.has(relation.relationKey)) continue
      // 관측 보기에는 관측된 객체끼리의 관계만
      if (mode === 'observed' && !(drafts.get(id)!.observed && drafts.get(other)!.observed)) continue
      const [a, b] = order([id, other])
      if (!a || !b) continue
      // 사람끼리, 같은 칸의 대상끼리는 잇지 않는다(멤버십이 대상 칸을 어지럽힌다)
      if (columnOf(drafts.get(a)!.role) === columnOf(drafts.get(b)!.role) && columnOf(drafts.get(a)!.role) !== 1) continue
      // 시작 칸 사람의 다른 권한(조직 역할 등)은 그림을 가로지르는 긴 선이 되어 경로를 가린다. 상세에서 본다
      if (drafts.get(a)!.role === 'actor') continue
      const edge = touch(a, b, 'relation', relation.relationKey)
      if (!edge.label && !edge.kinds.size) edge.label = relationLabel(relation.relationType)
    }
  }

  /* ---------- 잠재 경로: 구조상 가능한 선 ---------- */
  if (mode === 'possible') {
    const all = [...drafts.values()]
    const vias = all.filter(d => d.role === 'via').sort((a, b) => rankOf(a) - rankOf(b))
    const target = all.find(d => d.role === 'target')
    // 경유 칸에서 이어지지 않은 앞뒤(그룹 규칙 → 그룹)는 가능한 경로로 잇는다
    for (let i = 1; i < vias.length; i++) {
      const [a, b] = [vias[i - 1], vias[i]]
      if (![...edges.values()].some(e => (e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id))) touch(a.id, b.id, 'possible', finding.id)
    }
    if (target) {
      const reaches = [...edges.values()].some(e => e.to === target.id || e.from === target.id)
      if (!reaches) {
        // 대상과 같은 SaaS 의 경유 노드가 있으면 그쪽에서, 없으면 마지막 경유에서
        const from = [...vias].reverse().find(d => d.provider === target.provider) ?? vias[vias.length - 1]
        if (from && from.id !== target.id) touch(from.id, target.id, 'possible', finding.id)
      }
    }
  }

  /* ---------- 관측 보기는 관측된 것만 ---------- */
  const nodeList = [...drafts.values()].filter(d => mode === 'possible' || d.observed)
  const visible = new Set(nodeList.map(d => d.id))
  const edgeList = [...edges.values()].filter(e => visible.has(e.from) && visible.has(e.to))

  // 관측 차례: 처음 기록된 시각 순
  const timed = edgeList.filter(e => e.kind === 'observed' && e.times.length).sort((a, b) => [...a.times].sort()[0].localeCompare([...b.times].sort()[0]))
  timed.forEach((edge, index) => { edge.step = index + 1 })

  const finalEdges: ThreatPathEdge[] = edgeList.map(edge => {
    let label = edge.label
    if (edge.kinds.size) {
      label = [...edge.kinds.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([kind, count]) => `${observationKindLabel(kind)}${count > 1 ? ` ${count}건` : ''}`)
        .join(', ')
    }
    return { id: edge.id, from: edge.from, to: edge.to, kind: edge.kind, label, time: timeRange(edge.times) || undefined, step: edge.step, refIds: edge.refIds, title: edge.title }
  })

  const COLUMN_LABEL: Record<number, string> = { 0: '시작', 1: '경유', 2: '대상', 3: '도착' }
  return place(nodeList, finalEdges, draft => columnOf(draft.role), rankOf, column => COLUMN_LABEL[column])
}

/**
 * 위협 판정 V2 위협의 잠재 경로(2026-12-06 개편).
 *
 * 칸은 위협 인원, 경유, 위협 대상 셋이다. 위협 인원은 엔진 subjects 이고, 사람이 연동 지점(point)에 닿는 길은
 * 엔진이 사람마다 준 lead 를 그대로 그린다(쓰기 권한으로 파일, 파일에 붙은 스크립트 호출). lead 의 중간 객체(파일, 저장소, 채널)는
 * 경유 칸 point 위에 둔다. 여러 사람이 같은 객체를 거치면 노드 하나다. lead 가 없는 옛 게시 행은 사람에서 point 로 바로 잇고
 * 이름은 entry 종류다. point 다음은 path.hops 그대로다.
 *
 * 선 이름은 간선 종류이고, 권한 간선은 역할의 수준을 붙인다(쓰기 권한). 단계 번호는 사람 쪽에서 1부터다.
 * 위협 인원은 빨간 고리와 새로 얻는 수준(획득 칩)으로 나타낸다.
 * 위협 대상에 원래 직접 권한이 있는 사람은 위협 경로가 아니라 그리지 않는다. Access Gap 칸의 직접 권한 원에 있다(2026-12-07 결정).
 */
export function buildThreatV2Path(finding: FindingV2, graph: GraphStoreV2): ThreatPathLayout {
  const path = finding.threatPath
  if (!path || !path.hops.length) return { nodes: [], edges: [], lanes: [], columns: [], width: 0, height: 0 }
  const subjects = finding.threatSubjects ?? []
  const objectOf = (key: string) => graph.objectsByKey.get(key)
  const targets = finding.threatTargets ?? []
  // 드라이브 루트 폴더처럼 이름 없이 들어온 대상은 위협 문장과 같은 이름(「admin 내 드라이브」)으로 부른다
  const nameOf = (key: string) => driveRootLabel(key, targets, graph) ?? objectName(graph, key)

  /* ---------- 노드 키 → 그림 노드. 가상 키(mail:, outside:, attr:, @everyone)는 보이는 객체로 바꾼다 ---------- */
  const drafts = new Map<string, Draft>()
  const column = new Map<string, number>()
  const rank = new Map<string, number>()
  const virtual = (key: string): { ref: string; provider: string; label: string; sub: string; obj?: FixtureObject } => {
    if (key.startsWith('mail:')) {
      const account = key.slice('mail:'.length)
      const obj = objectOf(account)
      // 메일 내용은 계정의 메일함으로 보인다
      return { ref: account, provider: String(obj?.canonical.provider ?? 'external'), label: obj ? objectName(graph, account) : account, sub: '메일함', obj }
    }
    // 조직 외부 주소(outside:주소)와 그 주소의 메일함(outside-box:주소)은 같은 주소라, 관측 경로처럼 주소를 이름으로 쓰고 종류로 나눈다
    if (key.startsWith('outside-box:')) return { ref: key, provider: 'external', label: key.slice('outside-box:'.length), sub: '메일함' }
    if (key.startsWith('outside:')) return { ref: key, provider: 'external', label: key.slice('outside:'.length), sub: '조직 외부 주소' }
    if (key.startsWith('outside')) return { ref: key, provider: 'external', label: '조직 외부 주소', sub: '' }
    if (key.startsWith('attr:')) {
      const owner = key.slice('attr:'.length).replace(/:[^:]*$/, '')
      const obj = objectOf(owner)
      return { ref: owner, provider: String(obj?.canonical.provider ?? 'external'), label: obj ? objectName(graph, owner) : '사용자 속성', sub: '사용자 속성' }
    }
    // 누구나는 들어온 길의 이름(「링크가 있는 사용자」)만 적는다. 「누구나」를 아래에 또 적지 않는다
    if (key === '@everyone') return { ref: key, provider: 'external', label: finding.threatEveryone ?? '누구나', sub: '' }
    const obj = objectOf(key)
    return { ref: key, provider: String(obj?.canonical.provider ?? 'external'), label: obj ? nameOf(key) : key, sub: kindNoun(obj), obj }
  }
  const addNode = (id: string, key: string, role: PathRole, at: number, order: number, isTarget = false) => {
    if (drafts.has(id)) return
    const v = virtual(key)
    drafts.set(id, {
      id,
      refId: v.ref,
      role,
      provider: v.provider,
      label: v.label,
      sub: v.sub,
      objectType: v.obj?.canonical.object_type,
      interfaces: v.obj?.canonical.interfaces,
      observed: false,
      isTarget,
      contents: new Map(),
    })
    column.set(id, at)
    rank.set(id, order)
  }

  /* ---------- 위협 인원. 많으면 앞의 몇 명과 「외 N명」 ---------- */
  const shown = subjects.slice(0, subjects.length > MAX_PEOPLE ? MAX_PEOPLE - 1 : MAX_PEOPLE)
  const rest = subjects.slice(shown.length)
  const leadOf = (subject: ThreatSubjectV2) => (subject.lead ?? []).filter(hop => hop.from !== hop.to)
  // lead 를 시작하는 계정. 사람 대표 계정(person)과 실제로 권한을 가진 계정(Slack 멤버 등)이 다를 수 있어 lead 첫 계정을 쓴다.
  // 데이터 흐름 lead 는 point 에서 사람 쪽으로 흘러 순서가 거꾸로라, 어느 간선의 도착도 아닌 point 밖의 키를 고른다
  const actorKeyOf = (subject: ThreatSubjectV2) => {
    const lead = leadOf(subject)
    const arrivals = new Set(lead.map(hop => hop.to))
    return lead.map(hop => hop.from).find(key => !arrivals.has(key) && key !== path.point) ?? subject.person
  }
  /** 엔진 키 → 사람 노드 id. 사람 대표 키와 lead 계정 모두 같은 사람 노드다 */
  const actorNode = new Map<string, string>()
  for (const subject of shown) {
    const id = `person:${subject.person}`
    addNode(id, actorKeyOf(subject), 'actor', 0, 0)
    const draft = drafts.get(id)!
    draft.tone = 'threat'
    draft.chip = gainChip([subject])
    actorNode.set(subject.person, id)
    actorNode.set(actorKeyOf(subject), id)
  }
  /** 접힌 위협 대상 키 → 종류 노드 id */
  const folded = new Map<string, string>()
  const nodeOf = (key: string) => actorNode.get(key) ?? folded.get(key) ?? key

  // 접속자 권한 차용(엔진 hop.mode caller): 자동화가 연 사람의 권한으로 대상에 닿는다. 권한을 빌려 주는 계정(lenders)을 앞 칸 「실행 계정」에 두고
  // 실행 순서(여는 계정, 자동화, 대상)를 가로로 그린다. 위협 인원은 경유 칸 자동화 아래에서 자동화로 들어간다(2026-12-07 결정)
  const callerHops = path.hops.filter(hop => hop.mode === 'caller')
  const lenderKeys = [...new Set(callerHops.flatMap(hop => hop.lenders ?? []))].sort()
  const lenderId = lenderKeys.length ? `lenders:${callerHops[0].from}` : undefined
  if (lenderId) {
    const first = virtual(lenderKeys[0])
    // 여러 계정을 한 줄에 적어 메일 주소는 @ 앞만(위협 제목의 계정 이름과 같다)
    const names = lenderKeys.map(key => virtual(key).label.replace(/^([^@\s]+)@\S+$/, '$1'))
    const admin = callerHops.every(hop => !hop.lenders?.length || hop.lendersAdmin)
    const more = names.length - 3
    drafts.set(lenderId, {
      id: lenderId, refId: lenderKeys[0], role: 'via', provider: first.provider,
      label: names.length === 1 ? first.label : admin ? `관리자 ${names.length}명` : `계정 ${names.length}개`,
      sub: names.length === 1 ? (admin ? '관리자' : first.sub) : `${names.slice(0, 3).join(', ')}${more > 0 ? ` 외 ${more}${admin ? '명' : '개'}` : ''}`,
      title: names.join(', '), objectType: first.obj?.canonical.object_type, interfaces: first.obj?.canonical.interfaces,
      observed: false, isTarget: false, contents: new Map(),
    })
    column.set(lenderId, 0)
    rank.set(lenderId, 0)
    shown.forEach((subject, index) => {
      const id = `person:${subject.person}`
      drafts.get(id)!.role = 'via'
      column.set(id, 1)
      rank.set(id, 3 + index)
    })
  }

  // point 는 경유, 위협 대상은 대상 칸, 그 사이 객체(실행 신원 등)는 경유 칸의 point 아래. point 가 곧 target 이면 대상 칸 하나.
  // 위협 대상은 경로 선이 실제로 닿는 곳이다. 엔진이 묶은 대상의 대표(공통 범위)는 선이 거기 닿을 때만 그리고,
  // 아니면 선이 닿는 묶인 대상을 하나씩 그린다(사이트 아래 스페이스 셋, 2026-12-07)
  const target = path.target
  const hopKeys = new Set(path.hops.flatMap(hop => [hop.from, hop.to]))
  const reached = targets.filter(key => key !== target && hopKeys.has(key))
  const targetKeys = hopKeys.has(target) || !reached.length ? [target] : reached
  // 대상이 많으면(관리자 실행 신원으로 테넌트 설정 전부에 닿는 경우) 같은 종류끼리 「권한 77개」 노드 하나로 접고, 이름은 노드 설명에 모두 둔다.
  // 화면 그래프에서 뺀 미사용 플랫폼 기본 객체(model/platformDefaults.ts)는 그래프에 없어 따로 한 노드로 둔다
  const HIDDEN_DEFAULTS = '미사용 플랫폼 기본 객체'
  if (targetKeys.length > MAX_TARGETS) {
    // 경로 중간(실행 신원처럼 다음 선이 나가는 곳)인 대상은 접지 않는다
    const passes = new Set(path.hops.map(hop => hop.from))
    const byKind = new Map<string, string[]>()
    for (const key of targetKeys) {
      if (passes.has(key)) { byKind.set(key, [key]); continue }
      const kind = objectOf(key) ? virtual(key).sub || '객체' : HIDDEN_DEFAULTS
      const list = byKind.get(kind)
      if (list) list.push(key)
      else byKind.set(kind, [key])
    }
    ;[...byKind].sort((a, b) => b[1].length - a[1].length).forEach(([kind, keys], index) => {
      if (keys.length === 1) { addNode(keys[0], keys[0], 'target', 2, passes.has(keys[0]) ? -1 : index, true); return }
      const id = `targets:${kind}`
      const first = virtual(keys[0])
      const names = keys.map(key => virtual(key).label)
      // 그래프에 없는 객체는 키의 객체 종류(im:provider:Type:id)별 개수로 적는다
      const types = new Map<string, number>()
      if (kind === HIDDEN_DEFAULTS) for (const key of keys) { const type = key.split(':')[2] ?? '객체'; types.set(type, (types.get(type) ?? 0) + 1) }
      const sub = kind === HIDDEN_DEFAULTS ? [...types].map(([type, n]) => `${type} ${n}`).join(', ') : `${names.slice(0, 2).join(', ')} 외 ${keys.length - 2}개`
      drafts.set(id, {
        id, refId: keys[0], role: 'target', provider: kind === HIDDEN_DEFAULTS ? (keys[0].split(':')[1] ?? first.provider) : first.provider,
        label: `${kind} ${keys.length}개`, sub, title: kind === HIDDEN_DEFAULTS ? sub : names.join(', '),
        objectType: first.obj?.canonical.object_type, interfaces: first.obj?.canonical.interfaces,
        observed: false, isTarget: true, contents: new Map(),
      })
      column.set(id, 2)
      rank.set(id, index)
      for (const key of keys) folded.set(key, id)
    })
  } else targetKeys.forEach((key, index) => addNode(key, key, 'target', 2, index, true))
  if (!actorNode.has(path.point)) addNode(path.point, path.point, 'via', 1, 0)
  for (const hop of path.hops) for (const key of [hop.from, hop.to]) if (!actorNode.has(key) && !folded.has(key)) addNode(key, key, 'as', 1, 5)
  // lead 의 중간 객체(파일, 저장소, 채널)는 경유 칸 point 위
  for (const subject of shown) for (const hop of leadOf(subject)) for (const key of [hop.from, hop.to]) if (!actorNode.has(key)) addNode(key, key, 'via', 1, -1)

  /* ---------- 선. 이름은 간선 종류, 권한은 수준을 붙인다 ---------- */
  const edges = new Map<string, ThreatPathEdge>()
  const relationBetween = (a: string, b: string) =>
    (graph.outgoingRelationsByObject.get(a) ?? []).find(rel => rel.targetKey === b)?.relationKey
    ?? (graph.outgoingRelationsByObject.get(b) ?? []).find(rel => rel.targetKey === a)?.relationKey
  const hopLabel = (hop: Pick<ThreatHopV2, 'kind' | 'refs' | 'mode' | 'author'>) => {
    if (hop.mode === 'caller') return '접속자 권한 실행'
    // 자동화를 만든 계정에서 자동화로 가는 권한(엔진 author, 벤더 표의 작성자 칸)
    if (hop.author) return '생성'
    if (hop.kind !== '권한') return hop.kind
    const levels = (hop.refs ?? []).flatMap(ref => {
      const rel = ref.type === 'relation' ? graph.relationsByKey.get(ref.id) : undefined
      return rel?.relationType === 'has_role_on' ? [roleLevel(graph, rel)] : []
    })
    const level = LEVEL_ORDER.find(l => levels.includes(l))
    return level ? `${level} 권한` : '권한'
  }
  // 사람에서 같은 노드로 들어가는 같은 이름은 한 번만 단다. 사람이 많으면 「쓰기 권한」이 줄줄이 쌓인다.
  // 사람이 아닌 객체에서 오는 선(조직에서 슬래시 명령 호출)은 단계가 달라 따로 단다
  const labelled = new Set<string>()
  const link = (from: string, to: string, kind: ThreatPathEdge['kind'], label: string | undefined, refId: string, step?: number) => {
    if (from === to) return
    const id = `${from}|${to}`
    const source = from.startsWith('person:') || from.startsWith('people-') ? 'people' : from
    const shownLabel = label && !labelled.has(`${to}|${label}|${source}`) ? label : undefined
    if (shownLabel) labelled.add(`${to}|${shownLabel}|${source}`)
    const existing = edges.get(id)
    if (existing) {
      if (shownLabel && !(existing.label ?? '').split(', ').includes(shownLabel)) existing.label = existing.label ? `${existing.label}, ${shownLabel}` : shownLabel
      if (shownLabel && step !== undefined) existing.step = Math.min(existing.step ?? step, step)
      return
    }
    edges.set(id, { id, from, to, kind, label: shownLabel, step: shownLabel ? step : undefined, refIds: [refId] })
  }
  const refOf = (hop: { from: string; to: string; refs?: { type: string; id: string }[] }) =>
    hop.refs?.find(ref => ref.type === 'relation' && graph.relationsByKey.has(ref.id))?.id
    ?? relationBetween(virtual(hop.from).ref, virtual(hop.to).ref)
    ?? virtual(hop.to).ref

  // 사람 쪽 길. lead 가 없으면 사람에서 point 로 바로, 이름은 entry 종류
  for (const subject of shown) {
    const id = `person:${subject.person}`
    const lead = leadOf(subject)
    if (lead.length) lead.forEach((hop, index) => link(nodeOf(hop.from), nodeOf(hop.to), 'possible', hopLabel(hop), refOf(hop), index + 1))
    else link(id, nodeOf(path.point), 'possible', subject.entry, virtual(subject.person).ref, 1)
  }
  if (rest.length) {
    const id = 'people-rest:actor'
    const lane = drafts.get(`person:${shown[shown.length - 1].person}`)!.provider
    drafts.set(id, { id, refId: virtual(rest[0].person).ref, role: lenderId ? 'via' : 'actor', provider: lane, label: `외 ${rest.length}명`, sub: rest.map(s => virtual(actorKeyOf(s)).label).join(', '), observed: false, isTarget: false, contents: new Map(), tone: 'threat', chip: gainChip(rest) })
    // 접속자 권한 차용 그림은 위협 인원이 경유 칸 자동화 아래에 있다
    column.set(id, lenderId ? 1 : 0)
    rank.set(id, lenderId ? 3 + shown.length : 9)
    // 나머지 사람이 모두 같은 객체로 들어오면 그 객체로, 아니면 point 로 잇는다
    const firsts = [...new Set(rest.map(s => leadOf(s)[0]?.to ?? path.point))]
    const into = firsts.length === 1 && drafts.has(nodeOf(firsts[0])) ? nodeOf(firsts[0]) : nodeOf(path.point)
    const hop = leadOf(rest[0])[0]
    link(id, into, 'possible', firsts.length === 1 ? (hop ? hopLabel(hop) : rest[0].entry) : undefined, virtual(rest[0].person).ref, 1)
  }
  // point 다음 단계 번호는 가장 긴 사람 쪽 길 다음부터. 같은 곳에서 묶인 대상마다 갈라지는(또는 모이는) 같은 종류 선은 한 단계다
  const leadSteps = Math.max(1, shown.map(s => leadOf(s).length).reduce((m, v) => Math.max(m, v), -Infinity))
  let step = leadSteps
  let lenderLinked = false
  path.hops.forEach((hop, index) => {
    const prev = path.hops[index - 1]
    const fanned = !!prev && prev.kind === hop.kind && (prev.from === hop.from || prev.to === hop.to)
    if (!fanned) step += 1
    // 실행 계정이 자동화를 여는 단계. 자동화가 그 계정 권한으로 대상에 닿는 단계 앞에 한 번
    if (lenderId && hop.mode === 'caller' && !lenderLinked) {
      lenderLinked = true
      link(lenderId, nodeOf(hop.from), 'possible', '실행', refOf(hop), step)
      step += 1
    }
    link(nodeOf(hop.from), nodeOf(hop.to), 'possible', hopLabel(hop), refOf(hop), step)
  })


  // 단계 번호는 그림에 남은 번호만 1부터 차례로. 사람에서 point 로 가는 선에 이름이 없고 엔진 경로 첫 단계가 같은 선이면
  // (누구나가 대상 자신에 닿는 링크) 그 선이 point 다음 번호를 받아 1번이 비었다(2026-12-07)
  const used = [...new Set([...edges.values()].flatMap(edge => edge.step === undefined ? [] : [edge.step]))].sort((a, b) => a - b)
  for (const edge of edges.values()) if (edge.step !== undefined) edge.step = used.indexOf(edge.step) + 1

  // 접속자 권한 차용 그림의 앞 칸은 자동화를 여는 계정이다
  const COLUMN_LABEL: Record<number, string> = { 0: lenderId ? '실행 계정' : '위협 인원', 1: '경유', 2: '위협 대상' }
  const layout = place([...drafts.values()], [...edges.values()], draft => column.get(draft.id) ?? 1, draft => rank.get(draft.id) ?? 0, at => COLUMN_LABEL[at], { 2: V2_TARGET_COLUMN_WIDTH })
  return { ...layout, variant: 'v2' }
}

/** 자동화에서 나가는 관계 가운데 그림에 올릴 것과 선 이름. 실행 신원은 기록에 남는 이름, 요청 전달은 요청이 가는 곳 */
const TRACE_OUT_LABEL: Record<string, string> = { runs_as: '실행 신원', acts_as: '실행 신원', receives_into: '요청 전달' }

/**
 * 추적성 상실 위협의 경로(2026-12-07). 엔진은 이 유형에 path.hops 를 비워 보내고 trace 만 준다.
 * 칸은 경유와 연결 대상 둘이다. 경유는 그 이름으로 도는 자동화(연동 지점과 trace 사람들이 부르는 자동화),
 * 연결 대상은 자동화의 실행 신원(runs_as, acts_as)과 요청이 가는 곳(receives_into). 부를 수 있는 사람은 그림 아래 실행 가능 인원 표에 있다.
 * 기록에 남는 이름(runAs)은 그 노드에 「기록 이름」 칩. 관계로 닿지 않은 기록 이름은 실행 신원 선으로 잇는다.
 * 호출 주소가 Okta Workflows(*.workflows.okta.com)라 Okta 조직으로 이어진 곳은 「Okta Workflows」로 부른다(흐름은 읽는 API 가 없어 수집 안 됨)
 */
export function buildTracePath(finding: FindingV2, graph: GraphStoreV2): ThreatPathLayout {
  const trace = finding.threatTrace
  const point = finding.threatPath?.point
  if (!trace || !point) return { nodes: [], edges: [], lanes: [], columns: [], width: 0, height: 0 }
  const objectOf = (key: string) => graph.objectsByKey.get(key)
  const drafts = new Map<string, Draft>()
  const column = new Map<string, number>()
  const rank = new Map<string, number>()
  const addNode = (key: string, role: PathRole, at: number, order: number, label?: string, sub?: string) => {
    if (drafts.has(key)) return
    const obj = objectOf(key)
    drafts.set(key, {
      id: key,
      refId: key,
      role,
      provider: String(obj?.canonical.provider ?? 'external'),
      label: label ?? (obj ? objectName(graph, key) : key),
      sub: sub ?? kindNoun(obj),
      objectType: obj?.canonical.object_type,
      interfaces: obj?.canonical.interfaces,
      observed: false,
      isTarget: false,
      contents: new Map(),
    })
    column.set(key, at)
    rank.set(key, order)
  }
  // 같은 노드로 들어가는 같은 이름은 한 번만 단다. 자동화가 많으면 「실행 신원」이 줄줄이 쌓인다
  const edges = new Map<string, ThreatPathEdge>()
  const link = (from: string, to: string, label: string, refId: string) => {
    const id = `${from}|${to}`
    if (from === to || edges.has(id)) return
    const shown = [...edges.values()].some(e => e.to === to && e.label === label) ? undefined : label
    edges.set(id, { id, from, to, kind: 'possible', label: shown, step: shown ? 1 : undefined, refIds: [refId] })
  }
  const relationBetween = (a: string, b: string) =>
    (graph.outgoingRelationsByObject.get(a) ?? []).find(rel => rel.targetKey === b)
    ?? (graph.outgoingRelationsByObject.get(b) ?? []).find(rel => rel.targetKey === a)

  const automations = [...new Set([point, ...trace.people.map(p => p.automationKey).filter((k): k is string => !!k)])]
  automations.forEach((key, index) => addNode(key, 'via', 1, index))
  const workflowsHost = (key: string) => JSON.stringify(objectOf(key)?.canonical.properties ?? {}).includes('.workflows.okta.com')
  for (const auto of automations) {
    for (const rel of graph.outgoingRelationsByObject.get(auto) ?? []) {
      const label = TRACE_OUT_LABEL[rel.relationType]
      if (!label) continue
      const okta = rel.relationType === 'receives_into' && objectOf(rel.targetKey)?.canonical.provider === 'okta' && workflowsHost(auto)
      addNode(rel.targetKey, 'as', 2, rel.relationType === 'receives_into' ? 1 : 0, okta ? 'Okta Workflows' : undefined, okta ? 'Okta 조직' : undefined)
      link(auto, rel.targetKey, label, rel.relationKey)
    }
  }
  // 자동화 자신이 기록 이름이면(슬래시 명령) 자동화 노드에 칩만
  for (const { key } of trace.runAs) {
    if (!drafts.has(key)) {
      addNode(key, 'as', 2, 0)
      const auto = automations.find(a => relationBetween(a, key)) ?? point
      link(auto, key, '실행 신원', relationBetween(auto, key)?.relationKey ?? key)
    }
    drafts.get(key)!.chip = '기록 이름'
  }

  const COLUMN_LABEL: Record<number, string> = { 1: '경유', 2: '연결 대상' }
  const layout = place([...drafts.values()], [...edges.values()], draft => column.get(draft.id) ?? 1, draft => rank.get(draft.id) ?? 0, at => COLUMN_LABEL[at])
  return { ...layout, variant: 'v2' }
}

/** V2 경로의 위협 대상 칸 폭 */
const V2_TARGET_COLUMN_WIDTH = 480

/**
 * 위협 인원에게 새로 생기는 것(획득 칩). 엔진이 사람마다 실은 새로 얻은 수준(levels, 2026-11-19)을 읽는다.
 * 쓰기나 관리는 쓰기 획득, 읽기는 읽기 획득(데이터 반출 사람이면 조직 외부 읽기 획득). 여럿을 묶은 「외 N명」은 가장 높은 것
 */
function gainChip(subjects: ThreatSubjectV2[]): string | undefined {
  const levels = new Set(subjects.flatMap(s => s.levels ?? []))
  if (levels.has('쓰기') || levels.has('관리')) return '쓰기 획득'
  if (!levels.has('읽기')) return undefined
  return subjects.some(s => (s.levels ?? []).includes('읽기') && s.types.includes('데이터 반출')) ? '조직 외부 읽기 획득' : '읽기 획득'
}

const LEVEL_ORDER = ['관리', '쓰기', '읽기'] as const
/** 역할 관계(has_role_on)의 수준. 탐지 엔진 간선과 같은 함수(roleRelationCapability)로 정한다. 모르거나 없으면 undefined */
function roleLevel(graph: GraphStoreV2, rel: ResolvedRelation): (typeof LEVEL_ORDER)[number] | undefined {
  const rank = roleRelationCapability(graph, rel).rank
  if (rank === undefined || rank <= 0) return undefined
  return rank >= RANK.admin ? '관리' : rank >= RANK.write ? '쓰기' : '읽기'
}

/**
 * 맨 앞 칸에서 순서가 같은 노드(위협 인원)는 선으로 이어진 노드의 높이 평균 순으로 세운다. 한 번 놓고, 그 높이로 다시 놓는다.
 * 이름순으로만 세우면 위 사람의 선이 아래 노드로, 아래 사람의 선이 위 노드로 가서 엇갈렸다.
 * 경유, 대상 칸까지 같이 바꾸면 두 칸이 서로의 옛 높이를 보고 함께 뒤집혀 더 엇갈려서 맨 앞 칸만 바꾼다(2026-12-07)
 */
function place(
  drafts: Draft[],
  edges: ThreatPathEdge[],
  columnOf: (draft: Draft) => number,
  rankOf: (draft: Draft) => number,
  columnLabel: (column: number, last: boolean) => string,
  /** 칸마다 따로 정한 폭. 없으면 시작 칸 FIRST_COLUMN_WIDTH, 나머지 COLUMN_WIDTH */
  widths: Record<number, number> = {}
): ThreatPathLayout {
  const first = placeOnce(drafts, edges, columnOf, rankOf, columnLabel, widths)
  const byId = new Map(first.nodes.map(node => [node.id, node]))
  const near = new Map<string, number[]>()
  for (const edge of edges) {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (!a || !b || a.column === b.column) continue
    if (a.column === 0) near.set(a.id, [...(near.get(a.id) ?? []), b.y])
    if (b.column === 0) near.set(b.id, [...(near.get(b.id) ?? []), a.y])
  }
  // 다른 칸 노드와 이어지지 않은 맨 앞 칸 노드, 그리고 다른 칸 노드는 처음 놓인 높이를 그대로 써서 순서가 그대로다
  const height = new Map(first.nodes.map(node => {
    const ys = near.get(node.id)
    return [node.id, ys ? ys.reduce((sum, y) => sum + y, 0) / ys.length : node.y]
  }))
  return placeOnce(drafts, edges, columnOf, rankOf, columnLabel, widths, height)
}

function placeOnce(
  drafts: Draft[],
  edges: ThreatPathEdge[],
  columnOf: (draft: Draft) => number,
  rankOf: (draft: Draft) => number,
  columnLabel: (column: number, last: boolean) => string,
  widths: Record<number, number>,
  /** 이어진 노드의 높이 평균. 없으면 이름순 */
  height?: Map<string, number>
): ThreatPathLayout {
  if (!drafts.length) return { nodes: [], edges: [], lanes: [], columns: [], width: 0, height: 0 }

  const usedColumns = [...new Set(drafts.map(d => columnOf(d)))].sort((a, b) => a - b)
  const columnIndex = new Map(usedColumns.map((column, index) => [column, index]))
  const widthOf = (column: number) => widths[column] ?? (column === 0 ? FIRST_COLUMN_WIDTH : COLUMN_WIDTH)
  const columnBox = (column: number) => {
    let left = LANE_GUTTER
    for (const used of usedColumns) {
      if (used === column) break
      left += widthOf(used)
    }
    return { center: left + widthOf(column) / 2, width: widthOf(column) }
  }

  // SaaS 줄 순서: 흐름이 먼저 지나는 SaaS 부터
  const firstColumn = new Map<string, number>()
  for (const draft of drafts) {
    const column = columnOf(draft)
    firstColumn.set(draft.provider, Math.min(firstColumn.get(draft.provider) ?? 9, column))
  }
  const providerOrder = sortProviders([...firstColumn.keys()].filter(p => p !== 'external'))
  const laneIds = [...firstColumn.keys()].sort((a, b) => {
    if (a === 'external') return 1
    if (b === 'external') return -1
    return firstColumn.get(a)! - firstColumn.get(b)! || providerOrder.indexOf(a as Provider) - providerOrder.indexOf(b as Provider)
  })

  const sideLabelled = (draft: Draft) => draft.role === 'actor' || draft.role === 'source' || draft.role === 'reader' || draft.role === 'external'
  const rowOf = (draft: Draft) => (sideLabelled(draft) ? (draft.chip ? ROW_SIDE_CHIP : ROW_SIDE) : ROW_BELOW)
  const cells = new Map<string, Draft[]>()
  for (const draft of drafts) {
    const key = `${draft.provider}|${columnOf(draft)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(draft)
  }
  for (const list of cells.values()) {
    list.sort((a, b) => Number(b.observed) - Number(a.observed) || rankOf(a) - rankOf(b) || Number(a.id.startsWith('people-rest')) - Number(b.id.startsWith('people-rest')) || (height ? height.get(a.id)! - height.get(b.id)! : 0) || a.label.localeCompare(b.label))
  }

  const cellHeight = (list: Draft[]) => list.reduce((sum, d) => sum + rowOf(d), 0)
  const lanes: ThreatPathLane[] = []
  let top = HEADER_HEIGHT
  const nodes: ThreatPathNode[] = []
  for (const laneId of laneIds) {
    const heights = usedColumns.map(column => cellHeight(cells.get(`${laneId}|${column}`) ?? []))
    const height = heights.reduce((m, v) => Math.max(m, v), -Infinity) + LANE_PAD * 2 + LANE_HEAD
    lanes.push({ id: laneId, provider: laneId === 'external' ? undefined : (laneId as Provider), label: laneId === 'external' ? '조직 외부' : laneId, top, height })
    for (const column of usedColumns) {
      const list = cells.get(`${laneId}|${column}`) ?? []
      const used = cellHeight(list)
      // 칸 안에서 세로 가운데에 모은다
      let y = top + LANE_HEAD + LANE_PAD + (height - LANE_HEAD - LANE_PAD * 2 - used) / 2
      const { center, width } = columnBox(column)
      for (const draft of list) {
        const side = sideLabelled(draft)
        const row = rowOf(draft)
        // 왼쪽 칸 사람은 이름을 점 왼쪽에, 오른쪽 끝 칸은 오른쪽에 둔다
        const x = draft.role === 'reader' || draft.role === 'external' ? center - width / 2 + 40 : side ? center + width / 2 - 130 : center
        nodes.push({
          id: draft.id,
          refId: draft.refId,
          role: draft.role,
          column: columnIndex.get(column)!,
          rank: rankOf(draft),
          lane: laneId,
          label: draft.label,
          sub: draft.sub,
          objectType: draft.objectType,
          interfaces: draft.interfaces,
          observed: draft.observed,
          isTarget: draft.isTarget,
          contents: draft.contents.size ? [...draft.contents.entries()].map(([noun, count]) => `${noun} ${count}개`).join(', ') : undefined,
          title: draft.title,
          tone: draft.tone,
          chip: draft.chip,
          x,
          y: y + (side ? row / 2 : NODE_RADIUS + 14),
        })
        y += row
      }
    }
    top += height + LANE_GAP
  }

  const columns = usedColumns.map((column, index) => ({ label: columnLabel(column, index === usedColumns.length - 1), x: columnBox(column).center }))
  const last = columnBox(usedColumns[usedColumns.length - 1])
  return { nodes, edges, lanes, columns, width: last.center + last.width / 2 + 24, height: top - LANE_GAP + 12 }
}
