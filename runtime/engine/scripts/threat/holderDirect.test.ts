// 직접 권한의 보유 주체 단위 계산(holderDirect.ts, #164 2단계). 권한 간선마다 펴서 합치던 옛 계산과 값, 순회 순서가 같아야 한다
import test from 'node:test'
import assert from 'node:assert/strict'
import { Index, judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { MatCache, accOf, eachSureWriter, levelOf, liveIn, sizeBelow } from '../../src/detection/threat/holderDirect'
import { READ, grantUnsure, reachedGrants, spreadOf, type GrantView } from '../../src/detection/v2/engine/directAccess'
import { Z, acc, get, mn, mx, type Acc, type AccMap } from '../../src/detection/threat/access'

/** 옛 계산(HEAD 의 Index.direct, directReach, directAccountsAt): 권한 간선마다 편다 */
function reference(ix: Index, key: string, accounts: string[]) {
  const src = ix.src
  const reached = reachedGrants(src, { kind: 'identity', key, accounts: accounts.map(k => ({ key: k, link: 'strong' as const })) }, { everyone: false })
  const sure: AccMap = new Map()
  const unsure: GrantView[] = []
  for (const { grant: g } of reached) {
    if (grantUnsure(g)) { unsure.push(g); continue }
    let partial = false
    for (const [t, r] of spreadOf(src, g)) {
      if (r.reasons.length) { partial = true; continue }
      sure.set(t, mx(get(sure, t), accOf(r.bits)))
    }
    if (partial) unsure.push(g)
  }
  const unknownAt = (t: string) => unsure.some(g => { const r = spreadOf(src, g).get(t); return !!r && (grantUnsure(g) || r.reasons.length > 0) })
  const all: AccMap = new Map()
  for (const { grant: g } of reached) {
    for (const [t, r] of spreadOf(src, g)) {
      if (!g.known && t !== g.to && src.isTenant(g.to) && src.objectClass(t) === 'account') continue
      const bits = g.known ? r.bits : r.bits ? READ : 0
      if (bits) all.set(t, mx(get(all, t), accOf(bits)))
    }
  }
  const at = (t: string) => {
    const out = new Set<string>()
    for (const { grant: g, account } of reached) {
      if (out.has(account.key) || grantUnsure(g)) continue
      const r = spreadOf(src, g).get(t)
      if (r && !r.reasons.length && r.bits) out.add(account.key)
    }
    return [...out].sort()
  }
  // 옛 foreignOnly: 간선마다 시작 주체의 SaaS 로 가른다
  const idProvider = ix.g.nodes[key]?.provider
  const foreign = new Set<string>()
  const own = new Set<string>()
  if (idProvider) {
    for (const { grant: g } of reached) {
      const holder = ix.g.nodes[g.from]?.provider
      for (const [t, r] of spreadOf(src, g)) {
        if (!g.known && t !== g.to && src.isTenant(g.to) && src.objectClass(t) === 'account') continue
        if (g.known ? r.bits : r.bits ? READ : 0) (holder && holder !== idProvider ? foreign : own).add(t)
      }
    }
    for (const t of own) foreign.delete(t)
  }
  return { sure, unknownAt, all, accountsAt: at, foreign }
}

const entries = (m: ReadonlyMap<string, Acc>) => [...m].map(([k, v]) => [k, [...v]])

/** 새 계산이 옛 계산과 같은 값과 같은 순서를 내는지 사람(계정 묶음)마다 본다 */
function assertSame(g: JudgeGraph, people: Record<string, string[]>, label = '') {
  const ix = new Index(g)
  const nodes = Object.keys(g.nodes)
  for (const [p, accounts] of Object.entries(people)) {
    const ref = reference(ix, `person~${p}`, accounts)
    const d = ix.direct(`person~${p}`, accounts)
    assert.deepEqual(entries(d.sure), entries(ref.sure), `${label} ${p} 확정 표(순서 포함)`)
    assert.equal(d.sure.size, ref.sure.size)
    assert.deepEqual([...d.sure.keys()], [...ref.sure.keys()])
    for (const t of nodes) {
      assert.deepEqual(d.sure.get(t)?.slice(), ref.sure.get(t)?.slice(), `${label} ${p} get ${t}`)
      assert.equal(d.sure.has(t), ref.sure.has(t))
      assert.equal(d.unknownAt(t), ref.unknownAt(t), `${label} ${p} 모름 ${t}`)
      assert.deepEqual(ix.directAccountsAt(`person~${p}`, accounts, t), ref.accountsAt(t), `${label} ${p} 계정 ${t}`)
    }
    assert.deepEqual(entries(ix.directReach(`person~${p}`, accounts)), entries(ref.all), `${label} ${p} 닿는 전부`)
  }
  // 표를 펴기 전 물어도 같은 답: 항목 수 비교(sizeBelow), 쓰기 이상 대상 훑기(eachSureWriter), 신원 권한 한 칸(identityAt)
  for (const [p, accounts] of Object.entries(people)) {
    const key = `person~${p}`
    const ref = reference(ix, key, accounts)
    const keys = new Map(nodes.filter((_, i) => i % 2 === 0).map(k => [k, 1]))
    const want = nodes.filter(k => keys.has(k) && (ref.sure.get(k)?.[1] ?? 0) >= 2)
    for (let n = 0; n <= ref.sure.size + 2; n++) assert.equal(sizeBelow(new Index(g).direct(key, accounts).sure, n), ref.sure.size < n, `${label} ${p} sizeBelow ${n}`)
    const got = new Set<string>()
    eachSureWriter(new Index(g).direct(key, accounts).sure, keys, t => got.add(t))
    assert.deepEqual([...got].sort(), want.sort(), `${label} ${p} 쓰기 이상`)
    const cold = new Index(g)
    cold.direct(key, accounts)
    for (const t of nodes) assert.deepEqual(cold.identityAt(key, t).slice(), get(ref.all, t).slice(), `${label} ${p} 신원 권한 ${t}`)
  }
  // 다른 SaaS 주체가 받은 권한으로만 닿는 대상: 노드 키(계정 하나)마다 값, 순서 그대로
  for (const k of nodes) {
    if (g.nodes[k].kind !== 'person') continue
    assert.deepEqual([...ix.foreignOnly(k)], [...reference(ix, k, [k]).foreign], `${label} ${k} 다른 SaaS 만`)
  }
}

const S = { provider: 's' }
const res = (cls: 'content' | 'control' = 'content') => ({ kind: 'res' as const, cls, ...S })

test('같은 사람 여러 계정: 보유 주체를 같이 받아도 한 번만 세고, 계정은 키 순으로 모두 나온다. 순서는 계정, 소속 펴기, 권한 순', () => {
  const g: JudgeGraph = {
    nodes: { a1: { kind: 'person', ...S }, a2: { kind: 'person', ...S }, G: { kind: 'group', ...S }, r1: res(), r2: res(), r3: res() },
    edges: [
      { kind: '소속', from: 'a1', to: 'G' }, { kind: '소속', from: 'a2', to: 'G' },
      { kind: '권한', from: 'a1', to: 'r2', level: 'write' }, { kind: '권한', from: 'G', to: 'r1', level: 'read' }, { kind: '권한', from: 'a2', to: 'r3', level: 'admin' },
    ],
  }
  const ix = new Index(g)
  const d = ix.direct('person~a1', ['a1', 'a2'])
  // a1 의 자기 권한(r2), a1 이 닿은 G(r1), a2 자기 권한(r3). a2 가 닿은 G 는 이미 센 보유 주체
  assert.deepEqual(entries(d.sure), [['r2', [1, 2]], ['r1', [1, 0]], ['r3', [1, 3]]])
  assert.deepEqual(ix.directAccountsAt('person~a1', ['a1', 'a2'], 'r1'), ['a1', 'a2'])
  assert.deepEqual(ix.directAccountsAt('person~a1', ['a1', 'a2'], 'r2'), ['a1'])
  assert.deepEqual(ix.directAccountsAt('person~a1', ['a1', 'a2'], 'r3'), ['a2'])
  assert.deepEqual(ix.directAccountsAt('person~a1', ['a1', 'a2'], 'nope'), [])
  // 보유 주체 G 는 두 사람이 같은 것을 나눠 쓴다
  assert.equal(ix.direct('person~a1', ['a1']).contribs.at(-1)!.holder, ix.direct('person~a2', ['a2']).contribs.at(-1)!.holder)
  assertSame(g, { a1: ['a1', 'a2'], a2: ['a2'] })
})

test('중첩 그룹과 역할 제외: 빠진 구성원을 거친 역할 권한만 그 줄에서 빠지고, 다른 줄로 닿으면 남는다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person', ...S }, q: { kind: 'person', ...S }, inner: { kind: 'group', ...S }, outer: { kind: 'group', ...S }, r1: res(), r2: res(), r3: res() },
    edges: [
      { kind: '소속', from: 'p', to: 'inner' }, { kind: '소속', from: 'q', to: 'inner' }, { kind: '소속', from: 'inner', to: 'outer' },
      { kind: '권한', from: 'outer', to: 'r1', level: 'read', roleKey: 'admins' }, { kind: '권한', from: 'outer', to: 'r2', level: 'write' }, { kind: '권한', from: 'outer', to: 'r3', level: 'read', roleKey: 'viewers' },
    ],
    // inner 에서 admins 역할을 뺀 구성원 p
    direct: { grantAt: () => null, tenantAccount: () => false, roleExcluded: (role, m) => role === 'admins' && m === 'p' },
  }
  const ix = new Index(g)
  assert.deepEqual(entries(ix.direct('person~p', ['p']).sure), [['r2', [1, 2]], ['r3', [1, 0]]])
  assert.deepEqual(entries(ix.direct('person~q', ['q']).sure), [['r1', [1, 0]], ['r2', [1, 2]], ['r3', [1, 0]]])
  // 빠진 사람과 안 빠진 사람은 다른 변형, 안 빠진 사람은 전체를 나눠 쓴다
  const pq = ix.direct('person~q', ['q']).contribs.at(-1)!.holder
  const pp = ix.direct('person~p', ['p']).contribs.at(-1)!.holder
  assert.notEqual(pp, pq)
  assert.equal(pp.grants.length, 2)
  assert.equal(pq.grants.length, 3)
  // 같은 사람이 다른 계정으로도 닿으면(p 는 빠졌지만 q 계정은 안 빠짐) 그 줄의 권한은 되살아난다. 순서는 계정 순서
  const both = ix.direct('person~pq', ['p', 'q'])
  assert.deepEqual(entries(both.sure), [['r2', [1, 2]], ['r3', [1, 0]], ['r1', [1, 0]]])
  assert.deepEqual(ix.directAccountsAt('person~pq', ['p', 'q'], 'r1'), ['q'])
  assert.deepEqual(ix.directAccountsAt('person~pq', ['p', 'q'], 'r2'), ['p', 'q'])
  assertSame(g, { p: ['p'], q: ['q'] })
  assertSame(g, { pq: ['p', 'q'] })
})

