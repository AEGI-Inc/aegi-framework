// 큰 그래프에서 화면이 멈추지 않게 고친 계산이 예전 계산(칸마다, 선마다 전체를 훑는 방식)과 같은 답을 내는지 본다
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relatedCentroids } from '../dashboard/src/semantic-graph/cameraMath.ts'
import { aggregateFindings } from '../dashboard/src/semantic-graph/aggregateFindings.ts'
import { projectNodes } from '../dashboard/src/semantic-graph/projectNodes.ts'
import { projectEdges } from '../dashboard/src/semantic-graph/projectEdges.ts'
import { limitDrawnEdges } from '../dashboard/src/semantic-graph/fullViewPage.ts'
import { keepSameList } from '../dashboard/src/exceptions/applyExceptions.ts'
import { buildGraphStoreV2 } from '../dashboard/src/data/datasetStore.ts'
import type { SemanticEdge, SemanticHierarchy, SemanticNode } from '../dashboard/src/semantic-graph/types.ts'

const node = (id: string, memberObjectKeys: string[], x = 0, y = 0) => ({ id, memberObjectKeys, x, y }) as unknown as SemanticNode
const edge = (id: string, source: string, target: string, relationKeys: string[] = [], resolutionIds: string[] = []) => ({
  id, sourceSemanticNodeId: source, targetSemanticNodeId: target, relationKeys, resolutionIds, relationTypes: [], findingIds: [], findingCount: 0,
}) as unknown as SemanticEdge

// 객체 12개를 조직 둘, 그룹 넷에 나눠 넣은 그래프. 홀수 관계는 근거 역할이 있어 역할 부여 선도 생긴다
function graph() {
  const keys = Array.from({ length: 12 }, (_, i) => `synthetic-${i}`)
  const objects = keys.map((key, i) => ({
    fixture_key: key, fixture_meta: { display_name: key },
    canonical: { provider: i % 3 ? 'okta' : 'slack', object_type: 'User', interfaces: i % 2 ? ['Identity'] : ['Resource'], identifiers: { primary: ['id'], id: { value: key } }, properties: { name: key }, references: {}, source: { schema_version: 1, record: 'synthetic' } },
  }))
  const relations = Array.from({ length: 40 }, (_, i) => ({
    fixture_key: `r${i}`,
    canonical: { provider: 'okta', relation_type: i % 2 ? 'has_role_on' : 'member_of', references: { source: { value: keys[(i * 5) % 12] }, target: { value: keys[(i * 7 + Math.floor(i / 4)) % 12] }, ...(i % 2 ? { role: { value: keys[(i * 3 + 2) % 12] } } : {}) }, properties: {}, source: { schema_version: 1, record: 'synthetic' } },
  }))
  const links = [0, 1, 2].map(i => ({ link_id: `l${i}`, level: 'resolved', set: [0, 1, 2, 3].map(n => ({ object_key: keys[(i + n * 4) % 12] })) }))
  const store = buildGraphStoreV2(objects as never, relations as never, links as never)
  const hierarchy = new Map(keys.map((key, i) => [key, {
    provider: i % 3 ? 'okta' : 'slack', ecosystemNodeId: i % 3 ? 'okta' : 'slack', tenantKey: `t${i % 2}`, tenantNodeId: `t${i % 2}`,
    scopeNodeId: `s${i % 4}`, scopeKind: 'Group', scopeLabel: `s${i % 4}`, objectNodeId: key,
  } as unknown as SemanticHierarchy]))
  return { store, hierarchy }
}

test('칸 안 관계 수와 구성원은 칸마다 전체를 훑어 센 것과 같다', () => {
  const { store, hierarchy } = graph()
  for (const [level, idOf] of [['ecosystem', 'ecosystemNodeId'], ['tenant', 'tenantNodeId'], ['scope', 'scopeNodeId']] as const) {
    const nodes = projectNodes(store, hierarchy, level, new Map())
    assert.ok(nodes.some(n => n.relationCount > 0), level)
    for (const n of nodes) {
      const inside = (key: string) => hierarchy.get(key)?.[idOf] === n.id
      assert.equal(n.relationCount, [...store.relationsByKey.values()].filter(r => inside(r.sourceKey) && inside(r.targetKey)).length, `${level} ${n.id}`)
      assert.deepEqual(n.memberObjectKeys, [...store.objectsByKey.keys()].filter(inside))
    }
  }
})

