/**
 * 스냅샷 적재, 검증, 현재 포인터, 되돌리기, 정리 (docs/spec/AEGI_D1_SNAPSHOT_STORE_V1.md).
 * 실행기(SqlExecutor)만 받으므로 D1 과 node:sqlite 테스트가 같은 코드를 탄다.
 */
import crypto from 'node:crypto'
import { splitDocument } from '../standards/history.ts'
import { DOCUMENT_FILES, OPTIONAL_FILES, REQUIRED_FILES, type ComputedSnapshot } from './engine.ts'
import { insertStatements, type SqlExecutor, type Statement } from './sql.ts'

export const SNAPSHOT_TABLES = [
  'snap_objects', 'snap_relations', 'snap_links', 'snap_observations', 'snap_evidence_links', 'snap_findings',
  'snap_expected_findings', 'snap_effective_access', 'snap_blast_radius', 'snap_aggregates', 'snap_documents', 'snap_observation_keys',
  'snap_object_sources',
] as const
export type SnapshotTable = typeof SNAPSHOT_TABLES[number]

/** 접근 표의 머리 행 id. 대상 수와 version·accounts 를 싣는다 */
export const ACCESS_TABLE_HEAD = 'access_table@head'
/** 접근 표의 대상 한 행의 id. 차례(대상 키 순)대로 정렬되게 자릿수를 맞춘다. 서버는 이 id 범위로 한 쪽을 읽는다 */
export const accessTableRowId = (index: number) => `access_table@${String(index).padStart(8, '0')}`
/** 접근 표 대상 행의 ord 시작. 다른 문서 행 뒤에 온다 */
const ACCESS_TABLE_ORD = 1_000_000

/**
 * 접근 표의 대상 행. 대상마다 한 행({ target, rows })이고, 한 행 한도에 가까우면 조각 행(id#순번)으로 나눈다.
 * 큰 테넌트에서는 합이 GB 단위라 한꺼번에 만들지 않고 하나씩 낸다. 적재기는 묶음마다 넣고 버린다
 */
export function* accessTableRows(c: ComputedSnapshot): Generator<[string, number, string]> {
  if (!c.accessTable) return
  const targets = c.accessTable.targets
  let ord = ACCESS_TABLE_ORD
  // 코드 단위 순서로 세운다. localeCompare 는 PC 의 로캘에 따라 순서가 달라 같은 입력의 행 번호가 달라질 수 있다
  const keys = Object.keys(targets).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  for (let i = 0; i < keys.length; i++) {
    const id = accessTableRowId(i)
    const detail = JSON.stringify({ target: keys[i], rows: targets[keys[i]] })
    if (Buffer.byteLength(detail) <= DOCUMENT_PART_BYTES) { yield [id, ord++, detail]; continue }
    const parts = splitDocument(detail)
    yield [id, ord++, JSON.stringify({ $parts: parts.length, sha256: crypto.createHash('sha256').update(detail).digest('hex') })]
    for (let seq = 0; seq < parts.length; seq++) yield [`${id}#${seq}`, ord++, parts[seq]]
  }
}

/** 문서 한 행이 이 크기를 넘으면 조각으로 나눈다. 행 한도(MAX_ROW_BYTES)는 id 등 다른 칸까지 더해 재므로 그보다 작게 둔다 */
const DOCUMENT_PART_BYTES = 900_000

/** 접근 표 대상 행을 이 글자 수만큼 모아 한 번에 넣는다 */
const ACCESS_TABLE_GROUP_CHARS = 16 * 1024 * 1024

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
function observationKeyRows(observations: any[]): unknown[][] {
  const rows: unknown[][] = []
  for (const o of observations) {
    if (!Array.isArray(o.objectKeys)) continue
    for (const key of new Set<unknown>(o.objectKeys)) if (typeof key === 'string') rows.push([String(rows.length), rows.length, key, String(o.id)])
  }
  return rows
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

function objectSourceRows(objects: any[]): unknown[][] {
  const rows: unknown[][] = []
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
      rows.push([key, ord, provider, api, callId, paramsJson, record, collectedAt, std ? null : JSON.stringify(item)])
    }
  }
  return rows
}

/** snap_effective_access 행. computeSnapshot 은 행을 들고 있지 않아 파일을 다시 흘려 읽는다(같은 파일, 같은 JSON 이라 행이 같다) */
function effectiveAccessRows(c: ComputedSnapshot): unknown[][] {
  const out: unknown[][] = []
  const add = (r: any) => { out.push([r.id, out.length, r.references.source, r.references.target, str(r.level), JSON.stringify(r.via ?? []), JSON.stringify(r)]) }
  if (c.forEachEffectiveAccessRow) c.forEachEffectiveAccessRow(add)
  else for (const r of c.files.effective_access?.rows ?? []) add(r)
  return out
}

