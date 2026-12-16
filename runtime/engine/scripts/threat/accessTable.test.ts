// 게시 접근 표 시험(src/detection/threat/accessTable.ts: v1 사람 × 대상 표 만들기, 이제 v2 의 기준 구현과 시험이 쓴다. aegi-adapter-engine#462).
// 표는 판정 값을 옮길 뿐이다. 사례 그래프 전부에서 파생 접근이 derivedAt 과, 확정 직접 권한이 holders 와 같아야 한다.
// 조직 밖 사람의 holders 는 직접 공유 가운데 기준선(승인 목록 밖은 없음, 안은 읽기) 안의 수준만이다(2026-11-18 결정)
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge, type JudgeEdge, type JudgeGraph, type JudgeNode } from '../../src/detection/threat/judge.ts'
import { accessTable } from '../../src/detection/threat/accessTable.ts'
import { GAP_TYPES, gainedOf } from '../../src/detection/threat/threatGap.ts'
import type { AccessTable, AccessTableRow } from '../../src/detection/threat/contract.ts'
import type { AccessV2Rows } from '../../src/detection/threat/accessV2.ts'
import { snapshotRows } from '../loader/snapshot.ts'
import type { ComputedSnapshot } from '../loader/engine.ts'

interface CaseGraph { nodes: Array<{ id: string } & Record<string, unknown>>; edges: Record<string, unknown>[] }
const here = path.dirname(fileURLToPath(import.meta.url))
const { cases } = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8')) as { cases: Array<{ id: string; graph: CaseGraph }> }

const judgeGraph = (graph: CaseGraph): JudgeGraph => {
  const g: JudgeGraph = { nodes: {}, edges: graph.edges as unknown as JudgeEdge[] }
  for (const { id, ...rest } of graph.nodes) g.nodes[id] = rest as unknown as JudgeNode
  return g
}
const cell = (t: AccessTable, target: string, person: string): AccessTableRow | undefined => t.targets[target]?.find(x => x.person === person)
const others = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v as string])
/** judge 와 같은 같은 사람 대표: same 연결로 묶고 가장 작은 키 */
function repsOf(g: JudgeGraph): (k: string) => string {
  const persons = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'person').sort()
  const up = new Map(persons.map(k => [k, k]))
  const root = (x: string): string => { let r = x; while (up.get(r) !== r) r = up.get(r)!; return r }
  for (const k of persons) for (const q of others(g.nodes[k].same)) {
    if (!up.has(q)) continue
    const a = root(k), b = root(q)
    if (a !== b) up.set(a < b ? b : a, a < b ? a : b)
  }
  return root
}

/** 사례 노드의 조직 밖 여부와 기준선(judge boundary, allowedOf 와 같음). 사례 사람은 계정 하나 */
const outsideOf = (n: JudgeNode) => n.org === 'out' || n.org === 'unknown' || !!n.guest
const allowedOf = (n: JudgeNode): [number, number] => (n.approved !== undefined ? [1, 0] : [0, 0])
const lower = (a: [number, number], b: [number, number]): [number, number] => [Math.min(a[0], b[0]), Math.min(a[1], b[1])]

test('사례 그래프 전부: 표의 파생 접근은 derivedAt, 확정 직접 권한은 holders 와 같다', () => {
  let checked = 0
  for (const c of cases) {
    const g = judgeGraph(c.graph)
    const r = judge(g)
    const table = accessTable(r.access())
    const rep = repsOf(g)
    const persons = Object.keys(g.nodes).filter(k => g.nodes[k].kind === 'person')
    for (const t of Object.keys(g.nodes)) {
      for (const p of persons) for (const [cap, d, lim] of [['read', 0, 1], ['write', 1, 2], ['admin', 1, 3]] as const) {
        const a = r.derivedAt(p, cap, t)
        const row = cell(table, t, rep(p))
        assert.equal(!!row?.derived && row.derived[d] >= lim, !!a, `${c.id} ${p} ${t} ${cap} 파생 접근`)
        if (a) assert.equal(!!row?.derivedSure && row.derivedSure[d] >= lim, a.sure, `${c.id} ${p} ${t} ${cap} 확정`)
        checked++
      }
      for (const [p, l] of r.holders(t) ?? []) {
        const ds = cell(table, t, p)?.directSure ?? [0, 0]
        const held = [l[0], l[1]]
        const same = ds[0] === held[0] && ds[1] === held[1]
        assert.ok(same || (outsideOf(g.nodes[p]) && JSON.stringify(lower(ds, allowedOf(g.nodes[p]))) === JSON.stringify(held)), `${c.id} ${p} ${t} 직접 권한 ${JSON.stringify(ds)} ${JSON.stringify(held)}`)
      }
    }
  }
  assert.ok(checked > 1000, `대조 ${checked}건`)
})

