// 위협 판정의 접근 수준 계산. [읽기, 쓰기(2)/관리(3)] 한 쌍으로 센다(judge.ts, derived.ts)
import type { Level } from './judge'

export type Acc = readonly [number, number]
// 수준 쌍은 값이 몇 안 돼(읽기 0~1, 쓰기 0~3) 같은 값은 얼린 배열 하나를 같이 쓴다. 쌍은 고치지 않고 새로 고른다. 범위 밖 값도 얼린 새 배열(고치는 실수가 늘 같은 자리에서 드러나게)
const ACC: readonly (readonly Acc[])[] = [0, 1, 2, 3].map(a => [0, 1, 2, 3].map(b => Object.freeze([a, b]) as unknown as Acc))
export const acc = (a: number, b: number): Acc => ACC[a]?.[b] ?? (Object.freeze([a, b]) as unknown as Acc)
export const Z: Acc = acc(0, 0)
export const L: Record<Level, Acc> = { read: acc(1, 0), write: acc(1, 2), admin: acc(1, 3), post: acc(0, 2) }
export const mx = (a: Acc, b: Acc): Acc => (a[0] >= b[0] && a[1] >= b[1] ? a : b[0] >= a[0] && b[1] >= a[1] ? b : acc(Math.max(a[0], b[0]), Math.max(a[1], b[1])))
export const mn = (a: Acc, b: Acc): Acc => (a[0] <= b[0] && a[1] <= b[1] ? a : b[0] <= a[0] && b[1] <= a[1] ? b : acc(Math.min(a[0], b[0]), Math.min(a[1], b[1])))
export const eq = (a: Acc, b: Acc) => a[0] === b[0] && a[1] === b[1]
export type AccMap = Map<string, Acc>
export const get = (m: AccMap | undefined, k: string): Acc => m?.get(k) ?? Z
