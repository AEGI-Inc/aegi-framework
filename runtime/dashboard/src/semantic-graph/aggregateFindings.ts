import type { SemanticLevel, SemanticNode, SemanticEdge, SemanticHierarchy } from './types'
import type { FindingV2 } from '../model/findingV2'

/**
 * Aggregates findings (FindingV2[]) across semantic nodes and edges.
 * Guarantees strict deduplication (a Finding counts once per semantic node).
 */
export function aggregateFindings(
  nodes: SemanticNode[],
  edges: SemanticEdge[],
  findingsOrEvaluations: FindingV2[],
  hierarchyMap: Map<string, SemanticHierarchy>,
  level: SemanticLevel,
  selectedFindingIds: string[] = []
): {
  nodes: SemanticNode[]
  edges: SemanticEdge[]
  globalFindings: Array<{
    findingId: string
    ruleId: string
    ruleName: string
    title: string
    evidenceKeys: string[]
  }>
  v2Findings: FindingV2[]
} {
  // Normalize findings list
  const v2Findings: FindingV2[] = findingsOrEvaluations

  const globalFindings = v2Findings.map(f => {
    return {
      findingId: f.id,
      ruleId: f.ruleId,
      ruleName: f.title,
      title: f.title,
      evidenceKeys: f.involvedObjectKeys,
    }
  })

  // Map to store finding IDs per semantic node ID
  const nodeFindingsMap = new Map<string, { ids: Set<string> }>()
  for (const n of nodes) {
    nodeFindingsMap.set(n.id, { ids: new Set() })
  }

  for (const f of v2Findings) {
    const involvedKeys = new Set(f.involvedObjectKeys)

    for (const objKey of involvedKeys) {
      const h = hierarchyMap.get(objKey)
      if (!h) continue

      let nodeId: string | undefined
      if (level === 'ecosystem') nodeId = h.ecosystemNodeId
      else if (level === 'tenant') nodeId = h.tenantNodeId
      else if (level === 'scope') nodeId = h.scopeNodeId
      else nodeId = h.objectNodeId

      if (nodeId && nodeFindingsMap.has(nodeId)) {
        const entry = nodeFindingsMap.get(nodeId)!
        entry.ids.add(f.id)
      }
    }
  }

  // Apply to nodes
  const updatedNodes = nodes.map(node => {
    const entry = nodeFindingsMap.get(node.id)
    const findingIds = entry ? Array.from(entry.ids) : []
    const selectedInNode = findingIds.filter(id => selectedFindingIds.includes(id))

    return {
      ...node,
      findingIds,
      findingCount: findingIds.length,
      selectedFindingIds: selectedInNode,
      selectedFindingCount: selectedInNode.length,
    }
  })

  // 관계, 연결 → 위협 순번. 선마다 위협을 모두 대조하면 선 수 x 위협 수라 1배 객체 단계(선 188만, 위협 406)에서 15초가 더 걸린다
  const findingsByRelation = new Map<string, number[]>()
  const findingsByLink = new Map<string, number[]>()
  const addTo = (map: Map<string, number[]>, key: string, index: number) => {
    const list = map.get(key)
    if (list) list.push(index)
    else map.set(key, [index])
  }
  v2Findings.forEach((f, index) => {
    for (const key of f.involvedRelationKeys) addTo(findingsByRelation, key, index)
    for (const id of f.involvedLinkIds) addTo(findingsByLink, id, index)
  })

  // Apply to edges
  const updatedEdges = edges.map(edge => {
    // Only explicit relation/link evidence is marked as a Finding edge.
    // Both endpoints participating in the same Finding does not prove that
    // every edge between them belongs to the evidence path.
    const affected = new Set<number>()
    for (const key of edge.relationKeys) for (const index of findingsByRelation.get(key) ?? []) affected.add(index)
    for (const id of edge.resolutionIds) for (const index of findingsByLink.get(id) ?? []) affected.add(index)

    // 순서는 위협 목록 순서
    const findingIds = [...new Set([...affected].sort((x, y) => x - y).map(index => v2Findings[index].id))]
    const selectedInEdge = findingIds.filter(id => selectedFindingIds.includes(id))

    return {
      ...edge,
      findingIds,
      findingCount: findingIds.length,
      selectedFindingIds: selectedInEdge,
      selectedFindingCount: selectedInEdge.length,
    }
  })

  return {
    nodes: updatedNodes,
    edges: updatedEdges,
    globalFindings,
    v2Findings,
  }
}
