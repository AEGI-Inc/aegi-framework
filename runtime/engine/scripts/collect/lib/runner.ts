/**
 * 호출 실행기. 호출 하나(GH-01 등)가 응답 페이지를 받아 정리하고 원본으로 쓰고 실행 기록을 남긴다.
 *
 * 오류 처리 (계획서 7.2절):
 * - 401 (Slack invalid_auth·token_revoked 포함): 자격증명이 죽은 것이다. 그 SaaS 의 남은 호출을 모두 멈춘다.
 * - 403 (Slack missing_scope 등): 그 호출을 멈추고 failed 로 적는다. 다른 호출은 계속한다
 *   (V-xx 확인 작업처럼 권한이 없을 수 있는 호출이 섞여 있어서다). 실행 끝의 종료 코드는 1.
 * - 404: 기록만 하고 넘어간다 (예: 보호 규칙이 없는 브랜치).
 * - 못 본 것(봇이 채널에 없음 등)은 partial 과 사유로 남긴다. 0건으로 적지 않는다.
 */
import fs from 'fs'
import path from 'path'
import { createHmac } from 'node:crypto'
import { Sanitizer, DEFAULT_RULES, mergeRules, sha256Hex, type LabelHit } from './sanitize'
import { bodyText, isNetworkError, parseNextLink, rateLimitRemaining, shortError, type Auth, type HttpLayer, type HttpRequest, type HttpResponse, type ReadOnlyPostKind } from './http'
import { ScopedAuthError, TokenError } from './auth'
import type { CallRecord, CollectStore, Completeness, CursorState, Envelope, EnvelopeOperation, LabelEntry, Provider, RunRecord } from './store'

const REPLAY_HEADER_BYTES = 64 * 1024

function readReplayHeader(filePath: string): { requestKey: string; collectedAt: number } | null {
  let fd: number | undefined
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.allocUnsafe(REPLAY_HEADER_BYTES)
    const bytesRead = fs.readSync(fd, buf, 0, REPLAY_HEADER_BYTES, 0)
    const head = buf.subarray(0, bytesRead).toString('utf8')
    const payloadIdx = head.indexOf('"payload"')
    const prefix = payloadIdx >= 0 ? head.slice(0, payloadIdx) : head
    const keyMatch = /"request_key"\s*:\s*"(v2:[\da-f]{64})"/.exec(prefix)
    const statusMatch = /"http_status"\s*:\s*(\d+)/.exec(prefix)
    const collectedMatch = /"collected_at"\s*:\s*"([^"\\]+)"/.exec(prefix)
    const replayableMatch = /"replayable"\s*:\s*(true|false)\b/.exec(prefix)
    if (!keyMatch || !statusMatch || replayableMatch?.[1] !== 'true') return null
    const httpStatus = Number(statusMatch[1])
    const collectedAt = Date.parse(collectedMatch?.[1] ?? '')
    if (httpStatus < 200 || httpStatus >= 300 || !Number.isFinite(collectedAt)) return null
    return { requestKey: keyMatch[1], collectedAt }
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}

const REPLAY_AUTH_HEADERS = new Set(['authorization', 'dpop'])

function computeRequestKey(secret: Buffer, call: CallDef, opts: GetOptions, req: HttpRequest): string {
  // 토큰을 실행마다 새로 받는 자격 증명은 인증 헤더가 매번 달라 재생이 한 쪽도 안 된다. 그런 자격 증명은 고정 지문으로 견준다
  const identity = opts.auth?.replayIdentity
  const headers = Object.entries(req.headers)
    .filter(([name]) => !identity || !REPLAY_AUTH_HEADERS.has(name.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b))
  const request = [call.provider, call.id, call.credential, opts.auth?.ref, identity ?? null, opts.params, req.method, req.url, req.body, headers]
  return `v2:${createHmac('sha256', secret).update(JSON.stringify(request)).digest('hex')}`
}

function safePaginationHeaders(headers: Record<string, string>): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if ((lower === 'link' || lower === 'nextpageuri') && typeof v === 'string' && v) {
      out[lower] = v
    }
  }
  return Object.keys(out).length ? out : undefined
}

export function envPositiveInt(name: string): number | undefined {
  const raw = process.env[name]?.trim()
  if (!raw) return undefined
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
}

export function applyFanoutLimit<T>(api: CallApi, items: T[], limit: number | undefined): T[] {
  if (!limit || items.length <= limit) return items
  api.partial(`limit:fanout=${limit}`)
  return items.slice(0, limit)
}

export const COLLECTOR_VERSION = 'aegi-collector/0.1.0'

export type ErrorKind = 'auth' | 'forbidden' | 'not_found' | 'partial' | 'api'

/** 응답이 설정의 테넌트(조직·워크스페이스)와 다르다. 그 SaaS 의 남은 호출을 모두 건너뛴다 */
export class TenantMismatchError extends Error {
  name = 'TenantMismatchError'
}

export class SkipCallError extends Error {
  name = 'SkipCallError'
}

export class StopRunError extends Error {
  name = 'StopRunError'
  constructor(public kind: 'stopped' | 'time_limit', public reason: string) {
    super(reason)
  }
}

export class CallError extends Error {
  constructor(public kind: ErrorKind, public status: number, public code: string, message: string) {
    super(message)
  }
}

/** 응답을 보고 오류 종류를 정한다. null 이면 정상 */
export type Classifier = (res: HttpResponse) => { kind: ErrorKind; code: string } | null

export const httpClassifier: Classifier = res => {
  if (res.status >= 200 && res.status < 300) return null
  if (res.status === 401) return { kind: 'auth', code: 'http_401' }
  if (res.status === 403) return { kind: 'forbidden', code: 'http_403' }
  if (res.status === 404) return { kind: 'not_found', code: 'http_404' }
  return { kind: 'api', code: `http_${res.status}` }
}

export interface RuleOverrides {
  contentKeys?: string[]
  dropKeys?: string[]
  keepKeys?: string[]
}

export interface GetOptions {
  /** 429 를 다시 보내는 횟수. 없으면 HttpLayer 기본값 */
  maxRetry429?: number
  url: string
  auth: Auth | null
  /** 원본 봉투의 request_params (예: 어느 저장소의 목록인지) */
  params?: Record<string, unknown>
  classify?: Classifier
  /** 정리 전에 적용할 변환 (예: 웹훅 URL → host·지문, D1 의 JSON 문자열 열 풀기) */
  transform?: (body: any) => any
  rules?: RuleOverrides
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
  readOnlyPost?: ReadOnlyPostKind
  /** 수집 API 목록 호출이 실행한 IR operation. 원본 봉투에 그대로 남는다 */
  operation?: EnvelopeOperation
  /** 저장 전에 응답이 설정의 테넌트인지 본다. 사유를 돌려주면 저장하지 않고 TenantMismatchError 로 멈춘다 */
  verify?: (body: any) => string | null
}

