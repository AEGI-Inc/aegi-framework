// 직접 권한을 보유 주체(권한 간선의 시작: 계정, 그룹, 워크스페이스, 역할) 단위로 센다 (#164 2단계, 설계 _briefs/judge-scale-design-20261209.md 1, 2절).
//
// 같은 권한은 대부분 그룹 같은 보유 주체가 받고 사람은 소속으로 물려받는다. 보유 주체마다 닿는 대상과 수준을 한 번만 세어 두고,
// 사람마다는 「어느 계정이 어느 보유 주체에 닿았나」 목록만 든다. 사람 한 명의 대상별 수준 표는 물을 때 그 목록으로 펴서 쓰고 버린다(MatCache).
// 결과(값과 순회 순서)는 directAccess.ts reachedGrants 로 권한 간선마다 펴서 합친 것과 같다:
//   - 한 보유 주체 안의 간선은 grantsOf 순서, 사람 안의 보유 주체는 계정 순서, 소속 펴기(DFS) 순서로 센다
//   - 같은 보유 주체가 계정 둘에 닿아도 둘째는 이미 넣은 대상이라 새 키를 만들지 않고 최댓값만 다시 합친다(순서, 값 그대로)
//   - 역할에서 빠진 구성원을 거친 권한은 그 닿은 줄마다 다르다. 뺄 역할이 있으면 그 간선을 뺀 변형(Holder)을 따로 둔다(뺄 역할 묶음마다 하나, 사람이 나눠 쓴다)
import { ADMIN as ADMIN_BIT, READ as READ_BIT, WRITE as WRITE_BIT, grantUnsure, spreadFresh, type DirectSource, type GrantView } from '../v2/engine/directAccess'
import { Z, acc, get, mx, type Acc, type AccMap } from './access'

/** 수준 비트 → [읽기, 쓰기(2)/관리(3)] */
export const accOf = (bits: number): Acc => acc(bits & READ_BIT ? 1 : 0, bits & ADMIN_BIT ? 3 : bits & WRITE_BIT ? 2 : 0)

/** 보유 주체(또는 그 변형) 하나의 직접 권한. 사람과 상관없어 한 번만 센다. 확정/모름(scan)과 전체(all)는 읽는 규칙이 달라 따로 세지만 권한 간선마다 한 번 편 것으로 같이 센다(편 것은 붙잡지 않는다). 시험이 둘 다 옛 계산과 견준다 */
export class Holder {
  private sureMap?: AccMap
  private unknownSet?: ReadonlySet<string>
  private allMap?: AccMap
  /** key: 같은 보유 주체의 전체는 그 키, 변형은 키와 뺄 역할 번호 */
  constructor(private readonly src: DirectSource, readonly key: string, readonly grants: readonly GrantView[]) {}

  /** 권한 간선이 확정으로 닿는 대상별 수준(불확실 간선과 근거 모름 항목은 뺀다). 대상은 처음 닿은 차례 */
  get sure(): AccMap {
    if (!this.sureMap) this.scan()
    return this.sureMap!
  }
  /** 「모름」 근거가 닿는 대상: 불확실 간선이 닿는 곳 전부, 확정 간선이어도 상한을 확인 못 한 항목 */
  get unknown(): ReadonlySet<string> {
    if (!this.unknownSet) this.scan()
    return this.unknownSet!
  }
  /** 확정과 모름 근거 전부 닿는 대상별 수준(수준 모르는 권한은 읽기). 신원 권한(identityGrant)과 게시 접근 표의 직접 권한 */
  get all(): AccMap {
    if (!this.allMap) this.scan()
    return this.allMap!
  }
  private scan() {
    const sure: AccMap = new Map()
    const unknown = new Set<string>()
    // 확정 항목만 있으면 전체 표는 확정 표와 같은 값, 같은 차례라 한 표를 같이 쓴다. 모름 항목이 처음 나오면 그때까지 확정 표를 복사해 둘로 나눈다
    let all: AccMap | undefined
    for (const g of this.grants) {
      const un = grantUnsure(g)
      // 수준 모르는 권한은 읽기, 테넌트에 걸린 수준 모르는 역할은 그 테넌트 소속 계정을 읽는다고 보지 않는다
      const tenantRole = !g.known && this.src.isTenant(g.to)
      for (const [t, r] of spreadFresh(this.src, g)) {
        if (un || r.reasons.length) {
          unknown.add(t)
          all ??= new Map(sure)
        } else sure.set(t, mx(get(sure, t), accOf(r.bits)))
        if (!all) continue
        if (tenantRole && t !== g.to && this.src.objectClass(t) === 'account') continue
        const bits = g.known ? r.bits : r.bits ? READ_BIT : 0
        if (bits) all.set(t, mx(get(all, t), accOf(bits)))
      }
    }
    this.sureMap = sure
    this.unknownSet = unknown.size ? unknown : NONE
    this.allMap = all ?? sure
  }
}
const NONE: ReadonlySet<string> = new Set()

