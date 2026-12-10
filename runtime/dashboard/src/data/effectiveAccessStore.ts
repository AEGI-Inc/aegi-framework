/**
 * 유효 권한(EA) 색인과 행 내용 저장소. 화면은 EA 행 전체를 들고 있지 않는다(1배 163만 행이 브라우저 메모리 2.6GB 였다).
 * 개수와 선은 EA 의 양 끝, 거쳐 가는 객체, 판정, 규칙만 있으면 셀 수 있어, 그것만 번호 배열(EaIndex)로 받는다.
 * 경로 같은 내용은 눈에 보이는 몇십 건만 서버(/api/measured/view/ea-rows)에서 받아 가까운 것 2,000행만 캐시에 둔다.
 *
 * 데이터는 두 모양으로 온다(accessTableStore.ts 와 같다):
 *  - 작은 데이터(dataset-v2 번들, 로컬 개발 파일): 행 전체가 있다. 색인은 그 행에서 한 번 만들고 서버를 부르지 않는다
 *  - 나눠 받는 데이터: EffectiveAccessFile.remote 만 있다. 색인은 view/ea-index 를 쪽마다 받아 붙이고, 행 내용은 필요할 때 받는다
 * 계산 함수는 React 없이 시험할 수 있게 행 번호(position, 0..count-1)를 받고 돌려준다. 훅은 이 파일 맨 아래에 둔다.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { EaLevel, EaRuleId, EaVia, EffectiveAccessFile, EffectiveAccessRow } from '../detection/v2/effectiveAccess/types'

/** 객체 키, 판정, 규칙을 번호로 바꾼 EA 색인. 행 번호(position)는 denied 를 뺀 행의 차례다 */
export interface EaIndex {
  count: number
  /** 객체 키. keyId 는 그 역 */
  keys: string[]
  keyId: ReadonlyMap<string, number>
  /** 서버 표(snap_effective_access)의 ord. 행 내용을 받을 때 쓴다 */
  ord: Int32Array
  source: Int32Array
  target: Int32Array
  level: Uint8Array
  levels: EaLevel[]
  rule: Uint8Array
  rules: EaRuleId[]
  /** 길이 count+1. 행 i 의 거쳐 가는 객체는 mids[midStart[i] .. midStart[i+1]) */
  midStart: Int32Array
  mids: Int32Array
}

/** 서버 view/ea-index 한 쪽. 문자열은 쪽 안의 번호로 바꿔 보낸다 */
export interface EaIndexPage {
  keys: string[]
  levels: string[]
  rules: string[]
  ord: number[]
  source: number[]
  target: number[]
  level: number[]
  rule: number[]
  mid: number[]
  mid_count: number[]
}

/** 행 안에서 이 항목이 있는 자리. eaTouching 의 where 값 */
export const EA_WHERE = ['source', 'target', 'via'] as const
export type EaWhere = typeof EA_WHERE[number]
const SOURCE = 0, TARGET = 1, VIA = 2

const ROW_CHUNK = 500
const ROW_CACHE = 2000
const INDEX_PAGE = 20_000

// ---------------------------------------------------------------------------
// 색인 만들기
// ---------------------------------------------------------------------------

/**
 * 행의 via 에 나오는 객체(relation 은 source, target, link 는 a, b) 중 행의 양 끝이 아닌 것을 중복 없이.
 * 서버 snapshotView.ts 의 viewEaIndex 가 같은 규칙으로 mid 를 만든다(둘이 달라지면 색인이 달라져 시험이 깨진다)
 */
export function eaMidKeys(via: readonly EaVia[], source: string, target: string): string[] {
  const out: string[] = []
  const add = (key: string) => { if (key !== source && key !== target && !out.includes(key)) out.push(key) }
  for (const v of via) {
    if (v.kind === 'link') { add(v.a); add(v.b) } else { add(v.source); add(v.target) }
  }
  return out
}