test('수준 모르는 권한, 불확실 간선, 근거 모름 항목은 확정 표에 없고 모름으로 남는다. 닿는 전부에는 있다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person', ...S }, G: { kind: 'group', ...S }, r1: res(), r2: res(), r3: res(), r4: res() },
    edges: [
      { kind: '소속', from: 'p', to: 'G' },
      { kind: '권한', from: 'G', to: 'r1', level: 'write' }, { kind: '권한', from: 'G', to: 'r2' }, // 수준 모름
      { kind: '권한', from: 'p', to: 'r3', level: 'read', grantUnsure: ['channel_public_unknown'] }, // 불확실
      { kind: '권한', from: 'p', to: 'r4', level: 'read', id: 'e-cap' }, // 상한 모름(훅이 사유를 단다)
    ],
    direct: { grantAt: (e, x, lv) => (e.id === 'e-cap' ? (lv === 'read' ? { reasons: ['cap_unknown'] } : undefined) : null), tenantAccount: () => false, roleExcluded: () => false },
  }
  const ix = new Index(g)
  const d = ix.direct('person~p', ['p'])
  assert.deepEqual(entries(d.sure), [['r1', [1, 2]]])
  assert.equal(d.unknownAt('r2'), true)
  assert.equal(d.unknownAt('r3'), true)
  assert.equal(d.unknownAt('r4'), true)
  assert.equal(d.unknownAt('r1'), false)
  // 수준 모르는 권한은 읽기로 센다
  assert.deepEqual(entries(ix.directReach('person~p', ['p'])), [['r3', [1, 0]], ['r4', [1, 0]], ['r1', [1, 2]], ['r2', [1, 0]]])
  assertSame(g, { p: ['p'] })
})

