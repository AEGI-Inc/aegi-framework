/**
 * 위협 위험도 API. 실측 데이터셋의 위험도를 팀이 함께 쓰는 D1 에 둔다 (src/model/threatRisk.ts).
 * server/measured.ts 가 `/api/measured/threat-risk` 를 이리로 넘긴다. 실측 번들과 같은 팀 비밀번호 세션이 있어야 한다.
 *
 *   GET  /api/measured/threat-risk?dataset=measured|measured-v2   → { items, serverTime }
 *   POST /api/measured/threat-risk   { dataset, change: ThreatRiskChange }   → { item }
 *
 * 처리 상태 API(server/handling.ts)와 같은 규칙이다. 합성 데이터셋은 받지 않고(400), 시각은 서버가 찍고,
 * 요청이 본 updatedAt 이 지금 값과 다르면 409 로 거절하고, 행과 이력은 D1 batch 로 함께 반영한다.
 */
import { applyRiskChange, riskChangeProblem, type RiskLevel, type ThreatRisk, type ThreatRiskChange } from '../src/model/threatRisk'
import { SERVER_DATASETS, type D1Like } from './exceptions'

type ServerDataset = (typeof SERVER_DATASETS)[number]
type Json = (status: number, body: Record<string, unknown>) => Response

interface Row {
  dataset: ServerDataset
  fingerprint: string
  finding_id: string
  title: string
  level: RiskLevel
  reason: string | null
  updated_at: string
  updated_by: string | null
}

interface EventRow {
  fingerprint: string
  at: string
  level: RiskLevel
  reason: string | null
  actor: string | null
}

function toRisk(row: Row, events: EventRow[]): ThreatRisk {
  const item: ThreatRisk = {
    dataset: row.dataset,
    fingerprint: row.fingerprint,
    findingId: row.finding_id,
    title: row.title,
    level: row.level,
    updatedAt: row.updated_at,
    history: events.map(e => ({ at: e.at, level: e.level, ...(e.reason ? { reason: e.reason } : {}), ...(e.actor ? { actor: e.actor } : {}) })),
  }
  if (row.reason) item.reason = row.reason
  if (row.updated_by) item.updatedBy = row.updated_by
  return item
}

const EVENT_COLUMNS = 'fingerprint, at, level, reason, actor'

async function readAll(db: D1Like, dataset: ServerDataset): Promise<ThreatRisk[]> {
  const [{ results: rows }, { results: events }] = await Promise.all([
    db.prepare('SELECT * FROM threat_risk WHERE dataset = ? ORDER BY updated_at, fingerprint').bind(dataset).all<Row>(),
    db.prepare(`SELECT ${EVENT_COLUMNS} FROM threat_risk_events WHERE dataset = ? ORDER BY seq`).bind(dataset).all<EventRow>(),
  ])
  const byFingerprint = new Map<string, EventRow[]>()
  for (const e of events) {
    const list = byFingerprint.get(e.fingerprint) ?? []
    list.push(e)
    byFingerprint.set(e.fingerprint, list)
  }
  return rows.map(row => toRisk(row, byFingerprint.get(row.fingerprint) ?? []))
}

async function readOne(db: D1Like, dataset: ServerDataset, fingerprint: string): Promise<ThreatRisk | null> {
  const row = await db.prepare('SELECT * FROM threat_risk WHERE dataset = ? AND fingerprint = ?').bind(dataset, fingerprint).first<Row>()
  if (!row) return null
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM threat_risk_events WHERE dataset = ? AND fingerprint = ? ORDER BY seq`)
    .bind(dataset, fingerprint)
    .all<EventRow>()
  return toRisk(row, results)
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

/** `route` 는 `/api/measured/` 뒤의 경로 (`threat-risk`) */
export async function handleThreatRisk(request: Request, route: string, db: D1Like, json: Json, nowMs: number): Promise<Response> {
  if (route !== 'threat-risk') return json(404, { error: 'not_found' })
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
  const problem = riskChangeProblem(body.change)
  if (problem) return json(400, { error: 'rejected', message: problem })
  const change = body.change as ThreatRiskChange

  const previous = await readOne(db, dataset, change.fingerprint)
  // 화면이 본 기록과 지금 기록이 다르면 그사이 다른 사람이 바꾼 것이다
  if ((previous?.updatedAt ?? undefined) !== (change.expectedUpdatedAt ?? undefined)) {
    return json(409, { error: 'conflict', item: previous })
  }
  const next = applyRiskChange(previous ?? undefined, change, dataset, stamp)
  const upsert = previous
    ? db
        .prepare(
          `UPDATE threat_risk SET finding_id = ?, title = ?, level = ?, reason = ?, updated_at = ?, updated_by = ?
           WHERE dataset = ? AND fingerprint = ? AND updated_at = ?`
        )
        .bind(next.findingId, next.title, next.level, next.reason ?? null, stamp, next.updatedBy ?? null, dataset, next.fingerprint, previous.updatedAt)
    : db
        .prepare(
          `INSERT INTO threat_risk (dataset, fingerprint, finding_id, title, level, reason, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(dataset, next.fingerprint, next.findingId, next.title, next.level, next.reason ?? null, stamp, next.updatedBy ?? null)
  // 이력은 바로 앞 문장이 행을 바꿨을 때만 남긴다 (그사이 바뀌었으면 둘 다 빠진다)
  const event = db
    .prepare('INSERT INTO threat_risk_events (dataset, fingerprint, at, level, reason, actor) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0')
    .bind(dataset, next.fingerprint, stamp, next.level, next.reason ?? null, next.updatedBy ?? null)
  const [result] = await db.batch([upsert, event])
  if ((result?.meta?.changes ?? 0) === 0) return json(409, { error: 'conflict', item: await readOne(db, dataset, change.fingerprint) })
  return json(200, { item: await readOne(db, dataset, change.fingerprint) })
}
