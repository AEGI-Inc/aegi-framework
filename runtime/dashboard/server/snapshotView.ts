/**
 * 대시보드 뼈대(skeleton) 및 상세 조회 API (/api/measured/view/*).
 * 스냅샷 전체를 한 문자열·한 객체로 만들지 않고, 부분(part)별·쪽(page)별로 나눠 보낸다.
 */
import type { D1Like } from './exceptions'
import { ACCESS_TABLE_HEAD, accessTableHead, accessTableRowId, resolveDoc } from './snapshotBundle'
import { currentSnapshotId, d1Query, inChunks, rowsById } from './snapshotGraph'
import { attachObjectSources, hasObjectSourcesTable } from '../../engine/scripts/loader/snapshot.ts'
import type { FixtureObject } from '../src/model/object'
import { isNameKeyRole, type FixtureRelation } from '../src/model/relation'
import type { IdentityLink } from '../src/model/link'
import type { BlastNode, BlastRadius } from '../src/detection/v2/blastRadius'

export const DATASET_V2_MAX_ROWS = 50_000
const DATASET_V2_MAX_DOCUMENT_CHARS = 32 * 1024 * 1024
const WARN_RESPONSE_CHARS = 50 * 1024 * 1024
const ACCESS_TABLE_PAGE_BUDGET_CHARS = 16 * 1024 * 1024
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
  | 'access_table'

