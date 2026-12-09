/** Single-workspace D1 queue worker. No SaaS collection is performed here. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { openConnection } from '../loader/connect.ts'
import { ROOT, TARGETS, type TargetEnv } from '../loader/target.ts'
import type { SqlExecutor } from '../loader/sql.ts'
import { attachObjectSources, hasObjectSourcesTable } from '../loader/snapshot.ts'

type Job = {id:string; workspace:string; check_id:string; snapshot_id:string; policy:string}
const workspacePattern = /^[a-zA-Z0-9_-]{1,80}$/
export async function processOne(db: SqlExecutor, workspace: string, evaluate: Evaluate, now = new Date()): Promise<boolean> {
  if (!workspacePattern.test(workspace)) throw new Error('workspace_not_configured')
  const stamp = now.toISOString(), leaseUntil = new Date(now.getTime() + 5 * 60_000).toISOString(), token = randomUUID()
  const [job] = await db.query<Job>(`UPDATE compliance_runs SET status='running', updated_at=?, lease_token=?, lease_until=? WHERE id=(SELECT id FROM compliance_runs WHERE workspace=? AND (status='pending' OR (status='running' AND lease_until < ?)) ORDER BY created_at LIMIT 1) RETURNING id, workspace, check_id, snapshot_id, policy`, [stamp, token, leaseUntil, workspace, stamp])
  if (!job) return false
  try {
    const [snapshot] = await db.query<{id:string}>('SELECT id FROM graph_snapshots WHERE id = ?', [job.snapshot_id])
    if (!snapshot) throw new Error('snapshot_not_found')
    const output = await evaluate(job.check_id, { jsonLines: snapshotObjectLines(db, job.snapshot_id) }, JSON.parse(job.policy))
    const completed = new Date().toISOString()
    await db.query("UPDATE compliance_runs SET status='completed', result=?, error=NULL, updated_at=?, lease_token=NULL, lease_until=NULL WHERE id=? AND workspace=? AND lease_token=? RETURNING id", [JSON.stringify(output), completed, job.id, workspace, token])
  } catch {
    // Do not store exception messages which could contain collected data or credentials.
    await db.query("UPDATE compliance_runs SET status='failed', error='evaluation_failed', updated_at=?, lease_token=NULL, lease_until=NULL WHERE id=? AND workspace=? AND lease_token=? RETURNING id", [new Date().toISOString(), job.id, workspace, token])
  }
  return true
}
/**
 * 검사에 넘길 객체. 배열이거나, 객체 JSON 문자열을 하나씩 내는 것(스냅샷 detail 을 파싱하지 않고 그대로 넘길 때).
 * 큰 테넌트(토스 Okta 객체 16만, 526MB)에서 서버가 객체 전부를 들고 있지 않게 한다.
 */
export type CheckObjects = unknown[] | { jsonLines: AsyncIterable<string> | Iterable<string> }
export type Evaluate = (check: string, objects: CheckObjects, policy: unknown) => Promise<unknown>

const PAGE = 1000
/** 스냅샷 객체를 ord 커서로 1000개씩 읽어 detail 문자열을 그대로 낸다(OFFSET 은 뒤로 갈수록 느려진다) */
export async function* snapshotObjectLines(db: SqlExecutor, snapshotId: string): AsyncIterable<string> {
  const query = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => db.query<T>(sql, params)
  let hasSources: boolean | null = null
  let after = -1
  for (;;) {
    const rows = await db.query<{ ord: number; detail: string }>('SELECT ord, detail FROM snap_objects WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?', [snapshotId, after, PAGE])
    const needsHydrate = rows.some(r => r.detail.includes('"observation_summary"'))
    if (needsHydrate && hasSources === null) hasSources = await hasObjectSourcesTable(query, snapshotId)
    if (needsHydrate && hasSources) {
      const hydrated = await attachObjectSources(query, snapshotId, rows.map(r => JSON.parse(r.detail)), true)
      for (const obj of hydrated) yield JSON.stringify(obj)
    } else {
      for (const row of rows) yield row.detail
    }
    if (rows.length < PAGE) return
    after = rows[rows.length - 1].ord
  }
}

