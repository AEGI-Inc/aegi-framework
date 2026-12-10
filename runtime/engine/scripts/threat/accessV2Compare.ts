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

/** 시험용 작은 무작위 그래프(소속, 중첩 그룹, 역할 제외, 수준 모름, 불확실, 테넌트 문턱, 누구나, 같은 사람, 조직 밖 사람) */
export function randomGraph(seed: number): JudgeGraph {
  let a = seed
  const r = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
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