export type Paginate =
  | { kind: 'none' }
  | { kind: 'link' }
  | { kind: 'slack'; param?: string }
  | { kind: 'google' }
  | { kind: 'd1' }
  /** Salesforce SOQL: 본문의 nextRecordsUrl(상대 경로) */
  | { kind: 'salesforce' }
  /** Jira 이슈 검색(/rest/api/3/search/jql): 본문의 nextPageToken 을 같은 이름 인자로. isLast 가 참이거나 토큰이 없으면 끝 */
  | { kind: 'jira-token' }
  /** Jira: startAt/maxResults (또는 offset/limit). 배열 본문은 꽉 찬 쪽이면 다음, 객체 본문은 isLast·total 로 */
  | { kind: 'offset'; pageSize: number; offsetParam?: string; limitParam?: string }
  /**
   * Confluence REST v1(감사 기록 /wiki/rest/api/audit): start/limit 이고 isLast·total 이 없다. 본문의 _links.next 를 따른다.
   * 다음 쪽이 있는데 못 따라가면(쪽이 꽉 찼는데 next 없음, 다른 경로, start 가 안 늘어남) partial
   */
  | { kind: 'confluence-v1'; pageSize: number }
  /** Confluence v2: 본문의 _links.next(상대 경로, 커서 포함) */
  | { kind: 'confluence' }
  /**
   * Atlassian Admin API: 본문의 links.next. 같은 주소와 경로가 아니면 실패한다.
   * next 에는 cursor 만 있고 from/to 가 빠지므로(2026-10-30 실측) 지금 요청의 from/to 를 이어 붙인다.
   * v2 API 는 next 에 커서 값만 준다. 그때는 지금 주소에 cursor 로 붙인다
   */
  | { kind: 'atlassian-admin' }
  | { kind: 'aws'; style: 'iam' | 'ec2' | 'rds' | 'lambda' | 's3' }
  | { kind: 'graph' }
  | { kind: 'o365-mgmt' }

export interface ListOptions extends GetOptions {
  paginate: Paginate
  /** 페이지 응답에서 항목 배열을 꺼낸다 */
  items: (body: any) => any[]
  maxPages?: number
  /** 받은 쪽의 항목을 보고 뒤 쪽이 더 필요 없으면 true (예: 갱신 시각 내림차순 목록에서 수집 기간보다 앞선 항목). 받은 만큼으로 full 이다 */
  stopWhen?: (items: any[]) => boolean
}

export interface CallApi {
  readonly runId: string
  readonly period: { since: string; until: string }
  /** 한 페이지. not_found·partial 이면 null */
  get<T = any>(opts: GetOptions): Promise<T | null>
  /** 여러 페이지를 이어 받아 항목을 모은다 (정리된 항목) */
  list<T = any>(opts: ListOptions): Promise<T[]>
  /**
   * list 와 같이 페이지를 이어 받되 항목을 모으지 않고 쪽마다 onItems 에 넘긴다. 받은 항목 수를 돌려준다.
   * 원본 쪽은 파일로 쓰고 메모리에 보관하지 않는다. 감사 로그처럼 수백만 건이 될 수 있는 호출이 쓴다
   */
  stream<T = any>(opts: ListOptions, onItems: (items: T[]) => void): Promise<number>
  /** HTTP 가 아닌 출처(CLI·SDK 읽기 명령)의 결과 하나를 get 과 같은 정리 규칙으로 원본 봉투에 남긴다. 1Password 가 쓴다 */
  record<T = any>(opts: RecordOptions): T
  partial(reason: string): void
  /** 부가 조회: 403·API 오류면 호출 전체를 실패시키지 않고 partial(사유)로 남긴다. 401 은 그대로 올린다 */
  optional<T>(label: string, fn: () => Promise<T>): Promise<T | null>
  note(text: string): void
  cursor(stream: string): CursorState | undefined
  setCursor(stream: string, state: Omit<CursorState, 'last_success_at'>): void
  /**
   * 호출 도중 "여기까지는 다 받았다"를 남긴다 (예: 감사 로그의 하루 창 하나가 끝났을 때).
   * checkpointCursors 실행이면 바로 cursors.json 에 쓴다. 호출이 뒤에서 실패하거나 실행이 죽어도 남고, 다음 실행이 여기서 이어 받는다.
   * 아니면 setCursor 와 같다(호출이 성공하고 실행이 끝나야 저장).
   */
  checkpoint(stream: string, state: Omit<CursorState, 'last_success_at'>): void
  /** 이번 실행에서 앞서 끝난 호출이 저장한 페이지 (정리된 payload). 수집 API 목록 호출의 fanout 이 부모 ID 를 여기서 읽는다 */
  collected(provider: Provider, callId: string): CollectedPage[]
}

export interface RecordOptions {
  /** 원본 봉투의 endpoint. 실행한 읽기 명령을 적는다 (예: op user list) */
  endpoint: string
  body: unknown
  params?: Record<string, unknown>
  transform?: (body: any) => any
  rules?: RuleOverrides
  credentialRef?: string
}

export interface CollectedPage {
  /** 요청 주소 (부모 경로와 맞는 페이지만 고를 때 쓴다) */
  url: string
  request_params: Record<string, unknown>
  payload: unknown
}

export interface CallDef {
  id: string
  provider: Provider
  title: string
  /** 이 호출이 쓰는 자격증명 ID. 원본 봉투에 남는다 */
  credential: string
  /** 실행할 수 없으면 사유 (자격증명 없음, 선행 호출 실패 등) */
  unavailable?: () => string | null
  /** 수집 API 목록의 fanout 호출: 이 호출이 실행 중에 읽는 부모 호출 ID (부모의 쪽만 메모리에 보관한다) */
  fanoutFrom?: string
  /** fanoutFrom 과 같이 쓴다: 부모의 쪽 가운데 이 호출이 읽는 쪽인가. 없으면 부모의 쪽을 전부 보관한다 */
  fanoutReads?: (page: { url: string; request_params: Record<string, unknown> }) => boolean
  /**
   * 오래 걸릴 수 있는 호출(사용자·파일·채널마다 도는 것). 한 몫(callSliceMinutes)을 넘기면 다음 요청 앞에서 쉬고,
   * 아직 시작하지 않은 호출을 먼저 돌린 뒤 이어 간다. 이 호출이 채우는 상태를 읽는 뒤 호출은 after 에 이 호출을 적어야 한다
   */
  yieldable?: boolean
  /** 이 호출이 손코드 상태로 읽는 앞 호출 ID. 그 호출이 끝나기 전(쉬는 동안 포함)에는 시작하지 않는다 */
  after?: string[]
  run(api: CallApi): Promise<void>
}

/** 오래 걸리는 호출 하나가 한 번에 쓰는 시간(분). 넘기면 시작하지 않은 호출에 차례를 넘긴다 */
export const DEFAULT_CALL_SLICE_MINUTES = 15

/** 실행 중인 호출 하나의 차례 상태 */
interface CallTurn {
  sliceStart: number
  yields: number
  /** 닫혀 있으면 이 호출의 다음 요청이 여기서 기다린다 */
  gate: Promise<void> | null
  open: () => void
  /** runAll 에 "쉬러 들어갔다"를 알린다 */
  onYield: () => void
  /** 다시 쉬지 않는다 (시간 상한 뒤 마무리, 기다리던 호출만 남은 경우) */
  noYield?: boolean
  /** 호출이 끝났을 때 한 번만 닫는다. 이어 받을 때마다 새로 걸면 기록 메모가 그만큼 겹친다(#193 리뷰) */
  closed?: Promise<Turn>
}

type Turn = { rec: CallRecord } | { paused: { call: CallDef; turn: CallTurn; done: Promise<CallRecord> } }