/** 검사 하나를 기다리는 최대 시간. 서버를 막지 않으므로 Python 이 수백 MB 를 읽을 여유를 두되, processOne 의 작업 임대(5분) 안에서 끝낸다 */
export const CHECK_TIMEOUT_MS = 4 * 60_000
const STDIN_CHUNK_CHARS = 1 << 20

/**
 * checks.py 를 비동기로 돌린다. 입력({check, policy, objects})을 한 문자열로 만들지 않고 객체마다 이어 써서 stdin 으로 흘린다.
 * 객체 JSON 이 수백 MB 인 테넌트에서 V8 문자열 한도(약 512MB, RangeError: Invalid string length)와
 * spawnSync 의 결과 크기 한도, 서버 이벤트 루프 멈춤을 피한다. 실패 내용은 수집 데이터가 섞일 수 있어 밖으로 내지 않는다.
 */
export async function runPythonCheck(python: string, script: string, check: string, objects: CheckObjects, policy: unknown, opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<unknown> {
  const child = spawn(python, [script], { env: { ...(opts.env ?? process.env), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const out: Buffer[] = []
  child.stdout.on('data', (c: Buffer) => out.push(c))
  child.stderr.resume()
  child.stdin.on('error', () => {})
  const exited = new Promise<number | null>(resolve => {
    child.on('error', () => resolve(null))
    child.on('close', code => resolve(code))
  })
  const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? CHECK_TIMEOUT_MS)
  let alive = true
  void exited.then(() => { alive = false })
  try {
    // 객체마다 줄을 바꾼다(JSON 으로는 공백). checks.py 가 한 줄씩 읽으며 검사에 필요한 객체만 남길 수 있다
    let buf = `{"check":${JSON.stringify(check)},"policy":${JSON.stringify(policy ?? null)},"objects":[\n`
    const flush = async () => {
      if (!alive) return
      const ok = child.stdin.write(buf)
      buf = ''
      if (!ok) await Promise.race([once(child.stdin, 'drain'), exited])
    }
    let i = 0
    const items = Array.isArray(objects) ? (function* () { for (const o of objects) yield JSON.stringify(o ?? null) })() : objects.jsonLines
    for await (const line of items) {
      if (!alive) break
      buf += (i++ ? ',' : '') + line + '\n'
      if (buf.length >= STDIN_CHUNK_CHARS) await flush()
    }
    buf += ']}'
    await flush()
    if (alive) child.stdin.end()
    const code = await exited
    if (code !== 0) throw new Error('evaluation_failed')
    const parsed = JSON.parse(Buffer.concat(out).toString('utf8')) as { check_version: string; result: unknown }
    return { ...(parsed.result as object), check_version: parsed.check_version }
  } catch {
    throw new Error('evaluation_failed')
  } finally {
    clearTimeout(timer)
    if (alive) child.kill()
  }
}
export async function pythonEvaluate(check:string, objects:CheckObjects, policy:unknown): Promise<unknown> {
  return runPythonCheck(process.env.AEGI_PYTHON || 'python', process.env.AEGI_COMPLIANCE_CHECKS_PATH || path.join(ROOT, 'scripts/compliance/checks.py'), check, objects, policy)
}
async function main() {
  const env = process.argv[2] as TargetEnv, workspace = process.env.AEGI_COMPLIANCE_WORKSPACE || ''
  if (!(env in TARGETS) || !workspacePattern.test(workspace)) throw new Error('usage: worker.ts preview|production; set AEGI_COMPLIANCE_WORKSPACE')
  const db = await openConnection(TARGETS[env])
  const continuous = process.argv.includes('--watch')
  do {
    try {
      const processed = await processOne(db, workspace, pythonEvaluate)
      if (!continuous) console.log(processed ? '검사 요청 처리 완료' : '처리할 검사 요청 없음')
      if (continuous && !processed) await new Promise(resolve => setTimeout(resolve, 5000))
    } catch (error) {
      if (!continuous) throw error
      console.error('검사 대기열에 연결하지 못했습니다. 다시 시도합니다.')
      await new Promise(resolve => setTimeout(resolve, 10000))
    }
  } while (continuous)
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(() => { console.error('검사 작업을 처리하지 못했습니다.'); process.exitCode = 1 })