test('사례 그래프 전부: 위협 행의 새 권한(Access Gap)은 표의 gained 에 있고, 확정 위협이면 표에도 확정 수준이 있다', () => {
  let checked = 0
  for (const c of cases) {
    const r = judge(judgeGraph(c.graph))
    const table = accessTable(r.access())
    for (const t of r.threats) {
      if (!t.access || t.person === '@everyone' || !t.types.some(x => GAP_TYPES.has(x))) continue
      const want = gainedOf(t.access.base, t.access.derived)
      if (!want.length) continue
      const got = cell(table, t.target, t.person)?.gained ?? {}
      for (const l of want) assert.ok(got[l], `${c.id} ${t.person} ${t.target} ${l} 새 권한`)
      if (t.certainty === '확정') assert.ok(want.some(l => got[l]?.certainty === '확정'), `${c.id} ${t.person} ${t.target} 확정`)
      checked++
    }
  }
  assert.ok(checked > 50, `대조 ${checked}건`)
})

test('직접 권한은 모름 근거도 싣고, 파생 접근은 연동 지점을 단다', () => {
  const g: JudgeGraph = {
    nodes: {
      alice: { kind: 'person', org: 'in' }, bob: { kind: 'person', org: 'in' },
      bot: { kind: 'auto', org: 'in' }, bot_id: { kind: 'identity', org: 'in' },
      doc: { kind: 'res', org: 'in', cls: 'content' }, wiki: { kind: 'res', org: 'in', cls: 'content' },
    } as unknown as JudgeGraph['nodes'],
    edges: [
      { kind: '권한', from: 'alice', to: 'doc', level: 'read' },
      { kind: '권한', from: 'bob', to: 'doc' },
      { kind: '권한', from: 'alice', to: 'bot', level: 'write' },
      { kind: '실행 신원', from: 'bot', to: 'bot_id' },
      { kind: '권한', from: 'bot_id', to: 'wiki', level: 'write' },
    ] as unknown as JudgeEdge[],
  }
  const table = accessTable(judge(g).access())
  assert.deepEqual(cell(table, 'doc', 'alice'), { person: 'alice', direct: [1, 0], directSure: [1, 0] })
  // 수준 모르는 권한은 읽기로 싣고 확정 칸은 비운다
  assert.deepEqual(cell(table, 'doc', 'bob'), { person: 'bob', direct: [1, 0] })
  const wiki = cell(table, 'wiki', 'alice')
  assert.deepEqual(wiki?.derived, [1, 2])
  assert.equal(wiki?.points?.w, 'bot')
  assert.equal(wiki?.direct, undefined)
  // 직접 권한 없이 확정 경로로 얻은 읽기, 쓰기는 확정 새 권한. 관리는 얻지 않았다
  assert.deepEqual(wiki?.gained, { 읽기: { certainty: '확정' }, 쓰기: { certainty: '확정' } })
  // 수준 모르는 직접 권한만 있는 bob 은 새 권한이 없다(파생 접근 없음)
  assert.equal(cell(table, 'doc', 'bob')?.gained, undefined)
  // 대상과 사람은 키 순
  assert.deepEqual(Object.keys(table.targets), [...Object.keys(table.targets)].sort())
})

