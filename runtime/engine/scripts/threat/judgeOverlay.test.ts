// 누구나 공유 읽기를 덮어 보는 기준선 표(judge.ts OverlayMap)와 접근 표 순서 시험(aegi-framework#164).
// 표를 복사하지 않아도 판정과 접근 표 줄은 복사했을 때와 같아야 한다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, OverlayMap, type JudgeGraph } from '../../src/detection/threat/judge'
import { get, mx, type Acc, type AccMap } from '../../src/detection/threat/access'
import { accessTable } from '../../src/detection/threat/accessTable'

const graph = (): JudgeGraph => ({
  nodes: {
    '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' },
    own: { kind: 'res', cls: 'content' }, pub: { kind: 'res', cls: 'content' }, form: { kind: 'res', cls: 'content' }, priv: { kind: 'res', cls: 'content' },
  },
  edges: [
    { kind: '권한', from: '@everyone', to: 'pub', level: 'read' }, { kind: '권한', from: '@everyone', to: 'own', level: 'read' }, { kind: '권한', from: '@everyone', to: 'form', level: 'post' },
    { kind: '권한', from: 'p', to: 'own', level: 'write' },
    { kind: '권한', from: 'p', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' },
    { kind: '권한', from: 'id', to: 'pub', level: 'read' }, { kind: '권한', from: 'id', to: 'form', level: 'write' }, { kind: '권한', from: 'id', to: 'priv', level: 'read' },
  ],
})

test('누구나 공유 읽기만 덮어 본 기준선: 공개 문서 파생 읽기는 새 접근이 아니고, 게시 대상 편집과 비공개 읽기는 위협', () => {
  const r = judge(graph())
  const rows = r.threats.map(t => `${t.person}|${t.target}|${t.types.join('+')}|${t.certainty}`).sort()
  assert.ok(!rows.some(x => x.startsWith('p|pub|')))
  assert.ok(rows.includes('p|form|비인가 접근|확정'))
  assert.ok(rows.includes('p|priv|비인가 접근|확정'))
})

test('접근 표 줄은 사람 순서, 사람 안에서 직접 권한 대상 다음 파생 대상 순서로 나오고 여러 번 돌려도 같다', () => {
  const r = judge(graph())
  const first = [...r.access()].map(a => `${a.person}|${a.target}|${a.direct}|${a.directSure}|${a.derived}|${a.derivedSure}`)
  const second = [...r.access()].map(a => `${a.person}|${a.target}|${a.direct}|${a.directSure}|${a.derived}|${a.derivedSure}`)
  assert.deepEqual(first, second)
  // 직접 권한 대상(own)과 누구나 공유 읽기만 있는 대상(pub)의 줄이 복사 없이도 같은 순서로 나온다
  assert.deepEqual(first.filter(x => x.startsWith('p|')).map(x => x.split('|')[1]), ['a', 'own', 'form', 'priv', 'pub'])
  assert.ok(Object.keys(accessTable(r.access()).targets).length > 0)
})

test('OverlayMap 은 표를 복사해 누구나 공유 읽기를 합친 것과 순서, 값, 크기가 같다', () => {
  // own 에 공유 키가 앞뒤로 섞이고, 쓰기만 있는 값(읽기 0)과 공유보다 읽기가 높은 값을 둔다
  const own: AccMap = new Map<string, Acc>([['a', [0, 2]], ['s1', [0, 2]], ['b', [1, 0]], ['s2', [1, 3]], ['c', [0, 3]]])
  const shared = new Map<string, number>([['s3', 1], ['s2', 1], ['s4', 1], ['s1', 1]])
  // 옛 판정(#166 전)이 하던 복사
  const copy = new Map(own)
  for (const [t, r] of shared) copy.set(t, mx(get(copy, t), [r, 0]))
  const view = new OverlayMap(own, shared)
  assert.deepEqual([...view], [...copy])
  assert.deepEqual([...view.keys()], [...copy.keys()])
  assert.deepEqual([...view.values()], [...copy.values()])
  const each: Array<[string, Acc]> = []
  view.forEach((v, k) => each.push([k, v]))
  assert.deepEqual(each, [...copy])
  assert.equal(view.size, copy.size)
  for (const k of ['a', 's1', 'b', 's2', 'c', 's3', 's4', 'none']) {
    assert.deepEqual(view.get(k), copy.get(k), k)
    assert.equal(view.has(k), copy.has(k), k)
  }
  // 원본 표는 그대로다
  assert.deepEqual([...own.keys()], ['a', 's1', 'b', 's2', 'c'])
  // 읽기 전용: 쓰면 조용히 무시하지 않고 오류를 낸다
  assert.throws(() => (view as Map<string, Acc>).set('x', [1, 0]))
  assert.throws(() => view.delete('a'))
  assert.throws(() => view.clear())
})
