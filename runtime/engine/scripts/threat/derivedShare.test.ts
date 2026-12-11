// 파생 서명이 같은 사람은 상태를 같이 쓴다(derived.ts). 사람마다 따로 푼 것(soloPersons)과 판정 결과 전체가 같아야 한다
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Index, judge, type JudgeEdge, type JudgeGraph, type JudgeResult } from '../../src/detection/threat/judge'
import { ADMIN as ADMIN_BIT, LEVEL_RANK, grantUnsure, spreadOf } from '../../src/detection/v2/engine/directAccess'

// 상태를 나눠 쓰기 전 코드(v2 의 745e52f)로 만든 결과 해시. 같은 코드의 soloPersons 와만 견주면 둘이 같은 쪽으로 틀린 것을 놓친다.
// 기대값을 다시 만들 때: DERIVED_SHARE_IMPL=<옛 judge.ts 경로> UPDATE_DERIVED_SHARE_EXPECTED=1 node --import tsx --test derivedShare.test.ts
const EXPECTED = new URL('./derivedShare.expected.json', import.meta.url)
const { judge: judgeUnderTest }: { judge: typeof judge } = process.env.DERIVED_SHARE_IMPL
  ? await import(pathToFileURL(path.resolve(process.env.DERIVED_SHARE_IMPL)).href)
  : { judge }

/** 정해진 씨앗의 난수. 시험이 늘 같은 그래프를 만든다 */
function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

/**
 * 사람이 같은 소속, 같은 직접 권한을 가진 경우가 많은 무작위 그래프. 파생 간선 7종(호출, 구성원 제한 호출, 실행 신원, 자동화 편집, 자격 보관, 데이터 흐름, 효과)과
 * 접속자 권한 차용(caller), 한 사람 두 계정(same)을 섞는다. caller: 차용 자동화를 넣을 확률
 */
function randomGraph(seed: number, caller: number): JudgeGraph {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const lv = () => pick(['read', 'write', 'admin', 'post'] as const)
  const g: JudgeGraph = { nodes: {}, edges: [] }
  const add = (e: JudgeEdge) => g.edges.push(e)
  const people = Array.from({ length: 16 }, (_, i) => `u${i}`)
  const groups = ['g0', 'g1']
  const autos = ['a0', 'a1', 'a2', 'a3']
  const ids = ['i0', 'i1']
  const res = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5']
  people.forEach((p, i) => {
    g.nodes[p] = { kind: 'person', org: r() < 0.15 ? 'out' : 'in', ...(i % 5 === 0 ? { same: `u${i + 1}` } : {}) }
  })
  for (const k of groups) g.nodes[k] = { kind: 'group' }
  for (const a of autos) g.nodes[a] = { kind: 'auto', ...(r() < 0.5 ? { obs_borrow: true } : {}) }
  for (const i of ids) g.nodes[i] = { kind: 'identity' }
  g.nodes.cred = { kind: 'identity', credential: true }
  for (const k of res) g.nodes[k] = { kind: 'res', cls: r() < 0.7 ? 'content' : 'control' }
  // 사람 대부분은 몇 안 되는 소속 가운데 하나(같은 서명이 많이 나오게)
  for (const p of people) if (r() < 0.8) add({ kind: '소속', from: p, to: pick(groups) })
  const holders = [...people, ...groups]
  for (let i = 0; i < 8; i++) add({ kind: '권한', from: r() < 0.85 ? pick(groups) : pick(people), to: pick([...res, ...autos]), level: lv() })
  for (const a of autos) {
    if (r() < caller) add({ kind: '실행 신원', from: a, to: a, mode: 'caller' })
    else add({ kind: '실행 신원', from: a, to: pick(ids), ...(r() < 0.3 ? { cap: { [pick(res)]: pick(['read', 'write']) } } : {}) })
    add({ kind: '호출', from: pick(holders), to: a, ...(r() < 0.3 ? { uncertain: ['허용 호출자 모름'] } : {}), ...(r() < 0.25 ? { gate: [pick(people), pick(people)] } : {}) })
    if (r() < 0.3) add({ kind: '호출', from: pick(res), to: a })
    if (r() < 0.3) add({ kind: '데이터 흐름', from: pick(res), to: a })
    if (r() < 0.3) add({ kind: '데이터 흐름', from: a, to: pick(res) })
    if (r() < 0.2) add({ kind: '효과', from: a, to: pick(res), level: pick(['write', 'post']) })
  }
  for (const i of ids) for (let k = 0; k < 2; k++) add({ kind: '권한', from: i, to: pick([...res, ...autos]), level: lv(), ...(r() < 0.2 ? { uncertain: ['수준 모름'] } : {}) })
  if (r() < 0.5) { add({ kind: '범위', from: 'cred', to: pick(res) }); add({ kind: '실행 신원', from: 'cred', to: pick(ids) }) }
  return g
}

