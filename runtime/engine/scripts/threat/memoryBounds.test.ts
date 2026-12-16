// 판정이 쥐는 메모리 상한 시험 (#227, #228): 기억한 질의 답, 내용이 같은 접근 예외 칸, 규칙 범위 그래프
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { CAN_MEMO_HITS, QueryContext } from '../../src/detection/v2/engine/query'
import { automationActionReaches, automationScopeReaches, scopeGraphOf } from '../../src/detection/v2/engine/accessModel'

test('질의 답은 든 계정 수의 합이 상한을 넘지 않게 최근 것만 기억한다', () => {
  const ctx = new QueryContext({} as never) as unknown as { canMemo: Map<string, unknown>; canMemoHits: number; remember(k: string, r: unknown): void; can(n: number, x: string): unknown }
  const answer = (n: number) => ({ hits: new Map(Array.from({ length: n }, (_, i) => [`a${i}`, {}])), open: [] })
  const each = CAN_MEMO_HITS / 4
  const first = answer(each)
  ctx.remember('1|t0|', first)
  for (let i = 1; i < 3; i++) ctx.remember(`1|t${i}|`, answer(each))
  // 다시 쓴 답은 최근 것이 된다
  assert.equal(ctx.can(1, 't0'), first)
  ctx.remember('1|t3|', answer(each))
  ctx.remember('1|t4|', answer(each))
  assert.ok(ctx.canMemoHits <= CAN_MEMO_HITS)
  assert.ok(ctx.canMemo.has('1|t0|') && ctx.canMemo.has('1|t4|'))
  assert.ok(!ctx.canMemo.has('1|t1|'), '가장 오래 쓰지 않은 답부터 잊는다')
  // 혼자 상한을 넘는 답도 방금 것은 쥔다(바로 다시 묻는다)
  ctx.remember('1|big|', answer(CAN_MEMO_HITS + 1))
  assert.deepEqual([...ctx.canMemo.keys()], ['1|big|'])
})

test('내용이 같은 접근 예외 칸은 한 벌을 나눠 쓴다', () => {
  const g: JudgeGraph = {
    nodes: {
      a: { kind: 'person', org: 'in' }, b: { kind: 'person', org: 'in' }, site: { kind: 'tenant', org: 'in' },
      bot: { kind: 'auto', org: 'in' }, id: { kind: 'identity', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '소속', from: 'a', to: 'site' }, { kind: '소속', from: 'b', to: 'site' },
      { kind: '호출', from: 'site', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', level: 'write', from: 'id', to: 'doc' },
    ],
  }
  const rows = [...judge(g).accessV2().exceptions()].filter(r => r.target === 'doc')
  assert.deepEqual(rows.map(r => r.person), ['a', 'b'])
  assert.ok(rows[0].row.derived)
  assert.equal(rows[0].row, rows[1].row)
})

test('규칙 범위 그래프는 원본 그래프와 같은 답을 낸다', () => {
  const o = (provider: string, object_type: string, properties = {}, service = provider === 'atlassian' ? 'jira' : provider, interfaces: string[] = ['Resource']) =>
    ({ canonical: { provider, service, object_type, properties, identifiers: {}, interfaces } })
  const rule = (types: string[], ids = ['1']) => o('atlassian', 'AutomationRule', { scope_project_ids: ids, components: types.map(type => ({ type })) }, 'jira', ['Automation'])
  const objects = {
    edit: rule(['jira.issue.edit']), page: rule(['confluence.edit-page.action']), hook: rule(['jira.issue.outgoing.webhook']), open: rule(['jira.issue.edit'], []),
    p1: o('atlassian', 'Project', { id: '1' }), p2: o('atlassian', 'Project', { id: '2' }),
    i1: o('atlassian', 'Issue'), i2: o('atlassian', 'Issue'), c1: o('atlassian', 'Comment'),
    space: o('atlassian', 'Space', {}, 'confluence'), perm: o('atlassian', 'SpacePermission', {}, 'confluence', ['Assignment']), channel: o('slack', 'Channel'),
  }
  const rel = (sourceKey: string, targetKey: string, relationType = 'contained_in') => ({ sourceKey, targetKey, relationType })
  const graph = {
    objectsByKey: new Map(Object.entries(objects)),
    outgoingRelationsByObject: new Map([['i1', [rel('i1', 'p1'), rel('i1', 'p2', 'related_to')]], ['i2', [rel('i2', 'p2')]], ['c1', [rel('c1', 'i1')]]]),
  } as never
  const view = scopeGraphOf(graph)
  const seen = new Set<string>()
  for (const r of ['edit', 'page', 'hook', 'open']) for (const t of [...Object.keys(objects), 'missing']) {
    for (const f of [automationScopeReaches, automationActionReaches]) {
      assert.equal(f(view, r, t), f(graph, r, t), `${f.name} ${r} ${t}`)
      seen.add(`${f.name}:${f(graph, r, t)}`)
    }
  }
  assert.equal(seen.size, 4, '두 함수 모두 참과 거짓을 다 지난다')
})
