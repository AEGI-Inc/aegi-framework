/**
 * 파일에서 읽은 값 가운데 같은 것을 한 벌만 둔다. JSON.parse 는 같은 키 문자열과 같은 참조(references), 출처(source) 객체를 나올 때마다 새로 만든다.
 * 문자열은 모두, 객체와 배열은 원소의 둘째 층 아래부터(canonical.references, canonical.source …) 내용이 같으면 나눠 쓴다.
 * 나눠 쓰는 객체는 얼린다. 한 곳에서 고치면 같은 값을 쓰는 다른 객체까지 바뀌므로, 고치려는 코드는 조용히 틀리지 않고 바로 던진다
 */
export interface ShareLimits {
  /** 세대 하나가 기억하는 문자열 수 */
  strings?: number
  /** 세대 하나가 기억하는 객체 수. 내용 글(JSON)이 열쇠라 문자열보다 작게 둔다 */
  nodes?: number
}

/** 원소(0), canonical·fixture_meta(1) 는 원소마다 다르고 만든 뒤 칸을 더하는 코드가 있어 나누지 않는다 */
const SHARED_FROM_DEPTH = 2

/** 최근에 쓴 값만 기억하는 두 세대 표. 서로 다른 값이 많아도 표가 limit 의 두 배를 넘지 않는다. 잊은 값은 한 벌 더 생길 뿐 내용은 같다 */
class RecentMap<V> {
  private now = new Map<string, V>()
  private old = new Map<string, V>()
  constructor(private readonly limit: number) {}

  get(key: string): V | undefined {
    const hit = this.now.get(key)
    if (hit !== undefined) return hit
    const kept = this.old.get(key)
    if (kept !== undefined) this.set(key, kept)
    return kept
  }

  set(key: string, value: V): void {
    if (this.now.size >= this.limit) {
      this.old = this.now
      this.now = new Map()
    }
    this.now.set(key, value)
  }
}

export function createValueSharer(limits: ShareLimits = {}): <T>(item: T) => T {
  const strings = new RecentMap<string>(limits.strings ?? 4_000_000)
  const nodes = new RecentMap<object>(limits.nodes ?? 200_000)
  const share = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') {
      const had = strings.get(v)
      if (had !== undefined) return had
      strings.set(v, v)
      return v
    }
    if (v === null || typeof v !== 'object') return v
    // 키 차례까지 같아야 같은 값이다(다시 쓸 때 바이트가 같아야 한다)
    const key = depth >= SHARED_FROM_DEPTH ? JSON.stringify(v) : undefined
    const had = key === undefined ? undefined : nodes.get(key)
    if (had) return had
    const o = v as Record<string, unknown>
    for (const k of Object.keys(o)) {
      const next = share(o[k], depth + 1)
      if (next !== o[k] || typeof next === 'string') o[k] = next
    }
    if (key !== undefined) nodes.set(key, Object.freeze(o))
    return o
  }
  return item => share(item, 0) as typeof item
}
