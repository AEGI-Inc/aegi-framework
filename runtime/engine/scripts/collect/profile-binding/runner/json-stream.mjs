import crypto from 'node:crypto'
import fs from 'node:fs'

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

// jsonChunks 바이트의 sha256. 큰 값을 한 문자열로 만들지 않고 비교할 때 쓴다
export function jsonSha256(v, size = 1 << 20) {
  const hash = crypto.createHash('sha256')
  for (const chunk of jsonChunks(v, size)) hash.update(chunk)
  return hash.digest('hex')
}

// JSON.stringify(v, null, 1) 과 같은 바이트. 배열과 최상위 객체는 통째로 만들지 않고 원소 단위로 나눈다.
// 그 밖의 값은 한 번에 만들고, 한 문자열로 만들 수 없을 만큼 크면(RangeError) 나눈다
function* pretty(v, ind) {
  const container = v !== null && typeof v === 'object' && typeof v.toJSON !== 'function'
  if (!container || !(Array.isArray(v) || ind === 0)) {
    let s = null
    try {
      s = JSON.stringify(v, null, 1)
      // 들여쓰기를 넣으면 길이가 늘어 여기서 한도를 넘을 수도 있다
      if (s !== undefined && ind) s = s.replaceAll('\n', '\n' + ' '.repeat(ind))
    } catch (e) { if (!(e instanceof RangeError) || !container) throw e; s = null }
    if (s !== null) { yield s; return }
  }
  const pad = ' '.repeat(ind + 1)
  const skip = x => x === undefined || typeof x === 'function' || typeof x === 'symbol'
  if (Array.isArray(v)) {
    if (!v.length) { yield '[]'; return }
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
  if (!keys.length) { yield '{}'; return }
  yield '{\n'
  for (let i = 0; i < keys.length; i++) {
    yield pad + JSON.stringify(keys[i]) + ': '
    yield* pretty(v[keys[i]], ind + 1)
    yield i < keys.length - 1 ? ',\n' : '\n'
  }
  yield ' '.repeat(ind) + '}'
}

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

// effective_access.json 을 writeJson(file, { ...header, rows }) 와 같은 바이트로 흘려 쓴다.
// rows 배열 원소마다 들여쓰기(2칸)를 맞춰 큰 EA 도 메모리에 쌓지 않고 직렬화한다.
export function createEffectiveAccessWriter(file, header, size = 1 << 20) {
  const skip = x => x === undefined || typeof x === 'function' || typeof x === 'symbol'
  const keys = Object.keys(header).filter(k => k === 'rows' || !skip(header[k]))
  const rowsIdx = keys.indexOf('rows')
  const beforeKeys = rowsIdx >= 0 ? keys.slice(0, rowsIdx) : keys
  const afterKeys = rowsIdx >= 0 ? keys.slice(rowsIdx + 1) : []
  const formatProp = (k, val) => {
    let s = ' ' + JSON.stringify(k) + ': '
    for (const piece of pretty(val, 1)) s += piece
    return s
  }
  const fd = fs.openSync(file, 'w')
  let buf = '{\n'
  for (const k of beforeKeys) buf += formatProp(k, header[k]) + ',\n'
  buf += ' "rows": '
  let count = 0, closed = false
  const flush = () => { if (buf) { fs.writeSync(fd, buf); buf = '' } }
  if (buf.length >= size) flush()
  const formatRow = v => {
    if (skip(v)) return 'null'
    try {
      const s = JSON.stringify(v, null, 1)
      return s === undefined ? 'null' : s.replaceAll('\n', '\n  ')
    } catch (e) {
      if (!(e instanceof RangeError)) throw e
      let out = ''
      for (const piece of pretty(v, 2)) out += piece
      return out
    }
  }
  return {
    push(row) {
      if (closed) throw new Error(`${file}: 닫은 뒤 push`)
      buf += (count++ ? ',\n  ' : '[\n  ') + formatRow(row)
      if (buf.length >= size) flush()
    },
    close() {
      if (closed) return
      closed = true
      try {
        buf += count ? '\n ]' : '[]'
        if (afterKeys.length) {
          for (const k of afterKeys) buf += ',\n' + formatProp(k, header[k])
        }
        buf += '\n}\n'
        flush()
      } finally {
        fs.closeSync(fd)
      }
    },
  }
}
