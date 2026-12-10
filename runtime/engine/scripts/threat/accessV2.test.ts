// 게시 접근 표 v2 시험(src/detection/threat/accessV2.ts, #164 2단계).
// v1 접근 표(accessTable.ts)를 기준으로, v2(보유 주체 줄 + 소속 줄 + 예외 줄)를 풀어 모든 사람과 모든 대상의 줄이 순서까지 같은지 본다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge.ts'
import { accessV2File, memorySource } from '../../src/detection/threat/accessV2.ts'
import { S, cases, compareAccess, judgeGraph, randomGraph, res } from './accessV2Compare.ts'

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
