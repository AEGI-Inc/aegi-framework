/**
 * 수집 자격증명 준비 상태. 엔진 credentialStatus.ts 와 같은 판단(collect --list)을 데모 경로(.env 하나, data/collected)로 한다.
 * 값은 내보내지 않는다. 채워졌는지와 마지막 실행 결과만.
 * 대시보드 수집 자격증명 화면(/__aegi/collector-status)과 `aegi doctor` 가 쓴다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { CREDENTIAL_KEYS, credentialKeyNames, Credentials, type CredentialId } from '../engine/scripts/collect/config.ts'
import type { CollectorStatus, CallState, KeyState, LiveCheck } from '../engine/scripts/collect/credentialStatus.ts'
import { slackApiBase } from '../engine/scripts/collect/lib/auth.ts'
import { fetchTransport, type Transport } from '../engine/scripts/collect/lib/http.ts'
import { sha256Hex } from '../engine/scripts/collect/lib/sanitize.ts'
import type { RunRecord } from '../engine/scripts/collect/lib/store.ts'
import { selectCalls } from '../engine/scripts/collect/run.ts'
import { collectorConfig } from './collectorConfig.ts'
import { COLLECTED_DIR, ENV_FILE } from './paths.ts'

function keyState(env: Record<string, string>, creds: Credentials, name: string): KeyState {
  if (env[name]) return { name, set: true, source: 'value' }
  if (env[`${name}_FILE`]) return creds.get(name) ? { name: `${name}_FILE`, set: true, source: 'file' } : { name: `${name}_FILE`, set: false, source: 'file_unreadable' }
  return { name, set: false, source: 'missing' }
}

export function readRuns(dir = path.join(COLLECTED_DIR, 'runs')): RunRecord[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
    try { return [JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as RunRecord] } catch { return [] }
  }).sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''))
}

export function collectorStatus(env: Record<string, string>, now = new Date()): CollectorStatus {
  const creds = new Credentials(env, path.dirname(ENV_FILE))
  const runs = readRuns().filter(r => Boolean(r.finished_at))
  const lastByCall = new Map<string, CallState['last']>()
  for (const run of runs) for (const c of run.calls ?? []) {
    lastByCall.set(c.call_id, { runId: run.run_id, at: c.finished_at ?? c.started_at ?? run.started_at, completeness: c.completeness, reasons: c.reasons ?? [] })
  }
  const callsByCred = new Map<string, CallState[]>()
  let callsProblem: string | null = null
  try {
    for (const call of selectCalls({ config: collectorConfig(env, now), creds, transport: fetchTransport })) {
      let unavailable: string | null = null
      try { unavailable = call.unavailable?.() ?? null } catch (err) { unavailable = err instanceof Error ? err.message : String(err) }
      const list = callsByCred.get(call.credential) ?? []
      list.push({ id: call.id, provider: call.provider, title: call.title, unavailable, last: lastByCall.get(call.id) })
      callsByCred.set(call.credential, list)
    }
  } catch (err) {
    callsProblem = `호출 목록을 만들지 못했습니다 (${err instanceof Error ? err.message : String(err)})`
  }
  const credentials = (Object.keys(CREDENTIAL_KEYS) as CredentialId[])
    // 시험 환경 전용 자격증명(시나리오 봇 Worker, Cloudflare)은 표시하지 않는다
    .filter(id => !['CRED-WK-01', 'CRED-CF-01'].includes(id))
    .map(id => {
      const keys = credentialKeyNames(creds, id).map(name => keyState(env, creds, name))
      const calls = callsByCred.get(id) ?? []
      const used = calls.map(c => c.last).filter(l => l && l.completeness !== 'skipped').map(l => l!.at)
      return { id, keys, ready: keys.every(k => k.set), calls, lastUsedAt: used.sort().at(-1) ?? null }
    })
  const last = runs.at(-1)
  return { generatedAt: now.toISOString(), envFile: fs.existsSync(ENV_FILE), configFile: true, callsProblem, runs: runs.length,
    lastRun: last ? { runId: last.run_id, at: last.finished_at ?? last.started_at } : null, credentials }
}

/** 토큰 탓이 아닌 일시 오류. 거부로 보지 않고 확인 못 함으로 둔다 */
const SLACK_TRANSIENT_ERRORS = new Set(['ratelimited', 'rate_limited', 'service_unavailable', 'internal_error', 'fatal_error', 'request_timeout'])
/** 연결 상태를 화면이 자주 다시 읽어도 Slack 을 매번 부르지 않게 하는 시간 */
const LIVE_CACHE_MS = 60_000
/** 확인 못 함(unknown: 429, 네트워크 오류, 시간 초과) 캐시 시간 */
const LIVE_UNKNOWN_CACHE_MS = 30_000
/** Slack 토큰 확인 요청 시간 제한 */
const SLACK_CHECK_TIMEOUT_MS = 5_000
const liveCache = new Map<string, { at: number; live: LiveCheck }>()
const liveInFlight = new Map<string, Promise<LiveCheck>>()
/** 수집 토큰이 있는 Slack 자격증명 → 토큰 이름 */
const SLACK_LIVE_TOKENS: Array<{ id: string; key: string }> = [
  { id: 'CRED-SL-01', key: 'SLACK_COLLECTOR_USER_TOKEN' },
  { id: 'CRED-SL-02', key: 'SLACK_COLLECTOR_BOT_TOKEN' },
]

