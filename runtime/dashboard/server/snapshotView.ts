/**
 * 대시보드 뼈대(skeleton) 및 상세 조회 API (/api/measured/view/*).
 * 스냅샷 전체를 한 문자열·한 객체로 만들지 않고, 부분(part)별·쪽(page)별로 나눠 보낸다.
 */
import type { D1Like } from './exceptions'
import { resolveDoc } from './snapshotBundle'
import { currentSnapshotId, d1Query, inChunks, rowsById } from './snapshotGraph'
import { attachObjectSources, hasObjectSourcesTable } from '../../engine/scripts/loader/snapshot.ts'
import { unpackJson, type PackedJson } from '../../engine/scripts/loader/jsonBlob.ts'
import type { FixtureObject } from '../src/model/object'
import { isNameKeyRole, type FixtureRelation } from '../src/model/relation'
import type { IdentityLink } from '../src/model/link'
import type { BlastNode, BlastRadius } from '../src/detection/v2/blastRadius'

export const DATASET_V2_MAX_ROWS = 50_000
const DATASET_V2_MAX_DOCUMENT_CHARS = 32 * 1024 * 1024
const WARN_RESPONSE_CHARS = 50 * 1024 * 1024
const MAX_OBJECT_KEYS = 50

export type ViewPartName =
  | 'objects'
  | 'relations'
  | 'links'
  | 'observations'
  | 'evidence_links'
  | 'effective_access'
  | 'findings'
  | 'blast_summary'

export const PART_SPEC: Record<ViewPartName, { page_size: number; max_limit: number }> = {
  objects: { page_size: 5000, max_limit: 5000 },
  relations: { page_size: 20000, max_limit: 20000 },
  links: { page_size: 5000, max_limit: 5000 },
  observations: { page_size: 10000, max_limit: 10000 },
  evidence_links: { page_size: 10000, max_limit: 10000 },
  effective_access: { page_size: 5000, max_limit: 5000 },
  findings: { page_size: 2000, max_limit: 2000 },
  blast_summary: { page_size: 5000, max_limit: 5000 },
}

const TABLE_FOR_PART: Partial<Record<ViewPartName, string>> = {
  objects: 'snap_objects',
  relations: 'snap_relations',
  links: 'snap_links',
  observations: 'snap_observations',
  evidence_links: 'snap_evidence_links',
  effective_access: 'snap_effective_access',
  findings: 'snap_findings',
  blast_summary: 'snap_blast_radius',
}

const latestCollectedCache = new Map<string, Record<string, string>>()
export function clearSnapshotViewCache(): void {
  latestCollectedCache.clear()
}

/** 뼈대 객체: 목록·집계·그래프 그리기에 필요한 필드만 남기고 상세 source와 im_profile을 뺀다. */
export function projectSkeletonObject(obj: FixtureObject): Record<string, unknown> {
  const c = obj.canonical
  const keepIds: Record<string, unknown> = {}
  if (c.identifiers) {
    for (const [k, entry] of Object.entries(c.identifiers)) {
      if (k === 'primary') {
        if (Array.isArray(entry)) keepIds.primary = entry
        continue
      }
      if (entry !== undefined) {
        keepIds[k] = entry && typeof entry === 'object' && 'value' in entry ? { value: (entry as { value: unknown }).value } : entry
      }
    }
  }
  let refs: Record<string, unknown> | undefined
  if (c.references) {
    refs = {}
    for (const [k, wrapper] of Object.entries(c.references)) {
      if (!wrapper?.targets) continue
      refs[k] = {
        targets: wrapper.targets.map(t => ({
          provider: t.provider,
          object_type: t.object_type,
          identifier_type: t.identifier_type,
          value: t.value,
        })),
      }
    }
  }

  const canonical: Record<string, unknown> = {
    provider: c.provider,
    object_type: c.object_type,
    interfaces: c.interfaces,
    identifiers: keepIds,
    properties: c.properties,
  }
  if (c.service !== undefined) canonical.service = c.service
  if (c.judged !== undefined) canonical.judged = c.judged
  if (refs !== undefined) canonical.references = refs

  const out: Record<string, unknown> = {
    fixture_key: obj.fixture_key,
    ...(obj.catalog_ref ? { catalog_ref: obj.catalog_ref } : {}),
    canonical,
  }
  if (obj.fixture_meta) {
    const meta: Record<string, unknown> = {}
    if (obj.fixture_meta.display_name !== undefined) meta.display_name = obj.fixture_meta.display_name
    const model = obj.fixture_meta.model_v1 as { profile_constants?: { direction?: unknown } } | undefined
    const direction = model?.profile_constants?.direction
    if (direction !== undefined) meta.model_v1 = { profile_constants: { direction } }
    if (obj.fixture_meta.demo_role !== undefined) meta.demo_role = obj.fixture_meta.demo_role
    if (Object.keys(meta).length > 0) out.fixture_meta = meta
  }
  return out
}