export interface RunnerOptions {
  store: CollectStore
  http: HttpLayer
  period: { since: string; until: string }
  /** true 면 로그 스트림 커서를 무시하고 since 부터 다시 받는다 (최종 전체 수집, T-41). 새 커서는 저장한다 */
  ignoreCursors?: boolean
  /**
   * true 면 api.checkpoint 가 실행이 끝나기 전에 커서를 저장한다 (--checkpoint).
   * 이어 받은 실행에는 그 지점 뒤의 사건만 있다. 앞 실행(끝나지 않았거나 그 호출이 failed 인 것 포함)의 쪽을 함께 읽는 쪽에서만 켠다
   */
  checkpointCursors?: boolean
  now?: () => Date
  log?: (line: string) => void
  /** 사용자 중지 등 외부 중단 요청 확인 */
  shouldStop?: () => boolean
  /** 시간 상한 시각(ISO 문자열 또는 epoch ms 또는 Date) */
  deadline?: number | string | Date
  /** 시간 상한 사유에 적을 분 수 (`time_limit:<분>`) */
  timeLimitMinutes?: number
  /** 이어 받기 끄기 (--no-resume) */
  noResume?: boolean
  /** 이어 받기 허용 시간(시간, 기본 72, 0 이면 끔) */
  resumeHours?: number
  /** 테스트·명시적 지정용: 이 run_id 에서 재생 */
  resumeFromRunId?: string
  /** 호출당 최대 쪽 수 상한 (탐침 제외) */
  maxPages?: number
  /** yieldable 호출이 한 번에 쓰는 시간(분). 없으면 DEFAULT_CALL_SLICE_MINUTES, 0 이면 끈다(앞 호출이 끝나야 다음 호출) */
  callSliceMinutes?: number
}

export class Runner {
  private cursors: Record<string, CursorState>
  private pendingCursors: Record<string, CursorState> = {}
  /** 중단한 범위 → 중단시킨 호출. 테넌트 불일치는 provider 전체, 인증 실패는 그 provider 의 그 자격증명만 */
  private aborted = new Map<string, string>()
  private abortedCredCode = new Map<string, { code: string; reason: string }>()
  /** 이번 실행에서 오류 없이 끝난 호출이 있는 provider 와 자격증명. 이미 받은 자격증명의 401 은 그 호출 탓이라 중단하지 않는다 */
  private authOk = new Set<string>()
  /** 자격증명마다 마지막으로 성공한 GET 요청. 한 호출 안에서 401 이 이어질 때 토큰이 아직 살아 있는지 이 요청을 다시 보내 본다 */
  private lastOkGet = new Map<string, { url: string; auth: Auth; classify?: Classifier }>()
  private pagesByCall = new Map<string, CollectedPage[]>()
  /** 쪽을 보관할 호출 ID. runAll 이 fanout 부모로 정한다. null(runOne 만 따로 부를 때)이면 전부 보관한다 */
  private keepPagesOf: Set<string> | null = null
  /** 부모 호출마다 자식들이 읽는 쪽을 가리는 함수. null 이면 그 부모의 쪽을 전부 보관한다 */
  private readersOf = new Map<string, Array<NonNullable<CallDef['fanoutReads']>> | null>()
  private deadlineMs: number | null
  private lastStop: { kind: 'stopped' | 'time_limit'; reason: string } | null = null
  private replayQueues = new Map<string, string[]>()
  private replaySecret: Buffer | null = null
  private resumedRunByProvider = new Map<Provider, { runId: string; replayed: number }>()
  /** runAll 의 호출 차례: 시작하지 않은 호출, 쉬는 호출, 쉬는 호출을 기다리는 호출, 끝난 호출 */
  private sched: { pending: CallDef[]; paused: Array<{ call: CallDef; turn: CallTurn; done: Promise<CallRecord> }>; held: Set<CallDef>; finished: Set<string>; ids: Set<string> } | null = null
  private turns = new Map<string, CallTurn>()
  labels: LabelEntry[] = []

  constructor(private opts: RunnerOptions) {
    this.cursors = opts.ignoreCursors ? {} : opts.store.readCursors(msg => opts.log?.(msg))
    if (opts.deadline instanceof Date) this.deadlineMs = opts.deadline.getTime()
    else if (typeof opts.deadline === 'number') this.deadlineMs = Number.isFinite(opts.deadline) ? opts.deadline : null
    else if (typeof opts.deadline === 'string' && opts.deadline.trim()) {
      const ms = Date.parse(opts.deadline)
      this.deadlineMs = Number.isFinite(ms) ? ms : null
    } else {
      this.deadlineMs = null
    }
  }

  private loadReplayForRun(provider: Provider, runId: string, oldestPage: number): void {
    const dir = this.opts.store.dir
    if (!dir) return
    const rawDir = path.join(dir, 'raw', runId, provider)
    if (!fs.existsSync(rawDir)) return
    const files = fs.readdirSync(rawDir).filter(f => f.endsWith('.json')).sort()
    for (const f of files) {
      const filePath = path.join(rawDir, f)
      const hdr = readReplayHeader(filePath)
      if (!hdr || hdr.collectedAt < oldestPage) continue
      const q = this.replayQueues.get(hdr.requestKey)
      if (q) q.push(filePath)
      else this.replayQueues.set(hdr.requestKey, [filePath])
    }
    if (!this.resumedRunByProvider.has(provider)) {
      this.resumedRunByProvider.set(provider, { runId, replayed: 0 })
    }
  }

  private initReplay(calls: CallDef[]): void {
    const hours = this.opts.resumeHours ?? 72
    if (hours <= 0) return
    this.replaySecret = this.opts.store.replayKey()
    if (this.opts.noResume || !this.replaySecret) return
    const nowMs = (this.opts.now?.() ?? new Date()).getTime()
    const oldestPage = nowMs - hours * 3600_000
    const byProvider = new Map<Provider, string[]>()
    for (const c of calls) {
      const list = byProvider.get(c.provider)
      if (list) list.push(c.id)
      else byProvider.set(c.provider, [c.id])
    }
    if (this.opts.resumeFromRunId) {
      for (const p of byProvider.keys()) this.loadReplayForRun(p, this.opts.resumeFromRunId, oldestPage)
      return
    }
    for (const [p, callIds] of byProvider) {
      const prev = this.opts.store.findResumableRun(p, callIds, hours, nowMs)
      if (prev) this.loadReplayForRun(p, prev.run_id, oldestPage)
    }
  }

  private stopInfo(): { kind: 'stopped' | 'time_limit'; reason: string } | null {
    if (this.opts.shouldStop?.()) return { kind: 'stopped', reason: 'stopped' }
    if (this.deadlineMs !== null && (this.opts.now?.() ?? new Date()).getTime() >= this.deadlineMs) {
      const mins = this.opts.timeLimitMinutes ?? 0
      return { kind: 'time_limit', reason: `time_limit:${mins}` }
    }
    return null
  }

  /** 이 쪽을 뒤 호출이 읽도록 메모리에 둘 것인가 */
  private keepsPage(call: CallDef, url: string, params: Record<string, unknown>): boolean {
    if (!this.keepPagesOf) return true
    if (!this.keepPagesOf.has(call.id)) return false
    const readers = this.readersOf.get(call.id)
    return !readers || readers.some(reads => reads({ url, request_params: params }))
  }

  private now(): string {
    return (this.opts.now?.() ?? new Date()).toISOString()
  }