const slackEnvFor = (env: Record<string, string | undefined>): Record<string, string | undefined> =>
  process.env.AEGI_SLACK_API_BASE !== undefined
    ? { ...env, AEGI_SLACK_API_BASE: process.env.AEGI_SLACK_API_BASE }
    : env

/** Slack auth.test 로 토큰을 확인한다(AEGI_SLACK_API_BASE 를 따른다). 토큰 값은 결과에 남기지 않는다 */
export async function checkSlackToken(
  token: string,
  env: Record<string, string | undefined>,
  transport: Transport = fetchTransport,
  timeoutMs = SLACK_CHECK_TIMEOUT_MS,
): Promise<LiveCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const res = await Promise.race([
      transport({ method: 'GET', url: `${slackApiBase(slackEnvFor(env))}/auth.test`, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`요청 시간 초과 (${timeoutMs}ms)`)), timeoutMs)
      }),
    ])
    let body: { ok?: boolean; error?: string } = {}
    if (res.body && typeof res.body === 'object') body = res.body as typeof body
    else if (typeof res.body === 'string') { try { body = JSON.parse(res.body) } catch { /* 본문 아님 */ } }
    if (res.status === 200 && body.ok === true) return { state: 'ok' }
    if (body.ok === false && typeof body.error === 'string' && body.error) {
      return SLACK_TRANSIENT_ERRORS.has(body.error) ? { state: 'unknown', reason: `Slack 응답 ${body.error}` } : { state: 'rejected', code: body.error }
    }
    if (res.status === 401 || res.status === 403) return { state: 'rejected', code: `http_${res.status}` }
    return { state: 'unknown', reason: `Slack 응답 HTTP ${res.status}` }
  } catch (err) {
    const text = (err instanceof Error ? err.message : String(err)).split(token).join('[REDACTED]').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    if (text.includes('시간 초과') || /timeout|aborted/i.test(text)) {
      return { state: 'unknown', reason: `요청 시간 초과 (${text.slice(0, 120)})` }
    }
    return { state: 'unknown', reason: `네트워크 오류 (${text.slice(0, 120)})` }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * collectorStatus 에 Slack 토큰의 실제 확인을 더한다. 값만 있고 토큰이 거부되면(invalid_auth 등) ready 를 false 로 둔다.
 * 네트워크 오류는 live.state 'unknown' 으로 남기고 ready 는 그대로 둔다.
 */
export async function collectorStatusLive(
  env: Record<string, string>,
  opts: { now?: Date; transport?: Transport; ttlMs?: number; timeoutMs?: number } = {},
): Promise<CollectorStatus> {
  const status = collectorStatus(env, opts.now)
  const creds = new Credentials(env, path.dirname(ENV_FILE))
  const ttl = opts.ttlMs ?? LIVE_CACHE_MS
  const unknownTtl = opts.ttlMs !== undefined ? Math.min(opts.ttlMs, LIVE_UNKNOWN_CACHE_MS) : LIVE_UNKNOWN_CACHE_MS
  const nowMs = opts.now ? opts.now.getTime() : Date.now()
  const slackEnv = slackEnvFor(env)
  let base = ''
  try { base = slackApiBase(slackEnv) } catch { /* 주소 오류는 확인 결과(unknown)로 나온다 */ }
  await Promise.all(SLACK_LIVE_TOKENS.map(async ({ id, key }) => {
    const row = status.credentials.find(c => c.id === id)
    const token = creds.get(key)
    if (!row || !row.ready || !token) return
    const cacheKey = sha256Hex(`${base}\n${token}`)
    const hit = ttl > 0 ? liveCache.get(cacheKey) : undefined
    const hitTtl = hit?.live.state === 'unknown' ? unknownTtl : ttl
    let live: LiveCheck
    if (hit && nowMs - hit.at < hitTtl) live = hit.live
    else {
      let pending = liveInFlight.get(cacheKey)
      if (!pending) {
        pending = checkSlackToken(token, slackEnv, opts.transport, opts.timeoutMs).then(res => {
          if (ttl > 0) liveCache.set(cacheKey, { at: opts.now ? opts.now.getTime() : Date.now(), live: res })
          return res
        }).finally(() => {
          liveInFlight.delete(cacheKey)
        })
        liveInFlight.set(cacheKey, pending)
      }
      live = await pending
    }
    row.live = live
    if (live.state === 'rejected') row.ready = false
  }))
  return status
}