test('테넌트 권한: 종류 문턱으로 내려가고, 수준 모르는 테넌트 역할은 소속 계정을 읽는다고 보지 않는다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person', ...S }, u: { kind: 'person', ...S }, T: { kind: 'tenant', ...S }, doc: res('content'), cfg: res('control'), repo: res() },
    edges: [
      { kind: '소속', from: 'p', to: 'T' }, { kind: '소속', from: 'u', to: 'T' },
      { kind: '범위', from: 'doc', to: 'T' }, { kind: '범위', from: 'cfg', to: 'T' },
      { kind: '권한', from: 'p', to: 'T', level: 'admin', reach: { content: 0, config: Infinity, account: 0 } },
      { kind: '권한', from: 'u', to: 'T', known: false, level: undefined },
    ],
    direct: { grantAt: () => null, tenantAccount: k => g.nodes[k]?.kind === 'person', roleExcluded: () => false },
  }
  g.nodes.cfg.dclass = 'config'
  g.nodes.doc.dclass = 'content'
  assertSame(g, { p: ['p'], u: ['u'] })
  const ix = new Index(g)
  // 문턱: 설정은 내려가고 내용은 안 내려간다
  assert.ok(ix.direct('person~p', ['p']).sure.has('cfg'))
  assert.ok(!ix.direct('person~p', ['p']).sure.has('doc'))
  // 수준 모르는 테넌트 역할: 테넌트와 내용은 읽기, 그 테넌트 소속 계정은 읽는다고 보지 않는다
  const all = ix.directReach('person~u', ['u'])
  assert.deepEqual(all.get('T')?.slice(), [1, 0])
  assert.ok(!all.has('p'))
})

