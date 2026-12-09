/**
 * 수집기 HTTP 계층. 읽기 전용을 코드로 강제한다 (계획서 2절 원칙 1).
 *
 * - 데이터 호출은 GET 만. 예외는 GitHub GraphQL 조회(query) 하나이고 mutation 은 막는다.
 * - 토큰 교환(POST)은 auth/ 모듈이 전송 계층을 직접 부른다. 데이터를 바꾸는 호출이 아니다.
 * - 오류 처리 (7.2절): 429 는 Retry-After·x-rate-limit-reset·x-ratelimit-reset(ISO) 만큼(없으면 30초 상한 지수 백오프로 최대 8회) 기다려 다시, 5xx 는 최대 3회 다시.
 *   401·403·404 의 판단은 호출 실행기(runner.ts)가 한다.
 */
import { fetchTransport, parseNextLink, redact, sleep, type HttpRequest, type HttpResponse, type Transport } from '../../setup/core'
import { SNOWFLAKE_LOG_STATEMENTS } from './snowflakeStatements'

export { fetchTransport, parseNextLink, redact, type HttpRequest, type HttpResponse, type Transport }

export interface Auth {
  /** 자격증명 ID (CRED-GH-01 등). 원본 봉투에 이것만 남긴다 */
  ref: string
  /** 토큰을 실행마다 새로 받는 자격 증명이 주는 고정 지문. 있으면 이어 받기 열쇠에 인증 헤더 대신 이것을 쓴다 */
  replayIdentity?: string
  headers(method: string, url: string, body?: string, reqHeaders?: Record<string, string>): Promise<Record<string, string>>
  /** 응답을 보고 한 번 더 보내야 하면 true (Okta DPoP nonce 갱신) */
  retryAfterResponse?(res: HttpResponse): boolean
}

export class ReadOnlyViolation extends Error {}

/** snowflake-log 는 감사 로그의 고정 SELECT 문, snowflake_sql 은 객체 수집(SNOW-04)의 SHOW · DESC 문 하나, aws 는 명시 목록의 List·Describe·Get POST */
export type ReadOnlyPostKind = 'graphql' | 'snowflake-log' | 'gcp-log' | 'snowflake_sql' | 'aws'

export interface SendOptions {
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
  /** POST 를 허용하는 읽기 호출의 종류 */
  readOnlyPost?: ReadOnlyPostKind
  /** 이 요청의 429 재시도 횟수. 없으면 HttpLayer 의 값 */
  maxRetry429?: number
  /** 현재 요청의 인증 헤더를 만든 뒤에만 저장된 응답을 골라 쓴다. */
  replay?: (req: HttpRequest) => HttpResponse | undefined
  /** 최종 응답을 받았을 때 호출되는 콜백 */
  onResponse?: (req: HttpRequest, res: HttpResponse) => void
}

export interface HttpLayerOptions {
  transport: Transport
  /** 대기 배수 (테스트에서는 0) */
  retryDelayMs: number
  maxRetry429?: number
  /** 지금 시각(ms). x-rate-limit-reset 까지 남은 시간을 잴 때 쓴다 (테스트에서 고정) */
  now?: () => number
  /** 모든 최종 응답에 대해 호출되는 콜백 */
  onResponse?: (req: HttpRequest, res: HttpResponse) => void
  /**
   * 다시 보내기 전에 기다릴 때 부른다 (호출 한도, 서버 오류, 연결 끊김). 로그 없이 오래 멈춘 것처럼 보이지 않게 한다 (#132).
   * 호출 한도는 같은 호스트의 대기를 실제로 늘릴 때만 부른다 (동시 요청 여럿이 같은 한도에 걸려도 한 번)
   */
  onWait?: (wait: HttpWait) => void
}

/** 다시 보내기 전 대기 하나 */
export interface HttpWait {
  host: string
  /** 기다리는 초 (retryDelayMs 배수 적용 전) */
  seconds: number
  /** rate_limit: 429·한도 403·AWS 스로틀, server_error: 5xx, network: 연결 끊김 */
  reason: 'rate_limit' | 'server_error' | 'network'
  status?: number
  /** 이번이 몇 번째 재시도인가 / 최대 몇 번까지 */
  attempt: number
  max: number
}