function regrow<T extends Int32Array | Uint8Array>(array: T, size: number): T {
  const next = new (array.constructor as new (n: number) => T)(size)
  next.set(array)
  return next
}

/**
 * 색인 조립기. 배열은 크기를 두 배씩 늘리고 끝나면 딱 맞게 자른다.
 * 행을 하나씩 넣거나(addRow) 서버 쪽을 통째로 붙인다(addPage). 쪽의 keys 는 쪽마다 전체 번호로 한 번만 바꾼다
 */
export function createEaIndexBuilder() {
  const keys: string[] = []
  const keyId = new Map<string, number>()
  const levels: EaLevel[] = []
  const levelId = new Map<string, number>()
  const rules: EaRuleId[] = []
  const ruleId = new Map<string, number>()
  let capacity = 1024
  let count = 0
  let ord = new Int32Array(capacity)
  let source = new Int32Array(capacity)
  let target = new Int32Array(capacity)
  let level = new Uint8Array(capacity)
  let rule = new Uint8Array(capacity)
  let midStart = new Int32Array(capacity + 1)
  let midCapacity = 1024
  let midCount = 0
  let mids = new Int32Array(midCapacity)

  const key = (value: string): number => {
    let id = keyId.get(value)
    if (id === undefined) { id = keys.length; keys.push(value); keyId.set(value, id) }
    return id
  }
  const levelOf = (value: string): number => {
    let id = levelId.get(value)
    if (id === undefined) { id = levels.length; levels.push(value as EaLevel); levelId.set(value, id) }
    return id
  }
  const ruleOf = (value: string): number => {
    let id = ruleId.get(value)
    if (id === undefined) { id = rules.length; rules.push(value as EaRuleId); ruleId.set(value, id) }
    return id
  }
  const reserve = () => {
    if (count < capacity) return
    capacity *= 2
    ord = regrow(ord, capacity); source = regrow(source, capacity); target = regrow(target, capacity)
    level = regrow(level, capacity); rule = regrow(rule, capacity); midStart = regrow(midStart, capacity + 1)
  }
  const addMid = (id: number) => {
    if (midCount === midCapacity) { midCapacity *= 2; mids = regrow(mids, midCapacity) }
    mids[midCount++] = id
  }
  const begin = (o: number, s: number, t: number, l: number, r: number) => {
    reserve()
    ord[count] = o; source[count] = s; target[count] = t; level[count] = l; rule[count] = r
  }
  const end = () => { count++; midStart[count] = midCount }

  return {
    get count() { return count },
    addRow(o: number, sourceKey: string, targetKey: string, levelName: string, ruleName: string, midKeys: readonly string[]) {
      begin(o, key(sourceKey), key(targetKey), levelOf(levelName), ruleOf(ruleName))
      for (const k of midKeys) addMid(key(k))
      end()
    },
    addPage(page: EaIndexPage) {
      const keyMap = new Int32Array(page.keys.length)
      for (let i = 0; i < page.keys.length; i++) keyMap[i] = key(page.keys[i])
      const levelMap = page.levels.map(levelOf)
      const ruleMap = page.rules.map(ruleOf)
      let m = 0
      for (let i = 0; i < page.ord.length; i++) {
        begin(page.ord[i], keyMap[page.source[i]], keyMap[page.target[i]], levelMap[page.level[i]], ruleMap[page.rule[i]])
        for (let n = page.mid_count[i]; n > 0; n--) addMid(keyMap[page.mid[m++]])
        end()
      }
    },
    finish(): EaIndex {
      return {
        count, keys, keyId, levels, rules,
        ord: ord.slice(0, count), source: source.slice(0, count), target: target.slice(0, count),
        level: level.slice(0, count), rule: rule.slice(0, count),
        midStart: midStart.slice(0, count + 1), mids: mids.slice(0, midCount),
      }
    },
  }
}

