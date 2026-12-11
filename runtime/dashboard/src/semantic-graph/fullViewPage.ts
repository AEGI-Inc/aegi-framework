import type { SemanticEdge, SemanticNode } from './types'

export const FULL_VIEW_MAX_NODES = 2000
export const SCOPE_VIEW_MAX_NODES = 500
/** 한 화면에 그리는 선의 최대 수. 1배에서는 칸을 2,000개로 나눠도 첫 묶음의 선이 6만 개라 탭이 1분 넘게 멈춘다 */
export const MAX_DRAWN_EDGES = 5000

export interface FullViewPageResult {
  nodes: SemanticNode[]
  edges: SemanticEdge[]
  totalNodes: number
  totalPages: number
  page: number
  startIndex: number
  endIndex: number
  paged: boolean
}

function sortNodesForPaging(
  nodes: SemanticNode[],
  edges: SemanticEdge[],
  pinnedIds?: ReadonlySet<string>
): SemanticNode[] {
  const degree = new Map<string, number>()
  for (const edge of edges) {
    degree.set(edge.sourceSemanticNodeId, (degree.get(edge.sourceSemanticNodeId) ?? 0) + 1)
    degree.set(edge.targetSemanticNodeId, (degree.get(edge.targetSemanticNodeId) ?? 0) + 1)
  }

  return [...nodes].sort((a, b) => {
    if (pinnedIds && pinnedIds.size > 0) {
      const aPinned = pinnedIds.has(a.id) ? 1 : 0
      const bPinned = pinnedIds.has(b.id) ? 1 : 0
      if (aPinned !== bPinned) return bPinned - aPinned
    }
    const findingDiff = b.findingCount - a.findingCount
    if (findingDiff !== 0) return findingDiff
    const degDiff = (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)
    if (degDiff !== 0) return degDiff
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/**
 * Returns the 0-based page index containing `id` under the same ordering as `pageFullView`,
 * or `null` if `id` is not present in `nodes`.
 */
export function pageIndexOf(
  nodes: SemanticNode[],
  edges: SemanticEdge[],
  id: string,
  max: number = FULL_VIEW_MAX_NODES,
  pinnedIds?: ReadonlySet<string>
): number | null {
  if (nodes.length <= max || max <= 0) {
    return nodes.some(n => n.id === id) ? 0 : null
  }
  const sorted = sortNodesForPaging(nodes, edges, pinnedIds)
  const idx = sorted.findIndex(n => n.id === id)
  return idx < 0 ? null : Math.floor(idx / max)
}

/**
 * Limits object-level rendering to a deterministic page of nodes
 * ordered by pinned status, findingCount desc, edge degree desc, then code-unit node id asc.
 */
export function pageFullView(
  nodes: SemanticNode[],
  edges: SemanticEdge[],
  page: number,
  max: number = FULL_VIEW_MAX_NODES,
  pinnedIds?: ReadonlySet<string>
): FullViewPageResult {
  if (nodes.length <= max || max <= 0) {
    return {
      nodes,
      edges,
      totalNodes: nodes.length,
      totalPages: 1,
      page: 0,
      startIndex: 0,
      endIndex: nodes.length,
      paged: false,
    }
  }

  const sorted = sortNodesForPaging(nodes, edges, pinnedIds)

  const totalPages = Math.ceil(sorted.length / max)
  const clampedPage = Math.max(0, Math.min(page, totalPages - 1))
  const startIndex = clampedPage * max
  const endIndex = Math.min(sorted.length, startIndex + max)
  const pageNodes = sorted.slice(startIndex, endIndex)
  const pageNodeIds = new Set(pageNodes.map(n => n.id))
  const pageEdges = edges.filter(
    e => pageNodeIds.has(e.sourceSemanticNodeId) && pageNodeIds.has(e.targetSemanticNodeId)
  )

  return {
    nodes: pageNodes,
    edges: pageEdges,
    totalNodes: sorted.length,
    totalPages,
    page: clampedPage,
    startIndex,
    endIndex,
    paged: true,
  }
}

/**
 * 그릴 선을 고른다. max 이하면 받은 배열을 그대로 돌려준다.
 * priority 가 0 인 선(고른 칸과 선, 경로, 검색, 고른 위협)은 max 를 넘어도 모두 그린다. 나머지는 1(위협이 있는 선), 2(그 밖) 순으로 채운다.
 * 같은 순위에서는 연결이 적은 칸의 선부터 남긴다. 칸마다 연결이 보이고, 큰 칸끼리 겹친 선이 먼저 빠진다. 그리는 순서는 원래 순서다
 */
export function limitDrawnEdges<T>(edges: T[], endsOf: (edge: T) => readonly [string, string], priority: (edge: T) => 0 | 1 | 2, max: number = MAX_DRAWN_EDGES): T[] {
  if (edges.length <= max) return edges
  const degree = new Map<string, number>()
  for (const edge of edges) {
    for (const id of endsOf(edge)) degree.set(id, (degree.get(id) ?? 0) + 1)
  }
  const rest: Array<{ index: number; rank: number; degree: number }> = []
  const keep = new Set<number>()
  edges.forEach((edge, index) => {
    const rank = priority(edge)
    if (rank === 0) keep.add(index)
    else {
      const [source, target] = endsOf(edge)
      rest.push({ index, rank, degree: Math.min(degree.get(source)!, degree.get(target)!) })
    }
  })
  rest.sort((a, b) => a.rank - b.rank || a.degree - b.degree || a.index - b.index)
  for (const item of rest.slice(0, Math.max(0, max - keep.size))) keep.add(item.index)
  return edges.filter((_, index) => keep.has(index))
}