/** x-rate-limit-reset 을 따라 기다리는 가장 긴 시간(초). Okta 한도 창은 1분이라, 시계가 어긋나도 이보다 오래 멈추지 않는다 */
export const RATE_RESET_WAIT_MAX_SECONDS = 120
/** x-ratelimit-reset(ISO 8601) 을 따라 기다리는 가장 긴 시간(초). Atlassian 한도는 매시 정각에 풀린다 */
export const RATE_RESET_ISO_WAIT_MAX_SECONDS = 3700
/** 헤더가 없는 429 지수 백오프의 상한(초) */
export const RATE_BACKOFF_MAX_SECONDS = 30

/**
 * 429 뒤 다시 보내기 전에 기다릴 초.
 * - Retry-After(초)가 있으면 그만큼. 값이 이상하면 1초.
 * - 없고 x-rate-limit-reset(한도가 풀리는 시각, epoch 초)이 있으면 그 시각 1초 뒤까지 (#436, Okta 는 Retry-After 를 주지 않는다).
 * - 없고 x-ratelimit-reset(ISO 8601 시각)이 있으면 그 시각 1초 뒤까지, 최대 3700초 (Atlassian 시간당 한도).
 * - 모두 없으면 1, 2, 4, 8, 16, 30, 30, 30초로 늘린다(상한 30초).
 */
export function rateLimitWaitSeconds(res: HttpResponse, attempt: number, nowMs: number): number {
  const retryAfter = res.headers['retry-after']
  if (retryAfter !== undefined) {
    const after = Number(retryAfter)
    if (Number.isFinite(after)) {
      return after > 0 ? Math.min(after, RATE_RESET_ISO_WAIT_MAX_SECONDS) : 1
    }
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) {
      const wait = Math.ceil((dateMs - nowMs) / 1000) + 1
      return Math.min(Math.max(wait, 1), RATE_RESET_ISO_WAIT_MAX_SECONDS)
    }
    return 1
  }
  const resetHeader = res.headers['x-rate-limit-reset']
  const reset = resetHeader === undefined ? NaN : Number(resetHeader)
  if (Number.isFinite(reset)) {
    const wait = Math.ceil(reset - nowMs / 1000) + 1
    return Math.min(Math.max(wait, 1), RATE_RESET_WAIT_MAX_SECONDS)
  }
  const isoResetHeader = res.headers['x-ratelimit-reset']
  if (isoResetHeader !== undefined) {
    const epochReset = isoResetHeader.trim() === '' ? NaN : Number(isoResetHeader)
    if (Number.isFinite(epochReset)) {
      const wait = Math.ceil(epochReset - nowMs / 1000) + 1
      return Math.min(Math.max(wait, 1), RATE_RESET_ISO_WAIT_MAX_SECONDS)
    }
    const isoResetMs = Date.parse(isoResetHeader)
    if (Number.isFinite(isoResetMs)) {
      const wait = Math.ceil((isoResetMs - nowMs) / 1000) + 1
      return Math.min(Math.max(wait, 1), RATE_RESET_ISO_WAIT_MAX_SECONDS)
    }
  }
  return Math.min(2 ** (attempt - 1), RATE_BACKOFF_MAX_SECONDS)
}

/**
 * Google API 는 호출 한도 초과를 429 말고 403 으로도 알린다. 권한 오류 403 과는 본문 error.errors[].reason 으로 가른다.
 * userRateLimitExceeded·rateLimitExceeded: 사용자·프로젝트 요청 속도 한도, quotaExceeded: 동시 요청 한도. 하루 한도(dailyLimitExceeded)는 다시 보내도 같아서 뺀다.
 * https://developers.google.com/workspace/admin/directory/v1/limits , https://developers.google.com/workspace/gmail/api/guides/handle-errors
 */
