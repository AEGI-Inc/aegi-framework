/**
 * 스냅샷 적재, 검증, 현재 포인터, 되돌리기, 정리 (docs/spec/AEGI_D1_SNAPSHOT_STORE_V1.md).
 * 실행기(SqlExecutor)만 받으므로 D1 과 node:sqlite 테스트가 같은 코드를 탄다.
 */
import crypto from 'node:crypto'
import { splitDocument } from '../standards/history.ts'
import { DOCUMENT_FILES, OPTIONAL_FILES, REQUIRED_FILES, type ComputedSnapshot } from './engine.ts'
import { packJson, unpackJson, type PackedJson } from './jsonBlob.ts'
import { insertStatements, rowBytes, type SqlExecutor, type Statement } from './sql.ts'

export const SNAPSHOT_TABLES = [
  'snap_objects', 'snap_relations', 'snap_links', 'snap_observations', 'snap_evidence_links', 'snap_findings',
  'snap_expected_findings', 'snap_effective_access', 'snap_blast_radius', 'snap_aggregates', 'snap_documents', 'snap_observation_keys',
  'snap_object_sources',
] as const
export type SnapshotTable = typeof SNAPSHOT_TABLES[number]

/**
 * 접근 표 v2(accessV2.ts)의 표. 보유 주체 줄, 소속 줄, 예외 줄은 큰 규모에서 합이 GB 단위라 snapshotRows 에 모으지 않고
 * loadSnapshot 이 판정 결과에서 하나씩 흘려 넣는다. 계정 묶음은 문서 access_v2 한 행(작다)에 싣는다
 */
export const ACCESS_V2_TABLES = ['snap_access_holders', 'snap_access_members', 'snap_access_exceptions'] as const
export type AccessV2Table = typeof ACCESS_V2_TABLES[number]
/** 접근 표 v2 문서의 id. 대시보드는 manifest 의 small.access_v2 와 번들의 derived.access_v2 로 받는다 */
export const ACCESS_V2_DOC = 'access_v2'

const ACCESS_V2_COLUMNS: Record<AccessV2Table, string[]> = {
  snap_access_holders: ['snapshot_id', 'holder', 'target', 'direct_r', 'direct_w', 'sure_r', 'sure_w'],
  snap_access_members: ['snapshot_id', 'person', 'ord', 'account', 'holder'],
  snap_access_exceptions: ['snapshot_id', 'person', 'target', 'detail'],
}

/** 접근 표 v2 의 표마다 줄을 하나씩 낸다(snapshot_id 는 앞에 붙인다) */
export function* accessV2TableRows(c: ComputedSnapshot, table: AccessV2Table): Generator<unknown[]> {
  if (!c.accessV2) return
  if (table === 'snap_access_holders') for (const h of c.accessV2.holders()) yield [h.holder, h.target, h.direct[0], h.direct[1], h.directSure[0], h.directSure[1]]
  else if (table === 'snap_access_members') for (const m of c.accessV2.members()) yield [m.person, m.ord, m.account, m.holder]
  else for (const e of c.accessV2.exceptions()) yield [e.person, e.target, packJson(e.row)]
}

/** 한 번에 넣는 접근 표 v2 줄 수 */
const ACCESS_V2_GROUP_ROWS = 20_000

/** 문서 한 행이 이 크기를 넘으면 조각으로 나눈다. 행 한도(MAX_ROW_BYTES)는 id 등 다른 칸까지 더해 재므로 그보다 작게 둔다 */
const DOCUMENT_PART_BYTES = 900_000

/** 환경마다 남기는 ready 스냅샷 수 (current 포함) */
export const KEEP_READY = 3

export interface TableRows {
  columns: string[]
  rows: unknown[][]
}

export interface SnapshotRow {
  id: string
  dataset_sha256: string
  dataset_created_at: string | null
  dataset_name: string | null
  status: 'loading' | 'verifying' | 'ready' | 'failed'
  counts: string
  engine_version: string | null
  knowledge_version: string | null
  note: string | null
  created_at: string
  loaded_at: string | null
}

export interface HeadRow {
  snapshot_id: string
  previous_snapshot_id: string | null
  updated_at: string
  reason: string | null
}

/** 20261021T065627Z-c9199bd0-1a2b3c. 마지막 칸은 판정 코드 지문이라 데이터셋이 같아도 판정 코드가 바뀌면 ID 가 달라진다 */
export function snapshotIdOf(createdAt: string | null | undefined, sha256: string, engineSha?: string, inputsSha?: string): string {
  const stamp = createdAt && !Number.isNaN(Date.parse(createdAt))
    ? new Date(createdAt).toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '')
    : 'undated'
  return `${stamp}-${sha256.slice(0, 8)}${engineSha ? `-${engineSha.slice(0, 6)}` : ''}${inputsSha ? `-${inputsSha.slice(0, 6)}` : ''}`
}

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v))
const str = (v: unknown) => (v === undefined || v === null ? null : String(v))
/** 증거 연결 끝점 { kind, id } 의 id. kind 는 detail 에 남는다 */
const endpointKey = (v: unknown) => str(v !== null && typeof v === 'object' ? (v as { id?: unknown }).id : v)

/** 스냅샷 한 개의 표별 행. snapshot_id 열은 적재할 때 앞에 붙인다 */
/** 관찰이 가리키는 객체 키마다 한 행(관찰 안에서 겹치는 키는 한 번). 객체 상세가 키로 관찰을 찾는 색인이다 */
function* observationKeyRows(observations: any[]): Generator<unknown[]> {
  let n = 0
  for (const o of observations) {
    if (!Array.isArray(o.objectKeys)) continue
    for (const key of new Set<unknown>(o.objectKeys)) if (typeof key === 'string') { yield [String(n), n, key, String(o.id)]; n++ }
  }
}