/** 행 전체가 있을 때의 색인. ord 는 rows 의 자리이고 denied 는 뺀다 */
export function buildEaIndex(rows: readonly EffectiveAccessRow[]): EaIndex {
  const builder = createEaIndexBuilder()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.level === 'denied') continue
    const { source, target } = row.references
    builder.addRow(i, source, target, row.level, row.source.rule, eaMidKeys(row.via, source, target))
  }
  return builder.finish()
}

// ---------------------------------------------------------------------------
// 순수 계산. 행 번호(position)로 말한다
// ---------------------------------------------------------------------------

/** 키 묶음을 키 번호별 표시로. 행마다 Set 조회를 하지 않는다 */
function marksOf(index: EaIndex, keys: Iterable<string>): Uint8Array {
  const marks = new Uint8Array(index.keys.length)
  for (const key of keys) {
    const id = index.keyId.get(key)
    if (id !== undefined) marks[id] = 1
  }
  return marks
}

export interface EaTouch {
  /** 닿는 행 번호 */
  positions: Int32Array
  /** 행마다 닿는 자리(0 출발, 1 도착, 2 거쳐 감. EA_WHERE). 우선순위는 출발, 도착, 거쳐 감 */
  where: Uint8Array
}

/** 양 끝(via 면 거쳐 가는 객체 포함)이 keys 에 든 행 */
export function eaTouching(index: EaIndex, keys: Iterable<string>, opts: { via: boolean }): EaTouch {
  const marks = marksOf(index, keys)
  const positions = new Int32Array(index.count)
  const where = new Uint8Array(index.count)
  let n = 0
  for (let i = 0; i < index.count; i++) {
    let at = -1
    if (marks[index.source[i]]) at = SOURCE
    else if (marks[index.target[i]]) at = TARGET
    else if (opts.via) {
      for (let m = index.midStart[i], stop = index.midStart[i + 1]; m < stop; m++) {
        if (marks[index.mids[m]]) { at = VIA; break }
      }
    }
    if (at < 0) continue
    positions[n] = i
    where[n++] = at
  }
  return { positions: positions.slice(0, n), where: where.slice(0, n) }
}

/** 출발이 keys 에 든 행 번호 (사람 계정이 출발인 접근 표) */
export function eaFromSources(index: EaIndex, keys: Iterable<string>): Int32Array {
  const marks = marksOf(index, keys)
  const out = new Int32Array(index.count)
  let n = 0
  for (let i = 0; i < index.count; i++) if (marks[index.source[i]]) out[n++] = i
  return out.slice(0, n)
}

/** 양 끝 중 하나가 keys 에 든 행의 전체 수와 미확정(indeterminate) 수 */
export function eaCountTouching(index: EaIndex, keys: Iterable<string>): { total: number; pending: number } {
  const marks = marksOf(index, keys)
  const pendingLevel = index.levels.indexOf('indeterminate')
  let total = 0, pending = 0
  for (let i = 0; i < index.count; i++) {
    if (!marks[index.source[i]] && !marks[index.target[i]]) continue
    total++
    if (index.level[i] === pendingLevel) pending++
  }
  return { total, pending }
}

/** 한쪽 끝이 aKeys, 다른 끝이 bKeys 인 행(어느 방향이든) */
export function eaBetween(index: EaIndex, aKeys: Iterable<string>, bKeys: Iterable<string>): Int32Array {
  const a = marksOf(index, aKeys), b = marksOf(index, bKeys)
  const out = new Int32Array(index.count)
  let n = 0
  for (let i = 0; i < index.count; i++) {
    const s = index.source[i], t = index.target[i]
    if ((a[s] && b[t]) || (b[s] && a[t])) out[n++] = i
  }
  return out.slice(0, n)
}

/** 양 끝이 모두 keys 안인 행 수 */
export function eaInsideCount(index: EaIndex, keys: Iterable<string>): number {
  const marks = marksOf(index, keys)
  let n = 0
  for (let i = 0; i < index.count; i++) if (marks[index.source[i]] && marks[index.target[i]]) n++
  return n
}