/** 사람(신원)의 계정 하나가 소속으로 닿은 보유 주체 하나. 닿은 차례대로 둔다 */
export interface Contrib {
  account: string
  holder: Holder
}

/**
 * 사람 한 명의 대상별 확정 수준 표를 물을 때 펴 두는 작은 보관소. 항목 수 합이 한도를 넘으면 오래된 사람부터 버린다.
 * 버려도 다시 펴면 같은 표라 값은 달라지지 않는다. 판정은 사람 하나씩 돌아 같은 사람을 이어서 묻는다.
 * 한도와 상관없이 최근 4명은 남긴다: 방금 편 표를 바로 버리면 같은 사람을 이어 물을 때마다 다시 펴게 되고, 사람 몇 명을 번갈아 묻는 호출도 있다
 */
export class MatCache {
  private readonly m = new Map<Direct, AccMap>()
  private n = 0
  private last?: Direct
  constructor(private readonly budget = 1_000_000) {}
  peek(d: Direct): AccMap | undefined { return this.m.get(d) }
  get(d: Direct): AccMap {
    let v = this.m.get(d)
    if (v) {
      if (this.last !== d) { this.m.delete(d); this.m.set(d, v); this.last = d }
      return v
    }
    v = d.build()
    this.m.set(d, v)
    this.last = d
    this.n += v.size
    while (this.n > this.budget && this.m.size > 4) {
      const [k, old] = this.m.entries().next().value!
      this.m.delete(k)
      this.n -= old.size
    }
    return v
  }
}

/** 보유 주체 색인. 소속 펴기 입력(DirectSource) 하나에 하나, 같은 입력을 쓰는 다른 색인과 나눠 쓴다 */
export class HolderDirect {
  private readonly full = new Map<string, { holder?: Holder; roles: (string | undefined)[] }>()
  /** null: 역할을 빼고 남은 권한이 없는 변형 */
  private readonly variants = new Map<string, Holder | null>()
  readonly mats = new MatCache()
  constructor(readonly src: DirectSource) {}

  private fullOf(q: string) {
    let f = this.full.get(q)
    if (!f) {
      const grants = this.src.grantsOf(q)
      f = grants.length ? { holder: new Holder(this.src, q, grants), roles: [...new Set(grants.map(g => g.roleKey))] } : { roles: [] }
      this.full.set(q, f)
    }
    return f
  }

  /** 보유 주체 q 의 권한. path: 계정에서 q 까지 소속 줄의 구성원. 그 줄 구성원이 빠진 역할의 권한은 뺀다 */
  private holderAt(q: string, members: readonly string[]): Holder | undefined {
    const f = this.fullOf(q)
    if (!f.holder) return undefined
    let cut: number[] | undefined
    if (members.length) {
      for (let i = 0; i < f.roles.length; i++) {
        if (members.some(m => this.src.roleExcluded(f.roles[i], m))) (cut ??= []).push(i)
      }
    }
    if (!cut) return f.holder
    const key = `${q}\u0001${cut.join(',')}`
    let v = this.variants.get(key)
    if (v === undefined) {
      const gone = cut.map(i => f.roles[i])
      const grants = f.holder.grants.filter(g => !gone.includes(g.roleKey))
      v = grants.length ? new Holder(this.src, key, grants) : null
      this.variants.set(key, v)
    }
    return v ?? undefined
  }

  /** 신원(사람)의 계정마다 소속을 펴서 닿는 보유 주체. 누구나 공유는 넣지 않는다(reachedGrants 의 everyone false 와 같은 차례) */
  walk(accounts: readonly string[]): Contrib[] {
    const out: Contrib[] = []
    for (const acct of accounts) {
      // 소속 펴기. 주체마다 처음 닿은 줄 하나의 구성원(역할 제외 판정용)
      const via = new Map<string, string[]>([[acct, []]])
      const st = [acct]
      while (st.length) {
        const x = st.pop()!
        const at = via.get(x)!
        for (const m of this.src.memberOf(x)) {
          if (via.has(m.to)) continue
          via.set(m.to, [...at, x])
          st.push(m.to)
        }
      }
      for (const [q, members] of via) {
        const holder = this.holderAt(q, members)
        if (holder) out.push({ account: acct, holder })
      }
    }
    return out
  }