function summarizeObservations(obs: any[]) {
  let firstCollectedAt: string | null = null
  let lastCollectedAt: string | null = null
  const times = new Set<string>()
  const records: unknown[] = []
  const seenRecords = new Set<unknown>()
  for (const item of obs) {
    const at = typeof item?.collected_at === 'string' && item.collected_at ? item.collected_at : null
    if (at) {
      times.add(at)
      if (firstCollectedAt === null || at < firstCollectedAt) firstCollectedAt = at
      if (lastCollectedAt === null || at > lastCollectedAt) lastCollectedAt = at
    }
    if (item && typeof item === 'object' && 'record' in item && item.record !== undefined && !seenRecords.has(item.record)) {
      seenRecords.add(item.record)
      records.push(item.record)
    }
  }
  return {
    count: obs.length,
    first_collected_at: firstCollectedAt,
    last_collected_at: lastCollectedAt,
    distinct_collected_at: times.size,
    records,
    first: obs[0] ?? null,
  }
}

function stripObjectObservations(o: any): any {
  const obs = o?.canonical?.source?.observations
  if (!Array.isArray(obs)) return o
  const { observations: _drop, ...restSource } = o.canonical.source
  return {
    ...o,
    canonical: {
      ...o.canonical,
      source: {
        ...restSource,
        observation_summary: summarizeObservations(obs),
      },
    },
  }
}

const STANDARD_OBS_KEYS = new Set(['api', 'params', 'record', 'collected_at'])
function isStandardObs(item: unknown): item is { api?: string; params?: Record<string, unknown>; record?: string; collected_at?: string } {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const rec = item as Record<string, unknown>
  for (const k of Object.keys(rec)) if (!STANDARD_OBS_KEYS.has(k)) return false
  if (rec.api !== undefined && typeof rec.api !== 'string') return false
  if (rec.record !== undefined && typeof rec.record !== 'string') return false
  if (rec.collected_at !== undefined && typeof rec.collected_at !== 'string') return false
  if (rec.params !== undefined && (rec.params === null || typeof rec.params !== 'object' || Array.isArray(rec.params))) return false
  return true
}

function* objectSourceRows(objects: any[]): Generator<unknown[]> {
  for (const o of objects) {
    const obs = o?.canonical?.source?.observations
    if (!Array.isArray(obs)) continue
    const key = String(o.fixture_key ?? o.id)
    const provider = o.canonical?.provider ?? o.provider ?? 'unknown'
    for (let ord = 0; ord < obs.length; ord++) {
      const item = obs[ord]
      const std = isStandardObs(item)
      const api = typeof item?.api === 'string' ? item.api : null
      const callId = typeof item?.params?.call_id === 'string' ? item.params.call_id : null
      const paramsJson = item?.params !== undefined && item?.params !== null && typeof item.params === 'object' ? JSON.stringify(item.params) : null
      const record = typeof item?.record === 'string' ? item.record : null
      const collectedAt = typeof item?.collected_at === 'string' ? item.collected_at : null
      yield [key, ord, provider, api, callId, paramsJson, record, collectedAt, std ? null : JSON.stringify(item)]
    }
  }
}

/**
 * snap_effective_access 행. computeSnapshot 은 행을 들고 있지 않아 파일을 다시 흘려 읽는다(같은 파일, 같은 JSON 이라 행이 같다).
 * detail 만 압축한다. 색인(viewEaIndex)이 쪽마다 모든 행의 paths_json 을 읽어 평문으로 두고, 규칙은 rule 칸에 적는다(#209)
 */
function* effectiveAccessRowsOf(c: ComputedSnapshot): Generator<unknown[]> {
  let ord = 0
  for (const r of (c.effectiveAccessRows ? c.effectiveAccessRows() : c.files.effective_access?.rows ?? []) as Iterable<any>) {
    yield [r.id, ord++, r.references.source, r.references.target, str(r.level), JSON.stringify(r.via ?? []), packJson(r), typeof r.source?.rule === 'string' ? r.source.rule : null]
  }
}

/** 표 하나의 열과 행. 행은 부를 때마다 하나씩 만든다(표 전체를 배열로 들고 있지 않는다) */
export interface SnapshotTableStream {
  columns: string[]
  rows: () => Iterable<unknown[]>
}

/** 배열 원소마다 행 하나를 하나씩 낸다 */
function* each<T>(items: readonly T[], row: (item: T, i: number) => unknown[]): Generator<unknown[]> {
  for (let i = 0; i < items.length; i++) yield row(items[i], i)
}

