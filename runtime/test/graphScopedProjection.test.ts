import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGraphStoreV2 } from '../dashboard/src/data/datasetStore.ts'
import type { FixtureObject, Provider, InterfaceType } from '../dashboard/src/model/object.ts'
import type { FixtureRelation } from '../dashboard/src/model/relation.ts'
import type { IdentityLink } from '../dashboard/src/model/link.ts'
import type { FindingV2 } from '../dashboard/src/model/findingV2.ts'
import { projectSemanticGraph } from '../dashboard/src/semantic-graph/projectGraph.ts'
import { calculateInvestigationScope, restrictToInvestigationScope } from '../dashboard/src/semantic-graph/investigationScope.ts'
import type { SemanticNode, SemanticEdge } from '../dashboard/src/semantic-graph/types.ts'
import { FULL_VIEW_MAX_NODES, SCOPE_VIEW_MAX_NODES, pageFullView, pageIndexOf } from '../dashboard/src/semantic-graph/fullViewPage.ts'

function makeObj(
  key: string,
  provider: Provider,
  objectType: string,
  interfaces: InterfaceType[],
  name: string,
  tenantKey?: string,
  parentKey?: string
): FixtureObject {
  const references: FixtureObject['canonical']['references'] = {}
  if (tenantKey) {
    references.tenant = {
      kind: 'tenant',
      targets: [{ provider, object_type: 'Org', identifier_type: 'primary', value: tenantKey }],
    }
  }
  if (parentKey) {
    references.parent = {
      kind: 'parent',
      targets: [{ provider, object_type: 'Group', identifier_type: 'primary', value: parentKey }],
    }
  }
  return {
    fixture_key: key,
    fixture_meta: { display_name: name },
    canonical: {
      provider,
      object_type: objectType,
      interfaces,
      identifiers: { primary: ['id'], id: { value: key } },
      properties: { name },
      references,
      source: { schema_version: 1, record: 'synthetic' },
    },
  } as unknown as FixtureObject
}

function makeRel(
  key: string,
  provider: Provider,
  type: string,
  sourceKey: string,
  targetKey: string,
  roleKey?: string
): FixtureRelation {
  return {
    fixture_key: key,
    canonical: {
      provider,
      relation_type: type,
      references: {
        source: { value: sourceKey },
        target: { value: targetKey },
        ...(roleKey ? { role: { value: roleKey } } : {}),
      },
      properties: {},
      source: { schema_version: 1, record: 'synthetic' },
    },
  } as unknown as FixtureRelation
}

