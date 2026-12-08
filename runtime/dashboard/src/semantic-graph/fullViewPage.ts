import type { SemanticEdge, SemanticNode } from './types'

export const FULL_VIEW_MAX_NODES = 2000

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

/**
 * Limits full-view object-level rendering to a deterministic page of nodes
 * ordered by findingCount desc, edge degree desc, then node id asc.
 */
export function pageFullView(
  nodes: SemanticNode[],
  edges: SemanticEdge[],
  page: number,
  max: number = FULL_VIEW_MAX_NODES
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

  const degree = new Map<string, number>()
  for (const edge of edges) {
    degree.set(edge.sourceSemanticNodeId, (degree.get(edge.sourceSemanticNodeId) ?? 0) + 1)
    degree.set(edge.targetSemanticNodeId, (degree.get(edge.targetSemanticNodeId) ?? 0) + 1)
  }

  const sorted = [...nodes].sort((a, b) => {
    const findingDiff = b.findingCount - a.findingCount
    if (findingDiff !== 0) return findingDiff
    const degDiff = (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)
    if (degDiff !== 0) return degDiff
    return a.id.localeCompare(b.id)
  })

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