export interface EaGroup {
  level: EaLevel
  rule: EaRuleId
  targetKey: string
  positions: number[]
  /** 출발 객체 키(중복 없이, 처음 나온 차례) */
  sources: string[]
}

/** 같은 판정, 같은 닿는 방식, 같은 대상인 행을 한 묶음으로(groupEa 와 같다. 순서는 처음 나온 차례) */
export function eaGroups(index: EaIndex, positions: ArrayLike<number>): EaGroup[] {
  const groups: EaGroup[] = []
  const found = new Map<number, number>()
  const sources: Array<Set<number>> = []
  const keyCount = index.keys.length, ruleCount = Math.max(1, index.rules.length)
  for (let n = 0; n < positions.length; n++) {
    const p = positions[n]
    const id = (index.level[p] * ruleCount + index.rule[p]) * keyCount + index.target[p]
    let g = found.get(id)
    if (g === undefined) {
      g = groups.length
      found.set(id, g)
      groups.push({ level: index.levels[index.level[p]], rule: index.rules[index.rule[p]], targetKey: index.keys[index.target[p]], positions: [], sources: [] })
      sources.push(new Set())
    }
    groups[g].positions.push(p)
    sources[g].add(index.source[p])
  }
  groups.forEach((group, g) => { group.sources = [...sources[g]].map(id => index.keys[id]) })
  return groups
}

/** 「이 화면」에 추가로 보일 객체 키. EA 선을 켜면 조사 범위와 관련된 결론의 양 끝도 보인다(그래프에 없는 키는 뺀다) */
export function eaScopeKeys(index: EaIndex, base: ReadonlySet<string>, inGraph: (key: string) => boolean, showAll: boolean): Set<string> {
  const known = new Uint8Array(index.keys.length)
  for (let id = 0; id < known.length; id++) known[id] = inGraph(index.keys[id]) ? 1 : 0
  const inBase = marksOf(index, base)
  const add = new Uint8Array(index.keys.length)
  for (let i = 0; i < index.count; i++) {
    const s = index.source[i], t = index.target[i]
    if (!showAll && !inBase[s] && !inBase[t]) continue
    if (known[s]) add[s] = 1
    if (known[t]) add[t] = 1
  }
  const out = new Set<string>()
  for (let id = 0; id < add.length; id++) if (add[id]) out.add(index.keys[id])
  return out
}

/** 지금 보이는 칸 사이의 EA 선 하나. 같은 칸 쌍의 행은 하나로 묶는다 */
export interface EaPair {
  id: string
  sourceNodeId: string
  targetNodeId: string
  positions: number[]
  /** 판정 보류(indeterminate) 행 수. 하나라도 있으면 점선 */
  pending: number
}

export interface EaPairs {
  pairs: EaPair[]
  /** 선으로 그린 행 수 */
  drawn: number
  /** 두 끝이 같은 칸 안인 행 수(고리로 그린다) */
  sameNode: number
  /** 끝 칸이 지금 안 보여 못 그린 행 수 */
  hidden: number
}

/** 행을 칸 쌍으로 묶는다. 칸 번호 쌍을 숫자로 묶어 행마다 문자열을 만들지 않는다 */
export function eaOverlayPairs(index: EaIndex, nodes: ReadonlyArray<{ id: string; memberObjectKeys: readonly string[] }>): EaPairs {
  const nodeOf = new Int32Array(index.keys.length).fill(-1)
  nodes.forEach((node, n) => {
    for (const key of node.memberObjectKeys) {
      const id = index.keyId.get(key)
      if (id !== undefined && nodeOf[id] < 0) nodeOf[id] = n
    }
  })
  const pendingLevel = index.levels.indexOf('indeterminate')
  const found = new Map<number, { a: number; b: number; positions: number[]; pending: number }>()
  const result: EaPairs = { pairs: [], drawn: 0, sameNode: 0, hidden: 0 }
  const width = Math.max(1, nodes.length)
  for (let i = 0; i < index.count; i++) {
    const a = nodeOf[index.source[i]], b = nodeOf[index.target[i]]
    if (a < 0 || b < 0) { result.hidden++; continue }
    if (a === b) result.sameNode++
    const id = a * width + b
    let pair = found.get(id)
    if (!pair) { pair = { a, b, positions: [], pending: 0 }; found.set(id, pair) }
    pair.positions.push(i)
    if (index.level[i] === pendingLevel) pair.pending++
    result.drawn++
  }
  for (const pair of found.values()) {
    const sourceNodeId = nodes[pair.a].id, targetNodeId = nodes[pair.b].id
    result.pairs.push({ id: `ea:${sourceNodeId}->${targetNodeId}`, sourceNodeId, targetNodeId, positions: pair.positions, pending: pair.pending })
  }
  return result
}

