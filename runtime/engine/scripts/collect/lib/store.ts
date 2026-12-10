/**
 * 수집 결과 저장 (계획서 7.1·7.2절). 전부 collected/ 아래, git 제외.
 *
 *   raw/<run_id>/<provider>/<call_id>-<page>.json   응답 한 페이지 = 파일 하나 (봉투 + 정리된 payload)
 *   runs/<run_id>.json                              실행 기록 (호출마다 한 행)
 *   cursors.json                                    로그 스트림별 커서
 *   labels/correlation.json                         정답 라벨 (D-12)
 *
 * dir 가 null 이면 메모리에만 둔다 (테스트).
 */
import fs from 'fs'
import path from 'path'
import { randomBytes } from 'node:crypto'
import type { LabelHit, SanitizeStats } from './sanitize'

export type Provider = 'github' | 'okta' | 'slack' | 'gws' | 'salesforce' | 'atlassian' | 'worker' | 'aws' | 'gcp' | 'microsoft' | 'onepassword' | 'snowflake' | 'vercel'
export type Completeness = 'full' | 'partial' | 'best_effort' | 'failed' | 'skipped'

export interface Envelope {
  provider: Provider
  call_id: string
  page: number
  method: string
  /** 쿼리까지 포함한 호출 주소. 인증 정보는 URL 에 싣지 않는다 */
  endpoint: string
  request_params: Record<string, unknown>
  collected_at: string
  http_status: number
  /** 정리 전 응답 본문의 sha256 (무결성 확인용. 되돌릴 수 없다) */
  response_sha256: string
  /** 저장한 payload(JSON 직렬화)의 sha256 */
  payload_sha256: string
  collector_version: string
  /** 자격증명 ID 만 (CRED-GH-01 등) */
  credential_ref: string
  sanitization: SanitizeStats
  /** 재생(이어 받기) 일치 확인용: 요청과 현재 자격증명의 로컬 HMAC */
  request_key?: string
  /** 저장된 payload 가 transform·Sanitizer 를 거치지 않아 원래 응답 본문과 같으면 true */
  replayable?: boolean
  /** 재생 시 페이지 넘김에 필요한 안전 응답 헤더 (link, nextpageuri) */
  response_headers?: Record<string, string>
  /**
   * 수집 API 목록 호출(scripts/collect/api-list)이 실행한 IR operation. 손으로 쓴 호출에는 없다.
   * 정규화기는 이 값과 엔드포인트가 맞을 때만 Profile binding 의 operation 으로 이 페이지를 읽는다
   */
  operation?: EnvelopeOperation
  payload: unknown
}

export interface EnvelopeOperation {
  /** IR operation ID (예: op:okta_management_openapi:listUsers) */
  id: string
  /** 호출 주소를 만든 경로 템플릿 (호스트 제외, 예: /api/v1/users/{userId}/factors) */
  path_template: string
  /** 수집 API 목록 항목 ID */
  registry_id: string
}

export interface CallRecord {
  run_id: string
  call_id: string
  provider: Provider
  title: string
  started_at: string
  finished_at?: string
  http_status?: number
  pages: number
  record_count: number
  next_cursor?: string | null
  rate_limit_remaining?: number | null
  error_code?: string | null
  completeness: Completeness
  /** partial·failed·skipped 의 사유 (예: bot_not_member, scope_not_granted) */
  reasons: string[]
  /** 404 처럼 기록만 하고 넘어간 것 */
  notes: string[]
  /** 응답 헤더(Deprecation·Sunset·Warning·버전 불일치)와 Slack warnings 기록 */
  api_warnings?: string[]
}

export interface RunRecord {
  run_id: string
  collector_version: string
  started_at: string
  finished_at?: string
  ended?: 'complete' | 'stopped' | 'time_limit'
  interrupted_runs?: string[]
  args: Record<string, unknown>
  period: { since: string; until: string }
  calls: CallRecord[]
}

export interface CursorState {
  cursor: string | null
  last_success_at: string
  last_event_at: string | null
}

export interface LabelEntry extends LabelHit {
  run_id: string
  provider: Provider
  call_id: string
  file: string
}

/**
 * 이름 바꾸기로 덮어쓴다. Windows 에서는 대상 파일을 다른 프로세스(백신, 동기화)가 잠깐 잡고 있으면 EPERM·EBUSY·EACCES 가 난다
 * (cursors.json 을 500번 덮어쓰면 14번, 2026-12-06 실측). 잠깐 쉬었다 다시 하고, 끝내 안 되면 오류를 낸다
 */
function renameOver(tmp: string, file: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= 20 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}

export class CollectStore {
  /** 메모리 모드에서 쓴 파일 (테스트가 들여다본다) */
  memory = new Map<string, string>()
  private pageCounters = new Map<string, number>()

  constructor(public dir: string | null, public runId: string) {}

