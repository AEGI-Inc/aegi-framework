import { useMemo } from 'react'
import type { GraphStore, GraphStoreV2 } from '../model/graph'
import { useEaRows, type EaIndex, type EaPair } from '../data/effectiveAccessStore'
import type { SemanticNode } from './types'
import { useHovered, type HoverStore } from './hoverStore'
import { nodeHoverDetails, accessHoverDetails, type accessCurve, type CurvePoint } from './hoverDetails'
import HoverTooltip from './HoverTooltip'

interface SharedProps {
  store: HoverStore; canvasRef: { current: HTMLDivElement | null }; graph: GraphStore | GraphStoreV2
  nodesById: ReadonlyMap<string, SemanticNode>; width: number; height: number; zoom: number; pan: CurvePoint
}
export function NodeHoverTooltip({ eaIndex, eaError, ...props }: SharedProps & { eaIndex: EaIndex | null; eaError: boolean }) {
  const id = useHovered(props.store)
  const node = id ? props.nodesById.get(id) : undefined
  const tip = useMemo(() => node ? nodeHoverDetails(props.graph, node, eaIndex, eaError) : null, [node, props.graph, eaIndex, eaError])
  return <HoverTooltip {...props} tip={tip} kind="node" anchor={node && { x: node.x * props.zoom + props.pan.x, y: node.y * props.zoom + props.pan.y }} />
}
export function EaHoverTooltip({ edges, geometry, ...props }: SharedProps & {
  edges: EaPair[]
  geometry: (source: SemanticNode, target: SemanticNode) => ReturnType<typeof accessCurve>
}) {
  const id = useHovered(props.store)
  const edge = edges.find(item => item.id === id)
  const source = edge && props.nodesById.get(edge.sourceNodeId), target = edge && props.nodesById.get(edge.targetNodeId)
  // 설명에 쓰는 앞 3건의 내용만 받는다. 건수와 확정, 미확정 수는 색인으로 바로 보인다
  const firstPositions = useMemo(() => edge ? edge.positions.slice(0, 3) : null, [edge])
  const first = useEaRows(firstPositions)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tip = useMemo(() => edge && source && target ? accessHoverDetails(props.graph, { count: edge.positions.length, pending: edge.pending, first }, source, target) : null,
    [edge, source, target, props.graph, first.rows, first.loading, first.error])
  const anchor = source && target ? geometry(source, target).anchor : undefined
  return <HoverTooltip {...props} tip={tip} kind="effective-access" anchor={anchor && { x: anchor.x * props.zoom + props.pan.x, y: anchor.y * props.zoom + props.pan.y }} />
}