  async runAll(calls: CallDef[], args: Record<string, unknown>): Promise<RunRecord> {
    const run: RunRecord = {
      run_id: this.opts.store.runId,
      collector_version: COLLECTOR_VERSION,
      started_at: this.now(),
      args,
      period: this.opts.period,
      calls: [],
    }
    // 받은 쪽을 실행 끝까지 메모리에 두면 큰 tenant 에서 힙이 넘친다(Slack 감사 로그 4GB). 뒤 호출이 읽는 부모 호출 쪽만 둔다
    this.keepPagesOf = new Set(calls.map(c => c.fanoutFrom).filter((id): id is string => !!id))
    // 부모의 쪽 가운데 자식이 읽는 쪽만 둔다(그룹 목록만 읽는 자식 때문에 그룹 멤버 쪽까지 두지 않는다). 읽는 쪽을 말하지 않은 자식이 있으면 그 부모는 전부 둔다
    this.readersOf = new Map()
    for (const c of calls) {
      if (!c.fanoutFrom) continue
      const cur = this.readersOf.get(c.fanoutFrom)
      if (!c.fanoutReads) this.readersOf.set(c.fanoutFrom, null)
      else if (cur !== null) this.readersOf.set(c.fanoutFrom, [...(cur ?? []), c.fanoutReads])
    }
    // 첫 호출 도중 죽어도 실행 기록이 남아야 그 실행이 쓴 쪽을 찾을 수 있다
    this.initReplay(calls)
    this.opts.store.writeRun(run)
    let stopTriggered: { kind: 'stopped' | 'time_limit'; reason: string } | null = null
    const finish = (rec: CallRecord) => {
      run.calls.push(rec)
      this.opts.log?.(formatCall(rec))
      this.opts.store.writeRun(run)
      this.sched?.finished.add(rec.call_id)
      if (this.lastStop) stopTriggered ??= this.lastStop
    }
    // 호출은 목록 차례로 돈다. yieldable 호출이 한 몫을 넘기면 쉬고(paused), 시작하지 않은 호출을 먼저 돌린 뒤 쉬던 차례대로 이어 간다.
    // 시간 상한에 닿으면 시작하지 않은 호출은 skipped, 쉬던 호출은 깨워서 partial(time_limit) 로 끝낸다
    const sched = this.sched = { pending: [...calls], paused: [] as Array<{ call: CallDef; turn: CallTurn; done: Promise<CallRecord> }>, held: new Set<CallDef>(), finished: new Set<string>(), ids: new Set(calls.map(c => c.id)) }
    while (sched.pending.length || sched.paused.length) {
      stopTriggered ??= this.stopInfo()
      if (stopTriggered) {
        for (const p of sched.paused.splice(0)) finish(await this.resumeToEnd(p))
        for (const call of sched.pending.splice(0)) {
          finish({
            run_id: this.opts.store.runId,
            call_id: call.id,
            provider: call.provider,
            title: call.title,
            started_at: this.now(),
            finished_at: this.now(),
            pages: 0,
            record_count: 0,
            completeness: 'skipped',
            reasons: [stopTriggered!.reason],
            notes: [],
          })
        }
        break
      }
      const idx = this.nextReady(false)
      if (idx >= 0) {
        const call = sched.pending[idx]
        // 쉬는 호출이 채울 상태를 기다리는 호출(unavailable 이 depends_on 등)은 쉬는 호출이 끝난 뒤 다시 본다
        if (sched.paused.length && call.unavailable?.()) { sched.held.add(call); continue }
        sched.pending.splice(idx, 1)
        const t = await this.startCall(call)
        if ('rec' in t) finish(t.rec)
        else sched.paused.push(t.paused)
        continue
      }
      if (sched.paused.length) {
        const t = await this.resumeCall(sched.paused.shift()!)
        if ('rec' in t) finish(t.rec)
        else sched.paused.push(t.paused)
        continue
      }
      // 기다리던 호출만 남았다(앞 호출이 목록에 없거나 차례가 꼬임). 막지 않고 목록 차례로 돌린다
      sched.held.clear()
      const t = await this.startCall(sched.pending.shift()!, true)
      finish('rec' in t ? t.rec : await this.resumeToEnd(t.paused))
    }
    this.sched = null
    run.ended = stopTriggered ? stopTriggered.kind : 'complete'
    run.finished_at = this.now()
    for (const [p, info] of this.resumedRunByProvider) {
      if (info.replayed > 0) {
        this.opts.log?.(`${p}: 이전 실행 ${info.runId} 를 이어 받습니다 (재생 ${info.replayed}쪽)`)
      }
    }
    this.opts.store.writeRun(run)
    this.opts.store.writeCursors({ ...this.opts.store.readCursors(msg => this.opts.log?.(msg)), ...this.pendingCursors })
    this.opts.store.appendLabels(this.labels)
    return run
  }

  /** 앞 호출(after, fanoutFrom)이 이번 실행에서 다 끝났으면 바로 돌릴 수 있다. 쉬는 호출에게서 차례를 받을 때는 held 를 빼고 본다 */
  private nextReady(fromRunning: boolean): number {
    const s = this.sched
    if (!s) return -1
    return s.pending.findIndex(c =>
      (!s.held.has(c) || (!fromRunning && !s.paused.length)) &&
      [...(c.after ?? []), ...(c.fanoutFrom ? [c.fanoutFrom] : [])].every(id => !s.ids.has(id) || s.finished.has(id)))
  }

  private callSliceMs(): number {
    const m = this.opts.callSliceMinutes ?? DEFAULT_CALL_SLICE_MINUTES
    return Number.isFinite(m) && m > 0 ? m * 60_000 : 0
  }

  private nowMs(): number {
    return (this.opts.now?.() ?? new Date()).getTime()
  }

  /** 다음 요청 앞에서 부른다. 몫을 넘겼고 차례를 받을 호출이 있으면 runAll 이 깨울 때까지 기다린다 */
  private async yieldPoint(call: CallDef): Promise<void> {
    const turn = this.turns.get(call.id)
    if (!turn) return
    if (turn.gate) { await turn.gate; return }
    const slice = this.callSliceMs()
    if (!call.yieldable || !slice || turn.noYield || this.nowMs() - turn.sliceStart < slice) return
    if (this.nextReady(true) < 0 && !(this.sched?.paused.length)) return
    turn.gate = new Promise<void>(resolve => { turn.open = resolve })
    turn.yields++
    this.opts.log?.(`… [${call.provider}] ${call.id}: ${Math.round(slice / 60_000)}분을 써서 쉬고, 시작하지 않은 호출을 먼저 돌립니다`)
    turn.onYield()
    await turn.gate
  }

  private waitTurn(call: CallDef, turn: CallTurn, done: Promise<CallRecord>): Promise<Turn> {
    const paused = new Promise<Turn>(resolve => { turn.onYield = () => resolve({ paused: { call, turn, done } }) })
    turn.closed ??= done.then(rec => this.closeTurn(call, turn, rec))
    return Promise.race([turn.closed, paused])
  }

  private closeTurn(call: CallDef, turn: CallTurn, rec: CallRecord): Turn {
    this.turns.delete(call.id)
    if (turn.yields) rec.notes.push(`call_slice_yielded:${turn.yields}`)
    return { rec }
  }

  private startCall(call: CallDef, noYield = false): Promise<Turn> {
    const turn: CallTurn = { sliceStart: this.nowMs(), yields: 0, gate: null, open: () => {}, onYield: () => {}, noYield }
    this.turns.set(call.id, turn)
    return this.waitTurn(call, turn, this.runOne(call))
  }