/** 판정 결과에서 물을 수 있는 것 전부(위협, 제외, 추적성 상실, 호출자, 원, 파생 접근, 접근 표, 관리자 신뢰) */
function everything(g: JudgeGraph, r: JudgeResult): string {
  const keys = Object.keys(g.nodes)
  const persons = keys.filter(k => g.nodes[k].kind === 'person')
  const out: unknown[] = [r.threats, r.excluded, r.trace, [...r.callers].map(([a, s]) => [a, [...s]])]
  for (const t of keys) {
    out.push([t, [...(r.holders(t) ?? [])]])
    for (const p of persons) out.push(r.holderAccounts(p, t))
    for (const point of keys) out.push(r.reach(t, point))
    for (const a of [...persons, ...keys.filter(k => g.nodes[k].kind === 'auto')]) for (const cap of ['read', 'write', 'admin'] as const) out.push(r.derivedAt(a, cap, t))
    for (const a of persons) out.push(r.trusted(a, t))
  }
  out.push([...r.access()])
  return JSON.stringify(out, (_, v) => (v instanceof Set ? [...v] : v instanceof Map ? [...v] : v))
}

test('무작위 그래프: 서명이 같은 사람이 상태를 같이 써도 사람마다 따로 푼 것과 결과 전체가 같다(접속자 권한 차용 없음)', () => {
  let rows = 0
  for (let seed = 1; seed <= 200; seed++) {
    const g = randomGraph(seed, 0)
    const solo = judge(g, { soloPersons: true })
    rows += solo.threats.length
    assert.equal(everything(g, judge(g)), everything(g, solo), `seed ${seed}`)
  }
  assert.ok(rows > 300, `위협 ${rows}건`)
})

test('무작위 그래프: 접속자 권한 차용이 섞여도 결과 전체가 같다', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const g = randomGraph(seed, 0.5)
    assert.equal(everything(g, judge(g)), everything(g, judge(g, { soloPersons: true })), `seed ${seed}`)
  }
})

test('판정할 사람만 고른 판정(조치 지점 확인)과 호출자를 받은 판정도 같다', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const g = randomGraph(seed, 0.3)
    const full = judge(g)
    const persons = new Set(['u1', 'u2', 'u3', 'u6'])
    for (const opts of [{ persons }, { persons, callers: full.callers, threatsOnly: true }]) {
      assert.equal(everything(g, judge(g, opts)), everything(g, judge(g, { ...opts, soloPersons: true })), `seed ${seed}`)
    }
  }
})

test('무작위 그래프 450개의 판정 결과 전체가 나눠 쓰기를 넣기 전 코드의 해시와 같다', () => {
  const got: string[] = []
  const persons = new Set(['u1', 'u2', 'u3', 'u6'])
  for (const [caller, seeds] of [[0, 200], [0.5, 150], [0.3, 100]] as const) for (let seed = 1; seed <= seeds; seed++) {
    const g = randomGraph(seed, caller)
    const full = judgeUnderTest(g)
    const parts = [everything(g, full)]
    if (caller === 0.3) for (const opts of [{ persons }, { persons, callers: full.callers, threatsOnly: true }]) parts.push(everything(g, judgeUnderTest(g, opts)))
    got.push(crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12))
  }
  if (process.env.UPDATE_DERIVED_SHARE_EXPECTED === '1') fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n')
  const want: string[] = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'))
  assert.equal(got.length, want.length)
  assert.deepEqual(got.flatMap((h, i) => (h === want[i] ? [] : [i])), [], '결과가 다른 그래프 번호')
})

