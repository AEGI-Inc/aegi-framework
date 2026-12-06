// 파생 접근(derived.ts)의 순서 무관과 2026-11-17 적대적 검증이 찾은 결함 재현 시험 (#443)
//
// 같은 그래프는 노드와 간선을 어떤 차례로 주든 같은 판정이어야 한다.
// 파생 계산 자체: 받은 차례로 계산해도(keepOrder) 유형, 확실성, 확정 판정의 연동 지점(위협 id)과 마지막 단계 간선(hops)은 같다.
// 미확정 판정의 모름 사유 이름은 같은 수준의 모름 경로가 여럿이면 고르는 차례가 남아 보지 않는다.
// 앞 단계(lead)는 조건을 처음 세운 단계를 따르므로 계산 차례를 탄다. 그래서 판정은 노드와 간선을 정렬해서 본다. 정렬한 판정은 행 전체가 같다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeEdge, type JudgeGraph } from '../../src/detection/threat/judge'

const show = (g: JudgeGraph, withFlags = false, withHops = false) =>
  judge(g, { keepOrder: true }).threats.map(t => [
    t.person, t.target, [...t.types].sort().join('+'), t.certainty, t.certainty === '확정' ? t.point : '', withFlags ? t.flags.join(',') : '',
    ...(withHops ? [t.certainty === '확정' ? t.hops.map(h => `${h.kind}>${h.from}>${h.to}`).join(' ') : ''] : []),
  ].join('|')).sort()

const reversed = (g: JudgeGraph): JudgeGraph => ({ nodes: Object.fromEntries(Object.entries(g.nodes).reverse()), edges: [...g.edges].reverse() })

test('모름 경로가 먼저 퍼져도 덜 모르는 경로의 사유가 남음', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, g1: { kind: 'group' }, g2: { kind: 'group' }, a: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '소속', from: 'p', to: 'g1' }, { kind: '소속', from: 'p', to: 'g2' },
      { kind: '호출', from: 'g1', to: 'a', uncertain: ['허용 호출자 모름'] }, { kind: '호출', from: 'g2', to: 'a' },
      { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'doc', level: 'write' },
    ],
  }
  const want = ['p|doc|비인가 접근|미확정||능력 범위 모름,실행 신원']
  assert.deepEqual(show(g, true), want)
  assert.deepEqual(show(reversed(g), true), want)
})

test('호출자가 모름으로 부르면 그 호출자에게서 빌린 수준도 미확정', () => {
  const g: JudgeGraph = {
    nodes: { alice: { kind: 'person' }, bob: { kind: 'person' }, app: { kind: 'auto', obs_borrow: true }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'alice', to: 'app', uncertain: ['허용 호출자 모름'] }, { kind: '실행 신원', from: 'app', to: 'app', mode: 'caller' },
      { kind: '권한', from: 'bob', to: 'app', level: 'write' }, { kind: '권한', from: 'alice', to: 'doc', level: 'write' },
    ],
  }
  assert.deepEqual(show(g), ['bob|doc|비인가 접근|미확정||'])
})

test('빌리기 동점의 연동 지점은 노드 순서와 상관없이 작은 쪽', () => {
  const g: JudgeGraph = {
    nodes: { alice: { kind: 'person' }, bob: { kind: 'person' }, a1: { kind: 'auto', obs_borrow: true }, a2: { kind: 'auto', obs_borrow: true }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'alice', to: 'a1' }, { kind: '호출', from: 'alice', to: 'a2' },
      { kind: '실행 신원', from: 'a1', to: 'a1', mode: 'caller' }, { kind: '실행 신원', from: 'a2', to: 'a2', mode: 'caller' },
      { kind: '권한', from: 'bob', to: 'a1', level: 'write' }, { kind: '권한', from: 'bob', to: 'a2', level: 'write' }, { kind: '권한', from: 'alice', to: 'doc', level: 'write' },
    ],
  }
  const want = ['bob|doc|비인가 접근|확정|a1|']
  assert.deepEqual(show(g), want)
  assert.deepEqual(show(reversed(g)), want)
})

test('빌리기 사슬의 판정은 자동화 순서와 상관없음', () => {
  const g: JudgeGraph = {
    nodes: {
      alice: { kind: 'person' }, bob: { kind: 'person' }, carol: { kind: 'person' }, secret: { kind: 'res', cls: 'content' },
      a1: { kind: 'auto', obs_borrow: true }, a2: { kind: 'auto', obs_borrow: true },
    },
    edges: [
      { kind: '호출', from: 'alice', to: 'a1' }, { kind: '호출', from: 'carol', to: 'a2' },
      { kind: '실행 신원', from: 'a1', to: 'a1', mode: 'caller' }, { kind: '실행 신원', from: 'a2', to: 'a2', mode: 'caller' },
      { kind: '권한', from: 'bob', to: 'a1', level: 'write' }, { kind: '권한', from: 'alice', to: 'a2', level: 'write' }, { kind: '권한', from: 'carol', to: 'secret', level: 'write' },
    ],
  }
  const want = ['alice|secret|비인가 접근|확정|a2|', 'bob|secret|비인가 접근|확정|a2|']
  assert.deepEqual(show(g), want)
  assert.deepEqual(show(reversed(g)), want)
})

