// 자동화 규칙 범위로 실행 신원 권한을 자르는지 (2026-11-15 결정, 명세 5절 규칙 9)
// 편집자는 규칙에 관리 수준이 있는 사람이고 규칙 제품(Jira) 객체는 범위 프로젝트와 그 아래만, 호출자는 그중 규칙 동작이 바꿀 수 있는 것만. 추적성 상실은 자르지 않는다
// 같은 SaaS 의 다른 제품(Confluence) 객체는 프로젝트 범위로 자르지 않고 동작만 본다(2026-11-17 결정)
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeEdge, type JudgeGraph } from '../../src/detection/threat/judge'
import { addRuleScopes } from '../../src/detection/threat/fromIndex'
import type { FixtureObject } from '../../src/model/object'

const OUT = ['jira.issue.event.trigger:created', 'jira.issue.outgoing.webhook']
const EDIT = ['jira.issue.event.trigger:created', 'jira.issue.edit']
const PAGE = ['jira.issue.event.trigger:created', 'confluence.edit-page.action']

// 실데이터 모양: 규칙은 사이트 아래, 실행 신원(Automation for Jira)은 모든 프로젝트 관리, 사이트 구성원 전원이 규칙을 부른다
const graph = (scoped: Partial<JudgeEdge> = {}): JudgeGraph => ({
  nodes: {
    editor: { kind: 'person', org: 'in' },
    writer: { kind: 'person', org: 'in' },
    c1: { kind: 'person', org: 'in' },
    c2: { kind: 'person', org: 'in' },
    site: { kind: 'tenant', org: 'in' },
    rule: { kind: 'auto', org: 'in', provider: 'atlassian' },
    bot: { kind: 'identity', org: 'in' },
    sec: { kind: 'res', cls: 'content', org: 'in', provider: 'atlassian', type: 'project' },
    secIssue: { kind: 'res', cls: 'content', org: 'in', provider: 'atlassian', type: 'issue' },
    other: { kind: 'res', cls: 'content', org: 'in', provider: 'atlassian', type: 'project' },
    group: { kind: 'res', cls: 'control', org: 'in', provider: 'atlassian', type: 'group' },
    channel: { kind: 'res', cls: 'content', org: 'in', provider: 'slack', type: 'channel' },
  },
  edges: [
    ...['editor', 'c1', 'c2'].map(k => ({ kind: '소속' as const, from: k, to: 'site' })),
    { kind: '권한', level: 'admin', from: 'editor', to: 'rule' },
    // 제품 접근 그룹이 사이트에서 받은 쓰기가 규칙까지 내려온 모양
    { kind: '권한', level: 'write', from: 'writer', to: 'rule' },
    { kind: '호출', from: 'site', to: 'rule' },
    { kind: '실행 신원', from: 'rule', to: 'bot', ...scoped },
    ...['sec', 'secIssue', 'other', 'group', 'channel'].map(t => ({ kind: '권한' as const, level: 'admin' as const, from: 'bot', to: t })),
    { kind: '범위', from: 'secIssue', to: 'sec' },
  ],
})
// 프로젝트 아래 이슈는 같은 판정이면 프로젝트 행으로 접힌다(judge.ts 범위 부모 접기)
const targets = (g: JudgeGraph, p: string) => [...new Set(judge(g).threats.filter(t => t.person === p).map(t => t.target))].sort()

test('범위가 없으면 편집자와 호출자 모두 실행 신원 권한 전부를 받는다(대조군)', () => {
  const g = graph()
  assert.deepEqual(targets(g, 'editor'), ['channel', 'group', 'other', 'sec'])
  assert.deepEqual(targets(g, 'c1'), ['channel', 'group', 'other', 'sec'])
})

test('편집자는 규칙 범위 프로젝트와 그 아래, 다른 SaaS 대상만 받는다', () => {
  assert.deepEqual(targets(graph({ editScope: ['sec', 'secIssue', 'channel'], callerScope: [] }), 'editor'), ['channel', 'sec'])
  assert.deepEqual(targets(graph({ editScope: ['secIssue'], callerScope: [] }), 'editor'), ['secIssue'])
})

test('규칙 편집에 관리 수준이 필요하면 쓰기만 있는 사람은 편집자가 아니다', () => {
  assert.deepEqual(targets(graph(), 'writer'), ['channel', 'group', 'other', 'sec'])
  assert.deepEqual(targets(graph({ editScope: ['sec', 'secIssue', 'channel'], callerScope: [], editLevel: 'admin' }), 'writer'), [])
  assert.deepEqual(targets(graph({ editScope: ['sec', 'secIssue', 'channel'], callerScope: [], editLevel: 'admin' }), 'editor'), ['channel', 'sec'])
})

test('밖으로만 보내는 규칙의 호출자는 같은 제품 안에서 아무것도 받지 않는다', () => {
  assert.deepEqual(targets(graph({ editScope: ['sec', 'secIssue', 'channel'], callerScope: [] }), 'c1'), [])
})

