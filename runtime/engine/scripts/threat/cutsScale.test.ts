// 규모 시험: 사람 2,000+, 관계 10만+, 테넌트 전체 그룹, 그룹 500+, 위협 500+ 합성 그래프에서 addCuts(verify: true) 60초 이내 완료 확인
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeEdge, type JudgeGraph } from '../../src/detection/threat/judge'
import { assemble } from '../../src/detection/threat/assemble'
import { addCuts } from '../../src/detection/threat/cuts'

function buildScaleGraph(): JudgeGraph {
  const PEOPLE = 2200
  const BIG_GROUPS = 500
  const BIG_MEMBERS = 200 // 500 * 200 = 100,000 edges
  const THREAT_GROUPS = 520
  const THREAT_MEMBERS = 5
  const nodes: JudgeGraph['nodes'] = {
    'T-SYN': { kind: 'tenant' },
    'G-SYN-ALL': { kind: 'group' },
  }
  const edges: JudgeEdge[] = []

  for (let p = 0; p < PEOPLE; p++) {
    const pk = `U-SYN-${p}`
    nodes[pk] = { kind: 'person', org: 'in' }
    edges.push({ kind: '소속', from: pk, to: 'T-SYN', revocable: true })
    edges.push({ kind: '소속', from: pk, to: 'G-SYN-ALL', revocable: true })
  }

  // 연결 요소가 그래프 전체로 묶이도록 대규모 그룹 500개 (관계 10만+ 건)
  for (let i = 0; i < BIG_GROUPS; i++) {
    const gk = `G-SYN-BIG-${i}`
    nodes[gk] = { kind: 'group' }
    const start = (i * 37) % PEOPLE
    for (let m = 0; m < BIG_MEMBERS; m++) {
      edges.push({ kind: '소속', from: `U-SYN-${(start + m) % PEOPLE}`, to: gk, revocable: true })
    }
  }

  // 위협 520건 생성
  for (let i = 0; i < THREAT_GROUPS; i++) {
    const gk = `G-SYN-${i}`
    const ak = `A-SYN-${i}`
    const ik = `I-SYN-${i}`
    const rk = `R-SYN-${i}`
    nodes[gk] = { kind: 'group' }
    nodes[ak] = { kind: 'auto' }
    nodes[ik] = { kind: 'identity' }
    nodes[rk] = { kind: 'res', cls: 'content' }

    const start = (i * 13) % PEOPLE
    for (let m = 0; m < THREAT_MEMBERS; m++) {
      edges.push({ kind: '소속', from: `U-SYN-${(start + m) % PEOPLE}`, to: gk, revocable: true })
    }
    edges.push({ kind: '호출', from: gk, to: ak, revocable: true })
    edges.push({ kind: '실행 신원', from: ak, to: ik, revocable: true })
    edges.push({ kind: '권한', from: ik, to: rk, level: 'write', revocable: true })
  }

  // 테넌트 전체 그룹을 통한 위협 1건 추가 (상한 안전망 동작 확인)
  nodes['A-SYN-ALL'] = { kind: 'auto' }
  nodes['I-SYN-ALL'] = { kind: 'identity' }
  nodes['R-SYN-ALL'] = { kind: 'res', cls: 'content' }
  edges.push({ kind: '호출', from: 'G-SYN-ALL', to: 'A-SYN-ALL', revocable: true })
  edges.push({ kind: '실행 신원', from: 'A-SYN-ALL', to: 'I-SYN-ALL', revocable: true })
  edges.push({ kind: '권한', from: 'I-SYN-ALL', to: 'R-SYN-ALL', level: 'write', revocable: true })

  return { nodes, edges }
}

