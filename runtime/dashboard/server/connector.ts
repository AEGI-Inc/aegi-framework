/**
 * 현재 스냅샷의 그래프 식별자·연결·Okta 앱 짝을 꺼낸다. 로컬 서버(`runtime/src/logs.ts`)의 Splunk 조회 서비스가 쓴다.
 */
import type { D1Like } from './exceptions'
import { currentSnapshotId } from './snapshotGraph'

const ID_FIELDS = ['id', 'login', 'email', 'primaryEmail', 'full_name', 'key', 'appId', 'userPrincipalName']

/**
 * Identifiers only: provider, object type and the identifier values the engine resolver matches on, never other object fields
 * (이름 일치에 쓰는 SF 권한 집합 Label 과 Flow ApiName 만 예외).
 * SQL picks the fields so each object keeps payload and parsing small.
 * Numeric identifiers (GitHub ids) are kept: the engine matches them only inside the object type the mapper names.
 * Relations go as their indexed columns plus the role key, so the engine can record which relation's two ends an event's
 * actor and targets were (relation_matches). collectedAt is when the snapshot's dataset was made.
 */
export async function graphIndex(db: D1Like) {
  const snapshotId = await currentSnapshotId(db)
  if (!snapshotId) throw new Error('no_snapshot')
  const picks = ID_FIELDS.map(f => `'${f}', json_extract(detail, '$.canonical.identifiers.${f}.value')`).join(', ')
  const objects = (await db.prepare(`SELECT id, json_extract(detail, '$.canonical.provider') AS provider, json_extract(detail, '$.canonical.object_type') AS type, json_object(${picks}) AS ids,
    CASE json_extract(detail, '$.canonical.object_type')
      WHEN 'PermissionSet' THEN json_object('Label', json_extract(detail, '$.canonical.properties.Label'))
      WHEN 'FlowDefinitionView' THEN json_object('ApiName', json_extract(detail, '$.canonical.properties.ApiName'))
      ELSE NULL END AS props
    FROM snap_objects WHERE snapshot_id = ?`)
    .bind(snapshotId).all<{ id: string; provider: string | null; type: string | null; ids: string; props: string | null }>()).results.map(r => {
    const values = JSON.parse(r.ids) as Record<string, unknown>
    const identifiers = Object.fromEntries(Object.entries(values).filter(([, v]) => (typeof v === 'string' && v) || (typeof v === 'number' && Number.isFinite(v))).map(([k, v]) => [k, { value: v }]))
    const parsedProps = r.props ? JSON.parse(r.props) as Record<string, unknown> : null
    const properties = parsedProps ? Object.fromEntries(Object.entries(parsedProps).filter(([, v]) => typeof v === 'string' && v)) : null
    const hasProps = properties && Object.keys(properties).length > 0
    return { fixture_key: r.id, canonical: { provider: r.provider ?? undefined, ...(r.type ? { object_type: r.type } : {}), identifiers, ...(hasProps ? { properties } : {}) } }
  })
  const links = (await db.prepare('SELECT detail FROM snap_links WHERE snapshot_id = ? ORDER BY ord').bind(snapshotId).all<{ detail: string }>()).results.map(r => JSON.parse(r.detail) as unknown)
  const relations = (await db.prepare(`SELECT id, type, from_key AS "from", to_key AS "to", json_extract(detail, '$.canonical.references.role.value') AS role
    FROM snap_relations WHERE snapshot_id = ? ORDER BY ord`).bind(snapshotId).all<{ id: string; type: string; from: string; to: string; role: string | null }>()).results
    .map(r => ({ id: r.id, type: r.type, from: r.from, to: r.to, role: r.role ?? null }))
  const collectedAt = (await db.prepare('SELECT dataset_created_at AS at FROM graph_snapshots WHERE id = ?').bind(snapshotId).first<{ at: string | null }>())?.at ?? null
  return { snapshotId, objects, links, appTenants: await appTenants(db, snapshotId), relations, collectedAt }
}

/**
 * Okta Application → 다른 SaaS 객체 registered_in(crosswalk tenant_pointer) 하나마다 앱 키와 끝 객체의 SaaS.
 * 짝을 고르기만 하고 판단(한 앱이 SaaS 둘을 가리키면 모른다)은 engine `ssoAppsFrom` 이 한다. 같은 짝을 engine `appTenants` 가 데이터셋에서 뽑는다.
 * SaaS 는 끝 객체의 provider 다. 정규화는 SaaS 를 넘는 관계의 references 양끝에도 관계의 provider 를 적는다.
 */
async function appTenants(db: D1Like, snapshotId: string) {
  return (await db.prepare(`SELECT r.from_key AS app, json_extract(t.detail, '$.canonical.provider') AS provider FROM snap_relations r
      JOIN snap_objects s ON s.snapshot_id = r.snapshot_id AND s.id = r.from_key
      JOIN snap_objects t ON t.snapshot_id = r.snapshot_id AND t.id = r.to_key
    WHERE r.snapshot_id = ? AND r.type = 'registered_in' AND json_extract(s.detail, '$.canonical.provider') = 'okta'
      AND json_extract(s.detail, '$.canonical.object_type') = 'Application' AND json_extract(t.detail, '$.canonical.provider') <> 'okta'
    ORDER BY r.ord`).bind(snapshotId).all<{ app: string; provider: string }>()).results.map(r => ({ app: r.app, provider: r.provider }))
}