  replayKey(): Buffer | null {
    if (!this.dir) return null
    const file = path.join(this.dir, '.replay-key')
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      try {
        fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 })
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return null
      }
      const key = fs.readFileSync(file)
      return key.length === 32 ? key : null
    } catch {
      return null
    }
  }

  private write(rel: string, data: unknown): string {
    const text = JSON.stringify(data, null, 2) + '\n'
    if (!this.dir) {
      this.memory.set(rel, text)
      return rel
    }
    const file = path.join(this.dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // 임시 파일에 쓰고 이름을 바꾼다. 쓰는 도중 죽어도 반쯤 쓴 JSON(쪽, cursors.json)이 남지 않는다
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, text)
    renameOver(tmp, file)
    return rel
  }

  private read<T>(rel: string, fallback: T): T {
    if (!this.dir) {
      if (!this.memory.has(rel)) return fallback
      try {
        return JSON.parse(this.memory.get(rel)!) as T
      } catch (err) {
        throw new Error(`JSON 파싱 실패 (${rel}): ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const file = path.join(this.dir, rel)
    if (!fs.existsSync(file)) return fallback
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T
    } catch (err) {
      throw new Error(`JSON 파싱 실패 (${file}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  nextPage(provider: Provider, callId: string): number {
    const key = `${provider}/${callId}`
    const n = (this.pageCounters.get(key) ?? 0) + 1
    this.pageCounters.set(key, n)
    return n
  }

  writeRaw(env: Envelope): string {
    const name = `${env.call_id}-${String(env.page).padStart(4, '0')}.json`
    return this.write(path.posix.join('raw', this.runId, env.provider, name), env)
  }

  /** 이전 실행의 원본 쪽 파일을 새 실행 폴더로 하드링크(실패 시 복사)한다 */
  linkOrCopyRaw(srcFile: string, provider: Provider, callId: string): string {
    const page = this.nextPage(provider, callId)
    const name = `${callId}-${String(page).padStart(4, '0')}.json`
    const rel = path.posix.join('raw', this.runId, provider, name)
    if (!this.dir) {
      this.memory.set(rel, fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8') : '{}')
      return rel
    }
    const dst = path.join(this.dir, rel)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    try {
      fs.linkSync(srcFile, dst)
    } catch {
      fs.copyFileSync(srcFile, dst)
    }
    return rel
  }

  readRuns(): RunRecord[] {
    if (!this.dir) return []
    const runsDir = path.join(this.dir, 'runs')
    if (!fs.existsSync(runsDir)) return []
    const out: RunRecord[] = []
    for (const f of fs.readdirSync(runsDir).filter(f => f.endsWith('.json')).sort()) {
      try {
        out.push(JSON.parse(fs.readFileSync(path.join(runsDir, f), 'utf8')) as RunRecord)
      } catch {
        // 깨진 실행 기록은 건너뛴다
      }
    }
    return out
  }

  findResumableRun(provider: Provider, callIds: string[], maxAgeHours: number, nowMs: number): RunRecord | null {
    if (!this.dir || maxAgeHours <= 0) return null
    const maxAgeMs = maxAgeHours * 3600_000
    const callSet = new Set(callIds)
    const runs = this.readRuns().reverse()
    for (const r of runs) {
      if (r.run_id === this.runId) continue
      const matchesProvider = r.calls.some(c => c.provider === provider) || (Array.isArray(r.args?.only) && r.args.only.includes(provider))
      if (!matchesProvider) continue
      if (callSet.size > 0 && r.calls.length > 0 && !r.calls.some(c => c.provider === provider && callSet.has(c.call_id))) continue
      if (r.ended === 'complete') return null
      if (r.finished_at && !r.ended) return null
      const startedMs = Date.parse(r.started_at)
      if (!Number.isFinite(startedMs) || nowMs - startedMs > maxAgeMs) return null
      return r
    }
    return null
  }

  writeRun(run: RunRecord): void {
    this.write(path.posix.join('runs', `${run.run_id}.json`), run)
  }

  readCursors(onBroken?: (message: string) => void): Record<string, CursorState> {
    try {
      return this.read('cursors.json', {} as Record<string, CursorState>)
    } catch (err) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const brokenRel = `cursors.json.broken-${stamp}`
      if (!this.dir) {
        const raw = this.memory.get('cursors.json')
        if (raw !== undefined) {
          this.memory.set(brokenRel, raw)
          this.memory.delete('cursors.json')
        }
      } else {
        const file = path.join(this.dir, 'cursors.json')
        const brokenFile = path.join(this.dir, brokenRel)
        if (fs.existsSync(file)) renameOver(file, brokenFile)
      }
      onBroken?.(`[경고] 깨진 cursors.json 을 ${brokenRel} 로 옮기고 빈 커서({})로 계속합니다 (${err instanceof Error ? err.message : String(err)})`)
      return {}
    }
  }

  writeCursors(cursors: Record<string, CursorState>): void {
    this.write('cursors.json', cursors)
  }

  /** 라벨은 실행이 거듭돼도 쌓는다. 같은 (상관 ID, 파일, 경로) 는 한 번만 */
  appendLabels(entries: LabelEntry[]): void {
    if (!entries.length) return
    const rel = path.posix.join('labels', 'correlation.json')
    const existing = this.read<{ entries: LabelEntry[] }>(rel, { entries: [] })
    const seen = new Set(existing.entries.map(e => `${e.correlation_id}|${e.file}|${e.json_path}`))
    for (const e of entries) {
      const key = `${e.correlation_id}|${e.file}|${e.json_path}`
      if (!seen.has(key)) {
        existing.entries.push(e)
        seen.add(key)
      }
    }
    this.write(rel, existing)
  }
}