const GOOGLE_RATE_LIMIT_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded', 'quotaExceeded'])
export function isGoogleRateLimitResponse(res: HttpResponse): boolean {
  if (res.status !== 403 || !res.body || typeof res.body !== 'object') return false
  const errors = (res.body as { error?: { errors?: unknown } }).error?.errors
  return Array.isArray(errors) && errors.some(e => GOOGLE_RATE_LIMIT_REASONS.has(String((e as { reason?: unknown })?.reason)))
}
const isGoogleRequest = (req: HttpRequest): boolean => /^https:\/\/[^/]*\.googleapis\.com\//.test(req.url)

export const NETWORK_RETRY_DELAYS_SECONDS = [1, 2, 4, 8, 16, 30] as const

/** 대기 로그를 남기는 가장 짧은 대기(초). 짧은 재시도는 로그를 어지럽히기만 한다 */
export const WAIT_LOG_MIN_SECONDS = 10

/** 수집 진입점(run.ts 등)이 HttpLayer onWait 에 넘기는 기본 로그: 긴 대기만 표준 출력에 한 줄 */
export function logHttpWait(w: HttpWait): void {
  const line = formatHttpWait(w)
  if (line) console.log(line)
}

/** 수집 로그에 쓰는 대기 한 줄. WAIT_LOG_MIN_SECONDS 보다 짧으면 null */
export function formatHttpWait(w: HttpWait, now: Date = new Date()): string | null {
  if (w.seconds < WAIT_LOG_MIN_SECONDS) return null
  const why = w.reason === 'rate_limit' ? `호출 한도${w.status ? ` (HTTP ${w.status})` : ''}` : w.reason === 'server_error' ? `서버 오류 (HTTP ${w.status})` : '연결 끊김'
  const until = new Date(now.getTime() + w.seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const span = w.seconds >= 60 ? `${Math.floor(w.seconds / 60)}분 ${w.seconds % 60}초` : `${w.seconds}초`
  return `[대기] ${w.host} ${why}: ${span} 기다린 뒤 다시 보냅니다 (재시도 ${w.attempt}/${w.max}, ${until} 까지)`
}

const hostOf = (url: string): string => { try { return new URL(url).host } catch { return url } }

export class HttpLayer {
  /**
   * 호스트마다 이 시각(ms)까지 보내지 않는다. 한 요청이 한도 응답(429 등)을 받으면 같은 호스트로 가는 다른 요청도 그때까지 기다린다.
   * 한도는 앱·테넌트 단위라, 동시에 보내는 요청이 각자 따로 기다리면 나머지가 계속 보내 같은 한도에 다시 걸리고 재시도 횟수를 다 쓴다
   */
  private holdUntil = new Map<string, number>()

  constructor(private opts: HttpLayerOptions) {}

  /** 한도 응답을 받은 호스트를 seconds 동안 막는다. 이미 더 늦게까지 막혀 있으면 그대로 둔다 */
  private hold(url: string, seconds: number, wait: Omit<HttpWait, 'host' | 'seconds' | 'reason'>): void {
    const host = hostOf(url)
    const until = Date.now() + seconds * this.opts.retryDelayMs
    if (until > (this.holdUntil.get(host) ?? 0)) {
      this.holdUntil.set(host, until)
      this.opts.onWait?.({ host, seconds, reason: 'rate_limit', ...wait })
    }
  }

  /** 호스트가 막혀 있으면 풀릴 때까지 기다린다 */
  private async ready(url: string): Promise<void> {
    const host = hostOf(url)
    for (;;) {
      const ms = (this.holdUntil.get(host) ?? 0) - Date.now()
      if (ms <= 0) return
      await sleep(ms)
    }
  }

  async send(url: string, auth: Auth | null, options: SendOptions = {}): Promise<HttpResponse> {
    const method = options.method ?? 'GET'
    if (method !== 'GET' && !isAllowedReadOnlyPost(url, options.body, options.readOnlyPost, options.headers)) {
      throw new ReadOnlyViolation(`수집기는 쓰기 요청을 보내지 않는다: ${method} ${url}`)
    }
    let serverRetries = 0
    let networkRetries = 0
    let rateRetries = 0
    let authRetried = false
    for (;;) {
      let req: HttpRequest
      let res: HttpResponse
      await this.ready(url)
      try {
        // 토큰 교환도 auth.headers() 안에서 일어난다. 그 연결 끊김도 같이 다시 시도한다
        const baseHeaders: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) }
        if (options.body !== undefined && !Object.keys(baseHeaders).some(k => k.toLowerCase() === 'content-type')) {
          baseHeaders['Content-Type'] = 'application/json'
        }
        const headers: Record<string, string> = { ...baseHeaders, ...(auth ? await auth.headers(method, url, options.body, baseHeaders) : {}) }
        req = { method, url, headers, body: options.body }
        const replayed = options.replay?.(req)
        if (replayed) return replayed
        res = await this.opts.transport(req)
      } catch (err) {
        // 연결 끊김·시간 초과·본문 수신 중 끊김은 1·2·4·8·16·30초 간격으로 최대 6회 다시 보낸다(읽기 요청만 보내므로 안전하다).
        // 토큰 거절 같은 다른 오류는 다시 보내도 같으므로 그대로 던진다
        if (!isNetworkError(err) || networkRetries >= NETWORK_RETRY_DELAYS_SECONDS.length) throw err
        const waitSec = NETWORK_RETRY_DELAYS_SECONDS[networkRetries++]!
        this.opts.onWait?.({ host: hostOf(url), seconds: waitSec, reason: 'network', attempt: networkRetries, max: NETWORK_RETRY_DELAYS_SECONDS.length })
        await sleep(waitSec * this.opts.retryDelayMs)
        continue
      }
      // Google 의 한도 403 은 429 처럼 기다렸다 다시 보낸다 (헤더가 없어 지수 백오프)
      if (isGoogleRequest(req) && isGoogleRateLimitResponse(res) && rateRetries < (this.opts.maxRetry429 ?? 8)) {
        rateRetries++
        this.hold(url, rateLimitWaitSeconds(res, rateRetries, (this.opts.now ?? Date.now)()), { status: res.status, attempt: rateRetries, max: this.opts.maxRetry429 ?? 8 })
        continue
      }
      const awsThrottle = isAwsRequest(req, options.readOnlyPost) && isAwsThrottleResponse(res)
      const is403RateLimit = res.status === 403 && (res.headers['x-ratelimit-remaining'] === '0' || res.headers['retry-after'] !== undefined)
      if ((res.status === 429 || is403RateLimit || awsThrottle) && rateRetries < (options.maxRetry429 ?? this.opts.maxRetry429 ?? 8)) {
        rateRetries++
        this.hold(url, rateLimitWaitSeconds(res, rateRetries, (this.opts.now ?? Date.now)()), { status: res.status, attempt: rateRetries, max: options.maxRetry429 ?? this.opts.maxRetry429 ?? 8 })
        continue
      }
      if (res.status >= 500 && !awsThrottle && serverRetries < 3) {
        serverRetries++
        this.opts.onWait?.({ host: hostOf(url), seconds: serverRetries, reason: 'server_error', status: res.status, attempt: serverRetries, max: 3 })
        await sleep(serverRetries * this.opts.retryDelayMs)
        continue
      }
      if (!authRetried && auth?.retryAfterResponse?.(res)) {
        authRetried = true
        continue
      }
      options.onResponse?.(req, res)
      this.opts.onResponse?.(req, res)
      return res
    }
  }
}