// ---------------------------------------------------------------------------
// 저장소: 데이터 모양, 색인 받기, 행 내용 받기
// ---------------------------------------------------------------------------

type Source =
  | { kind: 'none' }
  | { kind: 'local'; rows: readonly EffectiveAccessRow[] }
  | { kind: 'remote'; snapshotId: string; total: number }

let source: Source = { kind: 'none' }
/** 데이터셋이 바뀐 횟수. 받는 동안 바뀌면 옛 응답을 버린다 */
let generation = 0
let storeVersion = 0
const listeners = new Set<() => void>()
const emit = () => { storeVersion++; for (const listener of listeners) listener() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getVersion = () => storeVersion

const EMPTY_INDEX: EaIndex = buildEaIndex([])
let localIndex: EaIndex | null = null
let remoteIndex: EaIndex | null = null
let indexPromise: Promise<EaIndex> | null = null
let indexFailed = false
let progress: { loaded: number; total: number } = { loaded: 0, total: 0 }
/** 서버에서 받은 행 내용. ord 로 찾고, 오래된 것부터 밀어낸다 */
const rowCache = new Map<number, EffectiveAccessRow>()
let cacheVersion = 0
let loadedList: { version: number; rows: EffectiveAccessRow[] } | null = null

/** 데이터셋을 읽을 때 부른다. 파일이 없으면 EA 없음, remote 가 있으면 나눠 받는 데이터, 아니면 행 전체 */
export function setEffectiveAccess(file: EffectiveAccessFile | undefined): void {
  generation++
  source = !file ? { kind: 'none' }
    : file.remote ? { kind: 'remote', snapshotId: file.remote.snapshotId, total: file.remote.total }
    : { kind: 'local', rows: file.rows }
  localIndex = null
  remoteIndex = null
  indexPromise = null
  indexFailed = false
  progress = { loaded: 0, total: source.kind === 'remote' ? source.total : 0 }
  rowCache.clear()
  cacheVersion++
  emit()
}

export const eaMode = (): Source['kind'] => source.kind

/** 지금 쓸 수 있는 색인. 행 전체가 있으면 바로 만들고, 나눠 받는 데이터는 다 받기 전에는 null */
export function currentEaIndex(): EaIndex | null {
  if (source.kind === 'none') return EMPTY_INDEX
  if (source.kind === 'local') return localIndex ??= buildEaIndex(source.rows)
  return source.total <= 0 ? EMPTY_INDEX : remoteIndex
}

/** 서버 API 가 스냅샷이 바뀌었다고 하면(409) 다른 view API 와 같은 snapshot_changed 로 던진다 */
const failed = (status: number): Error => new Error(status === 409 ? 'snapshot_changed' : `유효 권한을 받지 못했습니다 (${status})`)

/**
 * 색인을 받는다. 처음 필요할 때 한 번만 받고(동시 요청은 같은 Promise), 실패하면 다음 요청 때 다시 시도한다.
 * 받는 동안 데이터셋이 바뀌면 옛 결과를 버리고 snapshot_changed 로 거절한다
 */
export function loadEaIndex(): Promise<EaIndex> {
  const now = currentEaIndex()
  if (now) return Promise.resolve(now)
  if (source.kind !== 'remote') return Promise.resolve(EMPTY_INDEX)
  if (indexPromise) return indexPromise
  const { snapshotId, total } = source
  const gen = generation
  indexFailed = false
  const run = (async () => {
    const builder = createEaIndexBuilder()
    let after = -1
    for (;;) {
      const res = await fetch(`/api/measured/view/ea-index?snapshot=${encodeURIComponent(snapshotId)}&after=${after}&limit=${INDEX_PAGE}`, { credentials: 'same-origin', cache: 'no-store' })
      if (!res.ok) throw failed(res.status)
      const page = await res.json() as EaIndexPage & { next_after: number | null }
      if (gen !== generation) throw new Error('snapshot_changed')
      builder.addPage(page)
      progress = { loaded: page.next_after === null ? total : Math.min(total, page.next_after + 1), total }
      if (page.next_after === null) break
      after = page.next_after
      emit()
    }
    const done = builder.finish()
    if (gen !== generation) throw new Error('snapshot_changed')
    remoteIndex = done
    emit()
    return done
  })()
  indexPromise = run
  run.catch(() => {
    if (indexPromise !== run || gen !== generation) return
    indexPromise = null
    indexFailed = true
    emit()
  })
  return run
}

/** 행 번호의 행 내용을 지금 있는 것만으로 읽는다. 하나라도 없으면 null (행 전체가 있는 데이터는 늘 있다) */
export function peekEaRows(positions: ArrayLike<number>): EffectiveAccessRow[] | null {
  const index = currentEaIndex()
  if (!index) return null
  const out: EffectiveAccessRow[] = []
  for (let n = 0; n < positions.length; n++) {
    const p = positions[n]
    if (!(p >= 0 && p < index.count)) continue
    const row = source.kind === 'local' ? source.rows[index.ord[p]] : rowCache.get(index.ord[p])
    if (!row) return null
    out.push(row)
  }
  return out
}

const remember = (ord: number, row: EffectiveAccessRow) => {
  rowCache.delete(ord)
  rowCache.set(ord, row)
  while (rowCache.size > ROW_CACHE) rowCache.delete(rowCache.keys().next().value!)
}

/**
 * 행 번호의 행 내용을 받는다(같은 순서). 500개씩 나눠 받고 가장 최근 2,000행만 캐시에 둔다.
 * 한 번에 그보다 많이 달라도 모두 돌려준다. 행 전체가 있는 데이터는 서버를 부르지 않는다
 */
export async function loadEaRows(positions: ArrayLike<number>): Promise<EffectiveAccessRow[]> {
  const gen = generation
  const index = await loadEaIndex()
  if (gen !== generation) throw new Error('snapshot_changed')
  if (source.kind === 'local') return peekEaRows(positions) ?? []
  if (source.kind !== 'remote') return []
  const snapshotId = source.snapshotId
  const got = new Map<number, EffectiveAccessRow>()
  const missing: number[] = []
  const asked = new Set<number>()
  for (let n = 0; n < positions.length; n++) {
    const p = positions[n]
    if (!(p >= 0 && p < index.count)) continue
    const ord = index.ord[p]
    const hit = rowCache.get(ord)
    if (hit) { got.set(ord, hit); remember(ord, hit) }
    else if (!asked.has(ord)) { asked.add(ord); missing.push(ord) }
  }
  for (let i = 0; i < missing.length; i += ROW_CHUNK) {
    const ords = missing.slice(i, i + ROW_CHUNK)
    const res = await fetch('/api/measured/view/ea-rows', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshot: snapshotId, ords }),
    })
    if (!res.ok) throw failed(res.status)
    const body = await res.json() as { rows: Array<{ ord: number; row: EffectiveAccessRow }> }
    if (gen !== generation) throw new Error('snapshot_changed')
    for (const { ord, row } of body.rows) { got.set(ord, row); remember(ord, row) }
    cacheVersion++
  }
  const out: EffectiveAccessRow[] = []
  for (let n = 0; n < positions.length; n++) {
    const p = positions[n]
    if (!(p >= 0 && p < index.count)) continue
    const row = got.get(index.ord[p])
    if (row) out.push(row)
  }
  return out
}