test('누구나 공유는 사람의 직접 권한 표에 넣지 않는다. 누구나 노드는 따로 센다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person', org: 'in', ...S }, '@everyone': { kind: 'person', org: 'out', multi: 2, ...S }, doc: res(), priv: res() },
    edges: [{ kind: '권한', from: '@everyone', to: 'doc', level: 'read' }, { kind: '권한', from: 'p', to: 'priv', level: 'write' }, { kind: '권한', from: '@everyone', to: 'priv', level: 'read' }],
  }
  const ix = new Index(g)
  assert.deepEqual(entries(ix.direct('person~p', ['p']).sure), [['priv', [1, 2]]])
  assert.deepEqual(entries(ix.direct('person~@everyone', ['@everyone']).sure), [['doc', [1, 0]], ['priv', [1, 0]]])
  const r = judge(g)
  assert.deepEqual([...(r.holders('priv') ?? [])].map(([k, v]) => [k, [...v]]), [['p', [1, 2]]])
  assertSame(g, { p: ['p'], '@everyone': ['@everyone'] })
})

test('확정 표 보관소: 한도를 넘겨 버려도 다시 펴면 같은 표이고, 표를 쌓아 두지 않는다', () => {
  const nodes: JudgeGraph['nodes'] = { G: { kind: 'group', ...S } }
  const edges: JudgeGraph['edges'] = []
  for (let i = 0; i < 20; i++) {
    nodes[`p${i}`] = { kind: 'person', ...S }
    nodes[`r${i}`] = res()
    edges.push({ kind: '소속', from: `p${i}`, to: 'G' }, { kind: '권한', from: `p${i}`, to: `r${i}`, level: 'read' }, { kind: '권한', from: 'G', to: `r${i}`, level: 'write' })
  }
  const g: JudgeGraph = { nodes, edges }
  const ix = new Index(g)
  const cache = new MatCache(5)
  const ds = Array.from({ length: 20 }, (_, i) => ix.direct(`person~p${i}`, [`p${i}`]))
  const first = ds.map(d => entries(cache.get(d)))
  assert.ok(ds.slice(0, 10).every(d => cache.peek(d) === undefined), '오래된 것은 버려진다')
  assert.deepEqual(ds.map(d => entries(cache.get(d))), first)
  assert.equal(first[3].length, 20)
  // 보관소에 없는 사람도 대상 하나는 바로 읽는다
  const cold = ix.direct('person~p3', ['p3'])
  assert.deepEqual(cold.sure.get('r7')?.slice(), [1, 2])
  assert.deepEqual(cold.sure.get('zzz'), undefined)
  assert.throws(() => (cold.sure as Map<string, Acc>).set('x', Z))
})