/** 관리자 신뢰의 옛 규칙(판정이 사람마다 물을 때 센 것). 판정 결과의 trusted 가 같은 답을 내는지 견준다 */
function oldTrusted(g: JudgeGraph) {
  const ix = new Index(g)
  const node = (k: string) => g.nodes[k]
  const admin = (a: string): string[] => {
    const ts: string[] = []
    for (const gv of ix.direct(`person~${a}`, [a]).grants()) {
      if (node(gv.to)?.kind !== 'tenant' || grantUnsure(gv) || (gv.reach?.config ?? Infinity) < LEVEL_RANK.admin) continue
      const r = spreadOf(ix.src, gv).get(gv.to)
      if (r && !r.reasons.length && r.bits & ADMIN_BIT) ts.push(gv.to)
    }
    return [...new Set(ts)]
  }
  const desc = (a: string): Set<string> => {
    const d = new Set([a])
    const st = [a]
    while (st.length) for (const c of ix.scopeChildren.get(st.pop()!) ?? []) {
      if (d.has(c) || node(c)?.kind === 'tenant' || node(c)?.provider !== node(a)?.provider) continue
      d.add(c); st.push(c)
    }
    return d
  }
  const boundary = (a: string) => (node(a)?.left ? 'out' : (node(a)?.org ?? 'in'))
  return (a: string, t: string): boolean =>
    boundary(a) === 'in' && admin(a).some(x => node(x)?.provider === node(t)?.provider && (desc(x).has(t) || new Set(ix.inOf('소속', x).map(e => e.from)).has(t)))
}

/** 테넌트 관리자, 같은 SaaS 와 다른 SaaS 의 테넌트와 대상, 조직 밖과 퇴사 계정이 섞인 무작위 그래프 */
function trustGraph(seed: number): JudgeGraph {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const g: JudgeGraph = { nodes: {}, edges: [] }
  const tenants = ['t0', 't1', 't2']
  const people = ['u0', 'u1', 'u2', 'u3', 'u4', 'u5']
  const targets = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5']
  for (const t of tenants) g.nodes[t] = { kind: 'tenant', provider: pick(['s', 'o']) }
  for (const p of people) g.nodes[p] = { kind: 'person', provider: pick(['s', 'o']), ...(r() < 0.2 ? { org: 'out' as const } : {}), ...(r() < 0.1 ? { left: true } : {}) }
  for (const k of targets) g.nodes[k] = { kind: 'res', cls: pick(['content', 'control'] as const), provider: pick(['s', 'o']) }
  for (const p of people) if (r() < 0.8) g.edges.push({ kind: '소속', from: p, to: pick(tenants) })
  for (const k of targets) g.edges.push({ kind: '범위', from: k, to: r() < 0.6 ? pick(tenants) : pick(targets) })
  for (const p of people) if (r() < 0.6) g.edges.push({
    kind: '권한', from: p, to: pick(tenants), level: pick(['read', 'write', 'admin'] as const),
    ...(r() < 0.5 ? { reach: { content: pick([0, 3, 5]), config: pick([0, 3, 5]), account: pick([0, 5]) } } : {}), ...(r() < 0.15 ? { grantUnsure: ['u'] } : {}),
  })
  g.edges.forEach((e, i) => { e.id = `e${i}` })
  return g
}

test('관리자 신뢰: 판정 결과의 trusted 는 사람마다 직접 권한을 훑어 센 옛 규칙과 같다', () => {
  let yes = 0
  for (let seed = 1; seed <= 300; seed++) {
    const g = trustGraph(seed)
    const old = oldTrusted(g)
    const got = judge(g).trusted
    for (const a of Object.keys(g.nodes)) for (const t of Object.keys(g.nodes)) {
      const want = g.nodes[a].kind === 'person' && old(a, t)
      assert.equal(got(a, t), want, `seed ${seed} ${a} ${t}`)
      if (want) yes++
    }
  }
  assert.ok(yes > 100, `신뢰 ${yes}쌍`)
})
