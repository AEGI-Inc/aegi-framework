// 판정 메모리 시험(#228): 대상마다 물은 답을 끝없이 쥐지 않고, 내용이 같은 접근 예외 줄은 객체 하나를 나눠 쓴다
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceStore, buildGraphStoreV2 } from '../../src/data/datasetStore'
import { EdgeIndex } from '../../src/detection/v2/engine/edges'
import { CAN_MEMO_MAX_HITS, QueryContext } from '../../src/detection/v2/engine/query'
import { needOf } from '../../src/detection/v2/engine/semantic/ceiling'
import type { SetResult } from '../../src/detection/v2/engine/types'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import type { FixtureObject } from '../../src/model/object'
import type { FixtureRelation } from '../../src/model/relation'
import { S, res } from './accessV2Compare'

const obj = (key: string, type: string, iface: string, properties: Record<string, unknown> = {}): FixtureObject => ({
  fixture_key: key,
  canonical: { provider: 'snowflake', object_type: type, interfaces: [iface], display_name: key, properties, identifiers: { id: key } },
} as unknown as FixtureObject)
const rel = (type: string, from: string, to: string, role?: string): FixtureRelation => ({
  fixture_key: `R|${type}|${from}|${to}`,
  canonical: {
    relation_type: type,
    references: { source: { value: from }, target: { value: to }, ...(role ? { role: { provider: 'snowflake', object_type: null, kind: 'name_key', value: role } } : {}) },
    properties: { basis: 'stated' },
  },
} as unknown as FixtureRelation)

const memoOf = (ctx: QueryContext) => (ctx as unknown as { canMemo: Map<string, SetResult> }).canMemo
const heldHits = (ctx: QueryContext) => [...memoOf(ctx).values()].reduce((n, r) => n + r.hits.size, 0)

test('can: 대상마다 물어도 쥐는 계정 수 합이 상한을 넘지 않고, 버린 답을 다시 물어도 같다. 계속 쓰는 답은 남는다', () => {
  const USERS = 1_000
  const tables = Array.from({ length: Math.ceil(CAN_MEMO_MAX_HITS / USERS) + 50 }, (_, i) => `TBL-${i}`)
  const users = Array.from({ length: USERS }, (_, i) => `USER-${i}`)
  const graph = buildGraphStoreV2(
    [obj('GRP', 'Role', 'Principal', { principal_kind: 'group' }), ...users.map(u => obj(u, 'User', 'Principal', { principal_kind: 'human', status: 'active' })), ...tables.map(t => obj(t, 'Table', 'Resource'))],
    [...users.map(u => rel('member_of', u, 'GRP')), ...tables.map(t => rel('has_role_on', 'GRP', t, 'read'))],
    [],
  )
  const ctx = new QueryContext(new EdgeIndex(graph, buildEvidenceStore([], [])))
  const need = needOf('read')
  const first = ctx.can(need, tables[0])
  assert.equal(first.hits.size, USERS)
  const used = ctx.can(need, tables[1])
  let most = 0
  for (const t of tables.slice(2)) {
    ctx.can(need, t)
    assert.equal(ctx.can(need, tables[1]), used, '계속 쓰는 답은 다시 풀지 않는다')
    most = Math.max(most, heldHits(ctx))
  }
  assert.ok(most <= CAN_MEMO_MAX_HITS, `쥔 계정 수 ${most}`)
  assert.ok(most > CAN_MEMO_MAX_HITS / 2, `상한에 닿지 않아 시험이 되지 않는다: ${most}`)
  const again = ctx.can(need, tables[0])
  assert.notEqual(again, first, '오래 안 쓴 답은 버린다')
  assert.deepEqual(again, first)
})

test('accessV2: 내용이 같은 예외 줄은 객체 하나를 나눠 쓰고, 내용이 다르면 따로 둔다', () => {
  const g: JudgeGraph = {
    nodes: {
      a: { kind: 'person', ...S }, b: { kind: 'person', ...S }, bot: { kind: 'auto', ...S }, bot2: { kind: 'auto', ...S },
      svc: { kind: 'identity', ...S }, svc2: { kind: 'identity', ...S }, d1: res(), d2: res(), d3: res(),
    },
    edges: [
      { kind: '권한', from: 'a', to: 'bot', level: 'write' }, { kind: '권한', from: 'b', to: 'bot', level: 'write' }, { kind: '권한', from: 'a', to: 'bot2', level: 'write' },
      { kind: '실행 신원', from: 'bot', to: 'svc' }, { kind: '실행 신원', from: 'bot2', to: 'svc2' },
      { kind: '권한', from: 'svc', to: 'd1', level: 'read', id: 'e1' }, { kind: '권한', from: 'svc', to: 'd2', level: 'read', id: 'e2' },
      { kind: '권한', from: 'svc2', to: 'd3', level: 'read', id: 'e3' },
    ],
  }
  const rows = [...judge(g).accessV2().exceptions()]
  const at = (p: string, t: string) => rows.find(r => r.person === p && r.target === t)!.row
  assert.equal(at('a', 'd1'), at('b', 'd1'))
  assert.equal(at('a', 'd1'), at('a', 'd2'))
  assert.notDeepEqual(at('a', 'd1'), at('a', 'd3'))
})