/** 뼈대 관계: source, fixture_meta 를 빼고 그래프·집계에 필요한 필드만 남긴다. */
export function projectSkeletonRelation(rel: FixtureRelation): Record<string, unknown> {
  const c = rel.canonical
  const role = c.references.role
  const refs: Record<string, unknown> = {
    source: { value: c.references.source.value },
    target: { value: c.references.target.value },
  }
  if (role) {
    refs.role = isNameKeyRole(role)
      ? { kind: 'name_key', object_type: null, value: role.value }
      : { value: role.value }
  }
  return {
    fixture_key: rel.fixture_key,
    canonical: {
      provider: c.provider,
      relation_type: c.relation_type,
      template: c.template,
      references: refs,
      properties: c.properties,
    },
  }
}

function summarizeRadius(r: BlastRadius): Record<string, unknown> {
  const reached = r.nodes.filter((n: BlastNode) => n.key !== r.credentialKey && (n.controlled || n.level !== undefined))
  return {
    credentialKey: r.credentialKey,
    mode: r.mode,
    ownerKey: r.ownerKey,
    providers: r.providers,
    crossProvider: r.crossProvider,
    highest: r.highest,
    tenantAdmins: r.tenantAdmins,
    certainty: r.certainty,
    incomplete: r.incomplete,
    nodeCount: r.nodes.length,
    hopCount: r.hops.length,
    reachedCount: reached.length,
    ...(!r.highest && reached.length > 0 ? { firstReached: reached[0] } : {}),
    nodes: [],
    hops: [],
    notes: [],
  }
}

export function projectBlastSummary(entry: { key: string; provider: string; token: BlastRadius; account: BlastRadius }): Record<string, unknown> {
  return {
    key: entry.key,
    provider: entry.provider,
    token: summarizeRadius(entry.token),
    account: summarizeRadius(entry.account),
  }
}

function projectSkeletonLink(link: IdentityLink): Record<string, unknown> {
  return {
    link_id: link.link_id,
    set: link.set,
    level: link.level,
    meta: link.meta,
    ...(link.source?.basis ? { source: { basis: link.source.basis } } : {}),
  }
}

async function computeLatestCollectedByProvider(db: D1Like, snapshotId: string): Promise<Record<string, string>> {
  const cached = latestCollectedCache.get(snapshotId)
  if (cached) return cached
  const latest: Record<string, string> = {}
  const bump = (provider: string | null | undefined, at: string | null | undefined) => {
    if (!provider || !at) return
    if (at > (latest[provider] ?? '')) latest[provider] = at
  }
  const hasSources = await hasObjectSourcesTable(d1Query(db), snapshotId)
  const obsSql = hasSources
    ? `SELECT provider, collected_at FROM snap_object_sources WHERE snapshot_id = ?`
    : `SELECT o.provider, json_extract(obs.value, '$.collected_at') AS collected_at
       FROM snap_objects AS o, json_each(o.detail, '$.canonical.source.observations') AS obs
       WHERE o.snapshot_id = ?`
  const [objRows, relRows] = await Promise.all([
    db.prepare(`SELECT provider, MAX(collected_at) AS m FROM (
      SELECT provider, json_extract(detail, '$.canonical.source.collected_at') AS collected_at
      FROM snap_objects WHERE snapshot_id = ?
      UNION ALL
      ${obsSql}
    ) GROUP BY provider`)
      .bind(snapshotId, snapshotId).all<{ provider: string; m: string | null }>(),
    db.prepare("SELECT json_extract(detail, '$.canonical.provider') AS provider, MAX(json_extract(detail, '$.canonical.source.collected_at')) AS m FROM snap_relations WHERE snapshot_id = ? GROUP BY 1")
      .bind(snapshotId).all<{ provider: string | null; m: string | null }>(),
  ])
  for (const r of objRows.results) bump(r.provider, r.m)
  for (const r of relRows.results) bump(r.provider, r.m)
  if (latestCollectedCache.size >= 4) latestCollectedCache.clear()
  latestCollectedCache.set(snapshotId, latest)
  return latest
}

