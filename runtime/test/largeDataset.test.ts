import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jsonChunks } from '../engine/scripts/collect/profile-binding/runner/json-stream.mjs'

const samples: unknown[] = [
  { a: [1, { b: 'x\ny' }, []], c: {}, d: undefined, e: null },
  [],
  {},
  [{ rows: [{ q: 1 }] }],
  's',
  3,
  null,
  { k: [[1, [2, { z: [] }]]] },
]

test('jsonChunks 는 JSON.stringify(v, null, 1) 과 같은 바이트를 낸다', () => {
  for (const v of samples) assert.equal([...jsonChunks(v, 4)].join(''), JSON.stringify(v, null, 1) + '\n')
})

test('jsonChunks 는 한 문자열로 만들 수 없는 객체도 원소 단위로 나눠 같은 바이트를 낸다', () => {
  const v = { format: 'x', rows: [{ big: 1, a: [1, 2], s: 'x\ny' }, { q: null, f: undefined }], empty: [], eo: {}, n: { big: 1, deep: { z: [{ w: 1 }] } } }
  const expected = JSON.stringify(v, null, 1) + '\n'
  const original = JSON.stringify
  // V8 문자열 한도(약 512MB)를 넘는 경우를 흉내 낸다: 'big' 을 품은 객체와 그 객체를 담은 배열·최상위는 한 번에 직렬화하지 못한다
  const tooBig = (x: unknown): boolean =>
    !!x && typeof x === 'object' && (Array.isArray(x) ? x.some(tooBig) : 'big' in x || Object.values(x).some(tooBig))
  JSON.stringify = ((value: unknown, ...rest: any[]) => {
    if (tooBig(value)) throw new RangeError('Invalid string length')
    return original(value, ...rest)
  }) as typeof JSON.stringify
  try {
    assert.equal([...jsonChunks(v, 8)].join(''), expected)
  } finally {
    JSON.stringify = original
  }
})


test('jsonChunks 는 배열과 최상위 객체를 통째로 직렬화하지 않는다(큰 배열을 한 문자열로 만들지 않는다)', () => {
  const v = { format: 'x', at: new Date(0), rows: [{ a: 1 }, { b: [1, 2] }, null], nested: { list: [3] } }
  const expected = JSON.stringify(v, null, 1) + '\n'
  const original = JSON.stringify
  const seen: unknown[] = []
  JSON.stringify = ((value: unknown, ...rest: any[]) => { seen.push(value); return original(value, ...rest) }) as typeof JSON.stringify
  let out: string
  try { out = [...jsonChunks(v, 8)].join('') } finally { JSON.stringify = original }
  assert.equal(out, expected)
  assert.ok(!seen.includes(v), '최상위 객체를 통째로 직렬화했다')
  assert.ok(!seen.includes(v.rows), '배열을 통째로 직렬화했다')
  assert.ok(!seen.includes(v.nested.list), '안쪽 배열을 통째로 직렬화했다')
})

test('jsonChunks 는 들여쓰기를 넣다가 한도를 넘어도 원소 단위로 나눠 같은 바이트를 낸다', () => {
  const v = { rows: [{ big: { a: [1, 2], b: 'x' } }] }
  const expected = JSON.stringify(v, null, 1) + '\n'
  const original = String.prototype.replaceAll
  const stringify = JSON.stringify
  // 최상위와 rows 는 한 번에 만들 수 없고, rows 의 원소는 직렬화는 되지만 들여쓰기를 넣은 문자열이 한도를 넘는 경우를 흉내 낸다
  JSON.stringify = ((value: unknown, ...rest: any[]) => {
    if (value === v || value === v.rows) throw new RangeError('Invalid string length')
    return stringify(value, ...rest)
  }) as typeof JSON.stringify
  String.prototype.replaceAll = function (this: string, ...args: any[]) {
    if (this.includes('"big"')) throw new RangeError('Invalid string length')
    return (original as any).apply(this, args)
  } as typeof original
  try {
    assert.equal([...jsonChunks(v, 8)].join(''), expected)
  } finally {
    String.prototype.replaceAll = original
    JSON.stringify = stringify
  }
})