/** 지금 캐시에 있는 행(행 전체가 있는 데이터는 그 전체). AI 가 고른 선의 내용을 읽을 때 쓴다 */
export function loadedEaRows(): readonly EffectiveAccessRow[] {
  if (source.kind === 'local') return source.rows
  if (source.kind === 'none') return []
  if (loadedList?.version !== cacheVersion) loadedList = { version: cacheVersion, rows: [...rowCache.values()] }
  return loadedList.rows
}

/** AI 도구가 읽는 EA 행. 행 전체가 있는 데이터는 그 파일의 rows(없으면 undefined), 나눠 받는 데이터는 지금 캐시에 있는 행 */
export function eaRowsForAssistant(): readonly EffectiveAccessRow[] | undefined {
  return source.kind === 'local' ? source.rows : source.kind === 'remote' ? loadedEaRows() : undefined
}

// ---------------------------------------------------------------------------
// 훅
// ---------------------------------------------------------------------------

export interface EaIndexState {
  /** 색인. 나눠 받는 데이터는 다 받기 전에 null (건수 0 으로 보이지 않게 부르는 쪽이 「불러오는 중」을 적는다) */
  index: EaIndex | null
  loading: boolean
  progress: { loaded: number; total: number }
  error: boolean
  /** 서버 표의 전체 행 수(나눠 받는 데이터) 또는 색인의 행 수 */
  total: number
}

