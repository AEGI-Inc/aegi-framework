// JSON.stringify(v, null, 1) + '\n' 과 같은 바이트를 조각으로 낸다. 배열은 원소마다 나눠 큰 출력도 한 문자열로 만들지 않는다
// (V8 문자열 한도가 약 512MB 라 10,000명 objects.json 을 한 번에 만들 수 없다)
export function* jsonChunks(v, size = 1 << 20) {
  let buf = ''
  for (const piece of pretty(v, 0)) {
    buf += piece
    if (buf.length >= size) { yield buf; buf = '' }
  }
  yield buf + '\n'
}

// JSON.stringify(v, null, 1) 과 같은 바이트. 한 문자열로 만들 수 없을 만큼 크면 배열과 객체를 원소 단위로 나눈다
function* pretty(v, ind) {
  let s
  try { s = JSON.stringify(v, null, 1) } catch (e) { if (!(e instanceof RangeError)) throw e }
  if (s !== undefined || v === undefined) { yield ind ? s.replaceAll('\n', '\n' + ' '.repeat(ind)) : s; return }
  const pad = ' '.repeat(ind + 1)
  const skip = x => x === undefined || typeof x === 'function' || typeof x === 'symbol'
  if (Array.isArray(v)) {
    yield '[\n'
    for (let i = 0; i < v.length; i++) {
      yield pad
      if (skip(v[i])) yield 'null'; else yield* pretty(v[i], ind + 1)
      yield i < v.length - 1 ? ',\n' : '\n'
    }
    yield ' '.repeat(ind) + ']'
    return
  }
  const keys = Object.keys(v).filter(k => !skip(v[k]))
  yield '{\n'
  for (let i = 0; i < keys.length; i++) {
    yield pad + JSON.stringify(keys[i]) + ': '
    yield* pretty(v[keys[i]], ind + 1)
    yield i < keys.length - 1 ? ',\n' : '\n'
  }
  yield ' '.repeat(ind) + '}'
}

import fs from 'node:fs'
export function writeJson(file, v) {
  const fd = fs.openSync(file, 'w')
  try { for (const chunk of jsonChunks(v)) fs.writeSync(fd, chunk) } finally { fs.closeSync(fd) }
}

// 배열을 원소 하나씩 받아 writeJson(file, 배열)과 같은 바이트로 쓴다. 원소를 붙잡아 두지 않는다(사건 기록처럼 큰 배열)
export function createJsonArrayWriter(file, size = 1 << 20) {
  const fd = fs.openSync(file, 'w')
  let buf = '', count = 0, closed = false
  const flush = () => { if (buf) { fs.writeSync(fd, buf); buf = '' } }
  return {
    push(v) {
      if (closed) throw new Error(`${file}: 닫은 뒤 push`)
      const s = JSON.stringify(v, null, 1)
      buf += (count++ ? ',\n ' : '[\n ') + (s === undefined ? 'null' : s.replaceAll('\n', '\n '))
      if (buf.length >= size) flush()
    },
    close() {
      if (closed) return
      closed = true
      try { buf += count ? '\n]\n' : '[]\n'; flush() } finally { fs.closeSync(fd) }
    },
  }
}
