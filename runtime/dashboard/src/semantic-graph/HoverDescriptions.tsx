import { useMemo } from 'react'
import type { GraphStore, GraphStoreV2 } from '../model/graph'
import type { SemanticNode } from './types'
import { useHovered, type HoverStore } from './hoverStore'
import { nodeHoverDetails, type CurvePoint } from './hoverDetails'
import HoverTooltip from './HoverTooltip'

interface SharedProps {
  store: HoverStore; canvasRef: { current: HTMLDivElement | null }; graph: GraphStore | GraphStoreV2
  nodesById: ReadonlyMap<string, SemanticNode>; width: number; height: number; zoom: number; pan: CurvePoint
}
export function NodeHoverTooltip(props: SharedProps) {
  const id = useHovered(props.store)
  const node = id ? props.nodesById.get(id) : undefined
  const tip = useMemo(() => node ? nodeHoverDetails(props.graph, node) : null, [node, props.graph])
  return <HoverTooltip {...props} tip={tip} kind="node" anchor={node && { x: node.x * props.zoom + props.pan.x, y: node.y * props.zoom + props.pan.y }} />
}
