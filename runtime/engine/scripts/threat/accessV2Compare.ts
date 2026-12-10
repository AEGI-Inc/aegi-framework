// 접근 표 v2 시험 도구(accessV2.test.ts, test/accessV2Sql.test.ts 가 같이 쓴다): 사례 그래프, 무작위 그래프, v1 표와 견주기
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge, type JudgeEdge, type JudgeGraph, type JudgeNode, type JudgeResult } from '../../src/detection/threat/judge.ts'
import { accessTable } from '../../src/detection/threat/accessTable.ts'
import { accessV2File, memorySource, personAccess, targetAccess, type AccessSource } from '../../src/detection/threat/accessV2.ts'

interface CaseGraph { nodes: Array<{ id: string } & Record<string, unknown>>; edges: Record<string, unknown>[] }
export const here = path.dirname(fileURLToPath(import.meta.url))
export const { cases } = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8')) as { cases: Array<{ id: string; graph: CaseGraph }> }
export const judgeGraph = (graph: CaseGraph): JudgeGraph => {
  const g: JudgeGraph = { nodes: {}, edges: graph.edges as unknown as JudgeEdge[] }
  for (const { id, ...rest } of graph.nodes) g.nodes[id] = rest as unknown as JudgeNode
  return g
}

/** v1 표와 v2 저장소를 견줘 비교한 사람 수와 대상 수를 센다. JSON 문자열까지 같아야 한다(칸 차례 포함) */
export async function compareAccess(r: JudgeResult, src: AccessSource, label: string): Promise<{ persons: number; targets: number; rows: number }> {
  const v1 = accessTable(r.access(), r.accountsOf)
  const byPerson = new Map<string, Array<{ target: string; row: unknown }>>()
  for (const target of Object.keys(v1.targets)) for (const row of v1.targets[target]) {
    const list = byPerson.get(row.person)
    if (list) list.push({ target, row })
    else byPerson.set(row.person, [{ target, row }])
  }
  // 확정 파생 접근은 파생 접근을 넘지 않는다. 예외 줄은 파생 접근이 있는 대상만 훑으므로 이것이 깨지면 확정만 있는 줄이 빠진다
  for (const x of r.access()) assert.ok(x.derivedSure[0] <= x.derived[0] && x.derivedSure[1] <= x.derived[1], `${label} ${x.person} ${x.target}: 확정 파생 ${x.derivedSure} > 파생 ${x.derived}`)
  let rows = 0
  for (const [person, want] of byPerson) {
    assert.equal(JSON.stringify(await personAccess(src, person)), JSON.stringify(want), `${label} 사람 ${person}`)
    rows += want.length
  }
  for (const [target, want] of Object.entries(v1.targets)) assert.equal(JSON.stringify(await targetAccess(src, target)), JSON.stringify(want), `${label} 대상 ${target}`)
  // v1 에 줄이 없는 사람과 대상은 v2 에도 없다
  for (const p of ['@nobody', 'p-none']) assert.deepEqual(await personAccess(src, p), [])
  assert.deepEqual(await targetAccess(src, '@nowhere'), [])
  const accounts = await src.accounts()
  for (const [p, list] of Object.entries(v1.accounts ?? {})) assert.deepEqual(accounts[p], list, `${label} 계정 ${p}`)
  for (const [p, list] of Object.entries(accounts)) assert.deepEqual(list, [...r.accountsOf(p)].sort(), `${label} v2 계정 ${p}`)
  return { persons: byPerson.size, targets: Object.keys(v1.targets).length, rows }
}

export const S = { provider: 's' }
export const res = (cls: 'content' | 'control' = 'content') => ({ kind: 'res' as const, cls, ...S })