export function snapshotTable(c: ComputedSnapshot, table: SnapshotTable): SnapshotTableStream {
  const f = c.files
  const relKey = (r: any) => r.fixture_key ?? r.id
  switch (table) {
    case 'snap_objects':
      return {
        columns: ['id', 'ord', 'provider', 'display_name', 'interfaces', 'context', 'detail'],
        rows: () => each(f.objects, (o: any, i) => [o.fixture_key ?? o.id, i, o.canonical?.provider ?? o.provider ?? 'unknown', o.canonical?.displayName ?? o.display_name ?? o.fixture_key ?? o.id,
          Array.isArray(o.canonical?.interfaces) ? o.canonical.interfaces.join(',') : '', json(o.context), JSON.stringify(stripObjectObservations(o))]),
      }
    case 'snap_object_sources':
      return {
        columns: ['object_key', 'ord', 'provider', 'api', 'call_id', 'params_json', 'record', 'collected_at', 'detail'],
        rows: () => objectSourceRows(f.objects),
      }
    case 'snap_relations':
      return {
        columns: ['id', 'ord', 'type', 'from_key', 'to_key', 'reverse_type', 'confidence', 'evidence_refs', 'detail'],
        rows: () => each(f.relations, (r: any, i) => [relKey(r), i, r.canonical?.relation_type ?? r.type ?? 'related_to',
          String(r.canonical?.references?.source?.value ?? r.from_key ?? r.from ?? ''), String(r.canonical?.references?.target?.value ?? r.to_key ?? r.to ?? ''),
          str(r.reverse_type), r.confidence ? String(r.confidence) : str(r.canonical?.properties?.basis), json(r.evidence_refs ?? r.canonical?.source), JSON.stringify(r)]),
      }
    case 'snap_links':
      return {
        columns: ['id', 'ord', 'from_key', 'to_key', 'detail'],
        rows: () => each(f.links, (l: any, i) => [String(l.link_id ?? l.id), i, str(l.set?.[0]?.object_key), str(l.set?.[1]?.object_key), JSON.stringify(l)]),
      }
    case 'snap_observations':
      return {
        columns: ['id', 'ord', 'kind', 'detail'],
        rows: () => each(f.observations, (o: any, i) => [String(o.id), i, str(o.kind), JSON.stringify(o)]),
      }
    case 'snap_observation_keys':
      return {
        columns: ['id', 'ord', 'object_key', 'observation_id'],
        rows: () => observationKeyRows(f.observations),
      }
    case 'snap_evidence_links':
      return {
        columns: ['id', 'ord', 'from_key', 'to_key', 'detail'],
        rows: () => each(f.evidence_links, (l: any, i) => [String(l.id), i, endpointKey(l.from), endpointKey(l.to), JSON.stringify(l)]),
      }
    case 'snap_findings':
      // 위협 판정 V2 위협만 싣는다(rule_id threat-v2). 옛 판정 행은 싣지 않는다
      return {
        columns: ['id', 'ord', 'rule_id', 'category', 'status', 'target_keys', 'path_json', 'detail', 'primary_type', 'types', 'occurrence', 'certainty'],
        rows: () => each(c.threatsV2, (t, i) => [t.id, i, 'threat-v2', t.primaryType, 'open', JSON.stringify([t.target, t.point]),
          null, JSON.stringify(t), t.primaryType, JSON.stringify(t.types), t.occurrence, t.certainty]),
      }
    case 'snap_expected_findings':
      // 옛 정답지 표. 표와 마이그레이션은 두고 행은 싣지 않는다
      return { columns: ['id', 'ord', 'rule_id', 'detail'], rows: () => [] }
    case 'snap_effective_access':
      return {
        columns: ['id', 'ord', 'subject_key', 'target_key', 'level', 'paths_json', 'detail', 'rule'],
        rows: () => effectiveAccessRowsOf(c),
      }
    case 'snap_blast_radius':
      return {
        columns: ['id', 'ord', 'provider', 'token_level', 'account_level', 'detail'],
        rows: () => each(c.blast, (b, i) => [b.key, i, b.provider, str(b.token.highest?.level), str(b.account.highest?.level), packJson(b)]),
      }
    case 'snap_aggregates':
      return {
        columns: ['id', 'ord', 'kind', 'detail'],
        rows: () => each(c.aggregates, (a, i) => [a.id, i, a.kind, JSON.stringify(a.detail)]),
      }
    case 'snap_documents':
      return { columns: ['id', 'ord', 'detail'], rows: () => documentRows(c) }
  }
}

/** snap_documents 행. 문서는 작아서(큰 것은 조각으로 나눈다) 한꺼번에 만든다 */
function documentRows(c: ComputedSnapshot): unknown[][] {
  const f = c.files
  const baseRows: Array<[string, number, string]> = []
  let nextOrd = DOCUMENT_FILES.length + 3

  const items: Array<{ id: string; ord: number; detail: string }> = []
  DOCUMENT_FILES.filter(name => f[name] !== undefined).forEach((name, i) => {
    let val = f[name]
    if (name === 'effective_access' && val && typeof val === 'object' && Array.isArray((val as any).rows)) {
      val = { ...val, rows: { $rows_table: 'snap_effective_access' } }
    }
    items.push({ id: name, ord: i, detail: JSON.stringify(val) })
  })
  items.push({ id: '_files', ord: DOCUMENT_FILES.length, detail: JSON.stringify(Object.keys(f)) })
  if (c.displayText) {
    items.push({ id: 'display_text', ord: DOCUMENT_FILES.length + 1, detail: JSON.stringify(c.displayText) })
  }
  // 접근 표 v2 의 계정 묶음(계산 문서, 데이터셋 파일이 아니라 _files 에 없다). 줄은 snap_access_* 표에 따로 싣는다
  if (c.accessV2) {
    const accounts = c.accessV2.accounts()
    items.push({ id: ACCESS_V2_DOC, ord: DOCUMENT_FILES.length + 2, detail: JSON.stringify({ version: 2, ...(Object.keys(accounts).length ? { accounts } : {}) }) })
  }

  const chunkRows: Array<[string, number, string]> = []
  for (const item of items) {
    if (Buffer.byteLength(item.detail) > DOCUMENT_PART_BYTES) {
      const parts = splitDocument(item.detail)
      const sha256 = crypto.createHash('sha256').update(item.detail).digest('hex')
      baseRows.push([item.id, item.ord, JSON.stringify({ $parts: parts.length, sha256 })])
      for (let seq = 0; seq < parts.length; seq++) {
        chunkRows.push([`${item.id}#${seq}`, nextOrd++, parts[seq]])
      }
    } else {
      baseRows.push([item.id, item.ord, item.detail])
    }
  }
  return [...baseRows, ...chunkRows]
}