test('규모 시험: 사람 2,200명, 관계 10만+, 그룹 1,021개, 위협 500+ 에서 addCuts(verify: true) 60초 이내 완료', () => {
  const g = buildScaleGraph()
  assert.ok(Object.keys(g.nodes).length >= 2000)
  assert.ok(g.edges.length >= 100_000)

  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  const nonTrace = threats.filter(t => t.primaryType !== '추적성 상실')
  assert.ok(nonTrace.length >= 500, `expected >= 500 non-trace threats, got ${nonTrace.length}`)

  const t0 = performance.now()
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted })
  const elapsedMs = performance.now() - t0

  console.log(`scale test: nodes=${Object.keys(g.nodes).length}, edges=${g.edges.length}, threats=${threats.length} (nonTrace=${nonTrace.length}), addCuts=${elapsedMs.toFixed(1)}ms`)
  assert.ok(elapsedMs < 60_000, `addCuts took ${elapsedMs.toFixed(1)}ms (>= 60000ms)`)

  for (const t of nonTrace) {
    if (t.point === 'A-SYN-ALL') {
      assert.equal(t.cutsSkipped, 'budget')
      assert.deepEqual(t.cuts, [])
    } else {
      assert.ok((t.cuts?.length ?? 0) > 0, `threat ${t.point} -> ${t.target} has no cuts`)
      assert.equal(t.cutsSkipped, undefined)
    }
  }
})

function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

function randomGraph(seed: number): JudgeGraph {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const P = ['p0', 'p1', 'p2', 'p3'], G = ['g0', 'g1'], A = ['a0', 'a1', 'a2'], I = ['i0', 'i1', 'i2'], C = ['c0', 'c1'], R = ['r0', 'r1', 'r2', 'r3', 'r4']
  const nodes: JudgeGraph['nodes'] = {}
  for (const k of P) nodes[k] = { kind: 'person' }
  for (const k of G) nodes[k] = { kind: 'group' }
  for (const k of A) nodes[k] = { kind: 'auto' }
  for (const k of I) nodes[k] = { kind: 'identity' }
  for (const k of C) nodes[k] = { kind: 'identity', credential: true }
  for (const [i, k] of R.entries()) nodes[k] = { kind: 'res', cls: i % 2 ? 'control' : 'content' }
  const lv = () => pick(['read', 'write', 'admin', 'post'] as const)
  const edges: JudgeEdge[] = []
  const n = 14 + Math.floor(r() * 10)
  for (let i = 0; i < n; i++) {
    switch (Math.floor(r() * 10)) {
      case 0: edges.push({ kind: '소속', from: pick(P), to: pick(G) }); break
      case 1: edges.push({ kind: '권한', from: pick([...P, ...G]), to: pick([...R, ...A]), level: lv() }); break
      case 2: edges.push({ kind: '권한', from: pick(I), to: pick(R), level: lv() }); break
      case 3: edges.push({ kind: '호출', from: pick([...P, ...G, ...G, ...R]), to: pick(A) }); break
      case 4: edges.push({ kind: '실행 신원', from: pick(A), to: pick(I) }); break
      case 5: { const a = Math.floor(r() * R.length), b = Math.floor(r() * R.length); if (a < b) edges.push({ kind: '범위', from: R[a], to: R[b] }); break }
      case 6: edges.push({ kind: '데이터 흐름', from: pick(R), to: pick([...R, ...A]), ...(r() < 0.4 ? { via: pick(A) } : {}) }); break
      case 7: edges.push({ kind: '효과', from: pick(A), to: pick(R), level: pick(['write', 'admin', 'post'] as const) }); break
      case 8: edges.push({ kind: '범위', from: pick(C), to: pick(R) }); break
      case 9: edges.push({ kind: '실행 신원', from: pick(C), to: pick(I) }); break
    }
  }
  if (r() < 0.4) edges.push({ kind: '실행 신원', from: 'a2', to: 'a2', mode: 'caller' })
  return { nodes, edges: edges.map(e => ({ ...e, revocable: true })) }
}