test('바꾸는 동작이 있는 규칙의 호출자는 범위 안 대상만 받는다', () => {
  assert.deepEqual(targets(graph({ editScope: ['sec', 'secIssue', 'channel'], callerScope: ['sec', 'secIssue'] }), 'c1'), ['sec'])
})

test('추적성 상실은 범위로 자르지 않는다(고정 신원 하나가 여럿의 호출을 대신한다)', () => {
  const plain = judge(graph()).trace
  const scoped = judge(graph({ editScope: ['sec'], callerScope: [] })).trace
  assert.ok(plain.length > 0)
  assert.deepEqual(scoped, plain)
})

// 판정 그래프 변환: fromIndex 가 규칙 객체의 동작 목록과 프로젝트 범위로 editScope, callerScope 를 단다
const obj = (provider: string, type: string, properties: Record<string, unknown> = {}, service = provider === 'atlassian' ? 'jira' : provider): FixtureObject =>
  ({ fixture_key: '', canonical: { provider, service, object_type: type, properties, identifiers: {} } }) as unknown as FixtureObject
// 다른 제품은 내용 객체(interface Resource)만 범위 안이라(사전 other_product_interface) 객체에 interface 를 단다
const withIf = (o: FixtureObject, interfaces: string[]) => ({ ...o, canonical: { ...o.canonical, interfaces } }) as unknown as FixtureObject
const objects: Record<string, FixtureObject> = {
  sec: obj('atlassian', 'Project', { id: '10006' }),
  secIssue: obj('atlassian', 'Issue'),
  other: obj('atlassian', 'Project', { id: '10001' }),
  group: obj('atlassian', 'Group'),
  channel: obj('slack', 'Channel'),
  bot: obj('atlassian', 'User'),
  editor: obj('atlassian', 'User'),
  writer: obj('atlassian', 'User'),
  c1: obj('atlassian', 'User'),
  c2: obj('atlassian', 'User'),
  site: obj('atlassian', 'ServerInformation'),
  space: withIf(obj('atlassian', 'Space', {}, 'confluence'), ['Resource']),
  spacePerm: withIf(obj('atlassian', 'SpacePermission', {}, 'confluence'), ['Assignment']),
}
// 실행 신원이 관리하는 Confluence space 와 space 권한 설정을 더한 그래프. 규칙의 Confluence 동작은 권한 설정을 못 고친다
const withSpace = (g: JudgeGraph): JudgeGraph => {
  g.nodes.space = { kind: 'res', cls: 'content', org: 'in', provider: 'atlassian', type: 'space' }
  g.nodes.spacePerm = { kind: 'res', cls: 'control', org: 'in', provider: 'atlassian', type: 'spacepermission' }
  g.edges.push({ kind: '권한', level: 'admin', from: 'bot', to: 'space' }, { kind: '권한', level: 'admin', from: 'bot', to: 'spacePerm' })
  return g
}
// 관계 그래프(GraphStoreV2) 모양: 객체와 contained_in(이슈 → 프로젝트). 범위 아래는 사전 automation_scopes 의 below 관계로 올라간다
const store = (all: Record<string, FixtureObject>, contained: Array<[string, string]> = [['secIssue', 'sec']]) => {
  const objectsByKey = new Map(Object.entries(all).map(([k, o]) => [k, { ...o, fixture_key: k }] as const))
  const outgoingRelationsByObject = new Map<string, Array<{ relationType: string; sourceKey: string; targetKey: string }>>()
  for (const [from, to] of contained) outgoingRelationsByObject.set(from, [...(outgoingRelationsByObject.get(from) ?? []), { relationType: 'contained_in', sourceKey: from, targetKey: to }])
  return { objectsByKey, outgoingRelationsByObject } as never
}
const scopes = (rule: FixtureObject) => {
  const g = withSpace(graph())
  const all: Record<string, FixtureObject> = { ...objects, rule }
  const ix = { obj: (k: string) => all[k], graph: store(all) }
  addRuleScopes(ix as never, g)
  const e = g.edges.find(x => x.kind === '실행 신원')!
  // 범위는 대상이 안인지 묻는 함수라 판정 그래프 노드를 걸러 목록으로 바꾼다
  const list = (s: JudgeEdge['editScope']) => (typeof s === 'function' ? Object.keys(g.nodes).filter(s) : s)?.slice().sort()
  return { edit: list(e.editScope), caller: list(e.callerScope), level: e.editLevel }
}
const components = (types: string[]) => types.map(type => ({ type }))

test('범위 프로젝트가 있는 밖으로만 보내는 규칙: 편집은 범위 안, 다른 제품, 다른 SaaS. 호출은 다른 SaaS 만', () => {
  assert.deepEqual(scopes(obj('atlassian', 'AutomationRule', { components: components(OUT), scope_project_ids: ['10006'] })),
    { edit: ['channel', 'sec', 'secIssue', 'space'], caller: ['channel'], level: 'admin' })
})

test('범위 프로젝트가 있는 바꾸는 규칙: 호출도 범위 안까지. Jira 동작은 Confluence 를 못 고친다', () => {
  assert.deepEqual(scopes(obj('atlassian', 'AutomationRule', { components: components(EDIT), scope_project_ids: ['10006'] })),
    { edit: ['channel', 'sec', 'secIssue', 'space'], caller: ['channel', 'sec', 'secIssue'], level: 'admin' })
})