/** 시험용 작은 무작위 그래프(소속, 중첩 그룹, 역할 제외, 수준 모름, 불확실, 테넌트 문턱, 누구나) */
function randomGraph(seed: number, multiSaas = false): { g: JudgeGraph; people: Record<string, string[]> } {
  let a = seed
  const r = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]
  const P = ['p0', 'p1', 'p2', 'p3', 'p4'], G = ['g0', 'g1', 'g2', 'g3'], T = ['t0'], R = Array.from({ length: 8 }, (_, i) => `r${i}`)
  const nodes: JudgeGraph['nodes'] = {}
  for (const p of P) nodes[p] = { kind: 'person', ...S }
  // 그룹과 테넌트 일부는 다른 SaaS(역할 제외 줄로 다른 SaaS 보유 주체에 닿는 경우를 만든다)
  for (const x of G) nodes[x] = { kind: 'group', provider: multiSaas && r() < 0.5 ? 'o' : 's' }
  for (const x of T) nodes[x] = { kind: 'tenant', provider: multiSaas && r() < 0.3 ? 'o' : 's' }
  for (const x of R) nodes[x] = res()
  nodes['@everyone'] = { kind: 'person', org: 'out', multi: 2, ...S }
  const edges: JudgeGraph['edges'] = []
  for (const p of P) for (let k = 0; k < 1 + Math.floor(r() * 3); k++) edges.push({ kind: '소속', from: p, to: pick([...G, ...T]) })
  for (const x of G) if (r() < 0.7) edges.push({ kind: '소속', from: x, to: pick([...G, ...T]) })
  for (const x of R) edges.push({ kind: '범위', from: x, to: r() < 0.5 ? pick(T) : pick(R) })
  const lv = ['read', 'write', 'admin', 'post', undefined] as const
  for (let i = 0; i < 20; i++) {
    const to = r() < 0.15 ? pick(T) : pick(R)
    edges.push({
      kind: '권한', from: pick([...P, ...G, ...T, '@everyone']), to, level: pick([...lv]), ...(r() < 0.3 ? { roleKey: pick(['x', 'y']) } : {}), ...(r() < 0.1 ? { grantUnsure: ['u'] } : {}),
      ...(nodes[to].kind === 'tenant' && r() < 0.6 ? { reach: { content: pick([0, 1, 3, 5]), config: pick([0, 3, 5]), account: pick([0, 5]) } } : {}),
    })
  }
  edges.forEach((e, i) => { e.id = `e${i}` })
  const h = (s: string) => { let x = 2166136261 ^ seed; for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0 }
  const g: JudgeGraph = {
    nodes, edges,
    direct: {
      grantAt: (e, x, level) => { const k = h(`${e.id}|${x}|${level}`) % 8; return k === 0 ? null : k === 1 ? undefined : k === 2 ? { reasons: ['cap'] } : { reasons: [] } },
      tenantAccount: k => nodes[k]?.kind === 'person',
      roleExcluded: (role, m) => !!role && h(`${role}|${m}`) % 3 === 0,
    },
  }
  return { g, people: { p0: ['p0'], p1: ['p1', 'p2'], p3: ['p3'], p4: ['p4', 'p0'], '@everyone': ['@everyone'] } }
}

test('무작위 그래프 300개: 옛 계산과 값, 순서, 모름, 계정이 모두 같다', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { g, people } = randomGraph(seed)
    assertSame(g, people, `seed ${seed}`)
    // 그룹과 테넌트가 다른 SaaS 에 있는 판(foreignOnly 의 역할 제외 변형까지)
    const m = randomGraph(seed, true)
    assertSame(m.g, m.people, `다중 SaaS seed ${seed}`)
  }
})