export function snapshotRows(c: ComputedSnapshot): Record<SnapshotTable, TableRows> {
  const f = c.files
  const relKey = (r: any) => r.fixture_key ?? r.id
  return {
    snap_objects: {
      columns: ['id', 'ord', 'provider', 'display_name', 'interfaces', 'context', 'detail'],
      rows: f.objects.map((o: any, i) => [o.fixture_key ?? o.id, i, o.canonical?.provider ?? o.provider ?? 'unknown', o.canonical?.displayName ?? o.display_name ?? o.fixture_key ?? o.id,
        Array.isArray(o.canonical?.interfaces) ? o.canonical.interfaces.join(',') : '', json(o.context), JSON.stringify(stripObjectObservations(o))]),
    },
    snap_object_sources: {
      columns: ['object_key', 'ord', 'provider', 'api', 'call_id', 'params_json', 'record', 'collected_at', 'detail'],
      rows: objectSourceRows(f.objects),
    },
    snap_relations: {
      columns: ['id', 'ord', 'type', 'from_key', 'to_key', 'reverse_type', 'confidence', 'evidence_refs', 'detail'],
      rows: f.relations.map((r: any, i) => [relKey(r), i, r.canonical?.relation_type ?? r.type ?? 'related_to',
        String(r.canonical?.references?.source?.value ?? r.from_key ?? r.from ?? ''), String(r.canonical?.references?.target?.value ?? r.to_key ?? r.to ?? ''),
        str(r.reverse_type), r.confidence ? String(r.confidence) : str(r.canonical?.properties?.basis), json(r.evidence_refs ?? r.canonical?.source), JSON.stringify(r)]),
    },
    snap_links: {
      columns: ['id', 'ord', 'from_key', 'to_key', 'detail'],
      rows: f.links.map((l: any, i) => [String(l.link_id ?? l.id), i, str(l.set?.[0]?.object_key), str(l.set?.[1]?.object_key), JSON.stringify(l)]),
    },
    snap_observations: {
      columns: ['id', 'ord', 'kind', 'detail'],
      rows: f.observations.map((o: any, i) => [String(o.id), i, str(o.kind), JSON.stringify(o)]),
    },
    snap_observation_keys: {
      columns: ['id', 'ord', 'object_key', 'observation_id'],
      rows: observationKeyRows(f.observations),
    },
    snap_evidence_links: {
      columns: ['id', 'ord', 'from_key', 'to_key', 'detail'],
      rows: f.evidence_links.map((l: any, i) => [String(l.id), i, endpointKey(l.from), endpointKey(l.to), JSON.stringify(l)]),
    },
    snap_findings: {
      // 위협 판정 V2 위협만 싣는다(rule_id threat-v2). 옛 판정 행은 싣지 않는다
      columns: ['id', 'ord', 'rule_id', 'category', 'status', 'target_keys', 'path_json', 'detail', 'primary_type', 'types', 'occurrence', 'certainty'],
      rows: c.threatsV2.map((t, i) => [t.id, i, 'threat-v2', t.primaryType, 'open', JSON.stringify([t.target, t.point]),
        null, JSON.stringify(t), t.primaryType, JSON.stringify(t.types), t.occurrence, t.certainty]),
    },
    snap_expected_findings: {
      // 옛 정답지 표. 표와 마이그레이션은 두고 행은 싣지 않는다
      columns: ['id', 'ord', 'rule_id', 'detail'],
      rows: [],
    },
    snap_effective_access: {
      columns: ['id', 'ord', 'subject_key', 'target_key', 'level', 'paths_json', 'detail'],
      rows: effectiveAccessRows(c),
    },
    snap_blast_radius: {
      columns: ['id', 'ord', 'provider', 'token_level', 'account_level', 'detail'],
      rows: c.blast.map((b, i) => [b.key, i, b.provider, str(b.token.highest?.level), str(b.account.highest?.level), JSON.stringify(b)]),
    },
    snap_aggregates: {
      columns: ['id', 'ord', 'kind', 'detail'],
      rows: c.aggregates.map((a, i) => [a.id, i, a.kind, JSON.stringify(a.detail)]),
    },
    snap_documents: {
      columns: ['id', 'ord', 'detail'],
      rows: (() => {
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
        // 대상마다 접근 표(계산 문서, 데이터셋 파일이 아니라 _files 에 없다). 대시보드는 derived.access_table 로 받는다.
        // 표 전체를 문자열 하나로 만들면 큰 테넌트에서 V8 문자열 한도를 넘는다. 여기에는 머리 행만 싣고, 대상 행은 accessTableRows 가 따로 낸다
        if (c.accessTable) {
          const { targets, ...meta } = c.accessTable
          items.push({ id: ACCESS_TABLE_HEAD, ord: DOCUMENT_FILES.length + 2, detail: JSON.stringify({ ...meta, $targets: Object.keys(targets).length }) })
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
      })(),
    },
  }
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
  const statements: Statement[] = SNAPSHOT_TABLES.map(t => ({ sql: `DELETE FROM ${t} WHERE snapshot_id = ?`, params: [id] }))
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

/**
 * 스냅샷을 적재하고 검증한다. 포인터는 바꾸지 않는다.
 * 같은 데이터셋의 ready 스냅샷이 이미 있으면 다시 넣지 않는다. loading, failed 로 남은 것은 지우고 다시 넣는다.
 */
export async function loadSnapshot(exec: SqlExecutor, c: ComputedSnapshot, opts: LoadOptions = {}): Promise<{ id: string; reused: boolean; statements: number }> {
  const now = opts.now ?? (() => new Date().toISOString())
  const log = opts.log ?? (() => {})
  const id = snapshotIdOf(c.files.manifest?.created_at, c.datasetSha256, c.engineSha256, c.inputsSha256)
  const rows = snapshotRows(c)
  const counts = countsOf(rows)
  // 문장은 loading 행을 넣기 전에 만든다. 행 한도로 던지면 loading 행이 남지 않는다
  const statements: Statement[] = []
  if (!exec.insertRows) {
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

  await exec.query(
    `INSERT INTO graph_snapshots (id, dataset_sha256, dataset_created_at, dataset_name, status, counts, engine_version, knowledge_version, note, created_at)
     VALUES (?, ?, ?, ?, 'loading', ?, ?, ?, ?, ?)`,
    [id, c.datasetSha256, c.files.manifest?.created_at ?? null, opts.datasetName ?? null, JSON.stringify(counts), opts.engineVersion ?? null, opts.knowledgeVersion ?? null, opts.note ?? null, now()],
  )

  try {
    if (exec.insertRows) {
      for (const table of SNAPSHOT_TABLES) {
        const { columns, rows: values } = rows[table]
        if (values.length) await exec.insertRows(table, ['snapshot_id', ...columns], values.map(v => [id, ...v]))
      }
    } else {
      await exec.batch(statements)
    }
    // 접근 표의 대상 행은 묶음마다 만들어 넣는다. 한꺼번에 만들면 큰 테넌트에서 힙이 넘친다
    let group: unknown[][] = []
    let groupBytes = 0
    let accessRows = 0
    const flush = async () => {
      if (!group.length) return
      if (exec.insertRows) await exec.insertRows('snap_documents', ['snapshot_id', 'id', 'ord', 'detail'], group)
      else await exec.batch(insertStatements('snap_documents', ['snapshot_id', 'id', 'ord', 'detail'], group))
      counts.snap_documents += group.length
      group = []
      groupBytes = 0
    }
    for (const row of accessTableRows(c)) {
      group.push([id, ...row])
      accessRows++
      groupBytes += row[2].length
      if (groupBytes >= ACCESS_TABLE_GROUP_CHARS) await flush()
    }
    await flush()
    if (c.accessTable) await exec.query('UPDATE graph_snapshots SET counts = ? WHERE id = ?', [JSON.stringify(counts), id])
    log(`적재: ${exec.insertRows ? 'insertRows' : `${statements.length}문장`} (${Object.entries(counts).filter(([, n]) => n).map(([t, n]) => `${t.replace('snap_', '')} ${n}`).join(', ')})`)
    await exec.query(`UPDATE graph_snapshots SET status = 'verifying' WHERE id = ?`, [id])
    const problems = await verifySnapshotRows(exec, id, rows, accessTargetsOf(c), accessRows)
    if (problems.length) throw new Error(`스냅샷 검증 실패: ${problems.slice(0, 5).join('; ')}`)
    await exec.query(`UPDATE graph_snapshots SET status = 'ready', loaded_at = ? WHERE id = ?`, [now(), id])
  } catch (err) {
    await exec.query(`UPDATE graph_snapshots SET status = 'failed', note = ? WHERE id = ?`, [String((err as Error).message).slice(0, 500), id]).catch(() => {})
    throw err
  }
  return { id, reused: false, statements: statements.length }
}

/** 접근 표의 대상 수 (없으면 0) */
export const accessTargetsOf = (c: ComputedSnapshot) => (c.accessTable ? Object.keys(c.accessTable.targets).length : 0)

/**
 * 표마다 건수와 id 집합이 계산한 행과 같은지 본다. 문제 목록을 돌려준다.
 * 접근 표의 대상 행은 rows 에 없다(accessTableRows 가 따로 낸다). 대상 행이 0 번부터 빠짐없이 accessTargets 개인지 보고,
 * accessRows(조각 행까지 넣은 행 수)를 주면 그 수도 맞춰 본다. 묶음 일부만 들어간 스냅샷이 ready 가 되지 않게 한다
 */
export async function verifySnapshotRows(exec: SqlExecutor, id: string, rows: Record<SnapshotTable, TableRows>, accessTargets = 0, accessRows?: number): Promise<string[]> {
  const problems: string[] = []
  const targetRow = /^access_table@\d{8}(#\d+)?$/
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'snap_object_sources') {
      const [{ n }] = await exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ?', [id])
      const expectedCount = rows.snap_object_sources.rows.length
      if (n !== expectedCount) problems.push(`snap_object_sources 건수 ${n} (기대 ${expectedCount})`)
      continue
    }
    const expected = rows[table].rows.map(r => String(r[0]))
    let actual = (await exec.query<{ id: string }>(`SELECT id FROM ${table} WHERE snapshot_id = ? ORDER BY ord`, [id])).map(r => r.id)
    if (table === 'snap_documents') {
      const all = actual.filter(a => targetRow.test(a))
      const stored = all.filter(a => !a.includes('#'))
      if (stored.length !== accessTargets) problems.push(`접근 표 대상 행 ${stored.length} (기대 ${accessTargets})`)
      else {
        const gap = stored.findIndex((a, i) => a !== accessTableRowId(i))
        if (gap >= 0) problems.push(`접근 표 ${gap}번째 대상 행 id ${stored[gap]} (기대 ${accessTableRowId(gap)})`)
      }
      if (accessRows !== undefined && all.length !== accessRows) problems.push(`접근 표 행 ${all.length} (조각 포함 기대 ${accessRows})`)
      actual = actual.filter(a => !targetRow.test(a))
    }
    if (actual.length !== expected.length) {
      problems.push(`${table} 건수 ${actual.length} (기대 ${expected.length})`)
      continue
    }
    const mismatch = expected.findIndex((key, i) => key !== actual[i])
    if (mismatch >= 0) problems.push(`${table} ${mismatch}번째 id ${actual[mismatch]} (기대 ${expected[mismatch]})`)
  }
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
  const changed = await exec.query<HeadRow>(
    `INSERT INTO graph_head (name, snapshot_id, previous_snapshot_id, updated_at, reason)
     SELECT 'current', ?, ?, ?, ? WHERE (SELECT snapshot_id FROM graph_head WHERE name = 'current') IS ?
     ON CONFLICT(name) DO UPDATE SET previous_snapshot_id = graph_head.snapshot_id, snapshot_id = excluded.snapshot_id, updated_at = excluded.updated_at, reason = excluded.reason
     WHERE graph_head.snapshot_id IS ? RETURNING snapshot_id, previous_snapshot_id, updated_at, reason`,
    [id, expected, now, reason, expected, expected],
  )
  if (!changed.length) throw new Error('current 가 다른 게시로 바뀌었다. 처음부터 다시 검증한다')
  return changed[0]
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
const ATTACH_BY_KEY_MAX = 900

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
 * D1 스냅샷만으로 대시보드 번들(aegi-measured-bundle/v1, D1 읽기 경로)을 다시 만든다.
 * 파일에서 만든 번들과 같아야 한다 (D1 이 화면에 필요한 자료를 다 가졌다는 증거).
 */
export async function bundleFromSnapshot(exec: SqlExecutor, id: string, publishedAt = new Date().toISOString()): Promise<Record<string, unknown>> {
  const read = async (table: SnapshotTable) =>
    (await exec.query<{ detail: string }>(`SELECT detail FROM ${table} WHERE snapshot_id = ? ORDER BY ord`, [id])).map(r => JSON.parse(r.detail))
  // 접근 표의 대상 행은 번들 파일이 아니다. 큰 테넌트에서는 수백 MB 라 읽지 않는다
  const rawRows = await exec.query<{ id: string; detail: string }>("SELECT id, detail FROM snap_documents WHERE snapshot_id = ? AND id NOT LIKE 'access_table@%' ORDER BY ord", [id])
  const rawMap = new Map(rawRows.map(r => [r.id, r.detail]))

  const unpackDoc = (name: string): string | undefined => {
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

  const filesText = unpackDoc('_files')
  const present = new Set<string>(filesText ? JSON.parse(filesText) : [])
  const tables: Record<string, SnapshotTable> = {
    objects: 'snap_objects', relations: 'snap_relations', links: 'snap_links', observations: 'snap_observations',
    evidence_links: 'snap_evidence_links',
  }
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
          const eaRows = (await exec.query<{ detail: string }>('SELECT detail FROM snap_effective_access WHERE snapshot_id = ? ORDER BY ord', [id])).map(r => JSON.parse(r.detail))
          val = { ...val, rows: eaRows }
        }
      }
      bundle[name] = val
    }
  }
  return bundle
}
