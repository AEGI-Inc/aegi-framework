/**
 * 접근 표 v2 읽기 API (/api/measured/access/*). 같은 서버 프로세스가 SQLite 의 보유 주체 줄, 소속 줄, 예외 줄에서
 * 사람 하나, 대상 하나를 풀어 v1 접근 표와 같은 줄(AccessTableRow)로 돌려준다. 푸는 규칙은 엔진 accessV2.ts 가 정한다(R-judge-in-engine).
 * 브라우저는 필요한 사람, 대상만 쪽으로 받는다. 표 전체를 내려받지 않는다.
 *
 *   GET  access/person?key=&offset=&limit=   사람(대표 계정 키)이 닿는 대상 줄. 대상 키 순
 *   GET  access/target?key=&offset=&limit=   대상에 닿는 사람 줄. 사람 키 순
 *   POST access/targets {keys, limit?}       대상 여럿의 첫 쪽을 한 번에
 *   GET  access/accounts[?key=]              계정이 둘 이상인 사람의 계정(key 가 없으면 전부)
 *
 * snapshot=(POST targets 는 쿼리나 본문 snapshot)이 지금 머리 스냅샷과 다르면 409 snapshot_changed(view/object, view/part 와 같다). 없으면 지금 스냅샷
 */
import { accessSourceOf } from './accessV2Source'
import { personAccess, targetAccess, type AccessRow } from '../../engine/src/detection/threat/accessV2.ts'
import type { D1Like } from './exceptions'
import { currentSnapshotId } from './snapshotGraph'

const DEFAULT_LIMIT = 2000
const MAX_LIMIT = 20000
const MAX_KEYS = 200
const MAX_KEY_CHARS = 512

type Json = (status: number, body: Record<string, unknown>) => Response

/** 쪽을 넘기는 요청이 같은 사람, 대상을 다시 풀지 않게 마지막 몇 개를 둔다(스냅샷이 바뀌면 열쇠가 달라진다) */
const recent = new Map<string, unknown[]>()
const RECENT_MAX = 8
async function cached<T>(key: string, load: () => Promise<T[]>): Promise<T[]> {
  const hit = recent.get(key)
  if (hit) { recent.delete(key); recent.set(key, hit); return hit as T[] }
  const rows = await load()
  recent.set(key, rows)
  while (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value!)
  return rows
}

const pageOf = (url: URL) => {
  const offset = Number(url.searchParams.get('offset') ?? '0')
  const limit = Number(url.searchParams.get('limit') ?? String(DEFAULT_LIMIT))
  return {
    offset: Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), MAX_LIMIT) : DEFAULT_LIMIT,
  }
}
const keyOf = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= MAX_KEY_CHARS ? v : null)

/** subPath: access/ 뒤의 경로. 인증은 부르는 쪽(measured.ts)이 끝냈다 */
export async function handleAccess(request: Request, url: URL, subPath: string, db: D1Like, json: Json): Promise<Response> {
  const snapshotId = await currentSnapshotId(db)
  if (!snapshotId) return json(404, { error: 'not_published' })
  const expected = url.searchParams.get('snapshot')
  if (expected && expected !== snapshotId) return json(409, { error: 'snapshot_changed' })
  const src = accessSourceOf(db, snapshotId)
  if (subPath === 'accounts') {
    const key = url.searchParams.get('key')
    const accounts = await src.accounts()
    return json(200, { snapshot_id: snapshotId, accounts: key ? (accounts[key] ? { [key]: accounts[key] } : {}) : accounts })
  }
  if (subPath === 'person' || subPath === 'target') {
    const key = keyOf(url.searchParams.get('key'))
    if (!key) return json(400, { error: 'bad_request' })
    const { offset, limit } = pageOf(url)
    if (subPath === 'person') {
      const all = await cached(`${snapshotId}\u0001p\u0001${key}`, () => personAccess(src, key))
      return json(200, { snapshot_id: snapshotId, key, total: all.length, offset, items: all.slice(offset, offset + limit) })
    }
    const all = await cached<AccessRow>(`${snapshotId}\u0001t\u0001${key}`, () => targetAccess(src, key))
    return json(200, { snapshot_id: snapshotId, key, total: all.length, offset, items: all.slice(offset, offset + limit) })
  }
  if (subPath === 'targets') {
    let body: { keys?: unknown; limit?: unknown; snapshot?: unknown }
    try { body = (await request.json()) as typeof body } catch { return json(400, { error: 'bad_request' }) }
    if (typeof body.snapshot === 'string' && body.snapshot && body.snapshot !== snapshotId) return json(409, { error: 'snapshot_changed' })
    const keys = Array.isArray(body.keys) ? [...new Set(body.keys.map(keyOf))] : null
    if (!keys || keys.length > MAX_KEYS || keys.some(k => k === null)) return json(400, { error: 'bad_request' })
    const limit = typeof body.limit === 'number' && body.limit > 0 ? Math.min(Math.floor(body.limit), MAX_LIMIT) : DEFAULT_LIMIT
    const targets: Record<string, { total: number; rows: AccessRow[] }> = {}
    for (const key of keys as string[]) {
      const all = await cached<AccessRow>(`${snapshotId}\u0001t\u0001${key}`, () => targetAccess(src, key))
      targets[key] = { total: all.length, rows: all.slice(0, limit) }
    }
    return json(200, { snapshot_id: snapshotId, targets })
  }
  return json(404, { error: 'not_found' })
}