  direct(key: string, accounts: readonly string[]): Direct {
    return new Direct(this, key, this.walk(accounts))
  }
}

/** 사람(신원) 하나의 직접 권한. 보유 주체 목록만 들고, 수준 표는 물을 때 편다 */
export class Direct {
  readonly sure: SureView
  /** 대상 하나씩 물은 비용(물을 때마다 닿은 보유 주체 수). 표를 펴는 비용(보유 주체 크기의 합)을 넘으면 표를 편다 */
  private cold = 0
  private buildCost?: number
  constructor(private readonly hd: HolderDirect, readonly key: string, readonly contribs: readonly Contrib[]) {
    this.sure = new SureView(this)
  }

  /** 닿은 권한 간선을 reachedGrants 와 같은 차례로(같은 간선이 계정마다 닿으면 그만큼 되풀이) */
  *grants(): Generator<GrantView, void, undefined> {
    for (const c of this.contribs) yield* c.holder.grants
  }
  /** 그 대상에 「모름」 근거가 닿는가 */
  unknownAt(t: string): boolean {
    for (const c of this.contribs) if (c.holder.unknown.has(t)) return true
    return false
  }
  /** 대상에 확정 직접 권한을 받은 계정. 키 순 */
  accountsAt(t: string): string[] {
    const out = new Set<string>()
    for (const c of this.contribs) if (!out.has(c.account) && c.holder.sure.has(t)) out.add(c.account)
    return [...out].sort()
  }
  /** 확정과 모름 근거 전부 닿는 대상별 수준. 새 표를 만든다 */
  reach(): AccMap {
    const m: AccMap = new Map()
    let prev: Holder | undefined
    const seen = new Set<Holder>()
    for (const { holder } of this.contribs) {
      if (holder === prev || seen.has(holder)) continue
      seen.add(holder)
      prev = holder
      for (const [t, l] of holder.all) m.set(t, mx(get(m, t), l))
    }
    return m
  }
  /** reach() 표의 대상 하나 값(없으면 Z). 표를 만들지 않는다 */
  reachAt(t: string): Acc {
    let r: Acc = Z
    for (const { holder } of this.contribs) {
      const a = holder.all.get(t)
      if (a) r = mx(r, a)
    }
    return r
  }
  /** 확정 수준 표를 새로 만든다(대상은 처음 닿은 차례) */
  build(): AccMap {
    const m: AccMap = new Map()
    const seen = new Set<Holder>()
    for (const { holder } of this.contribs) {
      if (seen.has(holder)) continue
      seen.add(holder)
      for (const [t, a] of holder.sure) {
        const cur = m.get(t)
        m.set(t, cur ? mx(cur, a) : a)
      }
    }
    return m
  }
  /** 닿은 보유 주체(같은 것은 한 번). build 가 합치는 차례 */
  holders(): Holder[] {
    const seen = new Set<Holder>()
    for (const { holder } of this.contribs) seen.add(holder)
    return [...seen]
  }
  /** 확정 수준 표의 항목 수가 n 보다 작은가. 표를 펴지 않고 보유 주체 크기의 합(항목 수 위쪽)과 최댓값(아래쪽)으로 가리고, 못 가릴 때만 표를 펴서 센다. table().size < n 과 같은 답 */
  sizeBelow(n: number): boolean {
    const hit = this.hd.mats.peek(this)
    if (hit) return hit.size < n
    let sum = 0
    for (const h of this.holders()) {
      const k = h.sure.size
      if (k >= n) return false
      sum += k
    }
    return sum < n || this.table().size < n
  }
  /**
   * 확정 수준 표의 대상(표 차례)을 항목 수가 n 보다 작을 때만 돌려준다(아니면 undefined). sizeBelow(n) 이 참일 때 Object.keys(table()) 와 같다.
   * 표를 펴지 않고 보유 주체의 대상을 모으다 n 개가 되면 멈춘다
   */
  keysBelow(n: number): string[] | undefined {
    if (n <= 0) return undefined
    const hit = this.hd.mats.peek(this)
    if (hit) return hit.size < n ? [...hit.keys()] : undefined
    const hs = this.holders()
    for (const h of hs) if (h.sure.size >= n) return undefined
    const seen = new Set<string>()
    for (const h of hs) for (const t of h.sure.keys()) {
      seen.add(t)
      if (seen.size >= n) return undefined
    }
    return [...seen]
  }
  /** 확정 수준 표. 보관소에 있으면 그것, 없으면 대상 하나는 보유 주체에서 바로 센다(자주 물으면 보관소에 편다) */
  table(): AccMap { return this.hd.mats.get(this) }
  levelAt(t: string): Acc | undefined {
    const hit = this.hd.mats.peek(this)
    if (hit) return hit.get(t)
    this.cold += this.contribs.length
    if (this.cold > (this.buildCost ??= this.holders().reduce((n, h) => n + h.sure.size, 32))) {
      // 보관소에서 밀려나 다시 펴게 돼도 그때부터 비용을 다시 쌓는다
      this.cold = 0
      return this.hd.mats.get(this).get(t)
    }
    return this.levelNoBuild(t)
  }
  /** levelAt 과 같은 값. 표를 펴지 않고, 물은 비용도 세지 않는다(보관소에 표가 있으면 그것을 읽는다). 한 사람이 같은 대상을 되묻지 않는 호출용 */
  levelNoBuild(t: string): Acc | undefined {
    const hit = this.hd.mats.peek(this)
    if (hit) return hit.get(t)
    let r: Acc | undefined
    for (const { holder } of this.contribs) {
      const a = holder.sure.get(t)
      if (a) r = r ? mx(r, a) : a
    }
    return r
  }
  hasAt(t: string): boolean {
    const hit = this.hd.mats.peek(this)
    if (hit) return hit.has(t)
    for (const { holder } of this.contribs) if (holder.sure.has(t)) return true
    return false
  }
}