test('동등성 시험: 무작위 그래프 60개에서 component 범위와 threat 부분 그래프 범위의 cuts 가 deepEqual', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = randomGraph(seed)
    const j = judge(g)
    const tComp = assemble(g, j.threats, j.trace)
    const tThreat = assemble(g, j.threats, j.trace)
    addCuts(g, tComp, { verify: true, callers: j.callers, trusted: j.trusted, scope: 'component' })
    addCuts(g, tThreat, { verify: true, callers: j.callers, trusted: j.trusted, scope: 'threat' })
    assert.deepEqual(
      tThreat.map(t => t.cuts),
      tComp.map(t => t.cuts),
      `seed ${seed} cuts mismatch`,
    )
  }
})

test('동등성 시험: same/weak/@everyone/hides/trusted/steward(담당)/데이터흐름 경계 사례에서 component 와 threat 결과가 같다', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-HUB': { kind: 'person', org: 'in', hub: true, same: 'U-SYN-1' },
      'U-SYN-1': { kind: 'person', org: 'in', weak: 'U-SYN-WEAK' },
      'U-SYN-WEAK': { kind: 'person', org: 'in' },
      'U-SYN-ADMIN': { kind: 'person', org: 'in' },
      'U-SYN-OWNER': { kind: 'person', org: 'in' },
      'U-SYN-OTHER': { kind: 'person', org: 'in' },
      '@everyone': { kind: 'person', org: 'out' },
      'T-SYN': { kind: 'tenant', provider: 'gws' },
      'OU-SYN': { kind: 'group', type: 'orgunit', provider: 'gws' },
      'G-SYN-TEAM': { kind: 'group', provider: 'gws', join: 'invited' },
      'G-SYN-CALL': { kind: 'group' },
      'A-SYN-1': { kind: 'auto', owners: ['U-SYN-OWNER'] },
      'A-SYN-2': { kind: 'auto' },
      'I-SYN-1': { kind: 'identity' },
      'I-SYN-2': { kind: 'identity' },
      'R-SYN-CTRL': { kind: 'res', cls: 'control', provider: 'gws' },
      'R-SYN-CHILD': { kind: 'res', cls: 'content', provider: 'gws' },
      'R-SYN-FLOW': { kind: 'res', cls: 'content' },
      'R-SYN-OUT': { kind: 'res', cls: 'content', org: 'out' },
    },
    edges: [
      { kind: '소속', from: 'U-SYN-1', to: 'T-SYN', revocable: true },
      { kind: '소속', from: 'U-SYN-OTHER', to: 'T-SYN', revocable: true },
      { kind: '소속', from: 'U-SYN-1', to: 'G-SYN-CALL', revocable: true },
      { kind: '소속', from: 'U-SYN-ADMIN', to: 'G-SYN-CALL', revocable: true },
      { kind: '권한', from: 'U-SYN-ADMIN', to: 'T-SYN', level: 'admin', reach: { config: 3 }, revocable: true },
      { kind: '범위', from: 'R-SYN-CTRL', to: 'T-SYN' },
      { kind: '범위', from: 'R-SYN-CHILD', to: 'R-SYN-CTRL' },
      { kind: '권한', from: 'U-SYN-WEAK', to: 'R-SYN-CHILD', level: 'read', revocable: true },
      { kind: '권한', from: '@everyone', to: 'R-SYN-CHILD', level: 'read', revocable: true },
      { kind: '호출', from: 'G-SYN-CALL', to: 'A-SYN-1', revocable: true },
      { kind: '실행 신원', from: 'A-SYN-1', to: 'I-SYN-1', revocable: true },
      { kind: '권한', from: 'I-SYN-1', to: 'R-SYN-CTRL', level: 'admin', revocable: true },
      // 담당(stewardOf) 확인용: U-SYN-1 과 U-SYN-OWNER 가 같은 초대 그룹
      { kind: '소속', from: 'U-SYN-1', to: 'G-SYN-TEAM', addedBy: 'admin', revocable: true },
      { kind: '소속', from: 'U-SYN-OWNER', to: 'G-SYN-TEAM', addedBy: 'admin', revocable: true },
      { kind: '권한', from: 'U-SYN-1', to: 'A-SYN-1', level: 'write', revocable: true },
      // 데이터 흐름 + via
      { kind: '호출', from: 'U-SYN-1', to: 'A-SYN-2', revocable: true },
      { kind: '실행 신원', from: 'A-SYN-2', to: 'I-SYN-2', revocable: true },
      { kind: '권한', from: 'I-SYN-2', to: 'R-SYN-FLOW', level: 'read', revocable: true },
      { kind: '데이터 흐름', from: 'R-SYN-FLOW', to: 'R-SYN-OUT', via: 'A-SYN-2', revocable: true },
      { kind: '권한', from: 'U-SYN-OTHER', to: 'R-SYN-OUT', level: 'read', revocable: true },
    ],
  }
  const j = judge(g)
  const tComp = assemble(g, j.threats, j.trace)
  const tThreat = assemble(g, j.threats, j.trace)
  addCuts(g, tComp, { verify: true, callers: j.callers, trusted: j.trusted, scope: 'component' })
  addCuts(g, tThreat, { verify: true, callers: j.callers, trusted: j.trusted, scope: 'threat' })
  assert.ok(tComp.some(t => (t.cuts?.length ?? 0) > 0))
  assert.deepEqual(tThreat.map(t => t.cuts), tComp.map(t => t.cuts))
})

