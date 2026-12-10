// 게시 접근 표 v2: 보유 주체(권한 간선의 시작) 단위로 싣고, 사람 줄과 대상 줄은 물을 때 푼다 (#164 2단계, 설계 3, 4절)
//
// 사람 × 대상 표는 사람 수의 제곱으로 커진다. 같은 권한은 그룹, 워크스페이스 같은 보유 주체가 받고 사람은 소속으로 물려받으므로
//   - 보유 주체 줄: 보유 주체 × 대상의 직접 수준(direct, directSure)
//   - 소속 줄: 사람의 계정이 소속으로 닿은 보유 주체(닿은 차례)
//   - 예외 줄: 보유 주체로 만들 수 없는 값(파생 접근, 연동 지점, 신규 권한)이 있는 사람 × 대상
// 만 싣는다. 사람 줄 = 그 사람 보유 주체 수준의 최댓값(칸마다) + 예외 줄. v1 접근 표(accessTable.ts)의 줄과 순서까지 같다.
// 화면은 접근을 계산하지 않는다(R-judge-in-engine). 푸는 일은 판정 값을 펼치는 것이라 이 모듈이 서버와 시험, 로컬 개발이 같이 쓴다.
// 브라우저 번들에도 들어가므로 node 모듈과 판정 모듈을 가져오지 않는다.

export type Pair = [number, number]
export type AccessLevelName = '읽기' | '쓰기' | '관리'

export interface AccessGainRow {
  certainty: '확정' | '미확정'
  reasons?: string[]
  share?: true
}

/** 사람 한 줄. contract.ts AccessTableRow 와 같은 모양 */
export interface AccessRow {
  person: string
  direct?: Pair
  directSure?: Pair
  derived?: Pair
  derivedSure?: Pair
  points?: { r?: string; w?: string; rs?: string; ws?: string }
  gained?: Partial<Record<AccessLevelName, AccessGainRow>>
}

/** 보유 주체로 만들 수 없는 칸. 없는 칸은 싣지 않는다 */
export type AccessException = Omit<AccessRow, 'person' | 'direct' | 'directSure'>

/** 보유 주체 × 대상. direct: 확정과 모름 근거 전부, sure: 확정만 */
export interface HolderRow { holder: string; target: string; direct: Pair; directSure: Pair }
/** 사람의 계정 하나가 소속으로 닿은 보유 주체. ord 는 사람 안의 닿은 차례 */
export interface MemberRow { person: string; ord: number; account: string; holder: string }
export interface ExceptionRow { person: string; target: string; row: AccessException }

/** 게시하는 쪽이 내는 줄들. 큰 규모에서는 한꺼번에 만들지 않고 하나씩 낸다 */
export interface AccessV2Rows {
  holders(): Iterable<HolderRow>
  members(): Iterable<MemberRow>
  exceptions(): Iterable<ExceptionRow>
  /** 계정이 둘 이상인 사람의 계정(대표 계정 키 포함, 키 순) */
  accounts(): Record<string, string[]>
}

/** 사람 줄과 대상 줄을 풀 때 읽는 저장소. SQLite(서버)와 메모리(로컬 개발, 시험)가 구현한다 */
type Async<T> = T | Promise<T>
export interface AccessSource {
  /** 사람의 보유 주체들이 대상마다 주는 수준의 최댓값. 보유 주체 줄이 있는 대상만(순서 무관) */
  personLevels(person: string): Async<Array<{ target: string; direct: Pair; sure: Pair }>>
  personExceptions(person: string): Async<ExceptionRow[]>
  /** 대상에 닿는 사람마다 그 사람 보유 주체 수준의 최댓값(순서 무관) */
  targetLevels(target: string): Async<Array<{ person: string; direct: Pair; sure: Pair }>>
  targetExceptions(target: string): Async<ExceptionRow[]>
  accounts(): Async<Record<string, string[]>>
}

/** 값을 바로 돌려주는 저장소(메모리). 화면이 동기로 읽을 때 쓴다 */
export interface SyncAccessSource extends AccessSource {
  personLevels(person: string): Array<{ target: string; direct: Pair; sure: Pair }>
  personExceptions(person: string): ExceptionRow[]
  targetLevels(target: string): Array<{ person: string; direct: Pair; sure: Pair }>
  targetExceptions(target: string): ExceptionRow[]
  accounts(): Record<string, string[]>
}