export function checkResponseSize(label: string, text: string): string {
  if (text.length > WARN_RESPONSE_CHARS) {
    console.warn(`[view-api] response exceeded 50MB (${text.length} chars): ${label}`)
  }
  return text
}

/** 감사 로그가 많은 스냅샷과 큰 문서도 번들 직렬화 전에 제외한다. */
export async function isSnapshotTooLargeForBundle(db: D1Like, snapshotId: string): Promise<boolean> {
  const counts = Object.values(TABLE_FOR_PART).map(table => `(SELECT COUNT(*) FROM ${table} WHERE snapshot_id = ?)`)
  const row = await db.prepare(
    `SELECT ${counts.join(' + ')} AS total,
      (SELECT SUM(LENGTH(detail)) FROM snap_documents WHERE snapshot_id = ?) AS document_chars`,
  ).bind(...counts.map(() => snapshotId), snapshotId).first<{ total: number; document_chars: number | null }>()
  return (row?.total ?? 0) > DATASET_V2_MAX_ROWS || (row?.document_chars ?? 0) > DATASET_V2_MAX_DOCUMENT_CHARS
}

export async function viewManifest(db: D1Like): Promise<{ status: number; body: string }> {
  const snapshotId = await currentSnapshotId(db)
  if (!snapshotId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }

  const [docsRows, aggRows, countsRows, latestByProvider] = await Promise.all([
    db.prepare('SELECT id, detail FROM snap_documents WHERE snapshot_id = ? ORDER BY ord')
      .bind(snapshotId).all<{ id: string; detail: string }>(),
    db.prepare('SELECT id, detail FROM snap_aggregates WHERE snapshot_id = ? ORDER BY ord')
      .bind(snapshotId).all<{ id: string; detail: string }>(),
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM snap_objects WHERE snapshot_id = ?) AS objects,
      (SELECT COUNT(*) FROM snap_relations WHERE snapshot_id = ?) AS relations,
      (SELECT COUNT(*) FROM snap_links WHERE snapshot_id = ?) AS links,
      (SELECT COUNT(*) FROM snap_observations WHERE snapshot_id = ?) AS observations,
      (SELECT COUNT(*) FROM snap_evidence_links WHERE snapshot_id = ?) AS evidence_links,
      (SELECT COUNT(*) FROM snap_effective_access WHERE snapshot_id = ?) AS effective_access,
      (SELECT COUNT(*) FROM snap_findings WHERE snapshot_id = ?) AS findings,
      (SELECT COUNT(*) FROM snap_blast_radius WHERE snapshot_id = ?) AS blast_summary`)
      .bind(snapshotId, snapshotId, snapshotId, snapshotId, snapshotId, snapshotId, snapshotId, snapshotId)
      .first<Record<string, number>>(),
    computeLatestCollectedByProvider(db, snapshotId),
  ])

  const docs = new Map(docsRows.results.map(r => [r.id, r.detail]))
  const [manifest, coverage, displayText, effectiveAccess, accessV2] = await Promise.all([
    resolveDoc(docs, 'manifest'), resolveDoc(docs, 'coverage'),
    resolveDoc(docs, 'display_text'), resolveDoc(docs, 'effective_access'), resolveDoc(docs, 'access_v2'),
  ])
  const small: Record<string, unknown> = {
    manifest: manifest ? JSON.parse(manifest) : {},
    aggregates: Object.fromEntries(aggRows.results.map(a => [a.id, JSON.parse(a.detail)])),
    latest_collected_by_provider: latestByProvider,
  }
  if (coverage) small.coverage = JSON.parse(coverage)
  if (displayText) small.display_text = JSON.parse(displayText)
  if (effectiveAccess) {
    const eaDoc = JSON.parse(effectiveAccess) as Record<string, unknown>
    const { rows: _drop, ...eaMeta } = eaDoc
    small.effective_access_meta = eaMeta
  }

  // 접근 표 v2: 줄은 쪽으로 싣지 않는다(서버 API /api/measured/access/*). 계정 묶음만 manifest 에 싣는다
  if (accessV2) small.access_v2 = JSON.parse(accessV2)

  const parts: Record<string, { count: number; page_size: number; max_limit: number }> = {
    objects: { count: countsRows?.objects ?? 0, ...PART_SPEC.objects },
    relations: { count: countsRows?.relations ?? 0, ...PART_SPEC.relations },
    links: { count: countsRows?.links ?? 0, ...PART_SPEC.links },
    observations: { count: countsRows?.observations ?? 0, ...PART_SPEC.observations },
    evidence_links: { count: countsRows?.evidence_links ?? 0, ...PART_SPEC.evidence_links },
    effective_access: { count: countsRows?.effective_access ?? 0, ...PART_SPEC.effective_access },
    findings: { count: countsRows?.findings ?? 0, ...PART_SPEC.findings },
    blast_summary: { count: countsRows?.blast_summary ?? 0, ...PART_SPEC.blast_summary },
  }

  const text = checkResponseSize('view/manifest', JSON.stringify({
    format: 'aegi-view/v1',
    snapshot_id: snapshotId,
    parts,
    small,
  }))
  return { status: 200, body: text }
}

export async function viewPart(db: D1Like, url: URL): Promise<{ status: number; body: string }> {
  const currentId = await currentSnapshotId(db)
  if (!currentId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }

  const reqSnapshot = url.searchParams.get('snapshot')
  if (!reqSnapshot || reqSnapshot !== currentId) {
    return { status: 409, body: JSON.stringify({ error: 'snapshot_changed', snapshot_id: currentId }) }
  }

  const name = url.searchParams.get('name') as ViewPartName | null
  if (!name || !Object.hasOwn(PART_SPEC, name)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid_part' }) }
  }

  const spec = PART_SPEC[name]
  const rawOffset = Number(url.searchParams.get('offset') ?? '0')
  const rawLimit = Number(url.searchParams.get('limit') ?? String(spec.page_size))
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), spec.max_limit) : spec.page_size

  const table = TABLE_FOR_PART[name]!
  const cursor = url.searchParams.get('after')
  const after = cursor === null ? null : Number(cursor)
  if (after !== null && (!cursor || !Number.isSafeInteger(after) || after < -1)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid_cursor' }) }
  }
  const query = after === null
    ? db.prepare(`SELECT ord, detail FROM ${table} WHERE snapshot_id = ? ORDER BY ord LIMIT ? OFFSET ?`).bind(currentId, limit, offset)
    : db.prepare(`SELECT ord, detail FROM ${table} WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?`).bind(currentId, after, limit)
  const rows = await query.all<{ ord: number; detail: PackedJson }>()

  const items = rows.results.map(r => {
    const parsed = unpackJson(r.detail)
    if (name === 'objects') return projectSkeletonObject(parsed as FixtureObject)
    if (name === 'relations') return projectSkeletonRelation(parsed as FixtureRelation)
    if (name === 'links') return projectSkeletonLink(parsed as IdentityLink)
    if (name === 'blast_summary') return projectBlastSummary(parsed as { key: string; provider: string; token: BlastRadius; account: BlastRadius })
    return parsed
  })

  const text = checkResponseSize(`view/part:${name}`, JSON.stringify({
    snapshot_id: currentId,
    name,
    offset,
    next_after: rows.results.at(-1)?.ord,
    items,
  }))
  return { status: 200, body: text }
}

/** 유효 권한 색인 한 쪽의 기본 행 수이자 최대 행 수 */
export const EA_INDEX_PAGE = 20_000
/** 유효 권한 행 내용을 한 번에 받는 최대 수 */
export const EA_ROWS_MAX = 500

/**
 * 유효 권한(EA) 색인. 화면은 EA 행 전체를 받지 않고, 양 끝과 거쳐 가는 객체, 판정, 규칙만 받아 개수와 선을 센다.
 * 문자열은 쪽마다 번호로 바꿔 작게 보낸다. denied 행은 싣지 않고, 쪽이 모두 denied 여도 next_after 로 계속 갈 수 있다.
 * mid 는 행의 via 에 나오는 객체(relation 은 source, target, link 는 a, b) 중 행의 양 끝이 아닌 것을 중복 없이 모은 것이다
 * (화면 effectiveAccessStore.ts 의 eaMidKeys 와 같은 규칙이다).
 */
export async function viewEaIndex(db: D1Like, url: URL): Promise<{ status: number; body: string }> {
  const currentId = await currentSnapshotId(db)
  if (!currentId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }
  const reqSnapshot = url.searchParams.get('snapshot')
  if (!reqSnapshot || reqSnapshot !== currentId) {
    return { status: 409, body: JSON.stringify({ error: 'snapshot_changed', snapshot_id: currentId }) }
  }

  const rawLimit = Number(url.searchParams.get('limit') ?? String(EA_INDEX_PAGE))
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), EA_INDEX_PAGE) : EA_INDEX_PAGE
  const cursor = url.searchParams.get('after')
  const after = cursor === null ? -1 : Number(cursor)
  if (cursor !== null && (!cursor || !Number.isSafeInteger(after) || after < -1)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid_cursor' }) }
  }

  const rows = (await db.prepare(
    // 규칙은 게시 때 rule 칸에 적는다(graph 0017). 그 전에 게시한 행만 detail 을 받아 풀어 읽는다
    `SELECT ord, subject_key, target_key, level, paths_json, rule, CASE WHEN rule IS NULL THEN detail END AS detail
     FROM snap_effective_access WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?`,
  ).bind(currentId, after, limit).all<{ ord: number; subject_key: string; target_key: string; level: string | null; paths_json: PackedJson | null; rule: string | null; detail: PackedJson | null }>()).results

  const keys: string[] = [], levels: string[] = [], rules: string[] = []
  const keyNo = new Map<string, number>(), levelNo = new Map<string, number>(), ruleNo = new Map<string, number>()
  const numberOf = (list: string[], numbers: Map<string, number>, value: string): number => {
    let n = numbers.get(value)
    if (n === undefined) { n = list.length; list.push(value); numbers.set(value, n) }
    return n
  }
  const out = { ord: [] as number[], source: [] as number[], target: [] as number[], level: [] as number[], rule: [] as number[], mid: [] as number[], mid_count: [] as number[] }
  for (const r of rows) {
    if (r.level === 'denied') continue
    let via: unknown[] = []
    let rule = r.rule ?? ''
    try { const parsed = r.paths_json ? unpackJson(r.paths_json) : null; if (Array.isArray(parsed)) via = parsed } catch { /* 깨진 경로는 거쳐 가는 객체가 없는 것으로 본다 */ }
    if (r.rule === null && r.detail) {
      try { const parsed = unpackJson<{ source?: { rule?: unknown } }>(r.detail); if (typeof parsed?.source?.rule === 'string') rule = parsed.source.rule } catch { /* 깨진 detail 은 빈 규칙으로 본다 */ }
    }
    const mids: string[] = []
    const add = (key: unknown) => { if (typeof key === 'string' && key !== r.subject_key && key !== r.target_key && !mids.includes(key)) mids.push(key) }
    for (const v of via as Array<Record<string, unknown>>) {
      if (v?.kind === 'link') { add(v.a); add(v.b) } else { add(v?.source); add(v?.target) }
    }
    out.ord.push(r.ord)
    out.source.push(numberOf(keys, keyNo, r.subject_key))
    out.target.push(numberOf(keys, keyNo, r.target_key))
    out.level.push(numberOf(levels, levelNo, String(r.level ?? '')))
    out.rule.push(numberOf(rules, ruleNo, rule))
    for (const key of mids) out.mid.push(numberOf(keys, keyNo, key))
    out.mid_count.push(mids.length)
  }

  const text = checkResponseSize('view/ea-index', JSON.stringify({
    snapshot_id: currentId,
    next_after: rows.length < limit ? null : rows[rows.length - 1].ord,
    rows: out.ord.length,
    keys, levels, rules,
    ...out,
  }))
  return { status: 200, body: text }
}

/** 유효 권한 행 내용. 화면이 보이는 행만 ord 로 받는다. 색인 (snapshot_id, ord) 를 탄다 */
export async function viewEaRows(db: D1Like, body: unknown): Promise<{ status: number; body: string }> {
  const currentId = await currentSnapshotId(db)
  if (!currentId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }
  const input = (body && typeof body === 'object' ? body : {}) as { snapshot?: unknown; ords?: unknown }
  if (typeof input.snapshot !== 'string' || input.snapshot !== currentId) {
    return { status: 409, body: JSON.stringify({ error: 'snapshot_changed', snapshot_id: currentId }) }
  }
  const ords = input.ords
  if (!Array.isArray(ords) || ords.length > EA_ROWS_MAX || ords.some(n => typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid_ords' }) }
  }
  const unique = [...new Set(ords as number[])]
  const found = await inChunks(unique.map(String), async chunk => (await db.prepare(
    `SELECT ord, detail FROM snap_effective_access WHERE snapshot_id = ? AND ord IN (${chunk.map(() => 'CAST(? AS INTEGER)').join(', ')})`,
  ).bind(currentId, ...chunk).all<{ ord: number; detail: PackedJson }>()).results)
  found.sort((a, b) => a.ord - b.ord)
  const text = checkResponseSize('view/ea-rows', JSON.stringify({
    snapshot_id: currentId,
    rows: found.map(r => ({ ord: r.ord, row: unpackJson(r.detail) })),
  }))
  return { status: 200, body: text }
}

export async function viewObjectDetail(db: D1Like, url: URL): Promise<{ status: number; body: string }> {
  const snapshotId = await currentSnapshotId(db)
  if (!snapshotId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }
  const expected = url.searchParams.get('snapshot')
  if (expected && expected !== snapshotId) return { status: 409, body: JSON.stringify({ error: 'snapshot_changed' }) }

  const keys = [...new Set(url.searchParams.getAll('key').filter(Boolean))].slice(0, MAX_OBJECT_KEYS)
  if (keys.length === 0) {
    return { status: 200, body: JSON.stringify({ snapshot_id: snapshotId, objects: [], observations: [], evidence_links: [] }) }
  }

  const objRows = await rowsById(db, snapshotId, 'snap_objects', keys)
  const objects = await attachObjectSources(d1Query(db), snapshotId, objRows.map(r => JSON.parse(r.detail) as FixtureObject))

  const keyed = (await db.prepare("SELECT json_extract(counts, '$.snap_observation_keys') AS n FROM graph_snapshots WHERE id = ?").bind(snapshotId).all<{ n: number | null }>()).results[0]?.n != null
  const [obsRows, evRows] = await Promise.all([
    inChunks(keys, async chunk => {
      const ph = chunk.map(() => '?').join(', ')
      // 키 색인(snap_observation_keys)이 있는 스냅샷은 키로 찾는다. 색인 전에 게시한 스냅샷은 관찰 전체를 훑는다
      const sql = keyed
        ? `SELECT DISTINCT o.id, o.ord, o.detail FROM snap_observation_keys k JOIN snap_observations o ON o.snapshot_id = k.snapshot_id AND o.id = k.observation_id WHERE k.snapshot_id = ? AND k.object_key IN (${ph})`
        : `SELECT DISTINCT id, ord, detail FROM snap_observations WHERE snapshot_id = ? AND EXISTS (SELECT 1 FROM json_each(detail, '$.objectKeys') k WHERE k.value IN (${ph}))`
      return (await db.prepare(sql).bind(snapshotId, ...chunk).all<{ id: string; ord: number; detail: string }>()).results
    }),
    inChunks(keys, async chunk => {
      const ph = chunk.map(() => '?').join(', ')
      return (await db.prepare(
        // 끝점 키는 로더가 문자열 끝점과 { id } 끝점 모두 from_key/to_key 에 채운다(0003 부터). 양 끝이 같은 행은 아래 dedupSort 가 한 번만 남긴다
        `SELECT id, ord, detail FROM snap_evidence_links WHERE snapshot_id = ? AND from_key IN (${ph}) UNION ALL SELECT id, ord, detail FROM snap_evidence_links WHERE snapshot_id = ? AND to_key IN (${ph})`,
      ).bind(snapshotId, ...chunk, snapshotId, ...chunk).all<{ id: string; ord: number; detail: string }>()).results
    }),
  ])

  const dedupSort = (rows: Array<{ id: string; ord: number; detail: string }>) => {
    const map = new Map<string, { ord: number; detail: string }>()
    for (const r of rows) if (!map.has(r.id)) map.set(r.id, r)
    return [...map.values()].sort((a, b) => a.ord - b.ord).map(r => JSON.parse(r.detail))
  }

  const text = checkResponseSize('view/object', JSON.stringify({
    snapshot_id: snapshotId,
    objects,
    observations: dedupSort(obsRows),
    evidence_links: dedupSort(evRows),
  }))
  return { status: 200, body: text }
}

export async function viewBlastDetail(db: D1Like, url: URL): Promise<{ status: number; body: string }> {
  const snapshotId = await currentSnapshotId(db)
  if (!snapshotId) return { status: 404, body: JSON.stringify({ error: 'not_published' }) }
  const expected = url.searchParams.get('snapshot')
  if (expected && expected !== snapshotId) return { status: 409, body: JSON.stringify({ error: 'snapshot_changed' }) }

  const key = url.searchParams.get('key')?.trim()
  if (!key) return { status: 400, body: JSON.stringify({ error: 'missing_key' }) }

  const rows = await rowsById(db, snapshotId, 'snap_blast_radius', [key])
  const blast = rows[0] ? unpackJson(rows[0].detail as PackedJson) : null
  const text = checkResponseSize('view/blast', JSON.stringify({ snapshot_id: snapshotId, blast }))
  return { status: 200, body: text }
}