test('상한 시험: maxRejudges 와 AEGI_CUTS_BUDGET_MS 초과 시 cutsSkipped=budget 이 붙고 게시는 끝까지 진행된다', () => {
  const g: JudgeGraph = {
    nodes: {
      'U-SYN-1': { kind: 'person', org: 'in' },
      'G-SYN-1': { kind: 'group' },
      'A-SYN-1': { kind: 'auto' },
      'I-SYN-1': { kind: 'identity' },
      'R-SYN-1': { kind: 'res', cls: 'content' },
      'A-SYN-2': { kind: 'auto' },
      'I-SYN-2': { kind: 'identity' },
      'R-SYN-2': { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '소속', from: 'U-SYN-1', to: 'G-SYN-1', revocable: true },
      { kind: '호출', from: 'G-SYN-1', to: 'A-SYN-1', revocable: true },
      { kind: '실행 신원', from: 'A-SYN-1', to: 'I-SYN-1', revocable: true },
      { kind: '권한', from: 'I-SYN-1', to: 'R-SYN-1', level: 'write', revocable: true },
      { kind: '호출', from: 'U-SYN-1', to: 'A-SYN-2', revocable: true },
      { kind: '실행 신원', from: 'A-SYN-2', to: 'I-SYN-2', revocable: true },
      { kind: '권한', from: 'I-SYN-2', to: 'R-SYN-2', level: 'write', revocable: true },
    ],
  }
  const j = judge(g)

  // maxRejudges=2: 첫 위협(간선 4개, 여러 번 rejudge)은 budget 초과, 둘째 위협(간선 2개)은 정상
  const t1 = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  assert.equal(t1.length, 2)
  addCuts(g, t1, { verify: true, callers: j.callers, trusted: j.trusted, maxRejudges: 2 })
  assert.equal(t1.filter(t => t.cutsSkipped === 'budget').length, 1)
  assert.equal(t1.filter(t => !t.cutsSkipped && (t.cuts?.length ?? 0) > 0).length, 1)

  // AEGI_CUTS_BUDGET_MS=-1: 시간 상한 초과 시 모든 비추적성 위협에 cutsSkipped='budget'
  const prev = process.env.AEGI_CUTS_BUDGET_MS
  process.env.AEGI_CUTS_BUDGET_MS = '-1'
  try {
    const t2 = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
    addCuts(g, t2, { verify: true, callers: j.callers, trusted: j.trusted })
    for (const t of t2) {
      assert.equal(t.cutsSkipped, 'budget')
      assert.deepEqual(t.cuts, [])
    }
  } finally {
    if (prev === undefined) delete process.env.AEGI_CUTS_BUDGET_MS
    else process.env.AEGI_CUTS_BUDGET_MS = prev
  }
})
