// 읽은 값 나눠 쓰기(shareValues.ts) 시험
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createValueSharer } from './shareValues.ts'

const item = (id: string, type = 'File') => ({ fixture_key: id, canonical: { object_type: type, source: { api: 'files.list', observations: [{ call: 'A' }] }, properties: { name: id } } })

test('내용은 그대로 두고, 둘째 층 아래의 같은 객체만 한 벌로 나눠 쓴다', () => {
  const share = createValueSharer()
  const a = share(item('a')), b = share(item('b'))
  assert.equal(JSON.stringify(a), JSON.stringify(item('a')))
  assert.equal(JSON.stringify(b), JSON.stringify(item('b')))
  assert.equal(a.canonical.source, b.canonical.source)
  assert.notEqual(a.canonical, b.canonical)
})

test('나눠 쓰는 객체를 고치려 하면 던지고, 원소마다 다른 층에는 칸을 더할 수 있다', () => {
  const a = createValueSharer()(item('a')) as ReturnType<typeof item> & { extra?: number }
  assert.throws(() => { a.canonical.source.api = 'x' }, TypeError)
  a.extra = 1
  a.canonical.object_type = 'Folder'
})

test('키 차례가 다르면 나눠 쓰지 않는다(다시 쓸 때 바이트가 같아야 한다)', () => {
  const share = createValueSharer()
  const a = share({ c: { r: { x: 1, y: 2 } } }), b = share({ c: { r: { y: 2, x: 1 } } })
  assert.equal(JSON.stringify(b), '{"c":{"r":{"y":2,"x":1}}}')
  assert.notEqual(a.c.r, b.c.r)
})

test('기억하는 수를 넘겨 잊은 값도 내용은 같다', () => {
  const share = createValueSharer({ strings: 2, nodes: 2 })
  for (let i = 0; i < 50; i++) assert.equal(JSON.stringify(share(item(`k${i}`, `T${i % 7}`))), JSON.stringify(item(`k${i}`, `T${i % 7}`)))
})