/** 시드로 정하는 난수 (mulberry32) */
const random = (seed: number): (() => number) => {
  let a = seed
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** 시험용 작은 무작위 그래프(소속, 중첩 그룹, 역할 제외, 수준 모름, 불확실, 테넌트 문턱, 누구나, 같은 사람, 조직 밖 사람) */
export function randomGraph(seed: number): JudgeGraph {
  const r = random(seed)
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]
  const P = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'], G = ['g0', 'g1', 'g2', 'g3'], T = ['t0'], R = Array.from({ length: 8 }, (_, i) => `r${i}`)
  const nodes: JudgeGraph['nodes'] = {}
  for (const p of P) nodes[p] = { kind: 'person', ...S, ...(r() < 0.2 ? { org: 'out' as const } : {}), ...(r() < 0.1 ? { approved: 1 } : {}) } as JudgeNode
  if (r() < 0.8) nodes.p1.same = 'p2'
  if (r() < 0.5) nodes.p4.same = 'p0'
  for (const x of G) nodes[x] = { kind: 'group', ...S }
  for (const x of T) nodes[x] = { kind: 'tenant', ...S }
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
  return {
    nodes, edges,
    direct: {
      grantAt: (e, x, level) => { const k = h(`${e.id}|${x}|${level}`) % 8; return k === 0 ? null : k === 1 ? undefined : k === 2 ? { reasons: ['cap'] } : { reasons: [] } },
      tenantAccount: k => nodes[k]?.kind === 'person',
      roleExcluded: (role, m) => !!role && h(`${role}|${m}`) % 3 === 0,
    },
  }
}

/**
 * 큰 무작위 그래프: 사람 150, 그룹 25(겹침), 테넌트 3, 대상 60, 자동화 12. 거의 모두가 드는 그룹(hub)과 여러 그룹이 권한을 받는 대상(r0)이 있고,
 * 호출, 실행 신원, 데이터 흐름으로 파생 접근(예외 줄)이 많이 생긴다
 */
export function largeGraph(seed: number): JudgeGraph {
  const r = random(seed)
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]
  const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
  const P = names('p', 150), G = ['hub', ...names('g', 24)], T = names('t', 3), R = names('r', 60), A = names('a', 12), I = names('i', 6)
  const nodes: JudgeGraph['nodes'] = {}
  for (const p of P) nodes[p] = { kind: 'person', ...S, ...(r() < 0.1 ? { org: 'out' as const } : {}) } as JudgeNode
  for (let i = 0; i < P.length; i += 10) nodes[P[i]].same = P[i + 1]
  for (const x of G) nodes[x] = { kind: 'group', ...S }
  for (const x of T) nodes[x] = { kind: 'tenant', ...S }
  for (const x of R) nodes[x] = res(r() < 0.8 ? 'content' : 'control')
  for (const x of A) nodes[x] = { kind: 'auto', ...S } as JudgeNode
  for (const x of I) nodes[x] = { kind: 'identity', ...S } as JudgeNode
  const edges: JudgeGraph['edges'] = []
  const add = (e: JudgeEdge) => edges.push(e)
  for (const p of P) {
    if (r() < 0.9) add({ kind: '소속', from: p, to: 'hub' })
    add({ kind: '소속', from: p, to: pick(G) })
    add({ kind: '소속', from: p, to: pick(T) })
  }
  for (const g of G) if (r() < 0.4) add({ kind: '소속', from: g, to: pick(G) })
  for (const x of R) add({ kind: '범위', from: x, to: r() < 0.4 ? pick(T) : pick(R) })
  const level = () => pick(['read', 'write', 'admin'] as const)
  for (const g of G) if (r() < 0.7) add({ kind: '권한', from: g, to: 'r0', level: level() })
  for (let i = 0; i < 90; i++) add({ kind: '권한', from: r() < 0.6 ? pick(G) : pick(P), to: pick([...R, ...A]), level: level(), ...(r() < 0.1 ? { grantUnsure: ['u'] } : {}) })
  for (const a of A) {
    if (r() < 0.2) add({ kind: '실행 신원', from: a, to: a, mode: 'caller' })
    else add({ kind: '실행 신원', from: a, to: pick(I) })
    add({ kind: '호출', from: pick([...G, ...P]), to: a, ...(r() < 0.3 ? { uncertain: ['허용 호출자 모름'] } : {}) })
    if (r() < 0.5) add({ kind: '데이터 흐름', from: pick(R), to: a })
    if (r() < 0.5) add({ kind: '데이터 흐름', from: a, to: pick(R) })
  }
  for (const i of I) for (let k = 0; k < 4; k++) add({ kind: '권한', from: i, to: pick(R), level: level(), ...(r() < 0.2 ? { uncertain: ['수준 모름'] } : {}) })
  edges.forEach((e, i) => { e.id = `e${i}` })
  return { nodes, edges }
}