/**
 * 사람 한 명의 확정 수준 표를 읽는 모양. 표를 들고 있지 않고 보관소에서 펴 읽는다(판정이 사람마다 표를 쌓아 두지 않게).
 * 예전 Map 과 같은 값, 같은 순회 순서. 읽기 전용
 */
export class SureView extends Map<string, Acc> {
  constructor(readonly d: Direct) { super() }
  override get(k: string): Acc | undefined { return this.d.levelAt(k) }
  override has(k: string): boolean { return this.d.hasAt(k) }
  override get size(): number { return this.d.table().size }
  override keys(): MapIterator<string> { return this.d.table().keys() }
  override values(): MapIterator<Acc> { return this.d.table().values() }
  override entries(): MapIterator<[string, Acc]> { return this.d.table().entries() }
  override [Symbol.iterator](): MapIterator<[string, Acc]> { return this.d.table().entries() }
  override forEach(fn: (v: Acc, k: string, m: Map<string, Acc>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.d.table()) fn.call(thisArg, v, k, this)
  }
  override set(): never { throw new Error('읽기 전용 표') }
  override delete(): never { throw new Error('읽기 전용 표') }
  override clear(): never { throw new Error('읽기 전용 표') }
}

/** get(m, t) 와 같은 값. 확정 직접 권한 표(SureView)는 표를 펴지 않고 보유 주체에서 바로 읽는다 */
export const levelOf = (m: AccMap, t: string): Acc => (m instanceof SureView ? m.d.levelNoBuild(t) : m.get(t)) ?? Z

/** m.size < n. 확정 직접 권한 표(SureView)는 표를 펴지 않고 가린다 */
export const sizeBelow = (m: AccMap, n: number): boolean => (m instanceof SureView ? m.d.sizeBelow(n) : m.size < n)

/** 보유 주체마다 live 에 든 대상. live 집합이 같으면 한 번만 센다 */
const liveKeys = new WeakMap<Holder, { live: ReadonlySet<string>; keys: string[] }>()
const keysIn = (h: Holder, live: ReadonlySet<string>): string[] => {
  const c = liveKeys.get(h)
  if (c?.live === live) return c.keys
  const keys: string[] = []
  if (h.sure.size < live.size) { for (const x of h.sure.keys()) if (live.has(x)) keys.push(x) } else for (const x of live) if (h.sure.has(x)) keys.push(x)
  liveKeys.set(h, { live, keys })
  return keys
}
const liveOrder = new WeakMap<ReadonlySet<string>, Map<string, number>>()
const orderIn = (live: ReadonlySet<string>): Map<string, number> => {
  let m = liveOrder.get(live)
  if (!m) { m = new Map(); let i = 0; for (const x of live) m.set(x, i++); liveOrder.set(live, m) }
  return m
}