/** 스냅샷 한 개의 표별 행을 모두 모은다. 큰 데이터셋의 적재는 쓰지 않고(loadSnapshot 은 snapshotTable 로 흘려 넣는다) 시험, 파생 파일, D1 batch 경로가 쓴다 */
export function snapshotRows(c: ComputedSnapshot): Record<SnapshotTable, TableRows> {
  return Object.fromEntries(SNAPSHOT_TABLES.map(t => {
    const { columns, rows } = snapshotTable(c, t)
    return [t, { columns, rows: [...rows()] }]
  })) as Record<SnapshotTable, TableRows>
}

export function countsOf(rows: Record<SnapshotTable, TableRows>): Record<SnapshotTable, number> {
  return Object.fromEntries(SNAPSHOT_TABLES.map(t => [t, rows[t].rows.length])) as Record<SnapshotTable, number>
}

export async function getHead(exec: SqlExecutor): Promise<HeadRow | null> {
  return (await exec.query<HeadRow>(`SELECT snapshot_id, previous_snapshot_id, updated_at, reason FROM graph_head WHERE name = 'current'`))[0] ?? null
}

export async function getSnapshot(exec: SqlExecutor, id: string): Promise<SnapshotRow | null> {
  return (await exec.query<SnapshotRow>('SELECT * FROM graph_snapshots WHERE id = ?', [id]))[0] ?? null
}

export async function listSnapshots(exec: SqlExecutor): Promise<SnapshotRow[]> {
  return exec.query<SnapshotRow>('SELECT * FROM graph_snapshots ORDER BY created_at DESC')
}

async function deleteSnapshotRows(exec: SqlExecutor, id: string): Promise<void> {
  const statements: Statement[] = [...SNAPSHOT_TABLES, ...ACCESS_V2_TABLES].map(t => ({ sql: `DELETE FROM ${t} WHERE snapshot_id = ?`, params: [id] }))
  const existing = await exec.query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('compliance_scope', 'compliance_scope_runs')"
  )
  for (const row of existing) {
    statements.push({ sql: `DELETE FROM ${row.name} WHERE snapshot_id = ?`, params: [id] })
  }
  await exec.batch(statements)
}

export interface LoadOptions {
  datasetName?: string | null
  engineVersion?: string | null
  knowledgeVersion?: string | null
  note?: string | null
  now?: () => string
  log?: (line: string) => void
}

/** 표 하나를 한 번에 넣는 행 수와 문자열 합(rowBytes). 먼저 닿는 쪽에서 묶음을 넣고 버린다 */
const SNAPSHOT_GROUP_ROWS = 5_000
const SNAPSHOT_GROUP_BYTES = 16 * 1024 * 1024

/** DB 에서 표를 ord 순으로 읽는 쪽 크기 */
const ID_PAGE_ROWS = 50_000
export const DETAIL_PAGE_ROWS = 10_000

/**
 * 표를 ord 키셋(ord > 앞 쪽의 마지막 ord)으로 쪽마다 읽는다. columns 는 ord 말고 읽을 열. 표 전체를 한 번에 읽지 않는다.
 * ord 는 표 안에서 겹치지 않고 넣은 차례대로 늘어난다(snap_object_sources 는 객체마다 다시 시작하므로 쓰지 않는다)
 */
export async function* ordPages<R extends { ord: number }>(exec: SqlExecutor, table: string, snapshotId: string, columns: string, pageRows: number): AsyncGenerator<R[]> {
  let last = -1
  for (;;) {
    const page = await exec.query<R>(`SELECT ord, ${columns} FROM ${table} WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?`, [snapshotId, last, pageRows])
    if (!page.length) return
    yield page
    if (page.length < pageRows) return
    last = page[page.length - 1].ord
  }
}

/** id 를 차례대로 먹여 건수와 sha256 을 센다. 넣는 쪽과 DB 에서 읽는 쪽이 같은 함수를 쓴다 */
function idFingerprint() {
  const hash = crypto.createHash('sha256')
  let n = 0
  return {
    add(id: unknown) { const text = String(id); hash.update(`${text.length}:${text}`); n++ },
    done: () => ({ n, sha256: hash.digest('hex') }),
  }
}
type IdFingerprint = ReturnType<ReturnType<typeof idFingerprint>['done']>

/**
 * 행을 묶음(maxRows 행 또는 maxBytes 중 먼저 닿는 쪽)으로 모아 넣고 버린다. 한도보다 큰 행 하나는 혼자 한 묶음이다.
 * columns 는 prefix(snapshot_id)를 포함한 열이다. 넣은 행 수를 돌려준다. insertRows 가 없으면 D1 문장으로 나눠 batch 한다
 */
async function insertGrouped(
  exec: SqlExecutor, table: string, columns: string[], rows: Iterable<unknown[]>,
  opts: { prefix: unknown[]; maxRows: number; maxBytes?: number; onRow?: (row: unknown[]) => void },
): Promise<number> {
  let group: unknown[][] = []
  let bytes = 0
  let n = 0
  const flush = async () => {
    if (!group.length) return
    if (exec.insertRows) await exec.insertRows(table, columns, group)
    else await exec.batch(insertStatements(table, columns, group))
    n += group.length
    group = []
    bytes = 0
  }
  for (const row of rows) {
    opts.onRow?.(row)
    const size = opts.maxBytes === undefined ? 0 : rowBytes(row)
    if (group.length && opts.maxBytes !== undefined && bytes + size > opts.maxBytes) await flush()
    group.push([...opts.prefix, ...row])
    bytes += size
    if (group.length >= opts.maxRows) await flush()
  }
  await flush()
  return n
}

