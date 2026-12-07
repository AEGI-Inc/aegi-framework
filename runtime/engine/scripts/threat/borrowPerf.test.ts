// 차용 테이블 지연 재생과 조치 지점 캐시 정리 회귀 시험
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { assemble, mergeLeftover } from '../../src/detection/threat/assemble'
import { addCuts } from '../../src/detection/threat/cuts'

test('나중 차용 라운드에서 편집자가 생기는 자동화의 판정 결과(이유와 단계 포함)', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'U-SYN-2': { kind: 'person', org: 'in' },
      'U-SYN-3': { kind: 'person', org: 'in' },
      A1: { kind: 'auto', obs_borrow: true },
      A2: { kind: 'auto', obs_borrow: true },
      R1: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '권한', from: 'U-SYN-1', to: 'A1', level: 'write' },
      { kind: '호출', from: 'U-SYN-3', to: 'A1' },
      { kind: '실행 신원', from: 'A1', to: 'A1', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-3', to: 'A2', level: 'write' },
      { kind: '호출', from: 'U-SYN-2', to: 'A2' },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-2', to: 'R1', level: 'write' },
    ],
  }
  const res = judge(g)
  assert.deepEqual(res.threats, [
    {
      person: 'U-SYN-1',
      target: 'R1',
      types: ['비인가 접근'],
      certainty: '확정',
      flags: [],
      point: 'A2',
      lead: [{ kind: '권한', from: 'U-SYN-1', to: 'A1', need: 'w' }, { kind: '실행 신원', from: 'A1', to: 'A2', mode: 'caller', lent: [{ person: 'U-SYN-3', account: 'U-SYN-3' }] }],
      entry: { kind: '실행 신원', from: 'A1', to: 'A2', mode: 'caller', lent: [{ person: 'U-SYN-3', account: 'U-SYN-3' }] },
      hops: [{ kind: '실행 신원', from: 'A2', to: 'R1', mode: 'caller', lent: [{ person: 'U-SYN-2', account: 'U-SYN-2' }] }],
      level: 'write',
      dim: 'rw',
      entries: [{ spot: 'member', outside: false, recorded: false, effort: 'edit', need: 'write' }],
      access: { direct: [0, 0], derived: [1, 2], base: [0, 0] },
      extent: 'some',
    },
    {
      person: 'U-SYN-3',
      target: 'R1',
      types: ['비인가 접근'],
      certainty: '확정',
      flags: [],
      point: 'A2',
      lead: [{ kind: '권한', from: 'U-SYN-3', to: 'A2', need: 'w' }],
      entry: { kind: '권한', from: 'U-SYN-3', to: 'A2', need: 'w' },
      hops: [{ kind: '실행 신원', from: 'A2', to: 'R1', mode: 'caller', lent: [{ person: 'U-SYN-2', account: 'U-SYN-2' }] }],
      level: 'write',
      dim: 'rw',
      entries: [{ spot: 'member', outside: false, recorded: false, effort: 'edit', need: 'write' }],
      access: { direct: [0, 0], derived: [1, 2], base: [0, 0] },
      extent: 'some',
    },
  ])
})

test('비활성 자동화의 호출 사유가 라운드 사이에 줄어들어도 재생으로 이전 묶음을 유지한다', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'U-SYN-2': { kind: 'person', org: 'in' },
      'U-SYN-3': { kind: 'person', org: 'in' },
      'U-SYN-4': { kind: 'person', org: 'in' },
      'U-SYN-5': { kind: 'person', org: 'in' },
      A1: { kind: 'auto', obs_borrow: true },
      A2: { kind: 'auto', obs_borrow: true },
      A3: { kind: 'auto' },
      A4: { kind: 'auto', obs_borrow: true },
      A5: { kind: 'auto', obs_borrow: true },
      I3: { kind: 'identity' },
      R1a: { kind: 'res', cls: 'control' },
      R1b: { kind: 'res', cls: 'control' },
      R2: { kind: 'res', cls: 'control' },
      R3: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '권한', from: 'U-SYN-1', to: 'A1', level: 'write' },
      { kind: '호출', from: 'U-SYN-3', to: 'A1' },
      { kind: '실행 신원', from: 'A1', to: 'A1', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-3', to: 'R1b', level: 'write' },
      { kind: '호출', from: 'R1b', to: 'A2', need: 'write' },
      { kind: '권한', from: 'U-SYN-4', to: 'A5', level: 'write' },
      { kind: '호출', from: 'U-SYN-5', to: 'A5' },
      { kind: '실행 신원', from: 'A5', to: 'A5', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-5', to: 'R1a', level: 'write' },
      { kind: '호출', from: 'R1a', to: 'A4', need: 'write' },
      { kind: '호출', from: 'U-SYN-4', to: 'A4', uncertain: ['허용 호출자 모름'] },
      { kind: '권한', from: 'U-SYN-2', to: 'A2', level: 'write' },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-1', to: 'R2', level: 'write' },
      { kind: '호출', from: 'R2', to: 'A3', need: 'write' },
      { kind: '효과', from: 'A3', to: 'A4', level: 'write' },
      { kind: '실행 신원', from: 'A4', to: 'A4', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-4', to: 'R3', level: 'write' },
    ],
  }
  const res = judge(g)
  const u2 = res.threats.filter(t => t.person === 'U-SYN-2' && t.target === 'R3')
  assert.equal(u2.length, 1)
  assert.equal(u2[0].point, 'A4')
  assert.equal(u2[0].certainty, '확정')
  assert.deepEqual(u2[0].flags, [])
})