const AWS_THROTTLE_CODES = /^(Throttling|ThrottlingException|ThrottledException|RequestLimitExceeded|TooManyRequestsException|SlowDown|RequestThrottled|RequestThrottledException|ProvisionedThroughputExceededException|BandwidthLimitExceeded|PriorRequestNotComplete|EC2ThrottledException|TransactionInProgressException)$/

function isAwsRequest(req: HttpRequest, readOnlyPost?: ReadOnlyPostKind): boolean {
  if (readOnlyPost === 'aws') return true
  const authHeader = req.headers.Authorization ?? req.headers.authorization ?? ''
  return authHeader.startsWith('AWS4-HMAC-SHA256 ')
}

function isAwsThrottleResponse(res: HttpResponse): boolean {
  if (res.status !== 400 && res.status !== 503) return false
  let code = ''
  if (res.body && typeof res.body === 'object') {
    const b = res.body as Record<string, unknown>
    code = String(b.__type ?? b.Code ?? b.code ?? '')
  } else if (typeof res.body === 'string') {
    const m = /<Code>([^<]+)<\/Code>/.exec(res.body)
    if (m) {
      code = m[1]
    } else {
      const parsed = parseJsonObject(res.body)
      if (parsed) code = String(parsed.__type ?? parsed.Code ?? parsed.code ?? '')
    }
  }
  const normalized = code.includes('#') ? code.split('#').pop()! : code
  return AWS_THROTTLE_CODES.test(normalized.trim())
}

