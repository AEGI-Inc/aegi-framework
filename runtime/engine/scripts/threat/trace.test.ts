// 추적성 상실 조건 2: 신원 주인이 아닌 호출자가 한 명이라도 있으면 해당 (2026-11-17 결정, 명세 6절)
// 실행 신원이 사람 계정이면 그 사람이 주인. 봇, 앱, 위임 키처럼 사람 계정이 아닌 신원은 주인이 없다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { addCallerLogs } from '../../src/detection/threat/vendorEdges'
import { assemble } from '../../src/detection/threat/assemble'

const traces = (g: JudgeGraph) => judge(g).trace.map(t => `${t.identity}|${t.gain}`).sort()

// 규칙 rule 은 고정 실행 신원 id 로 doc 을 고친다. callers: rule 을 부르는 사람
const rule = (id: 'owner' | 'bot', callers: string[]): JudgeGraph => ({
  nodes: {
    owner: { kind: 'person', org: 'in' }, other: { kind: 'person', org: 'in' }, bot: { kind: 'identity', org: 'in' },
    rule: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
  },
  edges: [
    ...callers.map(p => ({ kind: '호출' as const, from: p, to: 'rule' })),
    { kind: '실행 신원', from: 'rule', to: id, cap: { doc: 'write' } },
    { kind: '권한', from: id, to: 'doc', level: 'write' },
  ],
})

test('사람 계정 신원: 주인만 부르면 추적성 상실 아님, 다른 사람이 한 명이라도 부르면 해당', () => {
  assert.deepEqual(traces(rule('owner', ['owner'])), [])
  assert.deepEqual(traces(rule('owner', ['other'])), ['rule|write'])
  assert.deepEqual(traces(rule('owner', ['owner', 'other'])), ['rule|write'])
})

test('사람 계정이 아닌 신원: 호출자 한 명이어도 해당', () => {
  assert.deepEqual(traces(rule('bot', ['owner'])), ['rule|write'])
})