/**
 * 스냅샷을 적재하고 검증한다. 포인터는 바꾸지 않는다.
 * 같은 데이터셋의 ready 스냅샷이 이미 있으면 다시 넣지 않는다. loading, failed 로 남은 것은 지우고 다시 넣는다.
 * insertRows 가 있는 실행기(로컬)는 표마다 행을 하나씩 만들어 묶음으로 넣고 버린다. 건수와 id 차례의 지문만 남겨 검증한다.
 * 없는 실행기(D1)는 행을 모두 만들어 문장으로 나눠 넣는다(행 한도로 던지면 loading 행이 남지 않게 문장을 먼저 만든다)
 */
export async function loadSnapshot(exec: SqlExecutor, c: ComputedSnapshot, opts: LoadOptions = {}): Promise<{ id: string; reused: boolean; statements: number }> {
  const now = opts.now ?? (() => new Date().toISOString())
  const log = opts.log ?? (() => {})
  const id = snapshotIdOf(c.files.manifest?.created_at, c.datasetSha256, c.engineSha256, c.inputsSha256)
  // D1 batch 경로: 문장은 loading 행을 넣기 전에 만든다. 행 한도로 던지면 loading 행이 남지 않는다
  const statements: Statement[] = []
  let rows: Record<SnapshotTable, TableRows> | undefined
  let counts: Record<string, number> = {}
  if (!exec.insertRows) {
    rows = snapshotRows(c)
    counts = countsOf(rows)
    for (const table of SNAPSHOT_TABLES) {
      const { columns, rows: values } = rows[table]
      for (const s of insertStatements(table, ['snapshot_id', ...columns], values.map(v => [id, ...v]))) {
        statements.push(s)
      }
    }
  }

  const existing = await getSnapshot(exec, id)
  if (existing?.status === 'ready') {
    if (existing.dataset_sha256 !== c.datasetSha256) throw new Error(`스냅샷 ${id} 의 데이터셋 지문이 다르다`)
    log(`이미 적재된 스냅샷: ${id}`)
    return { id, reused: true, statements: 0 }
  }
  if (existing) {
    log(`남은 ${existing.status} 스냅샷을 지우고 다시 넣는다: ${id}`)
    await deleteSnapshotRows(exec, id)
    await exec.query('DELETE FROM graph_snapshots WHERE id = ?', [id])
  }

  // 흘려 넣는 경로는 건수를 다 넣은 뒤에야 안다. counts 는 NOT NULL 이라 처음에는 빈 객체를 넣고 다 넣은 뒤 쓴다
  await exec.query(
    `INSERT INTO graph_snapshots (id, dataset_sha256, dataset_created_at, dataset_name, status, counts, engine_version, knowledge_version, note, created_at)
     VALUES (?, ?, ?, ?, 'loading', ?, ?, ?, ?, ?)`,
    [id, c.datasetSha256, c.files.manifest?.created_at ?? null, opts.datasetName ?? null, rows ? JSON.stringify(counts) : '{}', opts.engineVersion ?? null, opts.knowledgeVersion ?? null, opts.note ?? null, now()],
  )

  try {
    const fingerprints = {} as Record<SnapshotTable, IdFingerprint>
    if (rows) {
      await exec.batch(statements)
    } else {
      for (const table of SNAPSHOT_TABLES) {
        const { columns, rows: stream } = snapshotTable(c, table)
        const fingerprint = idFingerprint()
        await insertGrouped(exec, table, ['snapshot_id', ...columns], stream(), {
          prefix: [id], maxRows: SNAPSHOT_GROUP_ROWS, maxBytes: SNAPSHOT_GROUP_BYTES, onRow: row => fingerprint.add(row[0]),
        })
        fingerprints[table] = fingerprint.done()
      }
      counts = Object.fromEntries(SNAPSHOT_TABLES.map(t => [t, fingerprints[t].n]))
    }
    // 접근 표 v2 의 줄은 묶음마다 만들어 넣는다. 한꺼번에 만들면 큰 테넌트에서 힙이 넘친다
    const accessCounts: Record<string, number> = {}
    for (const table of ACCESS_V2_TABLES) {
      accessCounts[table] = await insertGrouped(exec, table, ACCESS_V2_COLUMNS[table], accessV2TableRows(c, table), { prefix: [id], maxRows: ACCESS_V2_GROUP_ROWS })
    }
    await exec.query('UPDATE graph_snapshots SET counts = ? WHERE id = ?', [JSON.stringify({ ...counts, ...accessCounts }), id])
    log(`적재: ${exec.insertRows ? 'insertRows' : `${statements.length}문장`} (${Object.entries({ ...counts, ...accessCounts }).filter(([, n]) => n).map(([t, n]) => `${t.replace('snap_', '')} ${n}`).join(', ')})`)
    await exec.query(`UPDATE graph_snapshots SET status = 'verifying' WHERE id = ?`, [id])
    const problems = rows ? await verifySnapshotRows(exec, id, rows, accessCounts) : await verifySnapshotFingerprints(exec, id, fingerprints, accessCounts)
    if (problems.length) throw new Error(`스냅샷 검증 실패: ${problems.slice(0, 5).join('; ')}`)
    await exec.query(`UPDATE graph_snapshots SET status = 'ready', loaded_at = ? WHERE id = ?`, [now(), id])
  } catch (err) {
    await exec.query(`UPDATE graph_snapshots SET status = 'failed', note = ? WHERE id = ?`, [String((err as Error).message).slice(0, 500), id]).catch(() => {})
    throw err
  }
  return { id, reused: false, statements: statements.length }
}

