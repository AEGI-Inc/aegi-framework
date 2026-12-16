import type { GraphStore, GraphStoreV2 } from '../model/graph'
import { describeObject, providerProfile, SCOPE_KIND_MEANING, type ObjectFact } from './nodeInsight'
import type { SemanticNode } from './types'

export interface HoverDetails {
  title: string
  direction: string
  summary: string
  /** 한 줄로 읽는 규모 (「관계 3」, 「탐지 1」). 탐지가 있으면 강조한다 */
  stats?: Array<{ label: string; value: number; alert?: boolean }>
  /** 이름표와 값 (상세 패널 개요와 같은 사실) */
  facts?: ObjectFact[]
  notes: Array<{ kind: string; text: string }>
}
type Graph = GraphStore | GraphStoreV2

export function nodeHoverDetails(graph: Graph, node: SemanticNode): HoverDetails {
  const single = node.level === 'object' || node.level === 'tenant'
  const object = single ? describeObject(graph, node.rawObject?.fixture_key ?? node.id) : null
  const summary = object?.summary ?? (node.level === 'ecosystem' ? providerProfile(node.provider)?.points.join(', ')
    : node.scopeKind && SCOPE_KIND_MEANING[node.scopeKind]) ?? '그룹'
  // 개별 항목은 객체가 늘 1개라 세지 않고, 관계는 묶음 안쪽 수(늘 0) 대신 이 항목에 이어진 수를 센다
  const key = node.rawObject?.fixture_key ?? node.id
  const linked = (graph.outgoingRelationsByObject.get(key)?.length ?? 0) + (graph.incomingRelationsByObject.get(key)?.length ?? 0)
  const stats = [
    ...(single ? [] : [{ label: '객체', value: node.objectCount }]),
    { label: '관계', value: single ? linked : node.relationCount },
    { label: '탐지', value: node.findingCount, alert: node.findingCount > 0 },
  ]
  const facts = (object?.facts ?? []).slice(0, 3)
  // SaaS와 표시 수준은 그래프의 묶음 칸과 표시 수준 막대가 이미 보여 주므로 툴팁에 다시 쓰지 않는다
  return { title: node.label, direction: '', summary, stats, facts, notes: [] }
}

export interface CurvePoint { x: number; y: number }