test('계정이 둘 이상인 사람은 accounts 에 같은 사람 묶음을 싣는다', () => {
  const g: JudgeGraph = {
    nodes: {
      'slack:a': { kind: 'person', org: 'in', same: 'gh:a' }, 'gh:a': { kind: 'person', org: 'in' },
      'slack:b': { kind: 'person', org: 'in' }, doc: { kind: 'res', org: 'in', cls: 'content' },
    } as unknown as JudgeGraph['nodes'],
    edges: [
      { kind: '권한', from: 'slack:a', to: 'doc', level: 'read' },
      { kind: '권한', from: 'slack:b', to: 'doc', level: 'read' },
    ] as unknown as JudgeEdge[],
  }
  const r = judge(g)
  const table = accessTable(r.access(), r.accountsOf)
  // 대표는 가장 작은 키, 계정은 키 순. 계정 하나뿐인 사람은 싣지 않는다
  assert.deepEqual(table.accounts, { 'gh:a': ['gh:a', 'slack:a'] })
  assert.ok(cell(table, 'doc', 'gh:a'))
  // accountsOf 를 주지 않으면 칸이 없다(옛 호출)
  assert.equal(accessTable(r.access()).accounts, undefined)
  // 시험이 쓰는 대표 셈(repsOf)과 같다
  const rep = repsOf(g)
  for (const [p, acc] of Object.entries(table.accounts ?? {})) for (const k of acc) assert.equal(rep(k), p, k)
})

test('게시: 접근 표 v2 는 snap_access_* 표와 문서 access_v2(계정 묶음), derived.access_v2(로컬 개발)로 싣는다', async () => {
  const rows: AccessV2Rows = {
    holders: () => [{ holder: 'grp', target: 'doc', direct: [1, 0], directSure: [1, 0] }],
    members: () => [{ person: 'alice', ord: 0, account: 'alice', holder: 'grp' }],
    exceptions: () => [{ person: 'alice', target: 'doc', row: { derived: [1, 0] } }],
    accounts: () => ({ alice: ['alice', 'alice2'] }),
  }
  const base = {
    threatsV2: [], blast: [], aggregates: [], accessV2: rows, datasetSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64),
    files: { objects: [], relations: [], links: [], observations: [], evidence_links: [], manifest: { created_at: '2026-11-18T00:00:00Z' } },
  } as unknown as ComputedSnapshot
  const docs = snapshotRows(base).snap_documents.rows
  // 줄은 문서가 아니라 표에 싣고, 문서에는 계정 묶음만 싣는다
  assert.deepEqual(JSON.parse(String(docs.find(r => r[0] === 'access_v2')![2])), { version: 2, accounts: { alice: ['alice', 'alice2'] } })
  assert.ok(!docs.some(r => String(r[0]).startsWith('access_table')), 'v1 접근 표 문서는 없다')
  assert.equal(new Set(docs.map(r => r[1])).size, docs.length, '문서 ord 는 겹치지 않는다')
  const { accessV2TableRows } = await import('../loader/snapshot.ts')
  assert.deepEqual([...accessV2TableRows(base, 'snap_access_holders')], [['grp', 'doc', 1, 0, 1, 0]])
  assert.deepEqual([...accessV2TableRows(base, 'snap_access_members')], [['alice', 0, 'alice', 'grp']])
  // 예외 줄의 detail 은 압축 BLOB 으로 싣는다(#209). 풀면 판정 값과 같다
  const exceptions = [...accessV2TableRows(base, 'snap_access_exceptions')]
  assert.deepEqual(exceptions.map(r => r.slice(0, 2)), [['alice', 'doc']])
  assert.ok(exceptions[0][2] instanceof Uint8Array, 'detail 은 압축 BLOB')
  const { unpackJson } = await import('../loader/jsonBlob.ts')
  assert.deepEqual(unpackJson(exceptions[0][2] as Uint8Array), { derived: [1, 0] })
  const { derivedOf } = await import('../loader/derivedFile.ts')
  assert.deepEqual(derivedOf(base).access_v2, {
    version: 2, holders: { grp: { doc: [[1, 0], [1, 0]] } }, members: { alice: [['alice', 'grp']] }, exceptions: { alice: { doc: { derived: [1, 0] } } }, accounts: { alice: ['alice', 'alice2'] },
  })
})