function buildSyntheticGraph() {
  const objects: FixtureObject[] = []
  const relations: FixtureRelation[] = []
  const links: IdentityLink[] = []

  const providers: Array<{ p: Provider; tenant: string }> = [
    { p: 'okta', tenant: 'OKTA-ORG-001' },
    { p: 'github', tenant: 'GH-ORG-001' },
    { p: 'slack', tenant: 'SLK-ENT-001' },
  ]

  for (const { p, tenant } of providers) {
    objects.push(makeObj(tenant, p, 'Org', ['Tenant'], `${p}-tenant`))
  }

  // Roles (3 per provider = 9)
  for (const { p, tenant } of providers) {
    for (let r = 0; r < 3; r++) {
      objects.push(makeObj(`${p}-role-${r}`, p, 'Role', ['Policy'], `${p}-role-${r}`, tenant))
    }
  }

  // Groups / Repos / Channels (30 per provider = 90)
  for (const { p, tenant } of providers) {
    for (let g = 0; g < 30; g++) {
      const key = `${p}-group-${g}`
      objects.push(makeObj(key, p, 'Group', ['Resource'], `${p}-group-${g}`, tenant))
      relations.push(makeRel(`rel-cont-${key}`, p, 'contained_in', key, tenant))
    }
  }

  // Remaining ~2,898 objects: Users + Apps/Resources (total = 3 + 9 + 90 + 2898 = 3000)
  let relIdx = 0
  for (let i = 0; i < 2898; i++) {
    const { p, tenant } = providers[i % 3]!
    const isIsolated = i < 30
    const key = `${p}-user-${i}`
    const objType = i % 5 === 0 ? 'App' : 'User'
    const ifaces: InterfaceType[] = i % 5 === 0 ? ['Integration'] : ['Principal']
    const parentGroup = !isIsolated && i % 4 === 0 ? `${p}-group-${i % 30}` : undefined
    objects.push(makeObj(key, p, objType, ifaces, `User ${i}`, tenant, parentGroup))

    if (!isIsolated) {
      const g1 = `${p}-group-${i % 30}`
      const g2 = `${p}-group-${(i + 7) % 30}`
      relations.push(makeRel(`rel-${relIdx++}`, p, 'member_of', key, g1))
      if (i % 3 === 0) {
        relations.push(makeRel(`rel-${relIdx++}`, p, 'member_of', key, g2))
      }
      if (i % 6 === 0) {
        relations.push(makeRel(`rel-${relIdx++}`, p, 'has_role_on', key, g1, `${p}-role-${i % 3}`))
      }
    }
  }

  // Identity links connecting some okta-github-slack users
  for (let i = 30; i < 120; i += 3) {
    const k1 = `okta-user-${i}`
    const k2 = `github-user-${i + 1}`
    const k3 = `slack-user-${i + 2}`
    links.push({
      link_id: `link-${i}`,
      resolution_type: 'email_match',
      confidence: 0.95,
      set: [
        { object_key: k1, provider: 'okta' },
        { object_key: k2, provider: 'github' },
        { object_key: k3, provider: 'slack' },
      ],
      meta: {
        edges: [
          { a: k1, b: k2, level: 'confirmed' },
          { a: k2, b: k3, level: 'inferred' },
        ],
      },
    } as unknown as IdentityLink)
  }

  const graph = buildGraphStoreV2(objects, relations, links)

  const findings: FindingV2[] = []
  for (let f = 0; f < 20; f++) {
    const uIdx = 30 + f * 3
    const uKey = `okta-user-${uIdx}`
    const rels = graph.outgoingRelationsByObject.get(uKey) ?? []
    findings.push({
      id: `FIND-${f}`,
      ruleId: `RULE-${f % 5}`,
      title: `Finding ${f}`,
      severity: f % 2 === 0 ? 'high' : 'medium',
      involvedObjectKeys: [uKey, `okta-group-${uIdx % 30}`],
      involvedRelationKeys: rels.slice(0, 1).map(r => r.relationKey),
      involvedLinkIds: f < 5 ? [`link-${uIdx}`] : [],
    } as unknown as FindingV2)
  }

  return { graph, findings }
}

