import type { SemanticNode, ProjectedGraphData } from './types'

export type Point = { x: number; y: number }

export function easeInOutCubic(value: number): number {
  return value < 0.5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2
}

/**
 * 단계를 바꿀 때 칸마다 움직이기 시작하는 자리: 이전 단계에서 같은 객체가 들어 있던 칸들의 가중 평균. 겹치는 칸이 없으면 제자리다.
 * 이전 단계의 객체를 한 번만 훑는다. 새 칸마다 이전 단계 전체를 훑으면 1배(객체 34만)에서 화면이 10초 넘게 멈춘다
 */
export function relatedCentroids(nodes: readonly SemanticNode[], from: ProjectedGraphData): Map<string, Point> {
  const nodesOfKey = new Map<string, number | number[]>()
  nodes.forEach((node, index) => {
    for (const key of new Set(node.memberObjectKeys)) {
      const seen = nodesOfKey.get(key)
      if (seen === undefined) nodesOfKey.set(key, index)
      else if (typeof seen === 'number') nodesOfKey.set(key, [seen, index])
      else seen.push(index)
    }
  })
  const sums = nodes.map(() => ({ x: 0, y: 0, weight: 0 }))
  for (const previous of from.nodes) {
    const overlaps = new Map<number, number>()
    for (const key of previous.memberObjectKeys) {
      const found = nodesOfKey.get(key)
      if (found === undefined) continue
      for (const index of typeof found === 'number' ? [found] : found) overlaps.set(index, (overlaps.get(index) ?? 0) + 1)
    }
    for (const [index, overlap] of overlaps) {
      sums[index].x += previous.x * overlap
      sums[index].y += previous.y * overlap
      sums[index].weight += overlap
    }
  }
  return new Map(nodes.map((node, index) => {
    const sum = sums[index]
    return [node.id, sum.weight === 0 ? { x: node.x, y: node.y } : { x: sum.x / sum.weight, y: sum.y / sum.weight }]
  }))
}