/** 응답을 받지 못했거나 본문을 읽다 끊긴 연결 오류인가 (undici terminated, other side closed, cause.code 등) */
export function isNetworkError(err: unknown): boolean {
  const e = err as { message?: string; code?: unknown; cause?: { code?: unknown; message?: string } } | null
  if (!e) return false
  const code = e.code ?? e.cause?.code
  if (typeof code === 'string' && /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|UND_ERR_)/.test(code)) return true
  const msg = `${e.message ?? ''}\n${e.cause?.message ?? ''}`
  return /\b(fetch failed|terminated|other side closed|socket hang up|premature close)\b/i.test(msg)
}

const GCP_LOG_BODY_KEYS = new Set(['resourceNames', 'filter', 'orderBy', 'pageSize', 'pageToken'])
const SNOWFLAKE_LOG_BODY_KEYS = new Set(['statement', 'timeout', 'bindings'])

function parseJsonObject(body: string | undefined): Record<string, unknown> | null {
  if (!body) return null
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return parsed as Record<string, unknown>
}

export function isGcpLogListRequest(url: string, body: string | undefined): boolean {
  if (url !== 'https://logging.googleapis.com/v2/entries:list') return false
  const obj = parseJsonObject(body)
  if (!obj) return false
  return Object.keys(obj).every(k => GCP_LOG_BODY_KEYS.has(k))
}

export function isSnowflakeLogStatementRequest(url: string, body: string | undefined): boolean {
  if (url.includes('?')) return false
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.snowflakecomputing.com') || u.hostname.length <= '.snowflakecomputing.com'.length) return false
  if (u.pathname !== '/api/v2/statements' || u.search !== '') return false
  const obj = parseJsonObject(body)
  if (!obj) return false
  if (!Object.keys(obj).every(k => SNOWFLAKE_LOG_BODY_KEYS.has(k))) return false
  return typeof obj.statement === 'string' && SNOWFLAKE_LOG_STATEMENTS.includes(obj.statement)
}

export const AWS_READ_ONLY_TARGETS = new Set([
  'SWBExternalService.ListInstances',
  'SWBExternalService.ListPermissionSets',
  'SWBExternalService.DescribePermissionSet',
  'SWBExternalService.ListAccountsForProvisionedPermissionSet',
  'SWBExternalService.ListAccountAssignments',
  'AWSIdentityStore.ListUsers',
  'AWSIdentityStore.ListGroups',
  'AWSIdentityStore.ListGroupMemberships',
  'TrentService.ListKeys',
  'TrentService.DescribeKey',
  'TrentService.ListAliases',
  'secretsmanager.ListSecrets',
  'AWSEvents.ListEventSources',
  'AWSEvents.ListEventBuses',
  'AWSEvents.ListApiDestinations',
  'AWSEvents.ListConnections',
  'CodeBuild_20161006.ListProjects',
  'CodeBuild_20161006.BatchGetProjects',
])

const AWS_READ_ONLY_REST_PATHS: Record<string, Set<string>> = {
  chatbot: new Set([
    '/describe-slack-workspaces',
    '/describe-slack-channel-configurations',
    '/list-ms-teams-configured-teams',
    '/list-ms-teams-channel-configurations',
  ]),
  appflow: new Set([
    '/describe-connector-profiles',
    '/list-flows',
  ]),
}