test('묶음 선에는 같은 관계와 연결이 한 번만 들어간다', () => {
  const { store, hierarchy } = graph()
  for (const level of ['ecosystem', 'tenant', 'scope', 'object'] as const) {
    const edges = projectEdges(store, hierarchy, level)
    assert.ok(edges.length > 0)
    for (const e of edges) {
      assert.equal(new Set(e.relationKeys).size, e.relationKeys.length, `${level} ${e.id}`)
      assert.equal(new Set(e.resolutionIds).size, e.resolutionIds.length, `${level} ${e.id}`)
    }
  }
})

test('선의 위협은 관계나 연결이 겹치는 위협을 목록 순서로 한 번씩 적는다', () => {
  const finding = (id: string, involvedRelationKeys: string[], involvedLinkIds: string[] = []) => ({ id, ruleId: 'synthetic', title: id, involvedObjectKeys: [], involvedRelationKeys, involvedLinkIds })
  const findings = [finding('b', ['r2'], ['l1']), finding('a', ['r1', 'r2']), finding('c', [], ['l1']), finding('d', ['r9'])]
  const { edges } = aggregateFindings([], [edge('e1', 'x', 'y', ['r1', 'r2'], ['l1']), edge('e2', 'x', 'z', ['r3'])], findings as never, new Map(), 'object', ['a'])
  assert.deepEqual(edges[0].findingIds, ['b', 'a', 'c'])
  assert.equal(edges[0].selectedFindingCount, 1)
  assert.deepEqual(edges[1].findingIds, [])
})

test('단계를 바꿀 때 시작 자리는 겹치는 이전 칸의 가중 평균이다', () => {
  const from = { nodes: [node('p1', ['a', 'b', 'c'], 0, 0), node('p2', ['d'], 40, 80)] } as never
  const starts = relatedCentroids([node('n1', ['a', 'b', 'c', 'd'], 1, 1), node('n2', ['d'], 2, 2), node('n3', ['새 객체'], 3, 4), node('n4', ['a', 'd'], 5, 5)], from)
  assert.deepEqual(starts.get('n1'), { x: 10, y: 20 })
  assert.deepEqual(starts.get('n2'), { x: 40, y: 80 })
  assert.deepEqual(starts.get('n3'), { x: 3, y: 4 })
  assert.deepEqual(starts.get('n4'), { x: 20, y: 40 })
})

test('선이 한도를 넘으면 고른 선은 모두, 나머지는 위협과 연결이 적은 칸 차례로 그린다', () => {
  const edges = [...Array.from({ length: 10 }, (_, i) => edge(`h${i}`, 'hub1', i % 2 ? 'hub2' : 'hub3')), edge('leaf', 'hub1', 'leaf'), edge('threat', 'hub1', 'hub2')]
  const endsOf = (e: SemanticEdge) => [e.sourceSemanticNodeId, e.targetSemanticNodeId] as const
  assert.equal(limitDrawnEdges(edges, endsOf, () => 2, 12), edges)
  assert.deepEqual(limitDrawnEdges(edges, endsOf, e => e.id === 'threat' ? 1 : 2, 2).map(e => e.id), ['leaf', 'threat'])
  const picked = limitDrawnEdges(edges, endsOf, e => e.id.startsWith('h') ? 0 : 2, 3)
  assert.deepEqual(picked.map(e => e.id), edges.slice(0, 10).map(e => e.id), '고른 선은 한도를 넘어도 남는다')
})

test('항목이 그대로면 이전 배열을 쓴다', () => {
  const a = { id: 1 }, b = { id: 2 }, list = [a, b]
  assert.equal(keepSameList(list, [a, b]), list)
  for (const next of [[b, a], [a], [a, { id: 2 }]]) assert.equal(keepSameList(list, next), next)
})
