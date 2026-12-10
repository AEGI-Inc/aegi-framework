/**
 * 게시 접근 표(aegi-adapter-engine src/detection/threat/accessTable.ts, 계산 문서 access_table). 대상마다 사람별 직접 권한,
 * 파생 접근, 신규 권한과 확실성. 화면은 접근을 계산하지 않고 이 표만 읽는다(knowledge 규칙 R-judge-in-engine).
 * 배포본은 스냅샷 번들의 derived.access_v2(계정 묶음만, 줄은 로컬 서버 API), 로컬 개발은 데이터셋 폴더 derived.json 의 access_v2(줄 전체)다.
 * Explorer 와 AI access 도구처럼 데이터셋을 직접 받지 않는 곳도 읽도록 모듈 저장소에 둔다.
 */

import { buildPersonRows, buildTargetRows, isAccessV2File, memorySource, type AccessV2File, type SyncAccessSource } from '../../../engine/src/detection/threat/accessV2'

export type AccessLevel = '읽기' | '쓰기' | '관리'
/** 수준 [읽기(1), 쓰기(2) 또는 관리(3)] */
export type AccessPair = [number, number]

export interface AccessGain {
  certainty: '확정' | '미확정'
  /** 미확정 이유(경로 모름 사유, 직접 수준 모름, 같은 사람 연결 약함과 없음, 조직 경계 모름) */
  reasons?: string[]
  /** 조직 외부 직접 공유로 선 수준(엔진 share) */
  share?: true
}

/**
 * 사람 한 줄. person 은 같은 사람 계정 묶음의 대표 계정 키(위협 person 과 같음), 누구나 공유는 @everyone.
 * direct: 권한 간선이 닿는 수준(모름 근거 포함, 수준 모르는 권한은 읽기). directSure: 확정 근거만.
 * derived, derivedSure: 파생 접근과 확정 경로 수준. points: 그 수준을 준 연동 지점. gained: 신규 권한(위협 판정과 같은 셈)
 */
export interface AccessTableRow {
  person: string
  direct?: AccessPair
  directSure?: AccessPair
  derived?: AccessPair
  derivedSure?: AccessPair
  points?: { r?: string; w?: string; rs?: string; ws?: string }
  gained?: Partial<Record<AccessLevel, AccessGain>>
}

/** 접근 표 v2 의 게시 표시. 줄은 싣지 않고 계정 묶음만 싣는다(줄은 서버 API 가 사람, 대상 하나씩 푼다) */
interface RemoteMeta {
  version: 2
  /** 계정이 둘 이상인 사람의 계정(대표 포함). 같은 사람 묶음은 엔진 판정이 정한다. 화면은 같은 사람을 다시 가리지 않는다 */
  accounts?: Record<string, string[]>
}

/**
 * 접근 표 v2(엔진 accessV2.ts). 두 가지 모양으로 온다:
 *  - 게시본: 계정 묶음만(RemoteMeta). 사람, 대상 줄은 로컬 서버 API(/api/measured/access/*)로 하나씩 받아 캐시에 둔다
 *  - 로컬 개발(derived.json): 줄 전체(AccessV2File). 같은 엔진 모듈(memorySource)로 화면이 푼다
 * 줄 모양과 순서는 v1 접근 표와 같다. 읽는 함수(accessRows, rowsOfPerson)는 동기라, 서버에서 받아야 하는 줄은 prefetchAccess 나
 * settleAccess 로 먼저 받아 둔다. 받아 두지 않은 줄을 물으면 빈 목록을 돌려주고 받을 목록에 적는다(settleAccess 가 받아서 다시 계산한다)
 */
export const isAccessV2 = (raw: unknown): raw is RemoteMeta | AccessV2File => !!raw && typeof raw === 'object' && (raw as { version?: unknown }).version === 2

const CACHE_MAX = 400
const FETCH_LIMIT = 5000
const BATCH_KEYS = 100

