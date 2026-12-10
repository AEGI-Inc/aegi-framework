// 게시 접근 표 v2 시험(src/detection/threat/accessV2.ts, #164 2단계).
// v1 접근 표(accessTable.ts)를 기준으로, v2(보유 주체 줄 + 소속 줄 + 예외 줄)를 풀어 모든 사람과 모든 대상의 줄이 순서까지 같은지 본다
import test from 'node:test'
import assert from 'node:assert/strict'
import v8 from 'node:v8'
import vm from 'node:vm'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge.ts'
import { accessV2File, memorySource } from '../../src/detection/threat/accessV2.ts'
import { S, cases, compareAccess, judgeGraph, largeGraph, randomGraph, res } from './accessV2Compare.ts'

test('v2 풀이: 사례 그래프 전부에서 모든 사람 줄과 모든 대상 줄이 v1 표와 순서까지 같다', async () => {
  let persons = 0, targets = 0, rows = 0
  for (const c of cases) {
    const r = judge(judgeGraph(c.graph))
    const n = await compareAccess(r, memorySource(accessV2File(r.accessV2())), c.id)
    persons += n.persons; targets += n.targets; rows += n.rows
  }
  console.log(`사례 ${cases.length}개: 사람 ${persons}, 대상 ${targets}, 줄 ${rows} 비교`)
  assert.ok(rows > 0)
})

test('v2 풀이: 무작위 그래프 300개에서 모든 사람 줄과 모든 대상 줄이 v1 표와 같다', async () => {
  let persons = 0, targets = 0, rows = 0, exceptions = 0
  for (let seed = 1; seed <= 300; seed++) {
    const r = judge(randomGraph(seed))
    const file = accessV2File(r.accessV2())
    exceptions += Object.values(file.exceptions).reduce((n, m) => n + Object.keys(m).length, 0)
    const n = await compareAccess(r, memorySource(file), `seed ${seed}`)
    persons += n.persons; targets += n.targets; rows += n.rows
  }
  console.log(`무작위 300개: 사람 ${persons}, 대상 ${targets}, 줄 ${rows} 비교 (예외 줄 ${exceptions})`)
  assert.ok(rows > 1000)
})

test('v2 풀이: 사람 150명, 테넌트 3개, 거의 모두가 드는 그룹이 있는 그래프에서도 v1 표와 같다. 판정할 사람만 고른 판정도 같다', async () => {
  let rows = 0, exceptions = 0, widest = 0
  for (let seed = 1; seed <= 8; seed++) {
    const g = largeGraph(seed)
    const persons = new Set(Object.keys(g.nodes).filter((k, i) => g.nodes[k].kind === 'person' && i % 3 === 0))
    const full = judge(g)
    for (const [label, r] of [['전체', full], ['persons', judge(g, { persons })], ['persons, callers, threatsOnly', judge(g, { persons, callers: full.callers, threatsOnly: true })]] as const) {
      const file = accessV2File(r.accessV2())
      const n = await compareAccess(r, memorySource(file), `큰 그래프 ${seed} ${label}`)
      rows += n.rows
      if (label !== '전체') continue
      exceptions += Object.values(file.exceptions).reduce((sum, m) => sum + Object.keys(m).length, 0)
      const per = new Map<string, number>()
      for (const x of r.access()) per.set(x.target, (per.get(x.target) ?? 0) + 1)
      widest = Math.max(widest, ...per.values())
    }
  }
  console.log(`큰 그래프 8개: 줄 ${rows} 비교 (예외 줄 ${exceptions}, 한 대상에 닿는 사람 최대 ${widest})`)
  assert.ok(exceptions > 500, `예외 줄이 적다: ${exceptions}`)
  assert.ok(widest > 100, `허브 대상이 작다: ${widest}`)
})

test('v2 줄은 보유 주체로 묶여 사람 줄보다 적다: 같은 그룹 구성원은 보유 주체 줄을 같이 쓴다', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person', ...S }, b: { kind: 'person', ...S }, grp: { kind: 'group', ...S }, doc: res() },
    edges: [{ kind: '소속', from: 'a', to: 'grp' }, { kind: '소속', from: 'b', to: 'grp' }, { kind: '권한', from: 'grp', to: 'doc', level: 'write', id: 'e0' }],
  }
  const rows = judge(g).accessV2()
  assert.deepEqual([...rows.holders()].map(h => [h.holder, h.target, h.direct, h.directSure]), [['grp', 'doc', [1, 2], [1, 2]]])
  assert.deepEqual([...rows.members()].map(m => [m.person, m.ord, m.account, m.holder]), [['a', 0, 'a', 'grp'], ['b', 0, 'b', 'grp']])
  assert.equal([...rows.exceptions()].length, 0)
})

test('v2 줄은 판정 상태를 붙잡지 않는다: accessV2() 반환값만 남기면 판정 입력 그래프와 판정 결과가 회수된다', async () => {
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc') as () => void
  const build = (seed: number) => {
    const graph = randomGraph(seed)
    const judged = judge(graph)
    const rows = judged.accessV2()
    const snap = (r: typeof rows) => ({ holders: [...r.holders()], members: [...r.members()], exceptions: [...r.exceptions()], accounts: r.accounts() })
    // 판정 상태(파생 표, 기억 표)가 붙잡는 것: 입력 그래프의 노드 표, 판정 결과 객체. 여기서는 WeakRef 와 rows 만 내보낸다
    return { refs: [new WeakRef(graph.nodes), new WeakRef(graph.edges), new WeakRef(judged)], rows, expected: snap(rows), snap }
  }
  let kept = 0
  for (let seed = 1; seed <= 5; seed++) {
    const b = build(seed)
    // 회수는 한 번에 안 끝날 수 있어 몇 차례 되풀이한다
    for (let i = 0; i < 20 && b.refs.some(r => r.deref() !== undefined); i++) {
      await new Promise(r => setImmediate(r))
      await new Promise(r => setImmediate(r))
      gc()
    }
    assert.deepEqual(b.refs.map(r => r.deref() === undefined), [true, true, true], `seed ${seed}: accessV2() 반환값이 판정 상태를 붙잡고 있다`)
    assert.deepEqual(b.snap(b.rows), b.expected, `seed ${seed}`)
    kept += b.expected.holders.length + b.expected.members.length + b.expected.exceptions.length
  }
  assert.ok(kept > 0)
})
