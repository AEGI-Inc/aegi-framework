import type { SemanticEdge, SemanticNode } from './types'

export const FULL_VIEW_MAX_NODES = 2000
export const SCOPE_VIEW_MAX_NODES = 500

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