/** 접근 표 v2 의 표마다 저장된 줄 수가 넣은 줄 수와 같은지 본다 */
async function verifyAccessCounts(exec: SqlExecutor, id: string, accessCounts: Record<string, number>, problems: string[]): Promise<void> {
  for (const table of ACCESS_V2_TABLES) {
    const [{ n }] = await exec.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE snapshot_id = ?`, [id])
    if (n !== accessCounts[table]) problems.push(`${table} 건수 ${n} (기대 ${accessCounts[table]})`)
  }
}

/** snap_object_sources 는 ord 가 객체마다 다시 시작해 id 차례가 없다. 건수만 본다 */
async function sourceCountProblem(exec: SqlExecutor, id: string, expected: number): Promise<string | null> {
  const [{ n }] = await exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ?', [id])
  return n !== expected ? `snap_object_sources 건수 ${n} (기대 ${expected})` : null
}

/**
 * 흘려 넣은 표마다 건수와 id 차례의 지문이 DB 와 같은지 본다. 문제 목록을 돌려준다.
 * DB 의 id 는 ord 키셋 쪽(ID_PAGE_ROWS)으로 읽어 같은 방식의 지문을 만든다
 */
export async function verifySnapshotFingerprints(exec: SqlExecutor, id: string, expected: Record<SnapshotTable, IdFingerprint>, accessCounts?: Record<string, number>): Promise<string[]> {
  const problems: string[] = []
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'snap_object_sources') {
      const problem = await sourceCountProblem(exec, id, expected[table].n)
      if (problem) problems.push(problem)
      continue
    }
    const actual = idFingerprint()
    for await (const page of ordPages<{ ord: number; id: string }>(exec, table, id, 'id', ID_PAGE_ROWS)) for (const r of page) actual.add(r.id)
    const got = actual.done()
    if (got.n !== expected[table].n) problems.push(`${table} 건수 ${got.n} (기대 ${expected[table].n})`)
    else if (got.sha256 !== expected[table].sha256) problems.push(`${table} id 차례가 다르다`)
  }
  if (accessCounts) await verifyAccessCounts(exec, id, accessCounts, problems)
  return problems
}

/**
 * 표마다 건수와 id 집합이 계산한 행과 같은지 본다. 문제 목록을 돌려준다.
 * 접근 표 v2 의 표(snap_access_*)는 rows 에 없다(accessV2TableRows 가 따로 낸다). accessCounts 를 주면 넣은 줄 수가 저장된 줄 수와 같은지 본다.
 * 묶음 일부만 들어간 스냅샷이 ready 가 되지 않게 한다
 */
export async function verifySnapshotRows(exec: SqlExecutor, id: string, rows: Record<SnapshotTable, TableRows>, accessCounts?: Record<string, number>): Promise<string[]> {
  const problems: string[] = []
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'snap_object_sources') {
      const problem = await sourceCountProblem(exec, id, rows.snap_object_sources.rows.length)
      if (problem) problems.push(problem)
      continue
    }
    const expected = rows[table].rows.map(r => String(r[0]))
    const actual: string[] = []
    for await (const page of ordPages<{ ord: number; id: string }>(exec, table, id, 'id', ID_PAGE_ROWS)) for (const r of page) actual.push(r.id)
    if (actual.length !== expected.length) {
      problems.push(`${table} 건수 ${actual.length} (기대 ${expected.length})`)
      continue
    }
    const mismatch = expected.findIndex((key, i) => key !== actual[i])
    if (mismatch >= 0) problems.push(`${table} ${mismatch}번째 id ${actual[mismatch]} (기대 ${expected[mismatch]})`)
  }
  if (accessCounts) await verifyAccessCounts(exec, id, accessCounts, problems)
  return problems
}

/** 현재 포인터를 ready 스냅샷으로 옮긴다. 이전 current 는 previous 로 남는다 */
export async function setHead(exec: SqlExecutor, id: string, reason: string, now = new Date().toISOString(), expectedCurrent?: string | null): Promise<HeadRow> {
  const snap = await getSnapshot(exec, id)
  if (!snap) throw new Error(`스냅샷이 없다: ${id}`)
  if (snap.status !== 'ready') throw new Error(`ready 가 아닌 스냅샷(${snap.status})으로는 옮기지 않는다: ${id}`)
  const head = await getHead(exec)
  const expected = expectedCurrent === undefined ? head?.snapshot_id ?? null : expectedCurrent
  if ((head?.snapshot_id ?? null) !== expected) throw new Error('current 가 다른 게시로 바뀌었다. 처음부터 다시 검증한다')
  if (head?.snapshot_id === id) return head
  const change = graphHeadUpdate(id, expected, reason, now)
  const changed = await exec.query<HeadRow>(change.sql, change.params)
  if (!changed.length) throw new Error('current 가 다른 게시로 바뀌었다. 처음부터 다시 검증한다')
  return changed[0]
}

export function graphHeadUpdate(id: string, expected: string | null, reason: string, now: string): Statement {
  return {
    sql: `INSERT INTO graph_head (name, snapshot_id, previous_snapshot_id, updated_at, reason)
     SELECT 'current', ?, ?, ?, ? WHERE (SELECT snapshot_id FROM graph_head WHERE name = 'current') IS ?
     ON CONFLICT(name) DO UPDATE SET previous_snapshot_id = graph_head.snapshot_id, snapshot_id = excluded.snapshot_id, updated_at = excluded.updated_at, reason = excluded.reason
     WHERE graph_head.snapshot_id IS ? RETURNING snapshot_id, previous_snapshot_id, updated_at, reason`,
    params: [id, expected, now, reason, expected, expected],
  }
}

/** 직전(또는 지정한) ready 스냅샷으로 포인터를 되돌린다 */
export async function rollbackHead(exec: SqlExecutor, to?: string, now = new Date().toISOString()): Promise<HeadRow> {
  const head = await getHead(exec)
  if (!head) throw new Error('현재 스냅샷이 없다')
  const target = to ?? head.previous_snapshot_id
  if (!target) throw new Error('되돌릴 이전 스냅샷이 없다. --to <스냅샷 id> 로 고른다')
  return setHead(exec, target, `rollback from ${head.snapshot_id}`, now)
}

/**
 * 고정 스냅샷 표시. graph_snapshots.note 가 이 글자로 시작하면 정리하지 않는다.
 * 같은 D1 을 쓰는 배포 하나가 current 대신 그 스냅샷을 읽을 때 쓴다(공개 데모: 대시보드 환경 변수 AEGI_GRAPH_SNAPSHOT_ID).
 * 스키마를 바꾸지 않으려고 기존 note 열을 쓴다
 */
export const PIN_NOTE_PREFIX = 'pinned:'

export const isPinned = (s: Pick<SnapshotRow, 'note'>) => !!s.note?.startsWith(PIN_NOTE_PREFIX)

/** ready 스냅샷에 고정 표시를 단다(reason 은 누가 읽는지). 고정을 풀면 note 를 비운다 */
export async function pinSnapshot(exec: SqlExecutor, id: string, reason: string | null): Promise<SnapshotRow> {
  const snap = await getSnapshot(exec, id)
  if (!snap) throw new Error(`스냅샷 ${id} 이 없다`)
  if (reason !== null && snap.status !== 'ready') throw new Error(`스냅샷 ${id} 은 ${snap.status} 다. ready 만 고정한다`)
  if (reason !== null && !reason.trim()) throw new Error('고정 이유(--reason, 읽는 곳)를 적는다')
  await exec.query('UPDATE graph_snapshots SET note = ? WHERE id = ?', [reason === null ? null : `${PIN_NOTE_PREFIX} ${reason.trim()}`, id])
  return (await getSnapshot(exec, id))!
}

/** 보존 개수를 넘는 ready 스냅샷과 실패, 미완료 스냅샷을 지운다. current, previous 와 고정 스냅샷(isPinned)은 지우지 않고 보존 개수에도 세지 않는다 */
export async function pruneSnapshots(exec: SqlExecutor, keep = KEEP_READY): Promise<string[]> {
  const head = await getHead(exec)
  const protectedIds = new Set([head?.snapshot_id, head?.previous_snapshot_id].filter(Boolean) as string[])
  const all = await listSnapshots(exec)
  const ready = all.filter(s => s.status === 'ready')
  const pinned = ready.filter(s => isPinned(s) && !protectedIds.has(s.id)).map(s => s.id)
  const rest = ready.filter(s => !protectedIds.has(s.id) && !isPinned(s))
  const keepIds = new Set([...protectedIds, ...pinned, ...rest.slice(0, Math.max(0, keep - protectedIds.size)).map(s => s.id)])
  const drop = all.filter(s => !keepIds.has(s.id) && s.status !== 'loading' && s.status !== 'verifying').map(s => s.id)
  for (const id of drop) {
    await deleteSnapshotRows(exec, id)
    await exec.query('DELETE FROM graph_snapshots WHERE id = ?', [id])
  }
  return drop
}

/** snap_object_sources 한 행. 표준 모양(api, params, record, collected_at 만)이 아닌 기록은 detail 에 원문을 둔다 */
export interface ObjectSourceRow {
  object_key: string
  ord: number
  api: string | null
  params_json: string | null
  record: string | null
  collected_at: string | null
  detail: string | null
}

type QueryFn = <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<R[]>

export function reconstructObservation(r: ObjectSourceRow): Record<string, unknown> {
  if (r.detail !== null) return JSON.parse(r.detail) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  if (r.api !== null) out.api = r.api
  if (r.params_json !== null) out.params = JSON.parse(r.params_json)
  if (r.record !== null) out.record = r.record
  if (r.collected_at !== null) out.collected_at = r.collected_at
  return out
}

export async function hasObjectSourcesTable(query: QueryFn, snapshotId: string): Promise<boolean> {
  const rows = await query<{ n: number | null }>(
    "SELECT json_extract(counts, '$.snap_object_sources') AS n FROM graph_snapshots WHERE id = ?",
    [snapshotId],
  )
  return rows[0]?.n != null
}

function restoreSource(source: Record<string, unknown>, obs: unknown[]): Record<string, unknown> {
  const { observation_summary: _drop, ...rest } = source
  return { ...rest, observations: obs }
}

/** 이보다 많은 객체에 붙일 때는 키 목록으로 묻지 않고 스냅샷 전체를 읽는다 */
export const ATTACH_BY_KEY_MAX = 900

/** 출처 기록 행(object_key, ord 순)을 객체에 되붙인다. observation_summary 가 없는 객체는 그대로 둔다 */
function withSources<T extends Record<string, any>>(objects: T[], rows: ObjectSourceRow[]): T[] {
  const byKey = new Map<string, unknown[]>()
  for (const r of rows) {
    let list = byKey.get(r.object_key)
    if (!list) { list = []; byKey.set(r.object_key, list) }
    list.push(reconstructObservation(r))
  }
  return objects.map(o => o?.canonical?.source?.observation_summary === undefined
    ? o
    : { ...o, canonical: { ...o.canonical, source: restoreSource(o.canonical.source, byKey.get(String(o.fixture_key ?? o.id)) ?? []) } })
}

/**
 * 스냅샷의 객체 목록에 snap_object_sources 의 출처 기록을 원래 순서로 되살려 붙인다.
 * 옛 스냅샷(counts 에 snap_object_sources 가 없음)이거나 observation_summary 가 없는 객체는 그대로 둔다.
 */
export async function attachObjectSources<T extends Record<string, any>>(
  query: QueryFn,
  snapshotId: string,
  objects: T[],
  prechecked?: boolean,
): Promise<T[]> {
  if (!objects.length) return objects
  const hasTable = prechecked ?? (await hasObjectSourcesTable(query, snapshotId))
  if (!hasTable) return objects
  const keys = objects
    .filter(o => o?.canonical?.source?.observation_summary !== undefined)
    .map(o => String(o.fixture_key ?? o.id))
  if (!keys.length) return objects
  // 객체가 많으면(화면 전체 번들 등) 키로 나눠 묻지 않고 스냅샷의 출처 기록을 한 번에 읽는다
  if (keys.length > ATTACH_BY_KEY_MAX) {
    return withSources(objects, await query<ObjectSourceRow>(
      'SELECT object_key, ord, api, params_json, record, collected_at, detail FROM snap_object_sources WHERE snapshot_id = ? ORDER BY object_key, ord',
      [snapshotId],
    ))
  }
  const rows: ObjectSourceRow[] = []
  for (let i = 0; i < keys.length; i += 90) {
    const chunk = keys.slice(i, i + 90)
    const ph = chunk.map(() => '?').join(', ')
    const found = await query<ObjectSourceRow>(
      `SELECT object_key, ord, api, params_json, record, collected_at, detail
       FROM snap_object_sources WHERE snapshot_id = ? AND object_key IN (${ph}) ORDER BY object_key, ord`,
      [snapshotId, ...chunk],
    )
    for (const r of found) rows.push(r)
  }
  return withSources(objects, rows)
}

/**
 * 스냅샷 문서(snap_documents)를 읽어 이름으로 원문을 돌려주는 함수를 만든다. 조각으로 나눈 문서는 이어 붙이고 지문을 확인한다.
 * 문서는 작아서(큰 것도 조각 단위로 저장) 모두 읽는다. 문서가 없으면 undefined 를 돌려주는 함수다
 */
export async function snapshotDocumentReader(exec: SqlExecutor, id: string): Promise<(name: string) => string | undefined> {
  const rawRows = await exec.query<{ id: string; detail: string }>("SELECT id, detail FROM snap_documents WHERE snapshot_id = ? ORDER BY ord", [id])
  const rawMap = new Map(rawRows.map(r => [r.id, r.detail]))

  return (name: string): string | undefined => {
    const raw = rawMap.get(name)
    if (raw === undefined) return undefined
    if (!raw.startsWith('{"$parts":')) return raw
    const marker = JSON.parse(raw) as { $parts: number; sha256: string }
    let full = ''
    for (let seq = 0; seq < marker.$parts; seq++) {
      const part = rawMap.get(`${name}#${seq}`)
      if (part === undefined) {
        throw new Error(`스냅샷 문서 ${name} 의 조각 #${seq} 이 누락되었습니다`)
      }
      full += part
    }
    const hash = crypto.createHash('sha256').update(full).digest('hex')
    if (hash !== marker.sha256) {
      throw new Error(`스냅샷 문서 ${name} 의 지문이 맞지 않습니다 (기대 ${marker.sha256}, 실제 ${hash})`)
    }
    return full
  }
}