/** 색인을 쓴다. active 일 때 나눠 받는 데이터의 색인을 받기 시작한다 */
export function useEaIndex(active: boolean): EaIndexState {
  useSyncExternalStore(subscribe, getVersion, getVersion)
  const index = currentEaIndex()
  const gen = generation
  useEffect(() => {
    if (active && source.kind === 'remote' && !currentEaIndex()) loadEaIndex().catch(() => undefined)
  }, [active, gen])
  const remote = source.kind === 'remote'
  return {
    index,
    loading: active && remote && !index && !indexFailed,
    progress,
    error: remote && !index && indexFailed,
    total: source.kind === 'remote' ? source.total : index?.count ?? 0,
  }
}

export interface EaRowsState {
  rows: EffectiveAccessRow[]
  loading: boolean
  error: boolean
}

const NO_ROWS: EaRowsState = { rows: [], loading: false, error: false }
const LOADING_ROWS: EaRowsState = { rows: [], loading: true, error: false }

/**
 * 행 번호의 행 내용을 쓴다(같은 순서). positions 는 바뀔 때만 새로 만들어 넘긴다.
 * 이미 있는 행(행 전체가 있는 데이터, 캐시)은 첫 그리기부터 돌려주고, positions 가 바뀌면 늦게 온 옛 응답은 버린다
 */
export function useEaRows(positions: ArrayLike<number> | null | undefined): EaRowsState {
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)
  const gen = generation
  const ready = useMemo(() => positions && positions.length ? peekEaRows(positions) : [], [positions, gen, version])
  const [state, setState] = useState<{ positions: ArrayLike<number>; gen: number; rows: EffectiveAccessRow[]; error: boolean } | null>(null)
  useEffect(() => {
    if (ready || !positions?.length) return
    let alive = true
    loadEaRows(positions).then(
      rows => { if (alive) setState({ positions, gen, rows, error: false }) },
      () => { if (alive) setState({ positions, gen, rows: [], error: true }) },
    )
    return () => { alive = false }
  }, [positions, ready, gen])
  if (!positions || !positions.length) return NO_ROWS
  if (ready) return { rows: ready, loading: false, error: false }
  if (state && state.positions === positions && state.gen === gen) return { rows: state.rows, loading: false, error: state.error }
  return LOADING_ROWS
}