/** 정해진 씨앗의 난수. 시험이 늘 같은 그래프를 만든다 */
function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

/** 파생 간선 7종이 고루 섞인 작은 무작위 그래프 */
function randomGraph(seed: number): JudgeGraph {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const lv = () => pick(['read', 'write', 'admin', 'post'] as const)
  const g: JudgeGraph = { nodes: {}, edges: [] }
  const add = (e: JudgeEdge) => g.edges.push(e)
  const people = ['p0', 'p1', 'p2', 'p3']
  const groups = ['g0', 'g1']
  const autos = ['a0', 'a1', 'a2']
  const ids = ['i0', 'i1']
  const res = ['r0', 'r1', 'r2', 'r3', 'r4']
  for (const p of people) g.nodes[p] = { kind: 'person', org: r() < 0.15 ? 'out' : 'in' }
  for (const k of groups) g.nodes[k] = { kind: 'group' }
  for (const a of autos) g.nodes[a] = { kind: 'auto', ...(r() < 0.5 ? { obs_borrow: true } : {}) }
  for (const i of ids) g.nodes[i] = { kind: 'identity' }
  g.nodes.cred = { kind: 'identity', credential: true }
  for (const k of res) g.nodes[k] = { kind: 'res', cls: r() < 0.7 ? 'content' : 'control' }
  for (const p of people) if (r() < 0.6) add({ kind: '소속', from: p, to: pick(groups) })
  const holders = [...people, ...groups]
  for (let i = 0; i < 7; i++) add({ kind: '권한', from: pick(holders), to: pick([...res, ...autos]), level: lv() })
  for (const a of autos) {
    if (r() < 0.3) add({ kind: '실행 신원', from: a, to: a, mode: 'caller' })
    else add({ kind: '실행 신원', from: a, to: pick(ids), ...(r() < 0.3 ? { cap: { [pick(res)]: pick(['read', 'write']) } } : {}) })
    add({ kind: '호출', from: pick(holders), to: a, ...(r() < 0.3 ? { uncertain: ['허용 호출자 모름'] } : {}) })
    if (r() < 0.3) add({ kind: '호출', from: pick(res), to: a })
    if (r() < 0.3) add({ kind: '데이터 흐름', from: pick(res), to: a })
    if (r() < 0.3) add({ kind: '데이터 흐름', from: a, to: pick(res) })
    if (r() < 0.2) add({ kind: '효과', from: a, to: pick(res), level: pick(['write', 'post']) })
  }
  for (const i of ids) for (let k = 0; k < 2; k++) add({ kind: '권한', from: i, to: pick([...res, ...autos]), level: lv(), ...(r() < 0.2 ? { uncertain: ['수준 모름'] } : {}) })
  if (r() < 0.5) { add({ kind: '범위', from: 'cred', to: pick(res) }); add({ kind: '실행 신원', from: 'cred', to: pick(ids) }) }
  return g
}

test('무작위 그래프 300개: 노드와 간선 순서를 뒤집어도 유형, 확실성, 확정 판정의 연동 지점과 마지막 단계 간선이 같음', () => {
  let judged = 0
  for (let seed = 1; seed <= 300; seed++) {
    const g = randomGraph(seed)
    const a = show(g, false, true)
    judged += a.length
    assert.deepEqual(show(reversed(g), false, true), a, `seed ${seed}`)
  }
  // 그래프가 판정을 거의 안 내면 시험이 아무것도 보지 않는다
  assert.ok(judged > 300, `판정 ${judged}건`)
})

/** 노드와 간선을 섞은 같은 그래프 */
function shuffled(g: JudgeGraph, seed: number): JudgeGraph {
  const r = rng(seed)
  const mix = <T>(xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
  return { nodes: Object.fromEntries(mix(Object.entries(g.nodes))), edges: mix(g.edges) }
}

test('무작위 그래프 300개: 노드와 간선을 섞어도 판정 행 전체(이유, 경로 앞부분 lead, 진입 간선, 가능성 신호)가 같음', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const g = randomGraph(seed)
    const want = JSON.stringify(judge(g).threats)
    for (const k of [1, 2]) assert.equal(JSON.stringify(judge(shuffled(g, seed * 7 + k)).threats), want, `seed ${seed}`)
  }
})
