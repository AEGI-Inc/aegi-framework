/**
 * 객체 개인정보 표시 API. 실측 데이터셋의 객체별 개인정보, 민감정보, 고유식별정보 표시를 팀이 함께 쓰는 D1 에 둔다 (src/model/objectSensitivity.ts).
 * server/measured.ts 가 `/api/measured/object-sensitivity` 를 이리로 넘긴다. 실측 번들과 같은 팀 비밀번호 세션이 있어야 한다.
 *
 *   GET  /api/measured/object-sensitivity?dataset=measured|measured-v2   → { items, serverTime }
 *   POST /api/measured/object-sensitivity   { dataset, change: ObjectSensitivityChange }   → { item }
 *
 * 처리 상태 API(server/handling.ts)와 같은 규칙이다. 키만 위협 지문 대신 객체 키다.
 */
import { applySensitivityChange, sensitivityChangeProblem, type ObjectSensitivity, type ObjectSensitivityChange } from '../src/model/objectSensitivity'
import { SERVER_DATASETS, type D1Like } from './exceptions'

type ServerDataset = (typeof SERVER_DATASETS)[number]
type Json = (status: number, body: Record<string, unknown>) => Response

interface Row {
  dataset: ServerDataset
  object_key: string
  name: string
  provider: string | null
  personal: number
  sensitive: number
  unique_id: number
  updated_at: string
  updated_by: string | null
}

interface EventRow {
  object_key: string
  at: string
  personal: number
  sensitive: number
  unique_id: number
  actor: string | null
}

const flagsOf = (row: { personal: number; sensitive: number; unique_id: number }) => ({
  personal: row.personal === 1,
  sensitive: row.sensitive === 1,
  uniqueId: row.unique_id === 1,
})

function toSensitivity(row: Row, events: EventRow[]): ObjectSensitivity {
  const item: ObjectSensitivity = {
    dataset: row.dataset,
    objectKey: row.object_key,
    name: row.name,
    ...flagsOf(row),
    updatedAt: row.updated_at,
    history: events.map(e => ({ at: e.at, ...flagsOf(e), ...(e.actor ? { actor: e.actor } : {}) })),
  }
  if (row.provider) item.provider = row.provider
  if (row.updated_by) item.updatedBy = row.updated_by
  return item
}

const EVENT_COLUMNS = 'object_key, at, personal, sensitive, unique_id, actor'

async function readAll(db: D1Like, dataset: ServerDataset): Promise<ObjectSensitivity[]> {
  const [{ results: rows }, { results: events }] = await Promise.all([
    db.prepare('SELECT * FROM object_sensitivity WHERE dataset = ? ORDER BY updated_at, object_key').bind(dataset).all<Row>(),
    db.prepare(`SELECT ${EVENT_COLUMNS} FROM object_sensitivity_events WHERE dataset = ? ORDER BY seq`).bind(dataset).all<EventRow>(),
  ])
  const byKey = new Map<string, EventRow[]>()
  for (const e of events) {
    const list = byKey.get(e.object_key) ?? []
    list.push(e)
    byKey.set(e.object_key, list)
  }
  return rows.map(row => toSensitivity(row, byKey.get(row.object_key) ?? []))
}

async function readOne(db: D1Like, dataset: ServerDataset, objectKey: string): Promise<ObjectSensitivity | null> {
  const row = await db.prepare('SELECT * FROM object_sensitivity WHERE dataset = ? AND object_key = ?').bind(dataset, objectKey).first<Row>()
  if (!row) return null
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM object_sensitivity_events WHERE dataset = ? AND object_key = ? ORDER BY seq`)
    .bind(dataset, objectKey)
    .all<EventRow>()
  return toSensitivity(row, results)
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('Content-Length') ?? 0)
  if (length > 100_000) return null
  try {
    const body = (await request.json()) as unknown
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const datasetOf = (value: unknown): ServerDataset | null =>
  SERVER_DATASETS.includes(value as ServerDataset) ? (value as ServerDataset) : null

const bit = (value: boolean) => (value ? 1 : 0)

/** `route` 는 `/api/measured/` 뒤의 경로 (`object-sensitivity`) */
export async function handleObjectSensitivity(request: Request, route: string, db: D1Like, json: Json, nowMs: number): Promise<Response> {
  if (route !== 'object-sensitivity') return json(404, { error: 'not_found' })
  const stamp = new Date(nowMs).toISOString()
  if (request.method === 'GET') {
    const dataset = datasetOf(new URL(request.url).searchParams.get('dataset'))
    if (!dataset) return json(400, { error: 'bad_dataset' })
    return json(200, { items: await readAll(db, dataset), serverTime: stamp })
  }
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  const body = await readBody(request)
  const dataset = datasetOf(body?.dataset)
  if (!body || !dataset) return json(400, { error: 'bad_request' })
  const problem = sensitivityChangeProblem(body.change)
  if (problem) return json(400, { error: 'rejected', message: problem })
  const change = body.change as ObjectSensitivityChange

  const previous = await readOne(db, dataset, change.objectKey)
  if ((previous?.updatedAt ?? undefined) !== (change.expectedUpdatedAt ?? undefined)) {
    return json(409, { error: 'conflict', item: previous })
  }
  const next = applySensitivityChange(previous ?? undefined, change, dataset, stamp)
  const upsert = previous
    ? db
        .prepare(
          `UPDATE object_sensitivity SET name = ?, provider = ?, personal = ?, sensitive = ?, unique_id = ?, updated_at = ?, updated_by = ?
           WHERE dataset = ? AND object_key = ? AND updated_at = ?`
        )
        .bind(next.name, next.provider ?? null, bit(next.personal), bit(next.sensitive), bit(next.uniqueId), stamp, next.updatedBy ?? null, dataset, next.objectKey, previous.updatedAt)
    : db
        .prepare(
          `INSERT INTO object_sensitivity (dataset, object_key, name, provider, personal, sensitive, unique_id, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(dataset, next.objectKey, next.name, next.provider ?? null, bit(next.personal), bit(next.sensitive), bit(next.uniqueId), stamp, next.updatedBy ?? null)
  const event = db
    .prepare('INSERT INTO object_sensitivity_events (dataset, object_key, at, personal, sensitive, unique_id, actor) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0')
    .bind(dataset, next.objectKey, stamp, bit(next.personal), bit(next.sensitive), bit(next.uniqueId), next.updatedBy ?? null)
  const [result] = await db.batch([upsert, event])
  if ((result?.meta?.changes ?? 0) === 0) return json(409, { error: 'conflict', item: await readOne(db, dataset, change.objectKey) })
  return json(200, { item: await readOne(db, dataset, change.objectKey) })
}
