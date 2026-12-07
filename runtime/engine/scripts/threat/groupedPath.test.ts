// 묶인 대상의 경로 끝(assemble pathTo, 2026-12-07 결정)
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { assemble } from '../../src/detection/threat/assemble'

const threatsOf = (g: JudgeGraph) => {
  const j = judge(g)
  return assemble(g, j.threats, j.trace, new Set(), j).filter(x => x.primaryType !== '추적성 상실')
}

test('간선이 묶인 대상 하나하나로 끝나면 공통 범위로 바꾸지 않고 대상마다 간선을 낸다', () => {
  // 사람이 자동화를 부르고, 자동화 실행 신원이 사이트 아래 공간 셋 중 둘만 관리한다
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, own: { kind: 'person' }, rule: { kind: 'auto' }, id: { kind: 'identity' }, site: { kind: 'res', cls: 'control' },
      s1: { kind: 'res', cls: 'control' }, s2: { kind: 'res', cls: 'control' }, s3: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '호출', from: 'p', to: 'rule' }, { kind: '실행 신원', from: 'rule', to: 'id' },
      { kind: '권한', from: 'id', to: 's1', level: 'admin' }, { kind: '권한', from: 'id', to: 's2', level: 'admin' },
      { kind: '권한', from: 'own', to: 's3', level: 'admin' }, { kind: '권한', from: 'own', to: 'site', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 's1', to: 'site' }, { kind: '범위', from: 's2', to: 'site' }, { kind: '범위', from: 's3', to: 'site' }],
  }
  const out = threatsOf(g)
  assert.equal(out.length, 1, JSON.stringify(out.map(x => x.target)))
  const t = out[0]
  assert.equal(t.target, 'site')
  assert.deepEqual(t.targets, ['s1', 's2'])
  assert.deepEqual(t.path.hops.map(h => `${h.kind}|${h.from}|${h.to}`), ['실행 신원|rule|id', '권한|id|s1', '권한|id|s2'])
  assert.ok(!t.path.hops.some(h => h.to === 'site'), '그래프에 없는 사이트 권한 간선을 만들지 않는다')
})

test('간선이 공통 범위 자체로 가면(범위 전체 권한) 간선 하나로 둔다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, own: { kind: 'person' }, rule: { kind: 'auto' }, id: { kind: 'identity' }, org: { kind: 'res', cls: 'control' },
      s1: { kind: 'res', cls: 'control' }, s2: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '호출', from: 'p', to: 'rule' }, { kind: '실행 신원', from: 'rule', to: 'id' },
      { kind: '권한', from: 'id', to: 'org', level: 'admin' }, { kind: '권한', from: 'own', to: 'org', level: 'admin' },
      { kind: '범위', from: 's1', to: 'org' }, { kind: '범위', from: 's2', to: 'org' }],
  }
  const out = threatsOf(g)
  const t = out.find(x => x.target === 'org')
  assert.ok(t, JSON.stringify(out.map(x => [x.target, x.targets])))
  assert.deepEqual(t.path.hops.map(h => `${h.kind}|${h.from}|${h.to}`), ['실행 신원|rule|id', '권한|id|org'])
})

test('묶인 대상이 공통 범위 아래 같은 종류 전부면 공통 범위 하나로 둔다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, own: { kind: 'person' }, rule: { kind: 'auto' }, id: { kind: 'identity' }, site: { kind: 'res', cls: 'control' },
      s1: { kind: 'res', cls: 'control' }, s2: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '호출', from: 'p', to: 'rule' }, { kind: '실행 신원', from: 'rule', to: 'id' },
      { kind: '권한', from: 'id', to: 's1', level: 'admin', refs: [{ type: 'relation', id: 'r1' }] }, { kind: '권한', from: 'id', to: 's2', level: 'admin', refs: [{ type: 'relation', id: 'r2' }] },
      { kind: '권한', from: 'own', to: 'site', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 's1', to: 'site' }, { kind: '범위', from: 's2', to: 'site' }],
  }
  const t = threatsOf(g).find(x => x.target === 'site')!
  assert.deepEqual(t.targets, ['s1', 's2'])
  assert.deepEqual(t.path.hops.map(h => `${h.kind}|${h.from}|${h.to}`), ['실행 신원|rule|id', '권한|id|site'])
  assert.deepEqual(t.path.hops[1].refs!.map(r => r.id), ['r1', 'r2'])
})