/** 스냅샷 번들의 배열 파일 이름과 표 */
export const BUNDLE_TABLES: Record<string, SnapshotTable> = {
  objects: 'snap_objects', relations: 'snap_relations', links: 'snap_links', observations: 'snap_observations',
  evidence_links: 'snap_evidence_links',
}

/**
 * D1 스냅샷만으로 대시보드 번들(aegi-measured-bundle/v1, D1 읽기 경로)을 다시 만든다.
 * 파일에서 만든 번들과 같아야 한다 (D1 이 화면에 필요한 자료를 다 가졌다는 증거).
 */
export async function bundleFromSnapshot(exec: SqlExecutor, id: string, publishedAt = new Date().toISOString()): Promise<Record<string, unknown>> {
  const read = async (table: SnapshotTable) =>
    (await exec.query<{ detail: string }>(`SELECT detail FROM ${table} WHERE snapshot_id = ? ORDER BY ord`, [id])).map(r => JSON.parse(r.detail))
  const unpackDoc = await snapshotDocumentReader(exec, id)

  const filesText = unpackDoc('_files')
  const present = new Set<string>(filesText ? JSON.parse(filesText) : [])
  const tables = BUNDLE_TABLES
  const hasSources = await hasObjectSourcesTable(exec.query, id)
  // 키 순서는 파일 번들(bundleFromFiles)과 같다: 필수 파일, 그다음 선택 파일
  const bundle: Record<string, unknown> = { format: 'aegi-measured-bundle/v1', variant: 'v2', published_at: publishedAt }
  for (const name of [...REQUIRED_FILES, ...OPTIONAL_FILES]) {
    if (!present.has(name)) continue
    if (tables[name]) {
      let items = await read(tables[name])
      if (name === 'objects' && hasSources) {
        items = withSources(items, await exec.query<ObjectSourceRow>(
          'SELECT object_key, ord, api, params_json, record, collected_at, detail FROM snap_object_sources WHERE snapshot_id = ? ORDER BY object_key, ord',
          [id],
        ))
      }
      bundle[name] = items
    } else {
      const text = unpackDoc(name)
      let val = text !== undefined ? JSON.parse(text) : undefined
      if (name === 'effective_access' && val && typeof val === 'object' && !Array.isArray(val)) {
        if (val.rows && typeof val.rows === 'object' && !Array.isArray(val.rows) && (val.rows as any).$rows_table === 'snap_effective_access') {
          const eaRows = (await exec.query<{ detail: PackedJson }>('SELECT detail FROM snap_effective_access WHERE snapshot_id = ? ORDER BY ord', [id])).map(r => unpackJson(r.detail))
          val = { ...val, rows: eaRows }
        }
      }
      bundle[name] = val
    }
  }
  return bundle
}