/** 게시 접근 표 v2 의 로컬 개발 모양(derived.json). 서버를 거치지 않고 클라이언트가 같은 모듈로 푼다 */
export interface AccessV2File {
  version: 2
  /** 보유 주체 → 대상 → [direct, directSure] */
  holders: Record<string, Record<string, [Pair, Pair]>>
  /** 사람 → [계정, 보유 주체] 목록(닿은 차례) */
  members: Record<string, Array<[string, string]>>
  /** 사람 → 대상 → 예외 칸 */
  exceptions: Record<string, Record<string, AccessException>>
  accounts?: Record<string, string[]>
}

/** 게시본(서버 API)을 쓰는 표시. 줄은 싣지 않고 계정 묶음만 싣는다 */
export interface AccessV2Meta { version: 2; accounts?: Record<string, string[]> }

const some = (a: readonly number[]) => a[0] > 0 || a[1] > 0
export const pairOf = (a: readonly number[]): Pair => [a[0], a[1]]
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const maxPair = (a: Pair, b: Pair): Pair => [a[0] > b[0] ? a[0] : b[0], a[1] > b[1] ? a[1] : b[1]]

/** 판정 값(derived, derivedSure, points, gained)에서 예외 칸을 만든다. accessTable() 이 줄에 싣는 것과 같은 칸, 같은 차례. 없으면 undefined */
export function exceptionOf(x: {
  derived: readonly number[]; derivedSure: readonly number[]
  points: { r?: string; w?: string; rs?: string; ws?: string }
  gained: Partial<Record<AccessLevelName, AccessGainRow>>
}): AccessException | undefined {
  const e: AccessException = {}
  if (some(x.derived)) e.derived = pairOf(x.derived)
  if (some(x.derivedSure)) e.derivedSure = pairOf(x.derivedSure)
  if (Object.keys(x.points).length) e.points = { ...x.points }
  if (Object.keys(x.gained).length) e.gained = Object.fromEntries(Object.entries(x.gained).map(([l, g]) => [l, { ...g, ...(g.reasons ? { reasons: [...g.reasons] } : {}) }]))
  return Object.keys(e).length ? e : undefined
}

/** 직접 수준과 예외 칸으로 사람 줄 하나를 만든다. 칸이 하나도 없으면 줄이 없다. 칸 차례는 accessTable() 과 같다 */
function rowOf(person: string, level: { direct: Pair; sure: Pair } | undefined, ex: AccessException | undefined): AccessRow | undefined {
  const row: AccessRow = { person }
  if (level && some(level.direct)) row.direct = level.direct
  if (level && some(level.sure)) row.directSure = level.sure
  if (ex?.derived) row.derived = ex.derived
  if (ex?.derivedSure) row.derivedSure = ex.derivedSure
  if (ex?.points) row.points = ex.points
  if (ex?.gained) row.gained = ex.gained
  return Object.keys(row).length > 1 ? row : undefined
}

/** 사람이 닿는 모든 대상의 줄을 만든다(보유 주체 수준과 예외 줄을 합친다). 대상 키 순 */
export function buildPersonRows(person: string, levels: Array<{ target: string; direct: Pair; sure: Pair }>, exceptions: ExceptionRow[]): Array<{ target: string; row: AccessRow }> {
  const lv = new Map(levels.map(l => [l.target, l]))
  const ex = new Map(exceptions.map(e => [e.target, e.row]))
  const out: Array<{ target: string; row: AccessRow }> = []
  for (const target of [...new Set([...lv.keys(), ...ex.keys()])].sort(cmp)) {
    const row = rowOf(person, lv.get(target), ex.get(target))
    if (row) out.push({ target, row })
  }
  return out
}

/** 대상에 닿는 모든 사람의 줄을 만든다. 사람 키 순 */
export function buildTargetRows(levels: Array<{ person: string; direct: Pair; sure: Pair }>, exceptions: ExceptionRow[]): AccessRow[] {
  const lv = new Map(levels.map(l => [l.person, l]))
  const ex = new Map(exceptions.map(e => [e.person, e.row]))
  const out: AccessRow[] = []
  for (const person of [...new Set([...lv.keys(), ...ex.keys()])].sort(cmp)) {
    const row = rowOf(person, lv.get(person), ex.get(person))
    if (row) out.push(row)
  }
  return out
}

