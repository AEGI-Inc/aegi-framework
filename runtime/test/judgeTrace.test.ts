// 추적성 상실 화면 자료(2026-12-02 결정). engine scripts/threat/trace.test.ts(ad68c8ca)에서 그 결정의 시험만 옮김
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../engine/src/detection/threat/judge'
import { assemble } from '../engine/src/detection/threat/assemble'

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
  // b 는 r2 만 부르지만 같은 이름(bot) 뒤에 숨는다. 사람마다 실제로 부르는 자동화와 그 자리
  assert.deepEqual(t.callers.map(c => `${c.person}|${c.automation}|${c.via?.from}|${c.via?.how}`).sort(), ['a|r1|team|mem', 'owner|r1|owner|mem'])
  assert.deepEqual(t.automations, ['r1'])
  // 자동화마다 따로(2026-12-07 결정). b 는 r2 만 불러 r2 위협에 따로 있다
  const t2 = judge(g).trace.find(x => x.identity === 'r2')!
  assert.deepEqual(t2.callers.map(c => `${c.person}|${c.automation}`), ['b|r2'])
  const v = assemble(g, judge(g).threats, judge(g).trace).find(x => x.primaryType === '추적성 상실' && x.point === 'r1')!.trace!
  assert.deepEqual(v.headcount, { people: 2, everyone: false })
})

test('자원 안 자격증명의 추적성 상실은 그 자원을 읽는 사람이 그 이름 뒤의 사람', () => {
  const t = judge(cred('owner', ['owner', 'other'])).trace[0]
  assert.deepEqual(t.runAs, ['owner'])
  assert.deepEqual(t.automations, ['c'])
  assert.deepEqual(t.callers.map(c => `${c.person}|${c.via?.from}|${c.via?.how}`), ['other|box|read'])
})