test('1. 범위 투영: 3,000개 객체 그래프에서 objectKeys 지정 결과가 전체 투영 후 필터링과 완전히 같다', () => {
  const { graph, findings } = buildSyntheticGraph()
  assert.equal(graph.objectsByKey.size, 3000)

  // 20 focus objects: isolated, groups, high-degree, users with links/findings
  const focusKeys = [
    'okta-user-0', 'github-user-1', 'slack-user-2', // isolated
    'okta-group-0', 'github-group-1', 'slack-group-2', // high-degree groups
    'OKTA-ORG-001', 'GH-ORG-001', // tenants
    'okta-role-0', 'github-role-1', // roles
    'okta-user-30', 'okta-user-33', 'okta-user-36', 'okta-user-42', 'okta-user-48',
    'github-user-31', 'slack-user-32', 'okta-user-60', 'github-user-70', 'slack-user-80',
  ]

  for (const focus of focusKeys) {
    const scope = calculateInvestigationScope(graph, {
      findings,
      selectedFindingIds: [],
      focus,
      target: '',
      expanded: [],
      queryObjects: [],
      pathObjects: [],
      includeLinks: true,
    }).visible

    const expected = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', { relationLens: 'all', includeIdentityLinks: true }),
      scope,
      false
    )
    const actual = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', { relationLens: 'all', includeIdentityLinks: true, objectKeys: scope } as any),
      scope,
      false
    )

    assert.deepStrictEqual(actual.nodes, expected.nodes, `nodes mismatch for focus=${focus}`)
    assert.deepStrictEqual(actual.edges, expected.edges, `edges mismatch for focus=${focus}`)
    assert.deepStrictEqual(actual.globalFindings, expected.globalFindings)
    assert.deepStrictEqual(actual.v2Findings, expected.v2Findings)
  }

  // 5 multi-object scopes
  const multiScopes: Array<ReadonlySet<string>> = [
    new Set(['okta-user-30', 'okta-group-0', 'okta-role-0', 'github-user-31']),
    new Set(['okta-user-0', 'github-user-1', 'slack-user-2']),
    new Set(['OKTA-ORG-001', 'okta-group-5', 'okta-user-35', 'okta-user-65']),
    new Set(['slack-group-10', 'slack-user-40', 'slack-role-1']),
    new Set(Array.from({ length: 50 }, (_, i) => `okta-user-${30 + i * 3}`)),
  ]

  for (let i = 0; i < multiScopes.length; i++) {
    const scope = multiScopes[i]!
    const expected = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', { relationLens: 'all', includeIdentityLinks: true }),
      scope,
      false
    )
    const actual = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', { relationLens: 'all', includeIdentityLinks: true, objectKeys: scope } as any),
      scope,
      false
    )
    assert.deepStrictEqual(actual.nodes, expected.nodes, `multiScope[${i}] nodes mismatch`)
    assert.deepStrictEqual(actual.edges, expected.edges, `multiScope[${i}] edges mismatch`)
  }

  // Options: providers, selectedFindingIds, identityEdges, extraLinks
  const testScope = new Set(['okta-user-30', 'github-user-31', 'slack-user-32', 'okta-group-0', 'okta-role-0'])
  const optCases = [
    { providers: new Set<Provider>(['okta', 'github']), relationLens: 'all' as const, includeIdentityLinks: true },
    { selectedFindingIds: ['FIND-0', 'FIND-1'], relationLens: 'all' as const, includeIdentityLinks: true },
    {
      identityEdges: [{ linkId: 'link-30', from: 'okta-user-30', to: 'github-user-31', level: 'confirmed' as const }],
      relationLens: 'all' as const,
      includeIdentityLinks: true,
    },
    {
      extraLinks: [{ from: 'okta-user-30', to: 'slack-user-32', relationTypes: ['acts_as'] }],
      relationLens: 'all' as const,
      includeIdentityLinks: true,
    },
  ]

  for (let i = 0; i < optCases.length; i++) {
    const opts = optCases[i]!
    const expected = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', opts as any),
      testScope,
      false
    )
    const actual = restrictToInvestigationScope(
      projectSemanticGraph(graph, findings, 'object', { ...opts, objectKeys: testScope } as any),
      testScope,
      false
    )
    assert.deepStrictEqual(actual.nodes, expected.nodes, `optCase[${i}] nodes mismatch`)
    assert.deepStrictEqual(actual.edges, expected.edges, `optCase[${i}] edges mismatch`)
  }
})

test('2. 캐시: 같은 그래프로 두 번 투영하면 hierarchyMap 을 재사용하고, 새 그래프 객체면 다시 계산한다', () => {
  const { graph, findings } = buildSyntheticGraph()
  const scope = new Set(['okta-user-30', 'okta-group-0'])

  const first = projectSemanticGraph(graph, findings, 'object', { objectKeys: scope } as any)
  const second = projectSemanticGraph(graph, findings, 'object', { objectKeys: scope } as any)
  assert.equal(first.hierarchyByObject, second.hierarchyByObject, 'same graph must reuse cached hierarchyMap')

  // Shallow-clone graph object to miss WeakMap cache
  const freshGraph = { ...graph, objectsByKey: new Map(graph.objectsByKey) }
  const third = projectSemanticGraph(freshGraph, findings, 'object', { objectKeys: scope } as any)
  assert.notEqual(third.hierarchyByObject, first.hierarchyByObject, 'new graph object must recompute hierarchyMap')
  assert.deepStrictEqual(third.nodes, first.nodes)
  assert.deepStrictEqual(third.edges, first.edges)
})

