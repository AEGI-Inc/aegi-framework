import os from 'node:os'
import { loadEnv } from './env.ts'

export const MIN_CHILD_HEAP_MB = 2048
export const MAX_CHILD_HEAP_MB = 16384
const DEFAULT_HEAP_RATIO = 0.6
const LOW_MEMORY_BYTES = 8 * 1024 * 1024 * 1024
const BYTES_PER_MB = 1024 * 1024
const BYTES_PER_GB = 1024 * 1024 * 1024

export interface HeapResolveOptions {
  env?: Record<string, string | undefined>
  nodeOptions?: string
  totalMemBytes?: number
}

export interface NormalizeChildArgv {
  argv: string[]
  heapLimitMb: number | null
  totalMemGb: number
  lowMemory: boolean
}

function readNodeOptions(opts?: HeapResolveOptions): string {
  return opts?.nodeOptions ?? opts?.env?.NODE_OPTIONS ?? process.env.NODE_OPTIONS ?? ''
}

function totalMemoryBytes(opts?: HeapResolveOptions): number {
  const constrained = process.constrainedMemory()
  return opts?.totalMemBytes ?? Math.min(os.totalmem(), constrained > 0 ? constrained : Infinity)
}

function autoHeapMb(totalMemBytes: number): number {
  const totalMb = totalMemBytes / BYTES_PER_MB
  return Math.min(MAX_CHILD_HEAP_MB, Math.max(MIN_CHILD_HEAP_MB, Math.round(totalMb * DEFAULT_HEAP_RATIO)))
}

/**
 * 정규화·판정 자식 프로세스의 `--max-old-space-size`(MB)를 결정한다.
 * 1) NODE_OPTIONS 에 이미 `--max-old-space-size` 가 있으면 null(건드리지 않음)
 * 2) `.env` 또는 환경 변수 `AEGI_MAX_HEAP_MB` 가 양의 정수면 그 값
 * 3) 그 외는 PC 메모리의 60%를 [2048, 16384]MB 범위로 자른 값
 */
export function resolveMaxHeapMb(opts?: HeapResolveOptions): number | null {
  const nodeOptions = readNodeOptions(opts)
  if (/--max[-_]old[-_]space[-_]size(?:=|\s|$)/.test(nodeOptions)) return null

  const env = opts?.env ?? loadEnv()
  const raw = env.AEGI_MAX_HEAP_MB ?? process.env.AEGI_MAX_HEAP_MB
  if (raw !== undefined) {
    const trimmed = raw.trim()
    const parsed = Number(trimmed)
    if (/^[1-9]\d*$/.test(trimmed) && Number.isSafeInteger(parsed)) return parsed
    if (trimmed) process.emitWarning('AEGI_MAX_HEAP_MB에는 양의 정수(MB)를 지정하세요. 자동 힙 한도를 사용합니다.', { code: 'AEGI_INVALID_HEAP_LIMIT' })
  }

  const totalMemBytes = totalMemoryBytes(opts)
  return autoHeapMb(totalMemBytes)
}

/** 규모 예측 비교용 실효 힙 한도(MB). NODE_OPTIONS 에 설정된 값이 있으면 그 값을 우선 읽는다. */
export function effectiveMaxHeapMb(opts?: HeapResolveOptions): number {
  const resolved = resolveMaxHeapMb(opts)
  if (resolved !== null) return resolved
  const nodeOptions = readNodeOptions(opts)
  const m = /--max[-_]old[-_]space[-_]size(?:=|\s+)(\d+)/.exec(nodeOptions)
  if (m && Number(m[1]) > 0) return Number(m[1])
  return autoHeapMb(totalMemoryBytes(opts))
}

/** 정규화·판정 자식 프로세스의 argv 앞에 필요 시 `--max-old-space-size=<MB>` 를 붙인다. */
export function buildNormalizeChildArgv(baseArgv: string[], opts?: HeapResolveOptions): NormalizeChildArgv {
  const totalMemBytes = totalMemoryBytes(opts)
  const rawGb = totalMemBytes / BYTES_PER_GB
  const totalMemGb = Math.round(rawGb * 10) / 10
  const lowMemory = totalMemBytes < LOW_MEMORY_BYTES
  const heapLimitMb = resolveMaxHeapMb({ ...opts, totalMemBytes })
  const argv = heapLimitMb !== null ? [`--max-old-space-size=${heapLimitMb}`, ...baseArgv] : [...baseArgv]
  return { argv, heapLimitMb, totalMemGb, lowMemory }
}

/**
 * 우리가 Node 를 직접 띄우지 않는 자식(Python 판정기가 다시 띄우는 Node)에 넘길 NODE_OPTIONS.
 * argv 에 붙이는 것과 같은 힙 한도를 덧붙이고, 이미 있던 옵션은 그대로 둔다. 힙 한도가 이미 있으면 건드리지 않는다.
 * 넘길 것이 없으면 undefined
 */
export function nodeOptionsWithHeap(opts?: HeapResolveOptions): string | undefined {
  const current = readNodeOptions(opts).trim()
  const heapLimitMb = resolveMaxHeapMb(opts)
  if (heapLimitMb === null) return current || undefined
  return `${current} --max-old-space-size=${heapLimitMb}`.trim()
}

/** 정규화·판정 자식 프로세스 실행 시 남길 메모리 한도 로그 문구를 만든다. */
export function formatHeapLimitLog(info: Pick<NormalizeChildArgv, 'heapLimitMb' | 'totalMemGb' | 'lowMemory'>, opts?: HeapResolveOptions): string {
  const gbLabel = Number.isInteger(info.totalMemGb) ? String(info.totalMemGb) : info.totalMemGb.toFixed(1)
  const mbLabel = info.heapLimitMb !== null ? `${info.heapLimitMb}MB` : `${effectiveMaxHeapMb(opts)}MB (NODE_OPTIONS)`
  const warn = info.lowMemory ? ' — PC 메모리가 작아 큰 테넌트는 분석 중 멈출 수 있습니다' : ''
  return `분석 프로세스 메모리 한도 ${mbLabel} (PC 메모리 ${gbLabel}GB)${warn}`
}