test('Confluence 페이지를 고치는 Jira 범위 규칙: 프로젝트 범위와 상관없이 Confluence space 를 고친다', () => {
  assert.deepEqual(scopes(obj('atlassian', 'AutomationRule', { components: components(PAGE), scope_project_ids: ['10006'] })),
    { edit: ['channel', 'sec', 'secIssue', 'space'], caller: ['channel', 'space'], level: 'admin' })
  // 판정까지: 부르는 사람은 space 를 얻고, 범위 밖 Jira 프로젝트와 그룹은 못 얻는다
  const g = withSpace(graph())
  const rule = obj('atlassian', 'AutomationRule', { components: components(PAGE), scope_project_ids: ['10006'] })
  addRuleScopes({ obj: (k: string) => (k === 'rule' ? rule : objects[k]), graph: store({ ...objects, rule }) } as never, g)
  assert.deepEqual(targets(g, 'c1'), ['channel', 'space'])
  assert.deepEqual(targets(g, 'editor'), ['channel', 'sec', 'space'])
})

test('범위가 수집되지 않은 규칙은 자르지 않는다. 동작 목록만 없으면 범위로 자르고 호출은 편집과 같다(모름은 자르지 않는다)', () => {
  assert.deepEqual(scopes(obj('atlassian', 'AutomationRule', { components: components(OUT) })), { edit: undefined, caller: undefined, level: undefined })
  assert.deepEqual(scopes(obj('atlassian', 'AutomationRule', { scope_project_ids: ['10006'] })),
    { edit: ['channel', 'sec', 'secIssue', 'space'], caller: ['channel', 'sec', 'secIssue', 'space'], level: 'admin' })
})

// 동작이 고칠 수 있는 자원(automationActionReaches). r3 수집 규칙의 동작 유형 그대로
test('동작 종류: 밖으로 보내기, 메일, 로그 기록만 있으면 같은 SaaS 자원을 고치지 못한다', async () => {
  const { automationActionReaches } = await import('../../src/detection/v2/engine/accessModel')
  const targets = { jiraProject: obj('atlassian', 'Project', { id: '10006' }), page: withIf(obj('atlassian', 'Page', {}, 'confluence'), ['Resource']), slack: obj('slack', 'Channel') }
  const can = (rule: FixtureObject) => {
    const g = store({ ...targets, rule }, [])
    return Object.keys(targets).map(k => automationActionReaches(g, 'rule', k))
  }
  const rule = (types: string[]) => obj('atlassian', 'AutomationRule', { components: components(types), scope_project_ids: ['10006'] })
  assert.deepEqual(can(rule(['jira.incoming.webhook', 'codebarrel.action.log'])), [false, false, true])
  assert.deepEqual(can(rule(['jira.issue.event.trigger:transitioned', 'action.send-templated-email'])), [false, false, true])
  assert.deepEqual(can(rule(['jira.issue.event.trigger:created', 'jira.issue.outgoing.webhook'])), [false, false, true])
  assert.deepEqual(can(rule(['jira.issue.event.trigger:created', 'confluence.edit-page.action'])), [false, true, true])
  assert.deepEqual(can(rule(['jira.issue.event.trigger:commented', 'jira.comparator.condition', 'jira.issue.edit', 'jira.issue.assign'])), [true, false, true])
  // 표에 없는 동작과 동작 목록이 없는 규칙은 자르지 않는다
  assert.deepEqual(can(rule(['jira.issue.event.trigger:created', 'unknown.action'])), [true, true, true])
  assert.deepEqual(can(obj('atlassian', 'AutomationRule')), [true, true, true])
})

// 범위 안(automationScopeReaches): EA 접근 규칙 automation_scope 홉과 판정 편집 범위가 같이 쓴다
test('범위 안: 프로젝트 아래가 아닌 Jira 객체(사이트, 그룹, 다른 프로젝트)는 밖, 프로젝트 아래 보드는 안', async () => {
  const { automationScopeReaches } = await import('../../src/detection/v2/engine/accessModel')
  const board = obj('atlassian', 'board')
  const all = { ...objects, board, rule: obj('atlassian', 'AutomationRule', { scope_project_ids: ['10006'] }) }
  const g = store(all, [['secIssue', 'sec'], ['board', 'sec']])
  const inScope = ['sec', 'secIssue', 'board', 'other', 'group', 'site', 'channel'].filter(k => automationScopeReaches(g, 'rule', k))
  assert.deepEqual(inScope, ['sec', 'secIssue', 'board', 'channel'])
  // 다른 제품: 내용(Resource)만 안
  const page = withIf(obj('atlassian', 'Page', {}, 'confluence'), ['Resource'])
  const spacePerm = withIf(obj('atlassian', 'SpacePermission', {}, 'confluence'), ['Assignment'])
  const g2 = store({ ...all, page, spacePerm })
  assert.deepEqual(['page', 'spacePerm'].map(k => automationScopeReaches(g2, 'rule', k)), [true, false])
})