test('3. 전체 보기 자르기: 노드 5,000개 → 첫 쪽 2,000개, 순서 규칙, 선은 쪽 안 노드끼리만, 마지막 쪽 1,000개', () => {
  const makeNode = (id: string, findingCount: number): SemanticNode => ({
    id,
    level: 'object',
    label: id,
    provider: 'okta',
    interfaces: ['Principal'],
    memberObjectKeys: [id],
    objectCount: 1,
    relationCount: 0,
    findingIds: [],
    findingCount,
    x: 0,
    y: 0,
  })
  const makeEdge = (id: string, src: string, tgt: string): SemanticEdge => ({
    id,
    sourceSemanticNodeId: src,
    targetSemanticNodeId: tgt,
    relationTypes: ['member_of'],
    relationKeys: [id],
    resolutionIds: [],
    relationCount: 1,
    resolutionCount: 0,
    findingIds: [],
    findingCount: 0,
    kind: 'canonical_bundle',
  })

  assert.equal(FULL_VIEW_MAX_NODES, 2000)

  // <= 2000 nodes: unchanged
  const smallNodes = Array.from({ length: 1500 }, (_, i) => makeNode(`n-${i}`, 0))
  const smallEdges = [makeEdge('e-0', 'n-0', 'n-1')]
  const smallRes = pageFullView(smallNodes, smallEdges, 0, FULL_VIEW_MAX_NODES)
  assert.equal(smallRes.paged, false)
  assert.equal(smallRes.nodes.length, 1500)
  assert.equal(smallRes.edges.length, 1)

  // 5000 nodes
  const nodes: SemanticNode[] = Array.from({ length: 5000 }, (_, i) => {
    const id = `node-${String(i).padStart(4, '0')}`
    const findingCount = i === 10 ? 5 : i === 20 ? 3 : i < 2500 ? 1 : 0
    return makeNode(id, findingCount)
  })
  // Give node-0200 high degree (5 edges) while findingCount=1; node-4999 has findingCount=0 so it's not in page 0
  const edges: SemanticEdge[] = [
    makeEdge('e-top', 'node-0010', 'node-0020'),
    makeEdge('e-cross', 'node-0010', 'node-4999'), // node-4999 will NOT be in page 0
    ...Array.from({ length: 5 }, (_, k) => makeEdge(`e-deg-${k}`, 'node-0200', `node-${String(3000 + k).padStart(4, '0')}`)),
  ]

  const p0a = pageFullView(nodes, edges, 0, FULL_VIEW_MAX_NODES)
  const p0b = pageFullView(nodes, edges, 0, FULL_VIEW_MAX_NODES)
  assert.deepStrictEqual(p0a, p0b, 'same input must produce same output')
  assert.equal(p0a.paged, true)
  assert.equal(p0a.totalNodes, 5000)
  assert.equal(p0a.totalPages, 3)
  assert.equal(p0a.nodes.length, 2000)
  assert.equal(p0a.nodes[0]!.id, 'node-0010')
  assert.equal(p0a.nodes[1]!.id, 'node-0020')
  // Verify edges only connect nodes within page 0
  const p0Ids = new Set(p0a.nodes.map((n: SemanticNode) => n.id))
  for (const e of p0a.edges) {
    assert.ok(p0Ids.has(e.sourceSemanticNodeId) && p0Ids.has(e.targetSemanticNodeId))
  }
  assert.ok(!p0a.edges.some((e: SemanticEdge) => e.id === 'e-cross'))

  // Last page (page 2): 1000 nodes
  const p2 = pageFullView(nodes, edges, 2, FULL_VIEW_MAX_NODES)
  assert.equal(p2.nodes.length, 1000)
  assert.equal(p2.startIndex, 4000)
  assert.equal(p2.endIndex, 5000)
})