let remote = false
let loaded = false
let accounts: Record<string, string[]> = {}
/** 이 표가 속한 번들의 스냅샷 id. 서버 API 에 붙여 보내, 다른 스냅샷이면 409 를 받는다(비면 붙이지 않는다) */
let snapshotId = ''
let memory: SyncAccessSource | undefined
let personByAccount: Map<string, string> | undefined
const targetCache = new Map<string, readonly AccessTableRow[]>()
const personCache = new Map<string, ReadonlyArray<{ target: string; row: AccessTableRow }>>()
/** settleAccess 한 번이 받은 줄. 그 계산이 끝날 때까지 CACHE_MAX 로 밀어내지 않는다 */
type Pin = { targets: Map<string, readonly AccessTableRow[]>; persons: Map<string, ReadonlyArray<{ target: string; row: AccessTableRow }>> }
/** compute 를 부르는 동안만 켜 둔다 */
let pin: Pin | null = null
/** settleAccess 가 계산하는 동안 받아야 하는 줄 */
let wanted: { targets: Set<string>; persons: Set<string> } | null = null
/** 캐시가 바뀐 횟수. useAccess 가 다시 그릴 때를 안다 */
let version = 0
export const accessVersion = (): number => version

/** 데이터셋을 읽을 때 부른다. snapshot 은 번들의 스냅샷 id. 모양이 맞지 않거나 없으면 표 없음 */
export function setAccessTable(raw: unknown, snapshot = ''): void {
  snapshotId = snapshot
  loaded = isAccessV2(raw)
  remote = loaded && !isAccessV2File(raw)
  memory = loaded && !remote ? memorySource(raw as AccessV2File) : undefined
  accounts = loaded ? (raw as RemoteMeta).accounts ?? {} : {}
  personByAccount = undefined
  targetCache.clear()
  personCache.clear()
  version++
}

/** 사람(대표 계정 키)의 계정. 표에 묶음이 없으면 그 키 하나 */
export const accountsOf = (person: string): readonly string[] => accounts[person] ?? [person]

/** 계정이 속한 사람(대표 계정 키). 묶음에 없으면 그 계정 자신 */
export function personOf(account: string): string {
  if (!personByAccount) {
    personByAccount = new Map()
    for (const [person, list] of Object.entries(accounts)) for (const k of list) personByAccount.set(k, person)
  }
  return personByAccount.get(account) ?? account
}

export const hasAccessTable = (): boolean => loaded

const remember = <V,>(cache: Map<string, V>, key: string, value: V): V => {
  cache.set(key, value)
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  return value
}

/** 대상의 사람 줄(사람 키 순). 표가 없거나 아무도 닿지 않으면 빈 목록. 서버에서 받아야 하는데 아직 없으면 빈 목록(받을 목록에 적는다) */
export function accessRows(target: string): readonly AccessTableRow[] {
  const hit = pin?.targets.get(target) ?? targetCache.get(target)
  if (hit) return hit
  if (memory) return remember(targetCache, target, buildTargetRows(memory.targetLevels(target), memory.targetExceptions(target)))
  if (remote) wanted?.targets.add(target)
  return []
}

/** 사람(대표 계정 키)이 닿는 대상 줄. 대상 키 순. 서버에서 받아야 하는데 아직 없으면 빈 목록(받을 목록에 적는다) */
export function rowsOfPerson(person: string): ReadonlyArray<{ target: string; row: AccessTableRow }> {
  const hit = pin?.persons.get(person) ?? personCache.get(person)
  if (hit) return hit
  if (memory) return remember(personCache, person, buildPersonRows(person, memory.personLevels(person), memory.personExceptions(person)))
  if (remote) wanted?.persons.add(person)
  return []
}

/** 접근 API 주소에 번들의 스냅샷 id 를 붙인다 */
const withSnapshot = (url: string, snap: string): string => (snap ? `${url}${url.includes('?') ? '&' : '?'}snapshot=${encodeURIComponent(snap)}` : url)

/** 409 는 서버의 스냅샷이 바뀐 것. 다른 view API 와 같은 snapshot_changed 로 던진다 */
const failed = (status: number): Error => new Error(status === 409 ? 'snapshot_changed' : `접근 표를 받지 못했습니다 (${status})`)