test('비활성 자동화의 호출 사유가 라운드 사이에 바뀔 때 재생으로 이전 묶음의 이유가 남는다', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'U-SYN-2': { kind: 'person', org: 'in' },
      'U-SYN-3': { kind: 'person', org: 'in' },
      'U-SYN-4': { kind: 'person', org: 'in' },
      'U-SYN-5': { kind: 'person', org: 'in' },
      A2: { kind: 'auto', obs_borrow: true },
      A2b: { kind: 'auto', obs_borrow: true },
      A_eff: { kind: 'auto' },
      A4: { kind: 'auto', obs_borrow: true },
      A5: { kind: 'auto', obs_borrow: true },
      A6: { kind: 'auto' },
      I3: { kind: 'identity' },
      R_eff: { kind: 'res', cls: 'control' },
      R1a: { kind: 'res', cls: 'control' },
      R3: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '권한', from: 'U-SYN-2', to: 'A2', level: 'write' },
      { kind: '호출', from: 'U-SYN-3', to: 'A2', uncertain: ['허용 호출자 모름'] },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-3', to: 'A2b', level: 'write' },
      { kind: '호출', from: 'U-SYN-1', to: 'A2b' },
      { kind: '실행 신원', from: 'A2b', to: 'A2b', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-1', to: 'R_eff', level: 'write' },
      { kind: '호출', from: 'R_eff', to: 'A_eff', need: 'write', gate: ['U-SYN-2'] },
      { kind: '효과', from: 'A_eff', to: 'A4', level: 'write' },
      { kind: '호출', from: 'U-SYN-4', to: 'A4', uncertain: ['허용 호출자 모름'] },
      { kind: '실행 신원', from: 'A4', to: 'A4', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-4', to: 'R3', level: 'write' },
      { kind: '권한', from: 'U-SYN-4', to: 'A5', level: 'write' },
      { kind: '호출', from: 'U-SYN-5', to: 'A5' },
      { kind: '실행 신원', from: 'A5', to: 'A5', mode: 'caller' },
      { kind: '권한', from: 'U-SYN-5', to: 'A6', level: 'write' },
      { kind: '실행 신원', from: 'A6', to: 'I3', mode: 'fixed' },
      { kind: '권한', from: 'I3', to: 'R1a', level: 'write', grantUnsure: ['수준 모름'] },
      { kind: '호출', from: 'R1a', to: 'A4', need: 'write' },
    ],
  }
  const res = judge(g)
  const u2 = res.threats.filter(t => t.person === 'U-SYN-2' && t.target === 'R3')
  assert.equal(u2.length, 1)
  assert.equal(u2[0].point, 'A4')
  assert.equal(u2[0].certainty, '미확정')
  assert.deepEqual(u2[0].flags, ['호출자 모름'])
})