export function isAwsReadOnlyPost(url: string, body: string | undefined, headers?: Record<string, string>): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.amazonaws.com') || u.hostname.length <= '.amazonaws.com'.length) return false
  if (body !== undefined && body !== '' && !parseJsonObject(body)) return false
  const target = Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === 'x-amz-target')?.[1]?.trim()
  if (target) return AWS_READ_ONLY_TARGETS.has(target)
  const svc = u.hostname.split('.')[0]
  return AWS_READ_ONLY_REST_PATHS[svc]?.has(u.pathname) ?? false
}

export function isAllowedReadOnlyPost(url: string, body: string | undefined, kind: ReadOnlyPostKind | undefined, headers?: Record<string, string>): boolean {
  if (kind === 'graphql') return isGraphqlQuery(body)
  if (kind === 'gcp-log') return isGcpLogListRequest(url, body)
  if (kind === 'snowflake-log') return isSnowflakeLogStatementRequest(url, body)
  if (kind === 'snowflake_sql') return isSnowflakeReadStatement(body)
  if (kind === 'aws') return isAwsReadOnlyPost(url, body, headers)
  return false
}

/** 익명 조회(`{ ... }`)나 `query` 연산만 허용. mutation·subscription 은 거부 */
export function isGraphqlQuery(body: string | undefined): boolean {
  if (!body) return false
  let query: unknown
  try { query = (JSON.parse(body) as { query?: unknown }).query } catch { return false }
  if (typeof query !== 'string') return false
  const q = query.replace(/#[^\n]*/g, '').trim()
  return (q.startsWith('{') || /^query\b/.test(q)) && !/\b(mutation|subscription)\b/.test(q)
}

/**
 * Snowflake SQL API(POST /api/v2/statements)는 읽기도 POST 다. SHOW · DESC(DESCRIBE) 문 하나만 읽기로 본다.
 * 문을 잇는 세미콜론, 결과를 다음 문으로 넘기는 파이프(->>), 주석, $$ 블록은 막는다. 끝의 세미콜론 하나는 허용한다
 */
export function isSnowflakeReadStatement(body: string | undefined): boolean {
  if (!body) return false
  let statement: unknown
  try { statement = (JSON.parse(body) as { statement?: unknown }).statement } catch { return false }
  if (typeof statement !== 'string') return false
  const s = statement.trim().replace(/;$/, '')
  if (/;|->>|--|\/\*|\$\$/.test(s)) return false
  return /^(SHOW|DESC|DESCRIBE)\s/i.test(s)
}

export function rateLimitRemaining(res: HttpResponse): number | null {
  const v = res.headers['x-ratelimit-remaining'] ?? res.headers['x-rate-limit-remaining']
  return v === undefined ? null : Number(v)
}

export function bodyText(res: HttpResponse): string {
  return typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? null)
}

export function shortError(res: HttpResponse): string {
  const b = res.body as { message?: string; error?: string | { message?: string; status?: string }; errorSummary?: string; errorCode?: string; errorId?: string; error_description?: string } | string | null
  // Google 은 { error: { code, message, status } } 로 준다
  const nested = b && typeof b === 'object' && b.error && typeof b.error === 'object' ? `${b.error.status ?? ''} ${b.error.message ?? ''}`.trim() : undefined
  const text = typeof b === 'string' ? b : b?.message ?? nested ?? b?.errorSummary ?? b?.error_description ?? (typeof b?.error === 'string' ? b.error : undefined) ?? JSON.stringify(b)
  // Okta 는 errorCode(E0000011 등)와 errorId 를 준다. 코드로 원인을 가리고, errorId 로 Okta 지원에 물을 수 있게 남긴다
  const okta = b && typeof b === 'object' && typeof b.errorCode === 'string' ? b : null
  const withCode = okta ? `${okta.errorCode} ${text}${typeof okta.errorId === 'string' ? ` (errorId ${okta.errorId})` : ''}` : String(text)
  return redact(withCode).slice(0, 200)
}