const getJson = async <T,>(url: string, snap: string): Promise<T> => {
  const res = await fetch(withSnapshot(url, snap), { credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) throw failed(res.status)
  return await res.json() as T
}

/** 서버에서 쪽마다 받아 한 목록으로 모은다 */
async function fetchPages<T>(kind: 'person' | 'target', key: string, snap: string, first?: { total: number; items: T[] }): Promise<T[]> {
  const items: T[] = first ? [...first.items] : []
  let total = first?.total ?? Infinity
  while (items.length < total) {
    const page = await getJson<{ total: number; items: T[] }>(`/api/measured/access/${kind}?key=${encodeURIComponent(key)}&offset=${items.length}&limit=${FETCH_LIMIT}`, snap)
    total = page.total
    if (!page.items.length) break
    for (const item of page.items) items.push(item)
  }
  return items
}

/** 대상과 사람의 줄을 서버에서 받아 캐시에 둔다. 이미 있으면 받지 않는다. 서버 없이 쓰는 로컬 개발 모양이면 할 일이 없다 */
export async function prefetchAccess(want: { targets?: Iterable<string>; persons?: Iterable<string> }, hold?: Pin): Promise<void> {
  if (!remote) return
  const snap = snapshotId
  const targets = [...new Set(want.targets ?? [])].filter(t => !targetCache.has(t) && !hold?.targets.has(t))
  const persons = [...new Set(want.persons ?? [])].filter(p => !personCache.has(p) && !hold?.persons.has(p))
  // 받는 동안 데이터셋이 바뀌면(setAccessTable) 옛 스냅샷의 줄을 캐시에 넣지 않는다
  const keep = <V,>(cache: Map<string, V>, held: Map<string, V> | undefined, key: string, value: V) => {
    if (snap !== snapshotId) throw new Error('snapshot_changed')
    held?.set(key, value)
    remember(cache, key, value)
  }
  const jobs: Array<Promise<void>> = []
  for (let i = 0; i < targets.length; i += BATCH_KEYS) {
    const keys = targets.slice(i, i + BATCH_KEYS)
    jobs.push((async () => {
      const res = await fetch(withSnapshot('/api/measured/access/targets', snap), {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys, limit: FETCH_LIMIT }),
      })
      if (!res.ok) throw failed(res.status)
      const { targets: got } = await res.json() as { targets: Record<string, { total: number; rows: AccessTableRow[] }> }
      for (const key of keys) {
        const t = got[key]
        keep(targetCache, hold?.targets, key, t ? await fetchPages<AccessTableRow>('target', key, snap, { total: t.total, items: t.rows }) : [])
      }
    })())
  }
  for (const person of persons) jobs.push(fetchPages<{ target: string; row: AccessTableRow }>('person', person, snap).then(rows => { keep(personCache, hold?.persons, person, rows) }))
  await Promise.all(jobs)
  if (jobs.length) version++
}

/**
 * compute 가 읽는 접근 표 줄을 서버에서 받아 가며 계산을 끝낸다. compute 는 동기 함수라 아직 못 받은 줄은 빈 목록으로 읽고,
 * 그 줄을 받아 와 다시 계산한다(읽는 줄이 더 늘지 않을 때까지, 최대 rounds 번). 서버 없이 쓰는 모양이면 한 번만 계산한다.
 * compute 는 부작용이 없어야 한다
 */
export async function settleAccess<T>(compute: () => T, rounds = 6): Promise<T> {
  // 이 계산이 받은 줄은 끝날 때까지 캐시 한도로 밀려나지 않게 따로 쥔다
  const hold: Pin = { targets: new Map(), persons: new Map() }
  for (let round = 0; ; round++) {
    const outer = wanted
    const outerPin = pin
    const mine = { targets: new Set<string>(), persons: new Set<string>() }
    wanted = mine
    pin = hold
    let result: T
    try { result = compute() } finally { wanted = outer; pin = outerPin }
    if (!mine.targets.size && !mine.persons.size) return result
    if (round >= rounds) {
      console.warn(`접근 표: ${rounds}번 받고도 줄이 빠진 채 계산했습니다(대상 ${mine.targets.size}, 사람 ${mine.persons.size}개 못 받음)`)
      return result
    }
    await prefetchAccess(mine, hold)
  }
}

export type Need = 'read' | 'write' | 'admin'
export const NEED_LEVEL: Record<Need, AccessLevel> = { read: '읽기', write: '쓰기', admin: '관리' }

/** 수준이 need 이상인가 */
export const reaches = (l: AccessPair | undefined, need: Need): boolean => !!l && (need === 'read' ? l[0] >= 1 : l[1] >= (need === 'write' ? 2 : 3))

/** 가장 높은 수준 이름. 없으면 null */
export const levelName = (l: AccessPair | undefined): AccessLevel | null => (!l ? null : l[1] >= 3 ? '관리' : l[1] >= 2 ? '쓰기' : l[0] >= 1 ? '읽기' : null)

/** need 수준을 준 연동 지점. 새 권한이 확정이면 확정 경로 지점 */
export function pointOf(row: AccessTableRow, need: Need): string | undefined {
  const sure = row.gained?.[NEED_LEVEL[need]]?.certainty === '확정'
  return need === 'read' ? (sure ? row.points?.rs : undefined) ?? row.points?.r : (sure ? row.points?.ws : undefined) ?? row.points?.w
}