test('상한 없는 차용 자동화 둘이 호출자를 공유해도 상한 있는 자동화로 새지 않는다', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'U-SYN-2': { kind: 'person', org: 'in' },
      A1: { kind: 'auto', obs_borrow: true, provider: 'slack' },
      A2: { kind: 'auto', obs_borrow: true, provider: 'slack' },
      A3: { kind: 'auto', obs_borrow: true, provider: 'slack' },
      R1: { kind: 'res', cls: 'content', provider: 'slack', type: 'channel' },
      R2: { kind: 'res', cls: 'content', provider: 'github', type: 'repo' },
    },
    edges: [
      { kind: '호출', from: 'U-SYN-1', to: 'A1' },
      { kind: '호출', from: 'U-SYN-1', to: 'A2' },
      { kind: '호출', from: 'U-SYN-1', to: 'A3' },
      { kind: '실행 신원', from: 'A1', to: 'A1', mode: 'caller' },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller' },
      { kind: '실행 신원', from: 'A3', to: 'A3', mode: 'caller', borrowCap: [{ level: 'read', types: ['channel'] }] },
      { kind: '권한', from: 'U-SYN-2', to: 'A1', level: 'write' },
      { kind: '권한', from: 'U-SYN-2', to: 'A2', level: 'write' },
      { kind: '권한', from: 'U-SYN-2', to: 'A3', level: 'write' },
      { kind: '권한', from: 'U-SYN-1', to: 'R1', level: 'admin' },
      { kind: '권한', from: 'U-SYN-1', to: 'R2', level: 'admin' },
    ],
  }
  const res = judge(g)
  const r1 = res.threats.find(t => t.person === 'U-SYN-2' && t.target === 'R1')
  const r2 = res.threats.find(t => t.person === 'U-SYN-2' && t.target === 'R2')
  assert.ok(r1 && r2)
  assert.equal(r1.dim, 'rw')
  assert.equal(r2.dim, 'rw')
  assert.deepEqual(r1.types, ['비인가 접근'])
  assert.deepEqual(r2.types, ['비인가 접근'])

  // A3 만 있을 때는 R1 읽기만, R2 는 없음
  const gCap: JudgeGraph = {
    nodes: {
      'U-SYN-1': g.nodes['U-SYN-1'],
      'U-SYN-2': g.nodes['U-SYN-2'],
      A3: g.nodes.A3,
      R1: g.nodes.R1,
      R2: g.nodes.R2,
    },
    edges: g.edges.filter(e => e.to !== 'A1' && e.to !== 'A2'),
  }
  const resCap = judge(gCap)
  assert.equal(resCap.threats.length, 1)
  assert.equal(resCap.threats[0].point, 'A3')
  assert.equal(resCap.threats[0].target, 'R1')
  assert.equal(resCap.threats[0].dim, 'r')
})

test('addCuts verify: true — 같은 사람의 위협 둘과 퇴사 뒤 남은 계정 하나', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'U-SYN-2': { kind: 'person', org: 'in' },
      'U-SYN-LEFT': { kind: 'person', org: 'out', left: true },
      A1: { kind: 'auto', obs_borrow: true },
      A2: { kind: 'auto', obs_borrow: true },
      R1: { kind: 'res', cls: 'content' },
      R2: { kind: 'res', cls: 'content' },
      R3: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '권한', from: 'U-SYN-1', to: 'A1', level: 'write', revocable: true },
      { kind: '권한', from: 'U-SYN-1', to: 'A2', level: 'write', revocable: true },
      { kind: '호출', from: 'U-SYN-2', to: 'A1', revocable: true },
      { kind: '호출', from: 'U-SYN-2', to: 'A2', revocable: true },
      { kind: '실행 신원', from: 'A1', to: 'A1', mode: 'caller', revocable: true },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller', revocable: true },
      { kind: '권한', from: 'U-SYN-2', to: 'R1', level: 'write', revocable: true },
      { kind: '권한', from: 'U-SYN-2', to: 'R2', level: 'write', revocable: true },
      { kind: '권한', from: 'U-SYN-LEFT', to: 'R3', level: 'write', revocable: true },
    ],
  }
  const j = judge(g)
  const leftover = new Set(['U-SYN-LEFT'])
  const threats = mergeLeftover(g, assemble(g, j.threats, j.trace), leftover)
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted, leftover })
  assert.equal(threats.length, 3)
  assert.deepEqual(
    threats.map(t => ({
      point: t.point,
      target: t.target,
      cuts: t.cuts?.map(c => ({ action: c.action, at: c.at, closes: c.closes, of: c.of, verified: c.verified })),
    })),
    [
      {
        point: 'A1',
        target: 'R1',
        cuts: [{ action: 'reduce-grant', at: { kind: '권한', from: 'U-SYN-2', to: 'R1' }, closes: 1, of: 1, verified: true }],
      },
      {
        point: 'A1',
        target: 'R2',
        cuts: [{ action: 'reduce-grant', at: { kind: '권한', from: 'U-SYN-2', to: 'R2' }, closes: 1, of: 1, verified: true }],
      },
      {
        point: 'U-SYN-LEFT',
        target: 'U-SYN-LEFT',
        cuts: [{ action: 'disable-account', at: { kind: '권한', from: 'U-SYN-LEFT', to: 'R3' }, closes: 1, of: 1, verified: true }],
      },
    ],
  )
})
