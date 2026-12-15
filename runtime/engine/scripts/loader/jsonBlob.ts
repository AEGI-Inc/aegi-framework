/**
 * 큰 스냅샷 JSON 열(snap_blast_radius, snap_effective_access, snap_access_exceptions)을
 * SQLite BLOB(deflate-raw)으로 압축 저장하고 읽을 때 푼다.
 * 기존 평문 TEXT 행은 그대로 통과시켜 이전 DB 와 호환한다.
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export type PackedJson = string | Uint8Array

/** JSON 값(또는 이미 직렬화된 문자열)을 deflate-raw(level 1: 빠른 쓰기 + 높은 압축률) BLOB 으로 묶는다 */
export function packJson(value: unknown): Uint8Array {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return deflateRawSync(Buffer.from(text, 'utf8'), { level: 1 })
}

/** 평문 TEXT 또는 압축 BLOB 을 JSON 문자열로 푼다 */
export function unpackJsonText(raw: PackedJson): string {
  if (typeof raw === 'string') return raw
  return inflateRawSync(raw).toString('utf8')
}

/** 평문 TEXT 또는 압축 BLOB 을 파싱된 객체로 돌려준다 */
export function unpackJson<T = unknown>(raw: PackedJson): T {
  return JSON.parse(unpackJsonText(raw)) as T
}