/**
 * live 가운데 직접 권한 표 m 에 든 대상을 파생 접근이 처음 보는 차례로. 표가 live 보다 작으면 표 차례, 아니면 live 차례.
 * 확정 직접 권한 표(SureView)는 표를 펴지 않고 보유 주체에서 바로 본다
 */
export function liveIn(m: AccMap, live: ReadonlySet<string>): string[] {
  if (!(m instanceof SureView)) {
    const out: string[] = []
    if (m.size < live.size) { for (const x of m.keys()) if (live.has(x)) out.push(x) } else for (const x of live) if (m.has(x)) out.push(x)
    return out
  }
  const keys = m.d.keysBelow(live.size)
  if (keys) return keys.filter(x => live.has(x))
  const found = new Set<string>()
  for (const h of m.d.holders()) for (const x of keysIn(h, live)) found.add(x)
  if (found.size < 2) return [...found]
  const at = orderIn(live)
  return [...found].sort((a, b) => at.get(a)! - at.get(b)!)
}

/**
 * 확정 수준이 쓰기 이상인 대상 가운데 keys 에 있는 것마다 fn 을 부른다(같은 대상을 여러 번 불러도 된다). 표 전체를 펴 보지 않고 보유 주체에서 바로 본다.
 * 사람 표 값은 보유 주체 값의 최댓값이라 어느 보유 주체든 쓰기 이상이면 표도 쓰기 이상이다. 항목 적은 쪽을 훑는다
 */
export function eachSureWriter(m: AccMap, keys: ReadonlyMap<string, unknown>, fn: (t: string) => void): void {
  if (!(m instanceof SureView)) {
    if (m.size < keys.size) { for (const [t, l] of m) if (l[1] >= 2 && keys.has(t)) fn(t) }
    else for (const t of keys.keys()) if (get(m, t)[1] >= 2) fn(t)
    return
  }
  const hs = m.d.holders()
  let sum = 0
  for (const h of hs) sum += h.sure.size
  if (sum < keys.size) {
    for (const h of hs) for (const [t, l] of h.sure) if (l[1] >= 2 && keys.has(t)) fn(t)
  } else {
    for (const t of keys.keys()) for (const h of hs) if ((h.sure.get(t)?.[1] ?? 0) >= 2) { fn(t); break }
  }
}

/**
 * 대상 → 그 대상에 직접 권한을 주는 보유 주체 → 사람 역색인. 대상마다 사람 전원의 표를 훑지 않고 보유 주체로 푼다.
 * 사람 목록이 정해져 있고 사람마다 Direct 를 물어 만든다
 */
export class HolderIndex {
  private people?: Map<Holder, string[]>
  private targets?: Map<string, Holder[]>
  constructor(private readonly persons: readonly string[], private readonly directOf: (p: string) => Direct) {}

  private build() {
    const people = new Map<Holder, string[]>()
    for (const p of this.persons) {
      for (const { holder } of this.directOf(p).contribs) {
        const list = people.get(holder)
        if (!list) people.set(holder, [p])
        else if (list[list.length - 1] !== p) list.push(p)
      }
    }
    const targets = new Map<string, Holder[]>()
    for (const h of people.keys()) {
      for (const t of h.sure.keys()) {
        const list = targets.get(t)
        if (list) list.push(h)
        else targets.set(t, [h])
      }
    }
    this.people = people
    this.targets = targets
  }

  /** 역색인을 놓는다. 다음에 물으면 build 가 다시 만든다 */
  release(): void {
    this.people = undefined
    this.targets = undefined
  }

  /** 대상 t 의 확정 직접 수준을 받은 사람과 수준(사람마다 보유 주체 수준의 최댓값 = 예전 사람 표의 t 값). 누구나 공유는 따로라 넣지 않는다 */
  at(t: string): Map<string, Acc> {
    if (!this.people) this.build()
    const m = new Map<string, Acc>()
    for (const h of this.targets!.get(t) ?? []) {
      const a = h.sure.get(t)!
      for (const p of this.people!.get(h)!) {
        const cur = m.get(p)
        m.set(p, cur ? mx(cur, a) : a)
      }
    }
    return m
  }
}
