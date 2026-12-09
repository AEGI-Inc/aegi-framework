// 누구나 공유 읽기를 덮어 보는 기준선 표(judge.ts OverlayMap)와 접근 표 순서 시험(aegi-framework#164).
// 표를 복사하지 않아도 판정과 접근 표 줄은 복사했을 때와 같아야 한다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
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