// 자원 box 안 자격증명 c 는 신원 id 로 doc 을 고친다. readers: box 를 읽는 사람
const cred = (id: 'owner' | 'svc', readers: string[]): JudgeGraph => ({
  nodes: {
    owner: { kind: 'person', org: 'in' }, other: { kind: 'person', org: 'in' }, svc: { kind: 'identity', org: 'in' },
    box: { kind: 'res', cls: 'content', org: 'in' }, c: { kind: 'identity', credential: true, org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
  },
  edges: [
    ...readers.map(p => ({ kind: '권한' as const, from: p, to: 'box', level: 'read' as const })),
    { kind: '범위', from: 'c', to: 'box' }, { kind: '실행 신원', from: 'c', to: id }, { kind: '권한', from: id, to: 'doc', level: 'write' },
  ],
})

test('자원 안 자격증명: 읽는 사람이 신원 주인뿐이면 아님, 주인이 아닌 사람이 읽으면 해당', () => {
  assert.deepEqual(traces(cred('owner', ['owner'])), [])
  assert.deepEqual(traces(cred('owner', ['other'])), ['owner|write'])
  assert.deepEqual(traces(cred('svc', ['owner'])), ['svc|write'])
})

// 2026-11-17 적대적 검토. 신원마다 조건 2를 보고 조건을 채운 신원의 권한만 수준에 넣는다
test('자동화, 토큰, 계정 사슬: 토큰이 계정으로 돌면 기록에 계정 이름이 남아 그 계정 주인이 토큰 주인', () => {
  // fromIndex 는 사슬의 신원마다 고정 실행 신원 간선을 낸다(a 에서 tok, owner 둘 다)
  const g = (callers: string[]): JudgeGraph => ({
    nodes: {
      owner: { kind: 'person', org: 'in' }, other: { kind: 'person', org: 'in' }, a: { kind: 'auto', org: 'in' },
      tok: { kind: 'identity', credential: true, org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      ...callers.map(p => ({ kind: '호출' as const, from: p, to: 'a' })),
      { kind: '실행 신원', from: 'a', to: 'tok' }, { kind: '실행 신원', from: 'a', to: 'owner' }, { kind: '실행 신원', from: 'tok', to: 'owner' },
      { kind: '권한', from: 'owner', to: 'doc', level: 'write' },
    ],
  })
  assert.deepEqual(traces(g(['owner'])), [])
  assert.deepEqual(traces(g(['other'])), ['a|write'])
  // 토큰과 앱이 서로 실행 신원이면(사람 계정으로 돌지 않음) 토큰은 주인이 없다. 앱 자신은 자기 이름으로 남아 거쳐 가지 않는다
  const loop: JudgeGraph = {
    nodes: {
      owner: { kind: 'person', org: 'in' }, a: { kind: 'auto', org: 'in' }, app: { kind: 'auto', org: 'in' },
      tok: { kind: 'identity', credential: true, org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '호출', from: 'owner', to: 'a' },
      { kind: '실행 신원', from: 'a', to: 'tok' }, { kind: '실행 신원', from: 'a', to: 'app' },
      { kind: '실행 신원', from: 'tok', to: 'app' }, { kind: '실행 신원', from: 'app', to: 'tok' }, { kind: '실행 신원', from: 'app', to: 'owner' },
      { kind: '권한', from: 'tok', to: 'doc', level: 'write' },
    ],
  }
  // app 은 아무도 직접 부르지 않는다. 자동화마다 그 자동화를 부르는 사람으로 세서(2026-12-07 결정) a 하나만 낸다
  assert.deepEqual(traces(loop), ['a|write'])
})

test('신원이 여럿인 자동화: 주인만 부르는 신원의 권한은 수준에 넣지 않는다', () => {
  // rule 은 owner 계정(big 쓰기)과 bot(small 읽기)으로 돈다. owner 만 부른다
  const g: JudgeGraph = {
    nodes: {
      owner: { kind: 'person', org: 'in' }, bot: { kind: 'identity', org: 'in' }, rule: { kind: 'auto', org: 'in' },
      big: { kind: 'res', cls: 'content', org: 'in' }, small: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '호출', from: 'owner', to: 'rule' },
      { kind: '실행 신원', from: 'rule', to: 'owner', cap: { big: 'write' } }, { kind: '권한', from: 'owner', to: 'big', level: 'write' },
      { kind: '실행 신원', from: 'rule', to: 'bot', cap: { small: 'read' } }, { kind: '권한', from: 'bot', to: 'small', level: 'read' },
    ],
  }
  assert.deepEqual(traces(g), ['rule|read'])
})

test('여러 사람을 대표하는 공유 계정은 주인이어도 다른 사람이 섞여 해당', () => {
  const g: JudgeGraph = {
    nodes: { shared: { kind: 'person', org: 'in', multi: 3 }, rule: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' } },
    edges: [
      { kind: '호출', from: 'shared', to: 'rule' },
      { kind: '실행 신원', from: 'rule', to: 'shared', cap: { doc: 'write' } }, { kind: '권한', from: 'shared', to: 'doc', level: 'write' },
    ],
  }
  assert.deepEqual(traces(g), ['rule|write'])
})

test('약하게 이어진 계정만 주인이 아닌 호출자면 미확정(합치면 사라진다, 5절 규칙 12)', async () => {
  const { assemble } = await import('../../src/detection/threat/assemble')
  const g = (callers: string[]): JudgeGraph => ({
    nodes: {
      u_slack: { kind: 'person', org: 'in', weak: 'u_jira' }, u_jira: { kind: 'person', org: 'in' }, other: { kind: 'person', org: 'in' },
      rule: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      ...callers.map(p => ({ kind: '호출' as const, from: p, to: 'rule' })),
      { kind: '실행 신원', from: 'rule', to: 'u_jira', cap: { doc: 'write' } }, { kind: '권한', from: 'u_jira', to: 'doc', level: 'write' },
    ],
  })
  const published = (x: JudgeGraph) => {
    const j = judge(x)
    return assemble(x, j.threats, j.trace).filter(t => t.primaryType === '추적성 상실').map(t => t.certainty)
  }
  assert.deepEqual(judge(g(['u_slack'])).trace.map(({ identity, gain, unsure }) => ({ identity, gain, unsure })), [{ identity: 'rule', gain: 'write', unsure: true }])
  assert.deepEqual(published(g(['u_slack'])), ['미확정'])
  // 연결 없는 다른 사람도 부르면 확정
  assert.deepEqual(published(g(['u_slack', 'other'])), ['확정'])
})

// 자동화를 부른 사람이 SaaS 기록에 남으면 추적성 상실 아님(engine#609, 2026-12-01). 표 callerLogs 와 실제 사건 기록으로 정한다
const jiraRule = (trigger: string, scope: string[] = ['10006']) => ({
  fixture_key: 'rule',
  canonical: { provider: 'atlassian', object_type: 'AutomationRule', properties: { trigger_type: trigger, scope_project_ids: scope, actor_account_id: 'acct-rule' } },
})
const ev = (type: string, actor: string, actorType = 'atlassian', project = '10006') => ({
  id: `${type}-${actor}-${project}`, kind: 'audit_event' as const, objectKeys: [],
  attributes: { event_type: type, actor_id: actor, actor_type: actorType, project_id: project }, provenance: { record: 'measured' as const, sourceRef: 'atlassian:JI-12#x' },
})
const marked = (trigger: string, events: ReturnType<typeof ev>[], scope?: string[]) => {
  const g = rule('bot', ['owner'])
  addCallerLogs({ objectsByProvider: new Map([['atlassian', [jiraRule(trigger, scope)]]]) } as any, events, g)
  return g
}

test('이슈 사건 트리거 규칙: 범위 안에서 규칙 실행 계정이 아닌 사람이 만든 같은 사건이 기록에 있으면 추적성 상실 아님', () => {
  const g = marked('jira.issue.event.trigger:created', [ev('jira:issue_created', 'acct-human')])
  assert.equal(g.nodes.rule.audit, 'caller_recorded')
  assert.deepEqual(traces(g), [])
  assert.equal(marked('jira.issue.event.trigger:commented', [ev('jira:issue_commented', 'acct-human', 'customer')]).nodes.rule.audit, 'caller_recorded')
  assert.equal(marked('jira.issue.event.trigger:created', [ev('jira:issue_created', 'acct-human', 'atlassian', '20000')], []).nodes.rule.audit, 'caller_recorded')
})

test('사람이 만든 사건이 없거나 부른 사람이 사건으로 남지 않는 트리거면 추적성 상실 그대로', () => {
  const none = (g: JudgeGraph) => { assert.equal(g.nodes.rule.audit, undefined); assert.deepEqual(traces(g), ['rule|write']) }
  none(marked('jira.issue.event.trigger:created', []))
  none(marked('jira.issue.event.trigger:created', [ev('jira:issue_created', 'acct-rule')]))
  none(marked('jira.issue.event.trigger:created', [ev('jira:issue_created', 'acct-bot', 'app')]))
  none(marked('jira.issue.event.trigger:created', [ev('jira:issue_created', 'acct-human', 'atlassian', '20000')]))
  none(marked('jira.issue.event.trigger:created', [ev('jira:issue_commented', 'acct-human')]))
  none(marked('jira.jql.scheduled', [ev('jira:issue_created', 'acct-human')]))
  none(marked('jira.incoming.webhook', [ev('jira:issue_created', 'acct-human')]))
})

// 추적성 상실 화면 자료(2026-12-02 결정): 기록에 남는 이름, 그 이름으로 도는 자동화, 신원 주인이 아닌데 그 이름으로 일할 수 있는 사람과 그 자리
test('추적성 상실은 기록에 남는 이름과 그 이름 뒤의 사람, 부르게 된 자리를 싣는다', () => {
  const g: JudgeGraph = {
    nodes: {
      owner: { kind: 'person', org: 'in' }, a: { kind: 'person', org: 'in' }, b: { kind: 'person', org: 'in' },
      team: { kind: 'group', org: 'in' }, bot: { kind: 'identity', org: 'in' },
      r1: { kind: 'auto', org: 'in' }, r2: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '소속', from: 'a', to: 'team' },
      { kind: '호출', from: 'team', to: 'r1' }, { kind: '호출', from: 'b', to: 'r2' }, { kind: '호출', from: 'owner', to: 'r1' },
      { kind: '실행 신원', from: 'r1', to: 'bot', cap: { doc: 'write' } }, { kind: '실행 신원', from: 'r2', to: 'bot', cap: { doc: 'write' } },
      { kind: '권한', from: 'bot', to: 'doc', level: 'write' },
    ],
  }
  const t = judge(g).trace.find(x => x.identity === 'r1')!
  assert.deepEqual(t.runAs, ['bot'])
  // 자동화마다 따로(2026-12-07 결정). b 는 r2 만 불러 r1 위협에 없고, r2 는 r2 위협에 따로 있다
  assert.deepEqual(t.callers.map(c => `${c.person}|${c.automation}|${c.via?.from}|${c.via?.how}`).sort(), ['a|r1|team|mem', 'owner|r1|owner|mem'])
  assert.deepEqual(t.automations, ['r1'])
  const t2 = judge(g).trace.find(x => x.identity === 'r2')!
  assert.deepEqual(t2.callers.map(c => `${c.person}|${c.automation}`), ['b|r2'])
  assert.deepEqual(t2.automations, ['r2'])
  const v = assemble(g, judge(g).threats, judge(g).trace).find(x => x.primaryType === '추적성 상실' && x.point === 'r1')!.trace!
  assert.deepEqual(v.headcount, { people: 2, everyone: false })
})

test('같은 고정 실행 신원이어도 주인만 부르는 자동화는 추적성 상실이 아니다(2026-12-07 결정)', () => {
  const g: JudgeGraph = {
    nodes: {
      owner: { kind: 'person', org: 'in' }, other: { kind: 'person', org: 'in' },
      r1: { kind: 'auto', org: 'in' }, r2: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '호출', from: 'owner', to: 'r1' }, { kind: '호출', from: 'other', to: 'r2' },
      { kind: '실행 신원', from: 'r1', to: 'owner', cap: { doc: 'write' } }, { kind: '실행 신원', from: 'r2', to: 'owner', cap: { doc: 'write' } },
      { kind: '권한', from: 'owner', to: 'doc', level: 'write' },
    ],
  }
  assert.deepEqual(traces(g), ['r2|write'])
})

test('자원 안 자격증명의 추적성 상실은 그 자원을 읽는 사람이 그 이름 뒤의 사람', () => {
  const t = judge(cred('owner', ['owner', 'other'])).trace[0]
  assert.deepEqual(t.runAs, ['owner'])
  assert.deepEqual(t.automations, ['c'])
  assert.deepEqual(t.callers.map(c => `${c.person}|${c.via?.from}|${c.via?.how}`), ['other|box|read'])
})