  private resumeCall(p: { call: CallDef; turn: CallTurn; done: Promise<CallRecord> }): Promise<Turn> {
    const out = this.waitTurn(p.call, p.turn, p.done)
    p.turn.sliceStart = this.nowMs()
    const open = p.turn.open
    p.turn.gate = null
    open()
    return out
  }

  /** 다시 쉬지 않고 끝까지 (시간 상한이면 다음 요청에서 partial 로 끝난다) */
  private async resumeToEnd(p: { call: CallDef; turn: CallTurn; done: Promise<CallRecord> }): Promise<CallRecord> {
    p.turn.noYield = true
    const t = await this.resumeCall(p)
    return 'rec' in t ? t.rec : p.done
  }

  async runOne(call: CallDef): Promise<CallRecord> {
    this.lastStop = null
    const rec: CallRecord = {
      run_id: this.opts.store.runId,
      call_id: call.id,
      provider: call.provider,
      title: call.title,
      started_at: this.now(),
      pages: 0,
      record_count: 0,
      completeness: 'full',
      reasons: [],
      notes: [],
    }
    const credKey = `${call.provider}\0${call.credential}`
    const abortedCode = this.abortedCredCode.get(credKey)
    if (abortedCode) {
      rec.completeness = 'failed'
      rec.error_code = abortedCode.code
      rec.reasons.push(abortedCode.reason)
      rec.finished_at = this.now()
      return rec
    }
    const abortedBy = this.aborted.get(call.provider) ?? this.aborted.get(credKey)
    // 한 사용자·한 객체의 401 이나 토큰 교환 실패로 그 SaaS 의 남은 호출(정책, 감사 로그)을 다 버리지 않는다.
    // 같은 자격증명으로 아직 받은 것이 없을 때만 자격증명 자체가 틀렸다고 보고 그 자격증명의 남은 호출을 건너뛴다
    const abortCredential = () => {
      if (this.authOk.has(credKey)) rec.notes.push('auth_error_after_success:not_aborted')
      else this.aborted.set(credKey, call.id)
    }
    const unavailable = abortedBy ? `aborted_after:${abortedBy}` : call.unavailable?.() ?? null
    if (unavailable) {
      rec.completeness = 'skipped'
      rec.reasons.push(unavailable)
      rec.finished_at = this.now()
      return rec
    }

    const preStop = this.stopInfo()
    if (preStop) {
      this.lastStop = preStop
      rec.completeness = 'skipped'
      rec.reasons.push(preStop.reason)
      rec.finished_at = this.now()
      return rec
    }

    const cursorUpdates: Record<string, CursorState> = {}
    let replayedCount = 0
    const api = this.api(call, rec, cursorUpdates, () => { replayedCount++ })
    try {
      await call.run(api)
      Object.assign(this.pendingCursors, cursorUpdates)
      this.authOk.add(credKey)
    } catch (err) {
      if (err instanceof StopRunError) {
        this.lastStop = { kind: err.kind, reason: err.reason }
        Object.assign(this.pendingCursors, cursorUpdates)
        rec.completeness = rec.pages > 0 ? 'partial' : 'skipped'
        if (!rec.reasons.includes(err.reason)) rec.reasons.push(err.reason)
        if (replayedCount > 0) rec.notes.push(`replayed:${replayedCount}`)
        rec.finished_at = this.now()
        return rec
      }
      rec.completeness = 'failed'
      if (err instanceof CallError) {
        rec.http_status = err.status
        rec.error_code = err.code
        if (err.code === 'credential_expired' || err.code === 'clock_skew' || err.code === 'credential_invalid') {
          const reason = err.code === 'clock_skew' ? 'clock_skew:PC 시계를 맞추세요' : err.code
          rec.reasons.push(reason)
          this.aborted.set(credKey, call.id)
          this.abortedCredCode.set(credKey, { code: err.code, reason })
        } else if (err.kind === 'forbidden' && /(^|_)feature_not_enabled$/.test(err.code)) {
          // tenant 에 없는 기능(Slack feature_not_enabled, Okta E0000015)은 받을 것이 없을 뿐 오류가 아니다
          rec.completeness = 'skipped'
          rec.reasons.push(`feature_not_enabled:${err.message}`)
        } else {
          rec.reasons.push(err.message)
          if (err.kind === 'auth') abortCredential()
        }
      } else if (err instanceof SkipCallError) {
        rec.completeness = 'skipped'
        rec.reasons.push(err.message)
      } else if (err instanceof TenantMismatchError) {
        rec.error_code = 'tenant_mismatch'
        rec.reasons.push(`tenant_mismatch:${err.message}`)
        this.aborted.set(call.provider, call.id)
      } else if (err instanceof ScopedAuthError) {
        rec.error_code = 'scoped_auth'
        rec.reasons.push(err.message)
      } else if (err instanceof TokenError) {
        rec.error_code = 'token_error'
        rec.reasons.push(err.message)
        abortCredential()
      } else if (isNetworkError(err) && rec.pages > 0) {
        rec.completeness = 'partial'
        if (!rec.reasons.includes('network_interrupted')) rec.reasons.push('network_interrupted')
        rec.notes.push(err instanceof Error ? err.message : String(err))
      } else {
        rec.error_code = 'exception'
        rec.reasons.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (replayedCount > 0) rec.notes.push(`replayed:${replayedCount}`)
    rec.finished_at = this.now()
    return rec
  }

  private api(call: CallDef, rec: CallRecord, cursorUpdates: Record<string, CursorState>, onReplay?: () => void): CallApi {
    const self = this
    const credKey = `${call.provider} ${call.credential}`
    /** optional 항목에서 연달아 난 401 수. 같은 자격증명으로 받은 것이 있으면 한 항목의 401 은 그 항목 탓으로 본다. 3번 연달아면 토큰을 다시 확인한다 */
    let itemAuthStreak = 0
    /** 마지막 토큰 확인 결과 */
    let credAlive = false
    /** 앞서 성공한 GET 을 저장하지 않고 다시 보내 본다. 성공하면 토큰은 살아 있다 */
    const credentialAlive = async (): Promise<boolean> => {
      const last = self.lastOkGet.get(credKey)
      if (!last) return false
      try {
        const res = await self.opts.http.send(last.url, last.auth)
        const alive = !(last.classify ?? httpClassifier)(res)
        rec.notes.push(`credential_recheck_after_item_401:${alive ? 'alive' : `http_${res.status}`}`)
        return alive
      } catch {
        return false
      }
    }
    const markPartial = (reason: string) => {
      if (rec.completeness === 'full') rec.completeness = 'partial'
      if (!rec.reasons.includes(reason)) rec.reasons.push(reason)
    }

    async function fetchPage(opts: GetOptions, keep = true, beforeSave?: (payload: unknown) => boolean): Promise<{ res: HttpResponse; payload: unknown } | null> {
      await self.yieldPoint(call)
      const stop = self.stopInfo()
      if (stop) throw new StopRunError(stop.kind, stop.reason)
      let requestKey: string | undefined
      let replayedFile: string | undefined
      const secret = self.replaySecret
      const res = await self.opts.http.send(opts.url, opts.auth, {
        method: opts.method,
        body: opts.body,
        headers: opts.headers,
        readOnlyPost: opts.method === 'POST' ? (opts.readOnlyPost ?? 'graphql') : undefined,
        maxRetry429: opts.maxRetry429,
        replay: secret && !opts.verify && !opts.transform ? req => {
          requestKey = computeRequestKey(secret, call, opts, req)
          const file = self.replayQueues.get(requestKey)?.shift()
          if (!file) return undefined
          let env: Envelope
          try {
            env = JSON.parse(fs.readFileSync(file, 'utf8')) as Envelope
          } catch {
            return undefined
          }
          if (env?.request_key !== requestKey || env.replayable !== true || env.http_status < 200 || env.http_status >= 300) return undefined
          replayedFile = file
          return { status: env.http_status, headers: env.response_headers ?? {}, body: env.payload }
        } : undefined,
        onResponse: (req, res) =>
          collectApiWarnings(
            call.provider,
            req,
            res,
            rec,
            typeof res.body === 'object' && res.body !== null ? res.body : undefined,
          ),
      })
      rec.http_status = res.status
      rec.rate_limit_remaining = rateLimitRemaining(res)
      const verdict = (opts.classify ?? httpClassifier)(res)
      if (verdict) {
        const where = `${opts.method ?? 'GET'} ${stripQuery(opts.url)}`
        if (verdict.kind === 'not_found') {
          rec.notes.push(`${verdict.code} ${where}${paramsText(opts.params)}`)
          return null
        }
        if (verdict.kind === 'partial') {
          markPartial(verdict.code)
          rec.notes.push(`${verdict.code} ${where}${paramsText(opts.params)}`)
          return null
        }
        throw new CallError(verdict.kind, res.status, verdict.code, `${verdict.code} ${where}: ${shortError(res)}`)
      }
      if (typeof res.body === 'string') {
        const head = res.body.trimStart().toLowerCase()
        if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
          const where = `${opts.method ?? 'GET'} ${stripQuery(opts.url)}`
          throw new CallError('api', res.status, 'html_response', `html_response ${where}: 프록시나 SSO 로그인 화면이 요청을 가로챘을 수 있습니다`)
        }
      }
      const mismatch = opts.verify?.(res.body)
      if (mismatch) throw new TenantMismatchError(mismatch)
      if (replayedFile) {
        if (beforeSave && !beforeSave(res.body)) return { res, payload: res.body }
        self.opts.store.linkOrCopyRaw(replayedFile, call.provider, call.id)
        rec.pages++
        if (keep && self.keepsPage(call, opts.url, opts.params ?? {})) {
          const key = `${call.provider}/${call.id}`
          if (!self.pagesByCall.has(key)) self.pagesByCall.set(key, [])
          self.pagesByCall.get(key)!.push({ url: opts.url, request_params: opts.params ?? {}, payload: res.body })
        }
        onReplay?.()
        const info = self.resumedRunByProvider.get(call.provider)
        if (info) info.replayed++
        return { res, payload: res.body }
      }
      if ((opts.method ?? 'GET') === 'GET' && opts.auth) self.lastOkGet.set(credKey, { url: opts.url, auth: opts.auth, classify: opts.classify })
      const payload = savePage({
        endpoint: opts.url, method: opts.method ?? 'GET', requestKey, responseHeaders: res.headers, params: opts.params, status: res.status, original: bodyText(res),
        body: res.body, transform: opts.transform, rules: opts.rules, credentialRef: opts.auth?.ref, operation: opts.operation, beforeSave,
      }, keep)
      return { res, payload }
    }

    /**
     * 다음 쪽을 따라가며 쪽마다 onItems 를 부른다. list 와 stream 이 같이 쓴다.
     * keep 이 false 면 받은 쪽을 실행 동안 보관하지 않는다(원본 파일은 그대로 쓴다)
     */
    async function eachPage(opts: ListOptions, onItems: (items: any[]) => void, keep: boolean): Promise<void> {
      let url: string | undefined = opts.url
      let pages = 0
      const seenUrls = new Set<string>([opts.url])
      /** 지나간 쪽 항목의 해시 집합. 주소가 달라도 같은 본문이 되풀이되는지(번갈아·나중에 되돌아옴 포함) 본다 */
      const seenPageHashes = new Set<string>()
      while (url) {
        let repeated = false
        let items: any[] = []
        let itemsNotArray = false
        const r = await fetchPage({ ...opts, url }, keep, payload => {
          const rawItems = opts.items(payload) ?? []
          itemsNotArray = !Array.isArray(rawItems)
          items = Array.isArray(rawItems) ? rawItems : []
          if (items.length > 0) {
            const pageHash = sha256Hex(JSON.stringify(items))
            if (seenPageHashes.has(pageHash)) {
              repeated = true
              return false
            }
            seenPageHashes.add(pageHash)
          }
          return true
        })
        if (!r) {
          // 앞 쪽이 가리킨 다음 쪽을 못 받았다(404 등). 받은 만큼만 남으니 full 로 두지 않는다
          if (pages > 0) markPartial('next_page_unavailable')
          break
        }
        if (itemsNotArray) markPartial('items_not_array')
        if (repeated) {
          // 같은 내용이 또 왔다. 쪽 넘김 인자를 서버가 무시하는 것이다. 중복으로 쌓지 않고 멈춘다
          markPartial('page_body_repeated')
          const again = nextUrl(opts.paginate, url, r.res, r.payload, items.length, markPartial)
          if (again && seenUrls.has(again)) markPartial('page_token_repeated')
          break
        }
        onItems(items)
        rec.record_count += items.length
        pages++
        if (opts.stopWhen?.(items)) {
          rec.next_cursor = null
          break
        }
        const next = nextUrl(opts.paginate, url, r.res, r.payload, items.length, markPartial)
        rec.next_cursor = next ?? null
        if (next) {
          if (seenUrls.has(next)) {
            markPartial('page_token_repeated')
            break
          }
          seenUrls.add(next)
        }
        const isProbe = Boolean(opts.params && 'probe' in opts.params && opts.params.probe !== undefined)
        const envMax = isProbe ? undefined : (self.opts.maxPages ?? envPositiveInt('AEGI_COLLECT_MAX_PAGES'))
        const maxPages = opts.maxPages && envMax ? Math.min(opts.maxPages, envMax) : (opts.maxPages ?? envMax)
        if (next && maxPages && pages >= maxPages) {
          markPartial(`limit:max_pages=${maxPages}`)
          break
        }
        url = next
      }
    }

    /** 응답 하나를 정리해 원본 봉투로 저장한다. HTTP(get·list)와 HTTP 가 아닌 출처(record)가 같이 쓴다 */
    function savePage(p: {
      endpoint: string; method: string; requestKey?: string; responseHeaders?: Record<string, string>; params?: Record<string, unknown>; status: number; original: string; body: unknown
      transform?: (body: any) => any; rules?: RuleOverrides; credentialRef?: string; operation?: EnvelopeOperation
      beforeSave?: (payload: unknown) => boolean
    }, keep = true): unknown {
      const transformed = p.transform ? p.transform(p.body) : p.body
      const sanitizer = new Sanitizer(mergeRules(DEFAULT_RULES, p.rules))
      const payload = sanitizer.value(transformed)
      if (p.beforeSave && !p.beforeSave(payload)) return payload
      const replayable =
        p.requestKey &&
        sanitizer.stats.secrets === 0 &&
        sanitizer.stats.content_fields === 0 &&
        sanitizer.stats.dropped_fields === 0 &&
        sanitizer.stats.correlation_ids === 0
      const page = self.opts.store.nextPage(call.provider, call.id)
      const responseHeaders = p.responseHeaders ? safePaginationHeaders(p.responseHeaders) : undefined
      const file = self.opts.store.writeRaw({
        provider: call.provider,
        call_id: call.id,
        page,
        method: p.method,
        endpoint: p.endpoint,
        request_params: p.params ?? {},
        collected_at: self.now(),
        http_status: p.status,
        response_sha256: sha256Hex(p.original),
        payload_sha256: sha256Hex(JSON.stringify(payload)),
        collector_version: COLLECTOR_VERSION,
        credential_ref: p.credentialRef ?? call.credential,
        sanitization: sanitizer.stats,
        ...(replayable ? { request_key: p.requestKey, replayable: true } : {}),
        ...(responseHeaders ? { response_headers: responseHeaders } : {}),
        ...(p.operation ? { operation: p.operation } : {}),
        payload,
      })
      rec.pages++
      // 뒤 호출이 읽을 쪽(수집 API 목록 fanout 의 부모)만 실행 동안 메모리에 둔다. 나머지는 파일에만 있다
      if (keep && self.keepsPage(call, p.endpoint, p.params ?? {})) {
        const key = `${call.provider}/${call.id}`
        if (!self.pagesByCall.has(key)) self.pagesByCall.set(key, [])
        self.pagesByCall.get(key)!.push({ url: p.endpoint, request_params: p.params ?? {}, payload })
      }
      for (const l of sanitizer.labels) self.labels.push({ ...l, run_id: self.opts.store.runId, provider: call.provider, call_id: call.id, file })
      return payload
    }

    return {
      runId: this.opts.store.runId,
      period: this.opts.period,
      async get(opts) {
        const r = await fetchPage(opts)
        if (!r) return null
        rec.record_count++
        return r.payload as any
      },
      async list(opts) {
        const out: any[] = []
        await eachPage(opts, items => { for (const item of items) out.push(item) }, true)
        return out
      },
      async stream(opts, onItems) {
        let total = 0
        await eachPage(opts, items => { total += items.length; onItems(items) }, false)
        return total
      },
      record(opts) {
        const original = JSON.stringify(opts.body ?? null)
        const payload = savePage({
          endpoint: opts.endpoint, method: 'GET', params: opts.params, status: 200, original,
          body: opts.body, transform: opts.transform, rules: opts.rules, credentialRef: opts.credentialRef,
        })
        rec.record_count++
        return payload as any
      },
      partial: markPartial,
      async optional(label, fn) {
        try {
          const out = await fn()
          itemAuthStreak = 0
          return out
        } catch (err) {
          // 그 가장 대상·범위만의 인증 문제(ScopedAuthError)도 그 항목만 빼고 계속한다
          if (err instanceof ScopedAuthError) {
            markPartial(`${label}:scoped_auth`)
            rec.notes.push(err.message)
            return null
          }
          if (err instanceof CallError && (err.code === 'credential_expired' || err.code === 'clock_skew' || err.code === 'credential_invalid')) {
            throw err
          }
          // 이미 같은 자격증명으로 받은 것이 있는데 한 항목(사용자, 클라이언트)만 401 이면 그 항목만 뺀다(고객 PoC Okta OK-09)
          if (err instanceof CallError && err.kind === 'auth' && self.authOk.has(credKey)) {
            itemAuthStreak++
            // 3번 연달아면 앞서 성공한 요청을 다시 보내 토큰을 확인한다. 살아 있으면 401 이 몰린 항목들(정지 사용자 등) 탓이라 계속한다.
            // 토큰이 살아 있어도 20번 연달아면 그 끝점이 막힌 것으로 보고 이 호출만 멈춘다
            if (itemAuthStreak >= 3 && itemAuthStreak % 3 === 0 && itemAuthStreak < 20) credAlive = await credentialAlive()
            if (itemAuthStreak < 3 || (itemAuthStreak < 20 && credAlive)) {
              markPartial(`${label}:${err.code}`)
              rec.notes.push(err.message)
              return null
            }
          }
          if (!(err instanceof CallError) || err.kind === 'auth') throw err
          markPartial(`${label}:${err.code}`)
          rec.notes.push(err.message)
          return null
        }
      },
      note(text) {
        rec.notes.push(text)
      },
      cursor(stream) {
        return self.pendingCursors[stream] ?? self.cursors[stream]
      },
      setCursor(stream, state) {
        cursorUpdates[stream] = { ...state, last_success_at: self.now() }
      },
      checkpoint(stream, state) {
        const saved = { ...state, last_success_at: self.now() }
        cursorUpdates[stream] = saved
        if (self.opts.checkpointCursors) self.opts.store.writeCursors({ ...self.opts.store.readCursors(msg => self.opts.log?.(msg)), [stream]: saved })
      },
      collected(provider, callId) {
        return [...(self.pagesByCall.get(`${provider}/${callId}`) ?? [])]
      },
    }
  }
}

function nextUrl(p: Paginate, current: string, res: HttpResponse, payload: any, count: number, partial: (reason: string) => void): string | undefined {
  switch (p.kind) {
    case 'none':
      return undefined
    case 'link': {
      // Link 의 다음 쪽 주소가 경로만일 수 있다(Snowflake REST: </api/v2/results/...?page=1>). 지금 주소를 기준으로 푼다
      const next = parseNextLink(res.headers['link'])
      return next ? new URL(next, current).toString() : undefined
    }
    case 'slack': {
      const cursor = (res.body as any)?.response_metadata?.next_cursor
      return cursor ? withParam(current, p.param ?? 'cursor', cursor) : undefined
    }
    case 'google': {
      const token = (res.body as any)?.nextPageToken
      return token ? withParam(current, 'pageToken', token) : undefined
    }
    case 'd1': {
      const next = payload?.next_since_id
      const limit = Number(new URL(current).searchParams.get('limit') ?? 500)
      return count >= limit && next ? withParam(current, 'since_id', String(next)) : undefined
    }
    case 'salesforce': {
      const next = (res.body as any)?.nextRecordsUrl
      return typeof next === 'string' && next && (res.body as any)?.done === false ? new URL(next, current).toString() : undefined
    }
    case 'offset': {
      const body = res.body as any
      const isObj = body !== null && typeof body === 'object' && !Array.isArray(body)
      const isLast = isObj ? (body.isLast ?? body.last) : undefined
      const offsetKey = p.offsetParam ?? 'startAt'
      // Jira getPlans 처럼 startAt 을 무시하고 nextPageCursor 로만 넘어가는 응답: cursor 로 넘기고 startAt 은 붙이지 않는다
      const pageCursor = isObj && isLast !== true && count > 0 ? body.nextPageCursor : undefined
      if (typeof pageCursor === 'string' && pageCursor) {
        const u = new URL(current)
        u.searchParams.delete(offsetKey)
        u.searchParams.set('cursor', pageCursor)
        return u.toString()
      }
      const limitKey = p.limitParam ?? 'maxResults'
      const startAt = Number(new URL(current).searchParams.get(offsetKey) ?? 0)
      const more = Array.isArray(body) ? count >= p.pageSize
        : isLast === false || (isLast === undefined && typeof body?.total === 'number' && startAt + count < body.total)
      return more && count > 0 ? withParam(withParam(current, offsetKey, String(startAt + count)), limitKey, String(p.pageSize)) : undefined
    }
    case 'jira-token': {
      const body = res.body as any
      const token = body?.nextPageToken
      return body?.isLast !== true && typeof token === 'string' && token ? withParam(current, 'nextPageToken', token) : undefined
    }
    case 'confluence': {
      const next = (res.body as any)?._links?.next
      return typeof next === 'string' && next ? new URL(next, current).toString() : undefined
    }
    case 'confluence-v1': {
      // _links.next 는 /wiki 를 뺀 상대 경로라 그대로 이으면 주소가 틀린다(OAuth 게이트웨이 주소도).
      // next 의 start·limit 만 지금 주소에 옮긴다. startDate·endDate 같은 조건은 지금 주소의 것이 남는다
      const next = (res.body as any)?._links?.next
      if (typeof next !== 'string' || !next) {
        // 다음 쪽 표시가 없는데 쪽이 꽉 찼다. 더 있는지 모르니 full 로 두지 않는다
        if (count >= p.pageSize) partial('confluence_page_full_without_next')
        return undefined
      }
      let to: URL
      try { to = new URL(next, 'https://confluence.invalid') } catch { partial('confluence_next_invalid'); return undefined }
      const now = new URL(current)
      const start = to.searchParams.get('start') ?? ''
      if (to.origin !== 'https://confluence.invalid' && to.origin !== now.origin) { partial('confluence_next_outside_collection'); return undefined }
      if (!now.pathname.endsWith(to.pathname)) { partial('confluence_next_outside_collection'); return undefined }
      if (!/^\d+$/.test(start) || Number(start) <= Number(now.searchParams.get('start') ?? 0)) { partial('confluence_next_not_advancing'); return undefined }
      const limit = to.searchParams.get('limit')
      return withParam(withParam(current, 'start', start), 'limit', limit && /^\d+$/.test(limit) ? limit : String(p.pageSize))
    }
    case 'aws': {
      const pld = payload as any
      switch (p.style) {
        case 'iam': {
          const isTruncated = pld?.IsTruncated === true || pld?.IsTruncated === 'true'
          const marker = pld?.Marker
          return isTruncated && typeof marker === 'string' && marker ? withParam(current, 'Marker', marker) : undefined
        }
        case 'ec2': {
          const token = pld?.NextToken ?? pld?.nextToken
          return typeof token === 'string' && token ? withParam(current, 'NextToken', token) : undefined
        }
        case 'rds': {
          const marker = pld?.Marker ?? pld?.marker
          return typeof marker === 'string' && marker ? withParam(current, 'Marker', marker) : undefined
        }
        case 'lambda': {
          const marker = (res.body as any)?.NextMarker ?? pld?.NextMarker
          return typeof marker === 'string' && marker ? withParam(current, 'Marker', marker) : undefined
        }
        case 's3': {
          const token = pld?.ContinuationToken ?? pld?.ListAllMyBucketsResult?.ContinuationToken
          return typeof token === 'string' && token ? withParam(current, 'continuation-token', token) : undefined
        }
      }
      return undefined
    }
    case 'atlassian-admin': {
      const next = (res.body as any)?.links?.next
      if (typeof next !== 'string' || !next) return undefined
      // v2 조직 API(디렉터리·사용자·그룹)는 links.next 에 주소가 아니라 커서 값만 준다(공식 문서 예시 "kloHX1ZQVasDAkx_P48NYQ"). 그 값을 cursor 로 붙인다
      if (/^[A-Za-z0-9_=-]+$/.test(next)) return withParam(current, 'cursor', next)
      const now = new URL(current), to = new URL(next, current)
      if (to.origin !== now.origin || to.pathname !== now.pathname || to.username || to.password) throw new Error('atlassian_admin_next_outside_collection')
      // limit 도 다시 붙인다: links.next 는 cursor 만 주고, 빠지면 둘째 쪽부터 기본 30건이 된다(2026-11-19 AT-90 실측)
      for (const k of ['from', 'to', 'limit']) { const v = now.searchParams.get(k); if (v !== null && !to.searchParams.has(k)) to.searchParams.set(k, v) }
      return to.toString()
    }
    case 'graph': {
      const next = (res.body as any)?.['@odata.nextLink']
      if (typeof next !== 'string' || !next) return undefined
      try {
        const u = new URL(next)
        return u.protocol === 'https:' && u.hostname === 'graph.microsoft.com' ? u.toString() : undefined
      } catch {
        return undefined
      }
    }
    case 'o365-mgmt': {
      const next = res.headers['nextpageuri'] ?? res.headers['NextPageUri']
      if (typeof next !== 'string' || !next) return undefined
      try {
        const u = new URL(next)
        return u.protocol === 'https:' && u.hostname === 'manage.office.com' ? u.toString() : undefined
      } catch {
        return undefined
      }
    }
  }
}

export function withParam(url: string, key: string, value: string): string {
  const u = new URL(url)
  u.searchParams.set(key, value)
  return u.toString()
}

export function buildUrl(base: string, query: Record<string, string | number | boolean | undefined> = {}): string {
  const u = new URL(base)
  for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v))
  return u.toString()
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}