export const PART_SPEC: Record<ViewPartName, { page_size: number; max_limit: number }> = {
  objects: { page_size: 5000, max_limit: 5000 },
  relations: { page_size: 20000, max_limit: 20000 },
  links: { page_size: 5000, max_limit: 5000 },
  observations: { page_size: 10000, max_limit: 10000 },
  evidence_links: { page_size: 10000, max_limit: 10000 },
  effective_access: { page_size: 5000, max_limit: 5000 },
  findings: { page_size: 2000, max_limit: 2000 },
  blast_summary: { page_size: 5000, max_limit: 5000 },
  access_table: { page_size: 500, max_limit: 1000 },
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
const ACCESS_TABLE_CACHE_TTL_MS = 60_000
let accessTableCache: { snapshotId: string; targets: Array<[string, unknown]>; expiresAt: number } | null = null
let accessTableCacheTimer: ReturnType<typeof setTimeout> | null = null

function setAccessTableCache(snapshotId: string, targets: Array<[string, unknown]>): void {
  if (accessTableCacheTimer) clearTimeout(accessTableCacheTimer)
  accessTableCache = { snapshotId, targets, expiresAt: Date.now() + ACCESS_TABLE_CACHE_TTL_MS }
  accessTableCacheTimer = setTimeout(() => {
    accessTableCache = null
    accessTableCacheTimer = null
  }, ACCESS_TABLE_CACHE_TTL_MS)
  accessTableCacheTimer.unref?.()
}

function dropAccessTableCache(): void {
  if (accessTableCacheTimer) {
    clearTimeout(accessTableCacheTimer)
    accessTableCacheTimer = null
  }
  accessTableCache = null
}

export function clearSnapshotViewCache(): void {
  latestCollectedCache.clear()
  dropAccessTableCache()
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

async function loadAccessTableEntries(db: D1Like, snapshotId: string): Promise<{ version: number; accounts?: Record<string, string[]>; targets: Array<[string, unknown]> } | null> {
  const docs = new Map((await db.prepare("SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND (id = 'access_table' OR id LIKE 'access_table#%') ORDER BY ord").bind(snapshotId).all<{ id: string; detail: string }>()).results.map(r => [r.id, r.detail]))
  const text = await resolveDoc(docs, 'access_table')
  if (!text) return null
  const parsed = JSON.parse(text) as { version: number; targets: Record<string, unknown>; accounts?: Record<string, string[]> }
  const entries = Object.entries(parsed.targets ?? {}).sort((a, b) => a[0].localeCompare(b[0]))
  return { version: parsed.version, accounts: parsed.accounts, targets: entries }
}

/**
 * 접근 표 한 쪽(대상마다 한 행으로 실린 스냅샷). offset 번째 대상부터 end 앞까지에서 글자 예산에 드는 만큼만 읽는다.
 * 먼저 길이만 물어 몇 개를 읽을지 정한다. 예산을 넘는 행을 읽고 나서 버리지 않는다
 */
async function accessTablePage(db: D1Like, snapshotId: string, offset: number, end: number): Promise<string[]> {
  if (end <= offset) return []
  const sizes = (await db.prepare('SELECT id, LENGTH(detail) AS n FROM snap_documents WHERE snapshot_id = ? AND id >= ? AND id < ? ORDER BY id')
    .bind(snapshotId, accessTableRowId(offset), accessTableRowId(end)).all<{ id: string; n: number }>()).results
  // 1MB 를 넘는 대상은 조각 행(id#순번)이 따로 있다. 대상 번호로 묶어 센다
  const charsOf = new Map<string, number>()
  for (const r of sizes) {
    const rowId = r.id.split('#')[0]
    charsOf.set(rowId, (charsOf.get(rowId) ?? 0) + r.n)
  }
  let take = 0
  let approxChars = 0
  for (let i = offset; i < end; i++) {
    const n = charsOf.get(accessTableRowId(i))
    if (n === undefined) throw new Error(`스냅샷 접근 표 행 누락: ${accessTableRowId(i)}`)
    if (take > 0 && approxChars + n + 1 > ACCESS_TABLE_PAGE_BUDGET_CHARS) break
    take++
    approxChars += n + 1
  }
  const rows = (await db.prepare('SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND id >= ? AND id < ? ORDER BY id')
    .bind(snapshotId, accessTableRowId(offset), accessTableRowId(offset + take)).all<{ id: string; detail: string }>()).results
  const docs = new Map(rows.map(r => [r.id, r.detail]))
  const items: string[] = []
  for (let i = offset; i < offset + take; i++) items.push((await resolveDoc(docs, accessTableRowId(i)))!)
  return items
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
  if (accessTableCache && accessTableCache.snapshotId !== snapshotId) dropAccessTableCache()

  const [docsRows, aggRows, countsRows, latestByProvider] = await Promise.all([
    db.prepare("SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND id NOT LIKE 'access_table#%' AND NOT (id >= 'access_table@0' AND id < 'access_table@:') ORDER BY ord")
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
  const [manifest, coverage, displayText, effectiveAccess] = await Promise.all([
    resolveDoc(docs, 'manifest'), resolveDoc(docs, 'coverage'),
    resolveDoc(docs, 'display_text'), resolveDoc(docs, 'effective_access'),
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

  let accessTableCount = 0
  const accessHead = await accessTableHead(docs)
  if (accessHead) {
    accessTableCount = accessHead.count
    small.access_table_meta = accessHead.meta
  } else if (docs.has('access_table')) {
    // 옛 스냅샷: 표 전체가 문서 하나
    const at = await loadAccessTableEntries(db, snapshotId)
    if (at) {
      accessTableCount = at.targets.length
      small.access_table_meta = { version: at.version, ...(at.accounts ? { accounts: at.accounts } : {}) }
      setAccessTableCache(snapshotId, at.targets)
    }
  }

  const parts: Record<string, { count: number; page_size: number; max_limit: number }> = {
    objects: { count: countsRows?.objects ?? 0, ...PART_SPEC.objects },
    relations: { count: countsRows?.relations ?? 0, ...PART_SPEC.relations },
    links: { count: countsRows?.links ?? 0, ...PART_SPEC.links },
    observations: { count: countsRows?.observations ?? 0, ...PART_SPEC.observations },
    evidence_links: { count: countsRows?.evidence_links ?? 0, ...PART_SPEC.evidence_links },
    effective_access: { count: countsRows?.effective_access ?? 0, ...PART_SPEC.effective_access },
    findings: { count: countsRows?.findings ?? 0, ...PART_SPEC.findings },
    blast_summary: { count: countsRows?.blast_summary ?? 0, ...PART_SPEC.blast_summary },
    access_table: { count: accessTableCount, ...PART_SPEC.access_table },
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

  if (name === 'access_table') {
    const headRows = (await db.prepare('SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND (id = ? OR id LIKE ?)')
      .bind(currentId, ACCESS_TABLE_HEAD, `${ACCESS_TABLE_HEAD}#%`).all<{ id: string; detail: string }>()).results
    const head = await accessTableHead(new Map(headRows.map(r => [r.id, r.detail])))
    if (head) {
      const items = await accessTablePage(db, currentId, offset, Math.min(offset + limit, head.count))
      return { status: 200, body: checkResponseSize(`view/part:${name}`, `{"snapshot_id":${JSON.stringify(currentId)},"name":"access_table","offset":${offset},"items":[${items.join(',')}]}`) }
    }
    // 옛 스냅샷: 표 전체가 문서 하나
    if (!accessTableCache || accessTableCache.snapshotId !== currentId || accessTableCache.expiresAt <= Date.now()) {
      const at = await loadAccessTableEntries(db, currentId)
      setAccessTableCache(currentId, at ? at.targets : [])
    }
    const cache = accessTableCache!
    const end = Math.min(offset + limit, cache.targets.length)
    const parts: string[] = []
    let approxChars = 0
    for (let i = offset; i < end; i++) {
      const [target, rows] = cache.targets[i]
      const itemJson = JSON.stringify({ target, rows })
      if (parts.length > 0 && approxChars + itemJson.length + 1 > ACCESS_TABLE_PAGE_BUDGET_CHARS) break
      parts.push(itemJson)
      approxChars += itemJson.length + 1
    }
    if (offset + parts.length >= cache.targets.length) {
      dropAccessTableCache()
    }
    const text = checkResponseSize(
      `view/part:${name}`,
      `{"snapshot_id":${JSON.stringify(currentId)},"name":"access_table","offset":${offset},"items":[${parts.join(',')}]}`,
    )
    return { status: 200, body: text }
  }

  const table = TABLE_FOR_PART[name]!
  const cursor = url.searchParams.get('after')
  const after = cursor === null ? null : Number(cursor)
  if (after !== null && (!cursor || !Number.isSafeInteger(after) || after < -1)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid_cursor' }) }
  }
  const query = after === null
    ? db.prepare(`SELECT ord, detail FROM ${table} WHERE snapshot_id = ? ORDER BY ord LIMIT ? OFFSET ?`).bind(currentId, limit, offset)
    : db.prepare(`SELECT ord, detail FROM ${table} WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?`).bind(currentId, after, limit)
  const rows = await query.all<{ ord: number; detail: string }>()

  const items = rows.results.map(r => {
    const parsed = JSON.parse(r.detail)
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
  const blast = rows[0] ? JSON.parse(rows[0].detail) : null
  const text = checkResponseSize('view/blast', JSON.stringify({ snapshot_id: snapshotId, blast }))
  return { status: 200, body: text }
}