/** 사람이 닿는 모든 대상의 줄. 대상 키 순. v1 rowsOfPerson 과 같다 */
export async function personAccess(src: AccessSource, person: string): Promise<Array<{ target: string; row: AccessRow }>> {
  const [levels, exceptions] = await Promise.all([src.personLevels(person), src.personExceptions(person)])
  return buildPersonRows(person, levels, exceptions)
}

/** 대상에 닿는 모든 사람의 줄. 사람 키 순. v1 accessRows 와 같다 */
export async function targetAccess(src: AccessSource, target: string): Promise<AccessRow[]> {
  const [levels, exceptions] = await Promise.all([src.targetLevels(target), src.targetExceptions(target)])
  return buildTargetRows(levels, exceptions)
}

/** 게시하는 줄들을 로컬 개발 모양(AccessV2File)으로 모은다. 메모리에 다 올리므로 작은 데이터셋과 시험만 쓴다 */
export function accessV2File(rows: AccessV2Rows): AccessV2File {
  const holders: AccessV2File['holders'] = {}
  for (const h of rows.holders()) (holders[h.holder] ??= {})[h.target] = [h.direct, h.directSure]
  const members: AccessV2File['members'] = {}
  for (const m of [...rows.members()].sort((a, b) => cmp(a.person, b.person) || a.ord - b.ord)) (members[m.person] ??= []).push([m.account, m.holder])
  const exceptions: AccessV2File['exceptions'] = {}
  for (const e of rows.exceptions()) (exceptions[e.person] ??= {})[e.target] = e.row
  const accounts = rows.accounts()
  return { version: 2, holders, members, exceptions, ...(Object.keys(accounts).length ? { accounts } : {}) }
}

export const isAccessV2File = (raw: unknown): raw is AccessV2File => {
  const t = raw as Partial<AccessV2File> | null | undefined
  return !!t && typeof t === 'object' && t.version === 2 && !!t.holders && !!t.members && !!t.exceptions
}

/** AccessV2File 을 읽는 메모리 저장소. 색인은 처음 물을 때 한 번 만든다 */
export function memorySource(file: AccessV2File): SyncAccessSource {
  let personsOf: Map<string, string[]> | undefined
  let holdersAt: Map<string, string[]> | undefined
  let exceptionsAt: Map<string, ExceptionRow[]> | undefined
  const index = () => {
    if (personsOf) return
    personsOf = new Map()
    for (const [person, list] of Object.entries(file.members)) {
      for (const holder of new Set(list.map(m => m[1]))) {
        const ps = personsOf.get(holder)
        if (ps) ps.push(person)
        else personsOf.set(holder, [person])
      }
    }
    holdersAt = new Map()
    for (const [holder, targets] of Object.entries(file.holders)) {
      for (const t of Object.keys(targets)) {
        const hs = holdersAt.get(t)
        if (hs) hs.push(holder)
        else holdersAt.set(t, [holder])
      }
    }
    exceptionsAt = new Map()
    for (const [person, targets] of Object.entries(file.exceptions)) {
      for (const [target, row] of Object.entries(targets)) {
        const es = exceptionsAt.get(target)
        if (es) es.push({ person, target, row })
        else exceptionsAt.set(target, [{ person, target, row }])
      }
    }
  }
  return {
    personLevels(person) {
      const out = new Map<string, { target: string; direct: Pair; sure: Pair }>()
      for (const holder of new Set((file.members[person] ?? []).map(m => m[1]))) {
        for (const [target, [direct, sure]] of Object.entries(file.holders[holder] ?? {})) {
          const cur = out.get(target)
          if (cur) { cur.direct = maxPair(cur.direct, direct); cur.sure = maxPair(cur.sure, sure) }
          else out.set(target, { target, direct, sure })
        }
      }
      return [...out.values()]
    },
    personExceptions: person => Object.entries(file.exceptions[person] ?? {}).map(([target, row]) => ({ person, target, row })),
    targetLevels(target) {
      index()
      const out = new Map<string, { person: string; direct: Pair; sure: Pair }>()
      for (const holder of holdersAt!.get(target) ?? []) {
        const [direct, sure] = file.holders[holder][target]
        for (const person of personsOf!.get(holder) ?? []) {
          const cur = out.get(person)
          if (cur) { cur.direct = maxPair(cur.direct, direct); cur.sure = maxPair(cur.sure, sure) }
          else out.set(person, { person, direct, sure })
        }
      }
      return [...out.values()]
    },
    targetExceptions(target) {
      index()
      return exceptionsAt!.get(target) ?? []
    },
    accounts: () => file.accounts ?? {},
  }
}