function collectApiWarnings(
  provider: Provider,
  req: HttpRequest,
  res: HttpResponse,
  rec: CallRecord,
  parsedPayload?: unknown,
): void {
  const found: string[] = []
  for (const h of ['deprecation', 'sunset', 'warning'] as const) {
    const val = findHeader(res.headers, h)
    if (val) found.push(`header:${h}=${val.slice(0, 200)}`)
  }
  const requestedGhVer = findHeader(req.headers, 'x-github-api-version')
  const selectedGhVer = findHeader(res.headers, 'x-github-api-version-selected')
  if (requestedGhVer && selectedGhVer && selectedGhVer !== requestedGhVer) {
    found.push(`header:x-github-api-version-selected=${selectedGhVer.slice(0, 200)}`)
  }
  if (provider === 'slack') {
    let body: any = parsedPayload !== undefined ? parsedPayload : res.body
    if (typeof body === 'string') {
      try { body = JSON.parse(body) } catch { body = null }
    }
    if (body && typeof body === 'object') {
      if (typeof body.warning === 'string' && body.warning.trim()) {
        for (const part of body.warning.split(',')) {
          const code = part.trim()
          if (code) found.push(`slack:${code}`)
        }
      }
      const metaWarnings = body.response_metadata?.warnings
      if (Array.isArray(metaWarnings)) {
        for (const w of metaWarnings) {
          if (typeof w === 'string' && w.trim()) found.push(`slack:${w.trim()}`)
        }
      }
    }
  }
  if (found.length === 0) return
  const merged = new Set([...(rec.api_warnings ?? []), ...found])
  rec.api_warnings = [...merged].sort().slice(0, 20)
}

function stripQuery(url: string): string {
  return url.split('?')[0]
}

function paramsText(params?: Record<string, unknown>): string {
  return params && Object.keys(params).length ? ` ${JSON.stringify(params)}` : ''
}

const ICON: Record<Completeness, string> = { full: '✓', partial: '◐', best_effort: '◐', failed: '✗', skipped: '–' }

export function formatCall(r: CallRecord): string {
  const head = `${ICON[r.completeness]} [${r.provider}] ${r.call_id} — ${r.title}: ${r.completeness}, ${r.record_count}건 / ${r.pages}쪽`
  const lines = [head]
  for (const reason of r.reasons) lines.push(`    사유: ${reason}`)
  if (r.notes.length) lines.push(`    기록 ${r.notes.length}건 (예: ${r.notes[0]})`)
  return lines.join('\n')
}
