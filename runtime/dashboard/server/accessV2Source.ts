/** 접근 표 v2 의 SQLite(D1) 저장소. snap_access_* 표를 질의해 엔진 accessV2.ts 가 풀 재료(보유 주체 수준의 최댓값, 예외 줄)를 낸다 */
import type { AccessException, AccessSource, ExceptionRow, Pair } from '../../engine/src/detection/threat/accessV2.ts'
import { unpackJson, type PackedJson } from '../../engine/scripts/loader/jsonBlob.ts'
import type { D1Like } from './exceptions'
import { resolveDoc } from './snapshotBundle'

interface LevelRow { dr: number; dw: number; sr: number; sw: number }
const pair = (r: number, w: number): Pair => [r, w]

/** published: 이 스냅샷을 접근 표 v2 로 게시했는가(계정 묶음 문서는 사람이 없어도 늘 싣는다) */
export function accessSourceOf(db: D1Like, snapshotId: string): AccessSource & { published(): Promise<boolean> } {
  const all = async <T>(sql: string, ...params: unknown[]): Promise<T[]> => (await db.prepare(sql).bind(...params).all<T>()).results
  return {
    published: async () => (await all<{ id: string }>("SELECT id FROM snap_documents WHERE snapshot_id = ? AND id = 'access_v2'", snapshotId)).length > 0,
    // 사람이 소속으로 닿은 보유 주체(같은 보유 주체가 계정 둘로 닿아도 한 번)를 대상별로 접는다
    personLevels: async person => (await all<LevelRow & { target: string }>(
      `SELECT h.target AS target, MAX(h.direct_r) AS dr, MAX(h.direct_w) AS dw, MAX(h.sure_r) AS sr, MAX(h.sure_w) AS sw
       FROM (SELECT DISTINCT holder FROM snap_access_members WHERE snapshot_id = ? AND person = ?) m
       CROSS JOIN snap_access_holders h ON h.snapshot_id = ? AND h.holder = m.holder
       GROUP BY h.target`, snapshotId, person, snapshotId,
    )).map(r => ({ target: r.target, direct: pair(r.dr, r.dw), sure: pair(r.sr, r.sw) })),
    personExceptions: async person => (await all<{ target: string; detail: PackedJson }>(
      'SELECT target, detail FROM snap_access_exceptions WHERE snapshot_id = ? AND person = ?', snapshotId, person,
    )).map(r => ({ person, target: r.target, row: unpackJson<AccessException>(r.detail) })),
    // 대상에 수준을 주는 보유 주체의 구성원을 사람별로 접는다
    targetLevels: async target => (await all<LevelRow & { person: string }>(
      `SELECT m.person AS person, MAX(h.direct_r) AS dr, MAX(h.direct_w) AS dw, MAX(h.sure_r) AS sr, MAX(h.sure_w) AS sw
       FROM snap_access_holders h
       CROSS JOIN snap_access_members m ON m.snapshot_id = h.snapshot_id AND m.holder = h.holder
       WHERE h.snapshot_id = ? AND h.target = ?
       GROUP BY m.person`, snapshotId, target,
    )).map(r => ({ person: r.person, direct: pair(r.dr, r.dw), sure: pair(r.sr, r.sw) })),
    targetExceptions: async target => (await all<{ person: string; detail: PackedJson }>(
      'SELECT person, detail FROM snap_access_exceptions WHERE snapshot_id = ? AND target = ?', snapshotId, target,
    )).map((r): ExceptionRow => ({ person: r.person, target, row: unpackJson<AccessException>(r.detail) })),
    accounts: async () => {
      const docs = new Map((await all<{ id: string; detail: string }>("SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND (id = 'access_v2' OR id LIKE 'access_v2#%')", snapshotId)).map(r => [r.id, r.detail]))
      const text = await resolveDoc(docs, 'access_v2')
      return text ? (JSON.parse(text) as { accounts?: Record<string, string[]> }).accounts ?? {} : {}
    },
  }
}