test('대상별 직접 수준 역색인(HolderIndex)은 사람 표의 대상 값과 같고, judge 의 holders 는 사람 순서다', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const { g } = randomGraph(seed)
    const r = judge(g)
    const ix = new Index(g)
    const persons = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'person').sort()
    for (const t of Object.keys(g.nodes)) {
      const want = persons.flatMap(p => { const l = ix.direct(`person~${p}`, [p]).sure.get(t); return l && (l[0] >= 1 || l[1] >= 2) ? [p] : [] })
      const got = [...(r.holders(t)?.keys() ?? [])].filter(p => g.nodes[p]?.kind === 'person')
      // 사람 키는 정렬 순서와 P 순서가 같다. 조직 밖 누구나 노드의 직접 공유는 승인 범위로 깎여 빠진다
      assert.deepEqual(got.filter(p => p !== '@everyone'), want.filter(p => p !== '@everyone'), `seed ${seed} ${t}`)
    }
  }
})

test('수준 쌍은 같은 값이면 얼린 한 배열을 같이 쓴다. mx, mn, accOf 도 같다', () => {
  assert.equal(acc(1, 2), acc(1, 2))
  assert.equal(Z, acc(0, 0))
  assert.equal(accOf(READ), acc(1, 0))
  assert.equal(mx(acc(1, 0), acc(0, 3)), acc(1, 3))
  assert.equal(mn(acc(1, 3), acc(0, 2)), acc(0, 2))
  assert.equal(mx(acc(1, 3), acc(0, 2)), acc(1, 3))
  assert.ok(Object.isFrozen(acc(1, 2)))
  assert.deepEqual(acc(5, 9).slice(), [5, 9])
  assert.ok(Object.isFrozen(acc(5, 9)), '범위 밖 쌍도 얼린다')
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) for (let d = 0; d < 4; d++) {
    assert.deepEqual(mx(acc(a, b), acc(c, d)).slice(), [Math.max(a, c), Math.max(b, d)])
    assert.deepEqual(mn(acc(a, b), acc(c, d)).slice(), [Math.min(a, c), Math.min(b, d)])
  }
})

test('처음 볼 live 대상(liveIn), 항목 수 미만이면 대상(keysBelow), 대상 하나 값(levelOf)은 표를 펴서 센 것과 같다', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { g, people } = randomGraph(seed, seed % 2 === 0)
    const nodes = Object.keys(g.nodes)
    let a = seed * 7919
    const r = () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296 }
    for (const [p, accounts] of Object.entries(people)) {
      const key = `person~${p}`
      const ref = new Index(g).direct(key, accounts).build()
      for (let k = 0; k < 4; k++) {
        // live 는 노드의 일부(순서는 무작위). 표보다 작을 때, 클 때 모두 나온다
        const live = new Set(nodes.filter(() => r() < (k === 0 ? 0.1 : k === 1 ? 0.4 : k === 2 ? 0.8 : 1)).sort(() => r() - 0.5))
        const want = ref.size < live.size ? [...ref.keys()].filter(x => live.has(x)) : [...live].filter(x => ref.has(x))
        // 표를 편 뒤, 안 편 새 색인에서 물은 것 둘 다
        const d = new Index(g).direct(key, accounts)
        assert.deepEqual(liveIn(d.sure, live), want, `seed ${seed} ${p} live ${k} 표 전`)
        assert.deepEqual(liveIn(ref, live), want, `seed ${seed} ${p} live ${k} Map`)
        d.table()
        assert.deepEqual(liveIn(d.sure, live), want, `seed ${seed} ${p} live ${k} 표 뒤`)
      }
      for (let n = 0; n <= ref.size + 2; n++) {
        const cold = new Index(g).direct(key, accounts)
        assert.deepEqual(cold.keysBelow(n), ref.size < n ? [...ref.keys()] : undefined, `seed ${seed} ${p} keysBelow ${n}`)
      }
      // 대상 하나씩 여러 번 물어 표를 펴게 돼도(비용 기준) 같은 값. 표를 안 펴는 읽기도 같다
      const cold = new Index(g).direct(key, accounts)
      for (let round = 0; round < 3; round++) for (const t of nodes) {
        assert.deepEqual(cold.sure.get(t)?.slice(), ref.get(t)?.slice(), `seed ${seed} ${p} levelAt ${t}`)
        assert.deepEqual(levelOf(new Index(g).direct(key, accounts).sure, t).slice(), get(ref, t).slice(), `seed ${seed} ${p} levelOf ${t}`)
      }
    }
  }
})