test('4. 고정: pinnedIds 2개(마지막 묶음 후보)가 첫 묶음 맨 앞에 오고, 빠짐·중복 없이 나뉘며, 비면 기존과 같다', () => {
  const makeNode = (id: string, findingCount: number): SemanticNode => ({
    id,
    level: 'object',
    label: id,
    provider: 'okta',
    interfaces: ['Principal'],
    memberObjectKeys: [id],
    objectCount: 1,
    relationCount: 0,
    findingIds: [],
    findingCount,
    x: 0,
    y: 0,
  })
  assert.ok(SCOPE_VIEW_MAX_NODES > 0)

  const nodes: SemanticNode[] = Array.from({ length: 5000 }, (_, i) => {
    const id = `node-${String(i).padStart(4, '0')}`
    const findingCount = i < 2500 ? 1 : 0
    return makeNode(id, findingCount)
  })
  const edges: SemanticEdge[] = []
  const pinned = new Set(['node-4998', 'node-4999'])

  const p0 = pageFullView(nodes, edges, 0, FULL_VIEW_MAX_NODES, pinned)
  assert.equal(p0.nodes[0]!.id, 'node-4998')
  assert.equal(p0.nodes[1]!.id, 'node-4999')
  assert.equal(p0.nodes[2]!.id, 'node-0000')

  const seen = new Set<string>()
  for (let page = 0; page < p0.totalPages; page++) {
    const res = pageFullView(nodes, edges, page, FULL_VIEW_MAX_NODES, pinned)
    for (const n of res.nodes) {
      assert.ok(!seen.has(n.id), `duplicate node ${n.id}`)
      seen.add(n.id)
    }
  }
  assert.equal(seen.size, 5000)

  assert.deepStrictEqual(
    pageFullView(nodes, edges, 0, FULL_VIEW_MAX_NODES),
    pageFullView(nodes, edges, 0, FULL_VIEW_MAX_NODES, new Set())
  )
})

test('5. 쪽 찾기: pageIndexOf 가 pageFullView 와 같은 쪽을 내고 범위 밖 id 는 null 이다', () => {
  const makeNode = (id: string, findingCount: number): SemanticNode => ({
    id,
    level: 'object',
    label: id,
    provider: 'okta',
    interfaces: ['Principal'],
    memberObjectKeys: [id],
    objectCount: 1,
    relationCount: 0,
    findingIds: [],
    findingCount,
    x: 0,
    y: 0,
  })
  const nodes: SemanticNode[] = Array.from({ length: 250 }, (_, i) =>
    makeNode(`n-${String(i).padStart(3, '0')}`, i < 100 ? 2 : 0)
  )
  const edges: SemanticEdge[] = []
  const max = 100
  const pinned = new Set(['n-240', 'n-249'])

  for (const pinArg of [undefined, pinned] as const) {
    const first = pageFullView(nodes, edges, 0, max, pinArg)
    for (let p = 0; p < first.totalPages; p++) {
      const pageRes = pageFullView(nodes, edges, p, max, pinArg)
      for (const n of pageRes.nodes) {
        assert.equal(pageIndexOf(nodes, edges, n.id, max, pinArg), p)
      }
    }
    assert.equal(pageIndexOf(nodes, edges, 'missing-id', max, pinArg), null)
  }
})

test('6. 정렬: 위협 수와 선 수가 같을 때 id 가 코드 단위 순서로 정렬된다', () => {
  const makeNode = (id: string): SemanticNode => ({
    id,
    level: 'object',
    label: id,
    provider: 'okta',
    interfaces: ['Principal'],
    memberObjectKeys: [id],
    objectCount: 1,
    relationCount: 0,
    findingIds: [],
    findingCount: 0,
    x: 0,
    y: 0,
  })
  const nodes = ['a', 'B', '1', '가', 'A', 'b', '2'].map(makeNode)
  const res = pageFullView(nodes, [], 0, 3)
  assert.deepStrictEqual(
    res.nodes.map(n => n.id),
    ['1', '2', 'A']
  )
  const res1 = pageFullView(nodes, [], 1, 3)
  assert.deepStrictEqual(
    res1.nodes.map(n => n.id),
    ['B', 'a', 'b']
  )
  const res2 = pageFullView(nodes, [], 2, 3)
  assert.deepStrictEqual(
    res2.nodes.map(n => n.id),
    ['가']
  )
})
