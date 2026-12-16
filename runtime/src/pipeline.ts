/**
 * 수집 → 정규화 → 판정·게시. 감사 로그는 기업 Splunk 에서 조회 때 읽는다(src/logs.ts). 수집은 엔진 CLI 를 자식 프로세스로, 정규화는 엔진 함수를 같은 프로세스에서 돌린다.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { Credentials } from '../engine/scripts/collect/config.ts'
import { saveEnvValues } from './env.ts'
import { buildNormalizeChildArgv, formatHeapLimitLog } from './heap.ts'
import { fetchTransport } from '../engine/scripts/collect/lib/http.ts'
import { selectCalls } from '../engine/scripts/collect/run.ts'
import { getHead, pruneSnapshots, SNAPSHOT_TABLES, ACCESS_V2_TABLES } from '../engine/scripts/loader/snapshot.ts'
import { collectorConfig, missingIdentifiers } from './collectorConfig.ts'
import type { LocalDb } from './db.ts'
import { clearLogCache } from './logs.ts'
import { COLLECTED_DIR, DATA_DIR, DATASETS_DIR, DB_FILE, ENGINE_DIR, ENV_FILE, HOME, IM_MODEL_DIR, SAMPLE_DIR } from './paths.ts'
import { publishCollectionDataset, publishDataset, type PublishResult } from './publish.ts'
import { prepareStandards } from './standards.ts'
import { readRuns } from './status.ts'
import { listGitHubOrganizations, resolveGithubAppPem, resolveSlackTeamId } from './oauth.ts'
import type { RunRecord } from '../engine/scripts/collect/lib/store.ts'
// @ts-expect-error 엔진 정규화기는 JS(.mjs)라 타입이 없다
import { normalizeProfiles } from '../engine/scripts/collect/profile-binding/runner/normalize.mjs'
// @ts-expect-error 위와 같다
import { parseOptions } from '../engine/scripts/collect/profile-binding/runner/options.mjs'
import { dashProvider } from '../engine/scripts/collect/profile-binding/runner/provider-map.mjs'

type Log = (line: string) => void

export class CollectionCancelledError extends Error {
  constructor(message = '수집이 사용자에 의해 중지되었습니다.') {
    super(message)
    this.name = 'CollectionCancelledError'
  }
}

/**
 * 수집 단계의 부드러운 중지(받은 데까지 게시)와 정규화/게시 단계의 즉시 취소(게시 안 함)를 구분한다.
 */
export class CollectStopController {
  private _softStopped = false
  private _abortController = new AbortController()
  private _softListeners = new Set<() => void>()

  get softStopped(): boolean {
    return this._softStopped
  }

  get aborted(): boolean {
    return this._abortController.signal.aborted
  }

  get signal(): AbortSignal {
    return this._abortController.signal
  }

  requestSoftStop(): void {
    if (this._softStopped) return
    this._softStopped = true
    for (const cb of this._softListeners) cb()
  }

  abort(): void {
    this._abortController.abort()
  }

  onSoftStop(cb: () => void): () => void {
    if (this._softStopped) {
      cb()
      return () => {}
    }
    this._softListeners.add(cb)
    return () => this._softListeners.delete(cb)
  }
}

export function linkOrCopyFile(src: string, dst: string, linkFn: (s: string, d: string) => void = fs.linkSync): void {
  try {
    linkFn(src, dst)
  } catch {
    fs.copyFileSync(src, dst)
  }
}

const GB = 1024 ** 3

function checkDiskSpace(targetDir: string, log: Log, statfsFn: typeof fs.statfsSync = fs.statfsSync, minimumBytes = 2 * GB): void {
  fs.mkdirSync(targetDir, { recursive: true })
  const st = statfsFn(targetDir)
  const freeBytes = Number(st.bavail) * Number(st.bsize)
  const freeGb = (freeBytes / GB).toFixed(1)
  if (freeBytes < minimumBytes) {
    throw new Error(`디스크 여유가 ${freeGb}GB 라 시작하지 않습니다. 데이터 폴더(${targetDir}) 디스크를 비워 주세요`)
  }
  if (freeBytes < 10 * GB) {
    log(`경고: 데이터 폴더(${targetDir}) 디스크 여유가 ${freeGb}GB 입니다`)
  }
}

export async function cleanupDatasetDirs(local: LocalDb, currentRunId: string | null, log?: Log): Promise<void> {
  if (!fs.existsSync(DATASETS_DIR)) return
  const keep = new Set<string>(['sample', 'empty'])
  if (currentRunId) keep.add(currentRunId)
  let usedSnapshotQuery = false
  try {
    const res = await local.exec.query<{ dataset_name?: string | null }>(`SELECT dataset_name FROM graph_snapshots WHERE status = 'ready'`)
    for (const row of res.rows) {
      if (typeof row.dataset_name === 'string' && row.dataset_name.startsWith('collected/')) {
        keep.add(row.dataset_name.slice('collected/'.length))
        usedSnapshotQuery = true
      }
    }
  } catch {
    // fallback below
  }
  const entries = fs.readdirSync(DATASETS_DIR, { withFileTypes: true }).filter(e => e.isDirectory())
  if (!usedSnapshotQuery && entries.length > 3) {
    const sorted = entries
      .filter(e => !keep.has(e.name))
      .map(e => ({ name: e.name, mtime: fs.statSync(path.join(DATASETS_DIR, e.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
    for (const item of sorted.slice(0, 3)) keep.add(item.name)
  }
  for (const entry of entries) {
    if (keep.has(entry.name)) continue
    try {
      fs.rmSync(path.join(DATASETS_DIR, entry.name), { recursive: true, force: true })
    } catch (err) {
      log?.(`경고: 옛 데이터셋 폴더(${entry.name}) 삭제 실패 (${err instanceof Error ? err.message : String(err)})`)
    }
  }
}

export async function maybeVacuumDb(local: LocalDb, log: Log, statfsFn: typeof fs.statfsSync = fs.statfsSync): Promise<void> {
  if (!fs.existsSync(DB_FILE)) return
  try {
    const [pcRes, flRes, psRes] = await Promise.all([
      local.exec.query<{ page_count?: number }>('PRAGMA page_count'),
      local.exec.query<{ freelist_count?: number }>('PRAGMA freelist_count'),
      local.exec.query<{ page_size?: number }>('PRAGMA page_size'),
    ])
    const pageCount = Number(pcRes[0]?.page_count ?? 0)
    const freelistCount = Number(flRes[0]?.freelist_count ?? 0)
    const pageSize = Number(psRes[0]?.page_size ?? 4096)
    if (pageCount <= 0 || freelistCount / pageCount <= 0.25) return
    const dbSize = fs.statSync(DB_FILE).size
    const st = statfsFn(DATA_DIR)
    const freeBytes = Number(st.bavail) * Number(st.bsize)
    if (freeBytes < dbSize) {
      log(`경고: 디스크 여유가 DB 크기(${(dbSize / GB).toFixed(1)}GB)보다 작아 VACUUM 을 건너뜁니다`)
      return
    }
    await local.exec.query('VACUUM')
    const reclaimedGb = ((freelistCount * pageSize) / GB).toFixed(2)
    log(`VACUUM 으로 ${reclaimedGb}GB 정리`)
  } catch (err) {
    log(`경고: SQLite VACUUM 실패 (${err instanceof Error ? err.message : String(err)})`)
  }
}

/**
 * 2단계(로그 수집)로 분리할 감사 로그 및 후행 의존 호출 ID 목록.
 * 엔진에 별도 "로그 호출" 메타데이터가 없으므로, 엔진에 감사 로그 호출이 추가되면 이 목록도 함께 갱신해야 한다.
 * (SL-13·SL-15는 SL-11이 채우는 state.idpUsergroups·state.auditUsergroups에 의존하므로 같은 실행에 둔다.)
 */
export const AUDIT_LOG_CALL_IDS = new Set([
  'SL-11',
  'SL-13',
  'SL-15',
  'OK-12',
  'GW-10',
  'M365-16',
  'M365-17',
  'GH-17',
  'GH-19',
  'SF-90',
  'OP-03',
  'AT-90',
  'JI-90',
  'CF-90',
])

export function planTwoPhaseCalls(env: Record<string, string>, only?: string): {
  providers: string[]
  allCalls: string[]
  configCalls: string[]
  logCalls: string[]
  configCallsByProvider: Record<string, string[]>
  logCallsByProvider: Record<string, string[]>
} {
  const creds = new Credentials(env, path.dirname(ENV_FILE))
  const onlyArr = only ? only.split(',').map(s => s.trim()).filter(Boolean) : undefined
  // 엔진 CLI(run.ts 기본값 --full, apiList 포함)와 동일한 호출 목록(RG-* 포함)을 만든다
  const calls = selectCalls({ config: collectorConfig(env), creds, transport: fetchTransport }, onlyArr, undefined, { apiList: true })
  const providers = new Set<string>()
  const allCalls: string[] = []
  const configCalls: string[] = []
  const logCalls: string[] = []
  const configCallsByProvider: Record<string, string[]> = {}
  const logCallsByProvider: Record<string, string[]> = {}
  for (const c of calls) {
    allCalls.push(c.id)
    if (AUDIT_LOG_CALL_IDS.has(c.id)) {
      logCalls.push(c.id)
      ;(logCallsByProvider[c.provider] ??= []).push(c.id)
    } else {
      configCalls.push(c.id)
      ;(configCallsByProvider[c.provider] ??= []).push(c.id)
    }
    let unavailable: string | null = null
    try { unavailable = c.unavailable?.() ?? null } catch (err) { unavailable = String(err) }
    if (!unavailable) providers.add(c.provider)
  }
  return { providers: [...providers], allCalls, configCalls, logCalls, configCallsByProvider, logCallsByProvider }
}

/** 수집은 엔진 CLI 를 자식 프로세스로 돌린다. 배포 zip 에는 미리 묶은 dist/collect.mjs 가 있고, 저장소에서는 engine 원본을 tsx 로 돌린다 */
export async function runCollector(
  args: string[],
  log: Log,
  extraEnv: Record<string, string> = {},
  signal?: AbortSignal,
  stopController?: CollectStopController,
): Promise<void> {
  if (signal?.aborted || stopController?.aborted) throw new CollectionCancelledError()
  const bundled = path.join(HOME, 'dist', 'collect.mjs')
  const source = path.join(ENGINE_DIR, 'scripts', 'collect', 'run.ts')
  const baseArgv = fs.existsSync(bundled) ? [bundled, ...args] : ['--import', 'tsx', source, ...args]
  const heap = buildNormalizeChildArgv(baseArgv)
  log(formatHeapLimitLog(heap))
  const argv = heap.argv
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, argv, { stdio: ['pipe', 'pipe', 'pipe'], cwd: HOME, env: { ...process.env, ...extraEnv, AEGI_HOME: HOME } })
    let cancelled = false
    let softKillTimer: ReturnType<typeof setTimeout> | null = null
    const onAbort = () => {
      cancelled = true
      if (softKillTimer) { clearTimeout(softKillTimer); softKillTimer = null }
      try {
        child.kill()
      } catch {
        // pass
      }
    }
    const offSoftStop = stopController?.onSoftStop(() => {
      try {
        if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
          child.stdin.write('stop\n')
        }
      } catch {
        // pass
      }
      if (!softKillTimer) {
        softKillTimer = setTimeout(() => {
          try {
            child.kill()
          } catch {
            // pass
          }
        }, 30_000)
        softKillTimer.unref()
      }
    })
    signal?.addEventListener('abort', onAbort, { once: true })
    const abortSig = stopController?.signal
    abortSig?.addEventListener('abort', onAbort, { once: true })

    const rlOut = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
    rlOut.on('line', line => log(line))
    const rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity })
    rlErr.on('line', line => log(line))

    const cleanupListeners = () => {
      if (softKillTimer) { clearTimeout(softKillTimer); softKillTimer = null }
      signal?.removeEventListener('abort', onAbort)
      abortSig?.removeEventListener('abort', onAbort)
      offSoftStop?.()
    }

    child.on('error', err => {
      cleanupListeners()
      rlOut.close(); rlErr.close()
      reject(cancelled || signal?.aborted || abortSig?.aborted ? new CollectionCancelledError() : err)
    })
    child.on('close', code => {
      cleanupListeners()
      if (cancelled || signal?.aborted || abortSig?.aborted) {
        reject(new CollectionCancelledError())
        return
      }
      // 종료 코드 1 은 일부 호출 실패, 3 은 부드러운 중지/시간 상한이다. 받은 것만으로 계속한다
      if (code !== 0 && code !== 1 && code !== 3) reject(new Error(`수집이 실패했다 (종료 코드 ${code})`))
      else resolve()
    })
  })
}

async function deleteIntermediateSnapshot(local: LocalDb, snapshotId: string, restorePrevSnapshotId: string | null): Promise<void> {
  await local.exec.query(`UPDATE graph_head SET previous_snapshot_id = ? WHERE name = 'current'`, [restorePrevSnapshotId])
  const statements = [...SNAPSHOT_TABLES, ...ACCESS_V2_TABLES].map(t => ({ sql: `DELETE FROM ${t} WHERE snapshot_id = ?`, params: [snapshotId] }))
  const existing = await local.exec.query<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('compliance_scope', 'compliance_scope_runs')`,
  )
  for (const row of existing) {
    statements.push({ sql: `DELETE FROM ${row.name} WHERE snapshot_id = ?`, params: [snapshotId] })
  }
  statements.push({ sql: `DELETE FROM graph_snapshots WHERE id = ?`, params: [snapshotId] })
  await local.exec.batch(statements)
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err: any) {
    return err?.code === 'EPERM'
  }
}

function acquireCollectLock(lockFile: string): void {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true })
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockFile, 'wx')
      try {
        fs.writeFileSync(fd, payload, 'utf8')
      } finally {
        fs.closeSync(fd)
      }
      return
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err
      let existing: { pid?: unknown; startedAt?: unknown } | null = null
      try {
        existing = JSON.parse(fs.readFileSync(lockFile, 'utf8'))
      } catch {
        // 깨진 잠금 파일은 죽은 것으로 보고 지운다
      }
      if (existing && typeof existing.pid === 'number' && existing.pid > 0 && isPidAlive(existing.pid)) {
        const started = typeof existing.startedAt === 'string' ? existing.startedAt : '알 수 없음'
        throw new Error(`다른 수집이 실행 중입니다 (pid ${existing.pid}, ${started})`)
      }
      fs.rmSync(lockFile, { force: true })
    }
  }
  throw new Error(`수집 잠금 파일을 만들 수 없습니다: ${lockFile}`)
}

export interface CollectPublishHooks {
  runCollector?: typeof runCollector
  normalizeAndPublish?: typeof normalizeAndPublish
  getHead?: typeof getHead
  deleteIntermediateSnapshot?: typeof deleteIntermediateSnapshot
  pruneSnapshots?: typeof pruneSnapshots
  statfsSync?: typeof fs.statfsSync
  /** 시험용: 정규화 코드 지문을 바꿔 넣는다 */
  normalizerFingerprint?: () => string
}

export interface FailedPublishProvider {
  provider: string
  stage: 'config' | 'log'
  reason: string
}

/** 시간 상한에 걸려 받은 데까지만 게시한 SaaS 단계 (수집 완료 화면이 알린다) */
export interface TimeLimitedProvider {
  provider: string
  stage: 'config' | 'log'
  minutes: number
  /** 끝난 호출 수(full·partial). 일부만 받은 호출도 센다 */
  doneCalls: number
  totalCalls: number
  notStartedCalls: number
  /** 다음 수집이 받은 데부터 이어 받는가 (이어 받기가 꺼져 있으면 false) */
  resume: boolean
}

export type CollectPublishResult = PublishResult & {
  failedProviders?: FailedPublishProvider[]
  timeLimitedProviders?: TimeLimitedProvider[]
}

export const DEFAULT_COLLECT_TIME_LIMIT_MINUTES = 120

export type TimeLimitSource = 'provider' | 'global' | 'default'

export interface TimeLimitSetting {
  minutes: number
  source: TimeLimitSource
}

function parseTimeLimitValue(
  raw: string | undefined,
  key: string,
  source: Exclude<TimeLimitSource, 'default'>,
  log?: Log,
  warnedKeys?: Set<string>,
): TimeLimitSetting | 'off' | 'unset' {
  const trimmed = raw?.trim()
  if (trimmed === undefined || trimmed === '') return 'unset'
  if (trimmed === '0' || trimmed.toLowerCase() === 'off') return 'off'
  const n = Number(trimmed)
  const floored = Math.floor(n)
  if (!Number.isFinite(n) || floored <= 0) {
    if (!warnedKeys?.has(key)) {
      warnedKeys?.add(key)
      log?.(`경고: ${key} 값 "${trimmed}" 를 읽지 못해 무시합니다`)
    }
    return 'unset'
  }
  return { minutes: floored, source }
}

export type PublishOnFailPolicy = 'keep-previous' | 'exclude' | 'stop'

const VALID_PUBLISH_ON_FAIL = new Set<PublishOnFailPolicy>(['keep-previous', 'exclude', 'stop'])

function parsePublishOnFail(raw: string): PublishOnFailPolicy | undefined {
  const normalized = raw.trim().toLowerCase()
  return VALID_PUBLISH_ON_FAIL.has(normalized as PublishOnFailPolicy) ? (normalized as PublishOnFailPolicy) : undefined
}

/**
 * 한 SaaS 의 게시가 실패했을 때의 대응 정책을 결정한다.
 * 우선순위: CLI `--on-fail` → `AEGI_PUBLISH_ON_FAIL_<PROVIDER>` → `AEGI_PUBLISH_ON_FAIL` → 기본값(`keep-previous`).
 */
export function resolvePublishOnFail(
  env: Record<string, string | undefined>,
  provider: string,
  cliValue?: string,
  warn?: Log,
): PublishOnFailPolicy {
  if (cliValue !== undefined) {
    const parsed = parsePublishOnFail(cliValue)
    if (!parsed) {
      throw new Error(`모르는 --on-fail 값 "${cliValue}". keep-previous, exclude, stop 중 하나를 씁니다`)
    }
    return parsed
  }

  const providerKey = `AEGI_PUBLISH_ON_FAIL_${provider.toUpperCase()}`
  const rawProvider = process.env[providerKey] ?? env[providerKey]
  if (rawProvider !== undefined && rawProvider.trim() !== '') {
    const parsed = parsePublishOnFail(rawProvider)
    if (parsed) return parsed
    warn?.(`경고: ${providerKey} 값 "${rawProvider.trim()}" 을 모릅니다. keep-previous 를 씁니다`)
    return 'keep-previous'
  }

  const globalKey = 'AEGI_PUBLISH_ON_FAIL'
  const rawGlobal = process.env[globalKey] ?? env[globalKey]
  if (rawGlobal !== undefined && rawGlobal.trim() !== '') {
    const parsed = parsePublishOnFail(rawGlobal)
    if (parsed) return parsed
    warn?.(`경고: ${globalKey} 값 "${rawGlobal.trim()}" 을 모릅니다. keep-previous 를 씁니다`)
    return 'keep-previous'
  }

  return 'keep-previous'
}

/**
 * SaaS 한 단계 수집의 시간 상한(분)과 출처를 결정한다.
 * 우선순위: AEGI_COLLECT_TIME_LIMIT_MINUTES_<PROVIDER> → AEGI_COLLECT_TIME_LIMIT_MINUTES → 기본값(120분).
 */
export function providerTimeLimitMinutes(
  env: Record<string, string>,
  provider: string,
  log?: Log,
  warnedKeys?: Set<string>,
): TimeLimitSetting | undefined {
  const providerKey = `AEGI_COLLECT_TIME_LIMIT_MINUTES_${provider.toUpperCase()}`
  const providerParsed = parseTimeLimitValue(env[providerKey] ?? process.env[providerKey], providerKey, 'provider', log, warnedKeys)
  if (providerParsed === 'off') return undefined
  if (providerParsed !== 'unset') return providerParsed

  const globalKey = 'AEGI_COLLECT_TIME_LIMIT_MINUTES'
  const globalParsed = parseTimeLimitValue(env[globalKey] ?? process.env[globalKey], globalKey, 'global', log, warnedKeys)
  if (globalParsed === 'off') return undefined
  if (globalParsed !== 'unset') return globalParsed

  return { minutes: DEFAULT_COLLECT_TIME_LIMIT_MINUTES, source: 'default' }
}

export async function collectAndPublish(
  local: LocalDb,
  env: Record<string, string>,
  log: Log,
  opts: { only?: string; resume?: boolean; onFail?: string; signal?: AbortSignal; stopController?: CollectStopController; hooks?: CollectPublishHooks } = {},
): Promise<CollectPublishResult> {
  if (opts.onFail !== undefined) {
    resolvePublishOnFail(env, '', opts.onFail)
  }
  const effectiveSignal = opts.stopController?.signal ?? opts.signal
  if (effectiveSignal?.aborted) throw new CollectionCancelledError()

  const statfsFn = opts.hooks?.statfsSync ?? fs.statfsSync
  checkDiskSpace(DATA_DIR, log, statfsFn)

  const lockFile = path.join(DATA_DIR, 'collect.lock')
  acquireCollectLock(lockFile)
  try {

  const onlySet = opts.only ? new Set(opts.only.split(',').map(s => s.trim()).filter(Boolean)) : null
  // GitHub 토큰은 있는데 조직이 비어 있으면 소속 조직 자동 감지 및 채움
  if ((!onlySet || onlySet.has('github')) && (env.GITHUB_OWNER_TOKEN || env.GITHUB_COLLECTOR_OAUTH_TOKEN)) {
    if (!env.GITHUB_ORG && !env.GITHUB_ORGS) {
      try {
        const res = await listGitHubOrganizations(env)
        if (res.ok && res.orgs.length > 0) {
          const orgLogins = res.orgs.map(o => o.login).join(',')
          saveEnvValues({ GITHUB_ORG: orgLogins, GITHUB_ORGS: orgLogins }, env)
          log(`GitHub 소속 조직 자동 감지 및 설정: ${orgLogins}`)
        }
      } catch {
        // pass
      }
    }
    // 엔터프라이즈 환경 자동 감지 (SAML SSO URL 또는 조직 엔터프라이즈 헤더에서 slug 추출)
    if (!env.GITHUB_ENTERPRISE) {
      try {
        const targetOrg = (env.GITHUB_ORGS || env.GITHUB_ORG || '').split(',')[0]?.trim()
        if (targetOrg) {
          const token = env.GITHUB_OWNER_TOKEN || env.GITHUB_COLLECTOR_OAUTH_TOKEN
          const res = await fetch(`https://api.github.com/orgs/${encodeURIComponent(targetOrg)}`, {
            headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'aegi-collector', Accept: 'application/vnd.github+json' },
          })
          const ssoUrl = res.headers.get('x-github-sso') || ''
          const entMatch = ssoUrl.match(/\/enterprises\/([^/?;\s]+)/)
          if (entMatch?.[1]) {
            saveEnvValues({ GITHUB_ENTERPRISE: entMatch[1] }, env)
            log(`GitHub 엔터프라이즈 자동 감지 및 설정: ${entMatch[1]}`)
          }
        }
      } catch {
        // pass
      }
    }
  }

  const wantsSlack = !onlySet || onlySet.has('slack')
  if (wantsSlack && !env.SLACK_TEAM_ID && (env.SLACK_COLLECTOR_USER_TOKEN || env.SLACK_COLLECTOR_BOT_TOKEN)) {
    const resolved = await resolveSlackTeamId(env, ENV_FILE)
    if (resolved.ok && resolved.teamId) {
      log(`Slack 워크스페이스 ID 자동 감지 및 저장 (${resolved.source}): ${resolved.teamId}`)
    } else if (resolved.reason) {
      log(`경고: ${resolved.reason}`)
    }
  }

  const missing = missingIdentifiers(env, opts.only)
  if (missing.length) throw new Error(`.env 에 식별값이 없다: ${missing.join(', ')}`)
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const configFile = path.join(DATA_DIR, 'collector.config.json')
  fs.writeFileSync(configFile, JSON.stringify(collectorConfig(env), null, 2))

  const extraEnv: Record<string, string> = {}
  if (!env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_ID && (env.GITHUB_APP_INSTALLATION_ID || env.GITHUB_APP_ENTERPRISE_INSTALLATION_ID)) {
    const localGhPem = resolveGithubAppPem(env)
    if (localGhPem) extraEnv.GITHUB_APP_PRIVATE_KEY = localGhPem
  }
  const effectiveEnv = Object.keys(extraEnv).length ? { ...env, ...extraEnv } : env

  const plan = planTwoPhaseCalls(effectiveEnv, opts.only)
  if (!plan.allCalls.length || !plan.providers.length) {
    throw new Error('받은 호출이 없다. `aegi doctor` 로 자격증명과 식별값을 확인한다')
  }

  const runCol = opts.hooks?.runCollector ?? runCollector
  const normPub = opts.hooks?.normalizeAndPublish ?? normalizeAndPublish
  const readHead = opts.hooks?.getHead ?? getHead
  const delSnap = opts.hooks?.deleteIntermediateSnapshot ?? deleteIntermediateSnapshot
  const pruneSnaps = opts.hooks?.pruneSnapshots ?? pruneSnapshots

  const targetProviders = plan.providers
  const countDone = (r: RunRecord) => r.calls.filter(c => c.completeness !== 'skipped' && c.completeness !== 'failed').length
  const preHead = await readHead(local.exec)

  const sessionRuns: RunRecord[] = []
  const completedConfigProviders = new Set<string>()
  const failedPublishProviders = new Map<string, string>()
  const fullyExcludedProviders = new Set<string>()
  const failedLogPublishProviders = new Map<string, string>()
  const timeLimitedProviders: TimeLimitedProvider[] = []
  const failedLogCalls = new Set<string>()
  // 이전 세션에서 검증 오류로 게시를 막았던 실행. 다시 시작한 뒤에도 그 실행은 합치지 않는다
  const fingerprint = opts.hooks?.normalizerFingerprint ?? normalizerFingerprint
  const blockedRunCalls = new Set<string>()
  const failureState = loadPublishFailures(fingerprint)
  if (failureState.stale > 0) log(`정규화 코드가 바뀌어 이전 게시 실패 기록 ${failureState.stale}건을 지웁니다(그 실행을 다시 병합에 넣습니다)`)
  for (const f of failureState.kept) for (const id of f.call_ids) blockedRunCalls.add(failedRunCallKey(f.run_id, f.provider, id))
  // 직전 게시에 함께 합쳤던 이전 실행. 검증 오류의 원인이 이번 수집인지 이전 실행인지 가를 때 쓴다
  let lastMergedOlder: Array<{ provider: string; runId: string }> = []
  // 게시에 성공한 적이 있는 실행. 원인 후보에서 뺀다
  const publishedRuns = new Set(readPublishedRuns().map(r => publishedRunKey(r.run_id, r.provider)))
  const hasPublishedRun = (provider: string): boolean => {
    if (fullyExcludedProviders.has(provider)) return false
    const suffix = `\0${provider}`
    const all = readRuns()
    for (const k of publishedRuns) {
      if (!k.endsWith(suffix)) continue
      const runId = k.slice(0, -suffix.length)
      const r = all.find(run => run.run_id === runId)
      if (!r) continue
      const pCalls = r.calls.filter(c => c.provider === provider && (c.completeness === 'full' || c.completeness === 'partial'))
      if (pCalls.some(c => !blockedRunCalls.has(failedRunCallKey(runId, provider, c.call_id)))) return true
    }
    return false
  }
  const rememberFailure = (run: RunRecord, provider: string, stage: PublishFailureRecord['stage'], reason: string): void => {
    const callIds = run.calls.filter(c => c.provider === provider).map(c => c.call_id)
    for (const id of callIds) blockedRunCalls.add(failedRunCallKey(run.run_id, provider, id))
    try {
      recordPublishFailure({ run_id: run.run_id, provider, call_ids: callIds, stage, reason, recorded_at: new Date().toISOString(), normalizer: fingerprint() }, fingerprint)
    } catch (err) {
      log(`경고: 게시 실패 기록을 저장하지 못했습니다 (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  let lastPublishedSnapId: string | null = null
  let lastResult: PublishResult | null = null
  /** 이번 실행에서 마지막으로 게시한 단계와 거기 들어간 SaaS. stop 으로 끝날 때 무엇이 이미 반영됐는지 알린다 */
  let lastPublishedLabel = ''

  const finishPublish = async (
    stageLabel: string,
    providerLabel: string,
    publishedRunId: string,
    res: PublishResult,
    publishedCandidates: Array<{ run_id: string; provider: string }>,
  ): Promise<void> => {
    const prevSnapId = lastPublishedSnapId
    lastPublishedSnapId = res.snapshotId
    lastResult = res
    const collectedNow = new Set(sessionRuns.flatMap(r => r.calls.map(c => c.provider)))
    const fromOlder = [...new Set(publishedCandidates.map(c => c.provider))].filter(p => !collectedNow.has(p))
    lastPublishedLabel = `${stageLabel} ${[...collectedNow, ...(fromOlder.length ? [`지난 수집분 ${fromOlder.join(' ')}`] : [])].join(', ')}`
    log(`${stageLabel} ${providerLabel} 게시 완료 (${res.snapshotId})`)
    const nowPublished = publishedCandidates.filter(r => !publishedRuns.has(publishedRunKey(r.run_id, r.provider)))
    if (nowPublished.length) {
      for (const r of nowPublished) publishedRuns.add(publishedRunKey(r.run_id, r.provider))
      try {
        recordPublishedRuns(nowPublished, fingerprint)
      } catch (err) {
        log(`경고: 게시 성공 기록을 저장하지 못했습니다 (${err instanceof Error ? err.message : String(err)})`)
      }
    }
    try {
      if (prevSnapId && prevSnapId !== res.snapshotId) {
        await delSnap(local, prevSnapId, preHead?.snapshot_id ?? null)
      }
      await pruneSnaps(local.exec)
      await cleanupDatasetDirs(local, publishedRunId, log)
      await maybeVacuumDb(local, log, statfsFn)
    } catch (err) {
      log(`경고: 스냅샷 정리 실패 (${err instanceof Error ? err.message : String(err)}) — 게시 결과(${res.snapshotId})는 유지됩니다`)
    }
  }

  const publishSession = async (stageLabel: string, providerLabel: string, pendingRunIds?: ReadonlySet<string>): Promise<void> => {
    checkDiskSpace(DATA_DIR, log, statfsFn, 0)
    const isFullCoverage = !opts.only && failedPublishProviders.size === 0 && targetProviders.every(p => completedConfigProviders.has(p))
    const coveredProviders = [...new Set(sessionRuns.flatMap(r => r.calls.map(c => c.provider)))]
    const sessionMerged = mergeSessionRuns(
      COLLECTED_DIR,
      sessionRuns,
      path.join(DATA_DIR, 'merged-session'),
      { only: isFullCoverage ? undefined : coveredProviders },
    )
    const latestMerged = mergeLatestRuns(
      COLLECTED_DIR,
      sessionMerged.run,
      path.join(DATA_DIR, 'merged'),
      sessionMerged.root,
      {
        excludeProviders: fullyExcludedProviders.size ? fullyExcludedProviders : undefined,
        onlyPublishedProviders: failedPublishProviders.size ? new Set(failedPublishProviders.keys()) : undefined,
        publishedRuns,
        excludeCalls: failedLogCalls.size ? failedLogCalls : undefined,
        excludeRunCalls: blockedRunCalls.size ? blockedRunCalls : undefined,
        excludeRunIds: pendingRunIds,
      },
    )
    lastMergedOlder = latestMerged?.added ?? []
    let res: PublishResult
    let publishedRunId: string
    if (latestMerged) {
      log(`이전 수집 호출을 함께 게시: ${latestMerged.added.map(a => `${a.provider}(${a.runId})`).join(', ')}`)
      publishedRunId = latestMerged.runId
      res = await normPub(local, latestMerged.root, latestMerged.runId, log, 2, effectiveSignal, true)
    } else {
      publishedRunId = sessionMerged.runId
      res = await normPub(local, sessionMerged.root, sessionMerged.runId, log, 2, effectiveSignal, true)
    }
    await finishPublish(stageLabel, providerLabel, publishedRunId, res, [
      ...sessionRuns.flatMap(r => [...new Set(r.calls.map(c => c.provider))].map(provider => ({ run_id: r.run_id, provider }))),
      ...lastMergedOlder.map(o => ({ run_id: o.runId, provider: o.provider })),
    ])
  }

  const isSoftStopped = () => Boolean(opts.stopController?.softStopped)
  const doneProvidersInSession = new Set<string>()
  const warnedTimeLimitKeys = new Set<string>()
  let stoppedRunInfo: { provider: string; done: number; total: number } | null = null

  const collectStage = async (
    stepPrefix: string,
    stepSuffix: string,
    providers: string[],
    callsByProvider: Record<string, string[]>,
    onProviderDone?: (p: string) => void,
  ): Promise<Array<{ provider: string; run: RunRecord }>> => {
    const stageCollected: Array<{ provider: string; run: RunRecord }> = []
    for (let i = 0; i < providers.length; i++) {
      const p = providers[i]!
      const pCalls = callsByProvider[p] ?? []
      if (!pCalls.length) continue
      if (effectiveSignal?.aborted) throw new CollectionCancelledError()
      if (isSoftStopped()) break
      log(`1/4 ${stepPrefix} [${i + 1}/${providers.length}] ${p} (${stepSuffix})`)
      const before = new Set(readRuns().map(r => r.run_id))
      const cliArgs = ['--config', configFile, '--env', ENV_FILE, '--out', COLLECTED_DIR, '--full', '--checkpoint', '--only', p, '--calls', pCalls.join(',')]
      if (opts.resume === false) cliArgs.push('--no-resume')
      const timeLimit = providerTimeLimitMinutes(effectiveEnv, p, log, warnedTimeLimitKeys)
      if (timeLimit !== undefined) {
        cliArgs.push('--deadline', new Date(Date.now() + timeLimit.minutes * 60_000).toISOString(), '--time-limit-minutes', String(timeLimit.minutes))
      }
      let abnormalErr: Error | null = null
      try {
        await runCol(cliArgs, log, extraEnv, effectiveSignal, opts.stopController)
      } catch (err) {
        if (err instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
        abnormalErr = err instanceof Error ? err : new Error(String(err))
      }
      if (effectiveSignal?.aborted) throw new CollectionCancelledError()
      const newRuns = readRuns().filter(r => !before.has(r.run_id))
      const pRun = newRuns.at(-1)
      if (!pRun) {
        if (abnormalErr) {
          log(`경고: ${p} ${stepPrefix} 실패 (${abnormalErr.message}) — 다음 SaaS 를 계속 진행합니다`)
        } else {
          log(`경고: ${p} ${stepPrefix} 완료 기록이 없어 건너뜁니다`)
        }
        if (isSoftStopped()) {
          stoppedRunInfo = { provider: p, done: 0, total: pCalls.length }
          break
        }
        continue
      }
      const doneCount = countDone(pRun)
      if (abnormalErr) {
        if (doneCount === 0) {
          log(`경고: ${p} ${stepPrefix} 실패 (${abnormalErr.message}) — 다음 SaaS 를 계속 진행합니다`)
          if (isSoftStopped()) {
            stoppedRunInfo = { provider: p, done: 0, total: pCalls.length }
            break
          }
          continue
        }
        log(`경고: ${p} 수집이 비정상 종료됐습니다. 끝난 호출 ${doneCount}개는 게시합니다`)
      }
      if (pRun.ended === 'time_limit') {
        // 시간 상한에 걸리면 받던 호출은 partial, 시작하지 못한 호출은 skipped 로 남고 둘 다 time_limit 사유가 붙는다
        const byTimeLimit = (c: RunRecord['calls'][number]) => Boolean(c.reasons?.some(r => r.startsWith('time_limit:')))
        const partialTimeLimitCount = pRun.calls.filter(c => c.completeness === 'partial' && byTimeLimit(c)).length
        const notStartedCount = pRun.calls.filter(c => c.completeness === 'skipped' && byTimeLimit(c)).length
        const limitMinutes = timeLimit?.minutes ?? DEFAULT_COLLECT_TIME_LIMIT_MINUTES
        const defaultSuffix = timeLimit?.source === 'default'
          ? ` (기본값. AEGI_COLLECT_TIME_LIMIT_MINUTES_${p.toUpperCase()} 로 바꾸거나 0 으로 끕니다)`
          : ''
        // 수집기(run.ts)와 같은 순서로 읽는다: 프로세스 환경 → .env
        const resumeHours = Number(process.env.AEGI_COLLECT_RESUME_HOURS ?? effectiveEnv.AEGI_COLLECT_RESUME_HOURS ?? '72')
        const resumeOff = opts.resume === false || (Number.isFinite(resumeHours) && resumeHours <= 0)
        const done = `끝난 호출 ${doneCount}/${pCalls.length}개${partialTimeLimitCount ? `(일부만 받은 호출 ${partialTimeLimitCount}개 포함)` : ''}는 받은 데까지 게시하고`
        const rest = resumeOff
          ? `, 이어 받기가 꺼져 있어 다음 수집은 이 SaaS 를 처음부터 다시 받습니다${notStartedCount ? `(시작하지 못한 호출 ${notStartedCount}개)` : ''}`
          : `, ${notStartedCount ? `시작하지 못한 호출 ${notStartedCount}개와 함께 ` : ''}다음 수집에서 이어 받습니다`
        log(`경고: ${p} ${stepPrefix} 시간 상한 ${limitMinutes}분에 도달했습니다. ${done}${rest}${defaultSuffix}`)
        timeLimitedProviders.push({
          provider: p,
          stage: stepPrefix === '로그 수집' ? 'log' : 'config',
          minutes: limitMinutes,
          doneCalls: doneCount,
          totalCalls: pCalls.length,
          notStartedCalls: notStartedCount,
          resume: !resumeOff,
        })
      }
      if (doneCount === 0) {
        if (isSoftStopped() || pRun.ended === 'stopped') {
          stoppedRunInfo = { provider: p, done: 0, total: pCalls.length }
          break
        }
        continue
      }
      stageCollected.push({ provider: p, run: pRun })
      if (isSoftStopped() || pRun.ended === 'stopped') {
        stoppedRunInfo = { provider: p, done: doneCount, total: pCalls.length }
        break
      }
      if (!abnormalErr && pRun.ended !== 'time_limit') {
        doneProvidersInSession.add(p)
        onProviderDone?.(p)
      }
    }
    return stageCollected
  }

  const errorMessage = (err: unknown): string => err instanceof Error ? err.message : String(err)
  const warnedOnFailKeys = new Set<string>()
  const policyOf = (provider: string): PublishOnFailPolicy =>
    resolvePublishOnFail(effectiveEnv, provider, opts.onFail, msg => {
      const key = msg.match(/경고:\s+(\S+)/)?.[1] ?? msg
      if (warnedOnFailKeys.has(key)) return
      warnedOnFailKeys.add(key)
      log(msg)
    })

  const stopSession = (providerLabel: string, msg: string): never => {
    log(`오류: ${providerLabel} 정규화·게시 실패 (${msg}) — 게시 실패 중단 정책(stop)에 따라 더 게시하지 않고 끝냅니다`)
    const kept = lastPublishedLabel ? `이번 실행에서 먼저 게시한 결과(${lastPublishedLabel})는 그대로 남습니다` : ''
    if (kept) log(kept)
    log(`수집 원본은 ${COLLECTED_DIR} 에 남아 있어 문제를 고친 뒤 \`aegi import --raw ${COLLECTED_DIR}\` 로 다시 게시할 수 있습니다`)
    throw new Error(`${providerLabel} 게시 실패로 중단합니다 (${msg}). ${kept ? `${kept}. ` : ''}수집 원본은 ${COLLECTED_DIR} 에 남아 있어 \`aegi import --raw ${COLLECTED_DIR}\` 로 다시 게시할 수 있습니다`)
  }

  /** 이번 게시에 들어간 적이 있는 SaaS(이번 단계, 이번 세션, 함께 합친 이전 실행) */
  const publishParticipants = (items: Array<{ provider: string }>): Set<string> => new Set([
    ...items.map(i => i.provider),
    ...sessionRuns.flatMap(r => r.calls.map(c => c.provider)),
    ...lastMergedOlder.map(o => o.provider),
  ])

  /**
   * 검증 오류가 가리키는 SaaS 중 아직 게시에서 빼지 않았고 이번 게시에 들어간 것. 못 뽑으면 빈 목록(기존 동작)
   */
  const causeProvidersOf = (msg: string, items: Array<{ provider: string }>): string[] => {
    if (!isValidationFailure(msg)) return []
    const known = publishParticipants(items)
    return validationFailureProviders(msg).filter(p => known.has(p) && !failedPublishProviders.has(p))
  }

  /** 한 SaaS 를 병합에서 모두 뺀다(이번 실행과 이전 실행). 세션에 든 그 SaaS 의 실행도 걷어낸다 */
  const excludeProvider = (provider: string, reason: string): void => {
    if (!failedPublishProviders.has(provider)) failedPublishProviders.set(provider, reason)
    failedLogPublishProviders.delete(provider)
    completedConfigProviders.delete(provider)
    for (let idx = sessionRuns.length - 1; idx >= 0; idx--) {
      if (sessionRuns[idx]!.calls.every(c => c.provider === provider)) sessionRuns.splice(idx, 1)
    }
  }

  /** 이번 단계 실행이 게시에 실패한 SaaS 를 기록하고 뺀다. 2단계에서 1단계 설정이 이미 게시된 SaaS 는 그 설정을 두고 로그만 뺀다 */
  const failItem = (stageLabel: '1단계' | '2단계', item: { provider: string; run: RunRecord }, msg: string): void => {
    const policy = policyOf(item.provider)
    if (policy === 'stop') {
      stopSession(item.provider, msg)
    }
    if (stageLabel === '2단계' && completedConfigProviders.has(item.provider)) {
      log(`경고: ${item.provider} 로그 정규화·게시 실패 (${msg}) — 1단계 설정 게시 결과는 유지하고 다음 SaaS 를 계속 진행합니다`)
      failedLogPublishProviders.set(item.provider, msg)
      const idx = sessionRuns.lastIndexOf(item.run)
      if (idx >= 0) sessionRuns.splice(idx, 1)
      for (const c of item.run.calls) failedLogCalls.add(`${c.provider}:${c.call_id}`)
    } else {
      if (policy === 'exclude') {
        fullyExcludedProviders.add(item.provider)
      }
      const suffix = hasPublishedRun(item.provider)
        ? `${item.provider} 는 이번 수집을 게시하지 못해 지난 게시 결과를 그대로 씁니다`
        : `이 SaaS 를 빼고 다음 SaaS 를 계속 진행합니다 (이전 실행의 ${item.provider} 데이터도 이번 스냅샷 병합에서 제외됩니다)`
      log(`경고: ${item.provider} 정규화·게시 실패 (${msg}) — ${suffix}`)
      excludeProvider(item.provider, msg)
    }
  }

  /**
   * 이번 단계에 없는 SaaS 가 검증 오류의 원인으로 가리켜졌을 때(함께 합친 이전 실행이 원인) 그 SaaS 를 빼고,
   * 함께 합쳤던 그 SaaS 의 이전 실행과 게시된 적 없는 이전 후보 실행을 다음 게시에도 합치지 않도록 기록한다
   */
  const excludeCauseProvider = (provider: string, msg: string, pendingRunIds?: ReadonlySet<string>): void => {
    const policy = policyOf(provider)
    if (policy === 'stop') {
      stopSession(provider, msg)
    }
    if (policy === 'exclude') {
      fullyExcludedProviders.add(provider)
    }
    const all = readRuns()
    const sessionIds = new Set(sessionRuns.map(r => r.run_id))
    const recordedIds = new Set<string>()
    for (const o of lastMergedOlder.filter(o => o.provider === provider)) {
      if (recordedIds.has(o.runId)) continue
      const olderRun = all.find(r => r.run_id === o.runId)
      if (olderRun) {
        rememberFailure(olderRun, provider, 'older', msg)
        recordedIds.add(o.runId)
      }
    }
    for (const r of all) {
      if (recordedIds.has(r.run_id) || sessionIds.has(r.run_id) || pendingRunIds?.has(r.run_id)) continue
      if (publishedRuns.has(publishedRunKey(r.run_id, provider))) continue
      if (!r.calls.some(c => c.provider === provider && (c.completeness === 'full' || c.completeness === 'partial'))) continue
      rememberFailure(r, provider, 'older', msg)
      recordedIds.add(r.run_id)
    }
    const suffix = hasPublishedRun(provider)
      ? `${provider} 는 이번 수집을 게시하지 못해 지난 게시 결과를 그대로 씁니다`
      : '이전 결과도 이번 스냅샷에서 빠집니다'
    log(`경고: ${provider} 가 검증 오류의 원인으로 지목되어 이번 게시에서 뺍니다 (${msg}) — ${suffix}`)
    excludeProvider(provider, msg)
  }

  /**
   * 검증 오류로 SaaS 하나의 게시가 막혔을 때 원인을 가린다.
   * 1) 오류 문구가 원인 SaaS 를 가리키면 그 SaaS 의 이번·이전 실행을 모두 빼고 다시 게시한다(이 SaaS 자신이 원인이면 실패)
   * 2) 못 가리면, 함께 합친 이전 실행이 없거나 모두 게시된 적이 있으면 이번 수집을 원인으로 기록하고 false.
   *    게시된 적이 없는 이전 실행이 있으면 빼고 한 번 더 게시해, 되면 true
   */
  const retryWithoutOlder = async (
    stageLabel: '1단계' | '2단계',
    provider: string,
    run: RunRecord,
    msg: string,
    pendingRunIds?: ReadonlySet<string>,
  ): Promise<boolean> => {
    const isValidation = isValidationFailure(msg)
    let hasOlderUnpublished = false
    if (isValidation) {
      const causes = causeProvidersOf(msg, [{ provider }])
      if (causes.length) {
        for (const c of causes.filter(c => c !== provider)) excludeCauseProvider(c, msg, pendingRunIds)
        if (causes.includes(provider)) {
          rememberFailure(run, provider, stageLabel === '2단계' ? 'log' : 'config', msg)
          return false
        }
        try {
          await publishSession(stageLabel, provider, pendingRunIds)
          return true
        } catch (retryErr) {
          if (retryErr instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
          return retryWithoutOlder(stageLabel, provider, run, errorMessage(retryErr), pendingRunIds)
        }
      }
      // 게시에 성공한 적이 있는 이전 실행은 1차 원인 후보가 아니다
      const older = lastMergedOlder.filter(o => !publishedRuns.has(publishedRunKey(o.runId, o.provider)))
      hasOlderUnpublished = older.length > 0
      if (older.length) {
        // 되면 원인은 이전 실행이고, 안 되면 어느 쪽인지 알 수 없어 기록하지 않는다
        const all = readRuns()
        const keys = older.flatMap(o => (all.find(r => r.run_id === o.runId)?.calls ?? [])
          .filter(c => c.provider === o.provider).map(c => failedRunCallKey(o.runId, o.provider, c.call_id)))
          .filter(k => !blockedRunCalls.has(k))
        for (const k of keys) blockedRunCalls.add(k)
        try {
          log(`${provider} 게시가 검증에서 막혀, 함께 합친 이전 실행(${older.map(o => `${o.provider}(${o.runId})`).join(', ')})을 빼고 다시 게시합니다`)
          await publishSession(stageLabel, provider, pendingRunIds)
          // 이전 실행이 하나일 때만 원인이 분명하므로 저장한다. 여럿이면 이번 세션에서만 뺀다
          const olderRun = older.length === 1 ? all.find(r => r.run_id === older[0]!.runId) : undefined
          if (olderRun) rememberFailure(olderRun, older[0]!.provider, 'older', msg)
          return true
        } catch (retryErr) {
          if (retryErr instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
          for (const k of keys) blockedRunCalls.delete(k)
        }
      }
    }
    // 이미 실패한 SaaS(P)의 게시된 옛 실행이 함께 병합되어 실패를 냈을 수 있다.
    // Q 를 실패로 기록하기 전에 P 를 통째로 빼고 한 번 더 게시해 본다
    const failedPublishedCauses = [...new Set([
      ...(isValidation ? validationFailureProviders(msg) : []).filter(p => p !== provider && failedPublishProviders.has(p) && !fullyExcludedProviders.has(p)),
      ...lastMergedOlder.map(o => o.provider).filter(p => p !== provider && failedPublishProviders.has(p) && !fullyExcludedProviders.has(p)),
    ])]
    if (failedPublishedCauses.length) {
      if (!isValidation) {
        log(`경고: ${failedPublishedCauses.join(', ')} 의 지난 게시 결과로도 게시하지 못해 ${failedPublishedCauses.join(', ')} 를 빼고 다시 게시합니다 (${msg})`)
      }
      for (const p of failedPublishedCauses) fullyExcludedProviders.add(p)
      try {
        await publishSession(stageLabel, provider, pendingRunIds)
        if (isValidation) {
          for (const p of failedPublishedCauses) {
            log(`경고: ${p} 의 지난 게시 결과도 이번 검증에 걸려 이번 스냅샷에서 뺍니다 (이전 결과도 이번 스냅샷에서 빠집니다)`)
          }
        }
        return true
      } catch (retryErr) {
        if (retryErr instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
        for (const p of failedPublishedCauses) fullyExcludedProviders.delete(p)
      }
    }
    if (isValidation && !hasOlderUnpublished) {
      rememberFailure(run, provider, stageLabel === '2단계' ? 'log' : 'config', msg)
    }
    return false
  }

  const publishRemainingOlder = async (
    stageLabel: string,
    olderCandidates: Array<{ provider: string; runId: string }>,
    failedMsg?: string,
    pendingRunIds?: ReadonlySet<string>,
  ): Promise<boolean> => {
    if (sessionRuns.length > 0 || lastResult) return false
    const otherCandidates = olderCandidates.filter(o => !failedPublishProviders.has(o.provider) && !fullyExcludedProviders.has(o.provider))
    if (!otherCandidates.length) return false
    // 검증 오류이고 함께 합친 이전 SaaS 가 모두 이미 게시된 상태면 불필요한 재게시를 돌리지 않는다
    if (failedMsg && isValidationFailure(failedMsg) && otherCandidates.every(o => publishedRuns.has(publishedRunKey(o.runId, o.provider)))) {
      return false
    }
    const otherProviders = [...new Set(otherCandidates.map(o => o.provider))]
    const candidateRunIds = new Set(otherCandidates.map(o => o.runId))
    const baseRun = [...readRuns()].reverse().find(r => candidateRunIds.has(r.run_id))
    if (!baseRun) return false
    const excludeProviders = fullyExcludedProviders.size ? new Set<string>(fullyExcludedProviders) : undefined
    const onlyPublishedProviders = failedPublishProviders.size ? new Set<string>(failedPublishProviders.keys()) : undefined
    const filteredBaseRun: RunRecord = {
      ...baseRun,
      calls: baseRun.calls.filter(c => {
        if (excludeProviders?.has(c.provider)) return false
        if (onlyPublishedProviders?.has(c.provider)) return publishedRuns.has(publishedRunKey(baseRun.run_id, c.provider))
        return true
      }),
    }
    if (!filteredBaseRun.calls.length) return false
    const keptPublished = [...failedPublishProviders.keys()].filter(hasPublishedRun)
    const targetLabel = [...new Set([...otherProviders, ...keptPublished])].join(', ')
    if (keptPublished.length > 0) {
      log(`경고: 실패한 SaaS(${[...failedPublishProviders.keys()].join(', ')})의 새 수집을 빼고 이전 게시·수집 SaaS(${targetLabel})로 게시를 시도합니다`)
    } else {
      log(`경고: 실패한 SaaS(${[...failedPublishProviders.keys()].join(', ')})를 빼고 이전 수집 SaaS(${otherProviders.join(', ')})만으로 게시를 시도합니다`)
    }
    try {
      checkDiskSpace(DATA_DIR, log, statfsFn, 0)
      const sessionMerged = mergeSessionRuns(
        COLLECTED_DIR,
        [filteredBaseRun],
        path.join(DATA_DIR, 'merged-session'),
        { only: [...new Set([...otherProviders, ...keptPublished])] },
      )
      const latestMerged = mergeLatestRuns(
        COLLECTED_DIR,
        sessionMerged.run,
        path.join(DATA_DIR, 'merged'),
        sessionMerged.root,
        {
          excludeProviders,
          onlyPublishedProviders,
          publishedRuns,
          excludeCalls: failedLogCalls.size ? failedLogCalls : undefined,
          excludeRunCalls: blockedRunCalls.size ? blockedRunCalls : undefined,
          excludeRunIds: pendingRunIds,
        },
      )
      const mergedOlder = latestMerged?.added ?? []
      lastMergedOlder = mergedOlder
      const publishedRunId = latestMerged ? latestMerged.runId : sessionMerged.runId
      const publishRoot = latestMerged ? latestMerged.root : sessionMerged.root
      const res = await normPub(local, publishRoot, publishedRunId, log, 2, effectiveSignal, true)
      await finishPublish(stageLabel, targetLabel, publishedRunId, res, [
        ...[...new Set(filteredBaseRun.calls.map(c => c.provider))].map(provider => ({ run_id: baseRun.run_id, provider })),
        ...mergedOlder.map(o => ({ run_id: o.runId, provider: o.provider })),
      ])
      return true
    } catch (err) {
      if (err instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
      if (keptPublished.length > 0) {
        log(`경고: ${keptPublished.join(', ')} 의 지난 게시 결과로도 게시하지 못해 ${keptPublished.join(', ')} 를 빼고 다시 게시합니다 (${errorMessage(err)})`)
        for (const p of keptPublished) fullyExcludedProviders.add(p)
        return await publishRemainingOlder(stageLabel, olderCandidates, failedMsg, pendingRunIds)
      }
      log(`경고: 이전 수집 SaaS(${targetLabel})만의 게시도 실패했습니다 (${errorMessage(err)})`)
      return false
    }
  }

  const publishStageBatch = async (
    stageLabel: '1단계' | '2단계',
    stageCollected: Array<{ provider: string; run: RunRecord }>,
  ): Promise<void> => {
    if (!stageCollected.length) return
    for (const item of stageCollected) sessionRuns.push(item.run)
    const labelOf = (items: Array<{ provider: string }>) => items.map(item => item.provider).join(', ')
    let remaining = stageCollected
    let msg: string
    try {
      await publishSession(stageLabel, labelOf(remaining))
      return
    } catch (err) {
      if (err instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
      msg = errorMessage(err)
    }

    let olderBeforeFail = [...lastMergedOlder]
    if (remaining.every(i => policyOf(i.provider) === 'stop')) {
      stopSession(labelOf(remaining), msg)
    }

    // 오류 문구가 원인 SaaS 를 가리키면 그 SaaS 만 빼고 한 번 더 일괄 게시한다(SaaS 수만큼 정규화를 되풀이하지 않는다).
    // 한 번 뺀 SaaS 는 다시 원인으로 잡히지 않으므로 되풀이는 SaaS 수를 넘지 않는다
    for (let causes = causeProvidersOf(msg, remaining); causes.length; causes = causeProvidersOf(msg, remaining)) {
      for (const cause of causes) {
        const item = remaining.find(i => i.provider === cause)
        if (item) {
          rememberFailure(item.run, item.provider, stageLabel === '2단계' ? 'log' : 'config', msg)
          failItem(stageLabel, item, msg)
          remaining = remaining.filter(i => i !== item)
        } else {
          excludeCauseProvider(cause, msg)
        }
      }
      if (!remaining.length) {
        await publishRemainingOlder(stageLabel, olderBeforeFail, msg)
        return
      }
      try {
        await publishSession(stageLabel, labelOf(remaining))
        return
      } catch (err) {
        if (err instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
        msg = errorMessage(err)
        olderBeforeFail = [...lastMergedOlder]
      }
    }

    if (remaining.length === 1) {
      const onlyItem = remaining[0]!
      if (policyOf(onlyItem.provider) === 'stop') {
        stopSession(onlyItem.provider, msg)
      }
      if (await retryWithoutOlder(stageLabel, onlyItem.provider, onlyItem.run, msg)) return
      failItem(stageLabel, onlyItem, msg)
      await publishRemainingOlder(stageLabel, olderBeforeFail, msg)
      return
    }
    log(`경고: ${stageLabel} 일괄 게시 실패 — SaaS 별로 분리해 실패한 SaaS 를 가립니다 (${msg})`)
    for (const item of remaining) {
      const idx = sessionRuns.lastIndexOf(item.run)
      if (idx >= 0) sessionRuns.splice(idx, 1)
    }

    // 아직 검증하지 않은 이번 단계의 실행은 이전 실행 검색에서도 배제한다.
    const markProviderPublished = (provider: string): void => {
      failedPublishProviders.delete(provider)
      if (stageLabel === '1단계' && doneProvidersInSession.has(provider)) {
        completedConfigProviders.add(provider)
      }
    }
    const pendingRunIds = new Set(remaining.map(item => item.run.run_id))
    let lastItemMsg = msg
    for (const item of remaining) {
      pendingRunIds.delete(item.run.run_id)
      sessionRuns.push(item.run)
      try {
        await publishSession(stageLabel, item.provider, pendingRunIds)
        markProviderPublished(item.provider)
      } catch (err) {
        if (err instanceof CollectionCancelledError || effectiveSignal?.aborted) throw new CollectionCancelledError()
        const itemMsg = errorMessage(err)
        lastItemMsg = itemMsg
        if (policyOf(item.provider) === 'stop') {
          stopSession(item.provider, itemMsg)
        }
        if (!olderBeforeFail.length && lastMergedOlder.length) olderBeforeFail = [...lastMergedOlder]
        if (await retryWithoutOlder(stageLabel, item.provider, item.run, itemMsg, pendingRunIds)) {
          markProviderPublished(item.provider)
          continue
        }
        failItem(stageLabel, item, itemMsg)
      }
    }
    if (sessionRuns.length === 0 && !lastResult) {
      await publishRemainingOlder(stageLabel, olderBeforeFail, lastItemMsg)
    }
  }

  // 1단계: 모든 SaaS 설정 수집 (감사 로그 제외) -> 1단계 끝난 뒤 한 번 게시
  const configProviders = targetProviders.filter(p => (plan.configCallsByProvider[p]?.length ?? 0) > 0)
  const stage1Collected = await collectStage('설정 수집', '감사 로그 제외', configProviders, plan.configCallsByProvider, p => {
    completedConfigProviders.add(p)
  })
  if (isSoftStopped() || stoppedRunInfo) {
    const doneStr = doneProvidersInSession.size > 0 ? [...doneProvidersInSession].join(', ') : '없음'
    const stoppedStr = stoppedRunInfo ? `, 멈춘 SaaS: ${stoppedRunInfo.provider} 호출 ${stoppedRunInfo.done}/${stoppedRunInfo.total}` : ''
    log(`중지: 받은 데까지 게시합니다 (끝난 SaaS: ${doneStr}${stoppedStr})`)
    await publishStageBatch('1단계', stage1Collected)
  } else {
    await publishStageBatch('1단계', stage1Collected)

    // 2단계: 모든 SaaS 로그 수집 (감사 로그) -> 2단계 끝난 뒤 1단계와 합쳐 한 번 게시
    const logProviders = targetProviders.filter(p => (plan.logCallsByProvider[p]?.length ?? 0) > 0)
    const stage2Collected = await collectStage('로그 수집', '감사 로그 — 오래 걸릴 수 있음', logProviders, plan.logCallsByProvider)
    if (isSoftStopped() || stoppedRunInfo) {
      const doneStr = doneProvidersInSession.size > 0 ? [...doneProvidersInSession].join(', ') : '없음'
      const stoppedStr = stoppedRunInfo ? `, 멈춘 SaaS: ${stoppedRunInfo.provider} 호출 ${stoppedRunInfo.done}/${stoppedRunInfo.total}` : ''
      log(`중지: 받은 데까지 게시합니다 (끝난 SaaS: ${doneStr}${stoppedStr})`)
    }
    const stage2ToPublish = stage2Collected.filter(item => {
      const stage1Reason = failedPublishProviders.get(item.provider)
      if (!stage1Reason) return true
      rememberFailure(item.run, item.provider, 'log', stage1Reason)
      log(`경고: ${item.provider} 는 설정 게시가 실패해 감사 로그는 받기만 하고 게시하지 않습니다. 다음 수집이 같은 기간(AEGI_COLLECT_DAYS)을 다시 받아 설정 게시가 되면 함께 게시합니다. 지금 받은 원본을 바로 쓰려면 고친 뒤 \`aegi import --raw\` 로 게시합니다`)
      return false
    })
    await publishStageBatch('2단계', stage2ToPublish)
  }

  const failedProviders: FailedPublishProvider[] = [
    ...[...failedPublishProviders.entries()].map(([provider, reason]): FailedPublishProvider => ({ provider, stage: 'config', reason })),
    ...[...failedLogPublishProviders.entries()].map(([provider, reason]): FailedPublishProvider => ({ provider, stage: 'log', reason })),
  ]
  const failedSummary = failedProviders
    .map(f => `${f.stage === 'log' ? `${f.provider}(로그)` : f.provider}(${f.reason.replace(/\r?\n/g, ' ').trim()})`)
    .join(', ')
  if (failedProviders.length > 0) {
    log(`게시하지 못한 SaaS: ${failedSummary}`)
    log('수집 원본은 data/collected 에 남아 있어 문제를 고친 뒤 `aegi import --raw` 로 다시 게시할 수 있습니다')
  }

  if (!lastResult) {
    if (failedProviders.length > 0) {
      throw new Error(`모든 SaaS 의 정규화·게시에 실패했습니다: ${failedSummary}`)
    }
    throw new Error('받은 호출이 없다. `aegi doctor` 로 자격증명과 식별값을 확인한다')
  }
  return {
    ...lastResult,
    ...(failedProviders.length > 0 ? { failedProviders } : {}),
    ...(timeLimitedProviders.length > 0 ? { timeLimitedProviders } : {}),
  }
  } finally {
    fs.rmSync(lockFile, { force: true })
  }
}

/**
 * 한 수집 세션 안의 여러 run(SaaS별 1단계 설정 + 2단계 로그)을 한 run 으로 합친다.
 * 기록에 있는 호출의 원본 쪽만 복사하며, raw 파일은 `<call_id>-<page>.json` 형식이라 같은 SaaS 폴더에 겹쳐 담아도 충돌하지 않는다.
 */
export function mergeSessionRuns(
  collectedDir: string,
  runs: RunRecord[],
  mergedDir: string,
  opts: { only?: string[] } = {},
): { root: string; runId: string; run: RunRecord } {
  const firstRun = runs[0]!
  const lastRun = runs.at(-1)!
  const runId = `${lastRun.run_id}-phase`
  fs.rmSync(mergedDir, { recursive: true, force: true })
  const rawOut = path.join(mergedDir, 'raw', runId)
  fs.mkdirSync(rawOut, { recursive: true })
  fs.mkdirSync(path.join(mergedDir, 'runs'), { recursive: true })

  const interruptedRuns = new Set<string>()
  for (const r of runs) {
    if (!r.finished_at) interruptedRuns.add(r.run_id)
    for (const id of r.interrupted_runs ?? []) interruptedRuns.add(id)
    const rawRoot = path.join(collectedDir, 'raw', r.run_id)
    if (!fs.existsSync(rawRoot)) continue
    for (const provider of new Set(r.calls.map(c => c.provider))) {
      const from = path.join(rawRoot, provider)
      if (!fs.existsSync(from)) continue
      const recorded = new Set(
        r.calls
          .filter(c => c.provider === provider && (r.finished_at || c.completeness === 'full' || c.completeness === 'partial'))
          .map(c => c.call_id),
      )
      const to = path.join(rawOut, provider)
      fs.mkdirSync(to, { recursive: true })
      for (const file of fs.readdirSync(from)) {
        const callId = /^(.+)-\d+\.json$/.exec(file)?.[1]
        if (callId && recorded.has(callId)) linkOrCopyFile(path.join(from, file), path.join(to, file))
      }
    }
  }

  const callsMap = new Map<string, RunRecord['calls'][number]>()
  for (const r of runs) {
    for (const c of r.calls) {
      if (!r.finished_at && c.completeness !== 'full' && c.completeness !== 'partial') continue
      const reasons = c.reasons ?? []
      const nextCall = !r.finished_at && !reasons.includes('interrupted_run')
        ? { ...c, reasons: [...reasons, 'interrupted_run'] }
        : c
      callsMap.set(`${c.provider}:${c.call_id}`, nextCall)
    }
  }
  const nextArgs = { ...(lastRun.args ?? {}) }
  if (opts.only && opts.only.length > 0) nextArgs.only = opts.only
  else delete nextArgs.only

  const mergedRun: RunRecord = {
    ...lastRun,
    run_id: runId,
    started_at: firstRun.started_at,
    ...(interruptedRuns.size > 0 ? { interrupted_runs: [...interruptedRuns].sort() } : {}),
    args: nextArgs,
    calls: [...callsMap.values()],
  }
  fs.writeFileSync(path.join(mergedDir, 'runs', `${runId}.json`), JSON.stringify(mergedRun, null, 2))
  return { root: mergedDir, runId, run: mergedRun }
}

/**
 * 1단계(설정)와 2단계(로그) run 을 한 run 으로 합친다.
 */
export function mergePhaseRuns(
  collectedDir: string,
  phase1Run: RunRecord,
  phase2Run: RunRecord,
  mergedDir: string,
): { root: string; runId: string; run: RunRecord } {
  return mergeSessionRuns(collectedDir, [phase1Run, phase2Run], mergedDir)
}

const SLACK_AUDIT_DEPENDENT_CALLS = new Set(['SL-13', 'SL-15'])

/** 검증 오류로 게시를 막은 수집 실행의 기록. 프로세스를 다시 시작해도 그 실행의 해당 호출은 다음 게시에 합치지 않는다 */
export interface PublishFailureRecord {
  run_id: string
  provider: string
  call_ids: string[]
  stage: 'config' | 'log' | 'older'
  reason: string
  recorded_at: string
  /** 기록할 때의 정규화 코드 지문. 지문이 지금과 다르거나 없는 기록은 읽을 때 버린다 */
  normalizer?: string
}

const publishFailuresFile = () => path.join(DATA_DIR, 'publish-failures.json')
export const failedRunCallKey = (runId: string, provider: string, callId: string) => `${runId}\0${provider}\0${callId}`
/** 정규화 검증 단계가 던지는 오류(`IM Profile validation failed`·`Lineage validation failed`)만 기록한다. 그 밖의 게시 오류는 다음 수집에서 다시 시도한다 */
const isValidationFailure = (msg: string) => /validation failed/i.test(msg)

/** 정규화 검증 오류 문구에 타입 이름(`provider:Type (n)`)을 싣는 검사. 엔진 normalize.mjs 의 DETAIL_IN_ERROR 중 타입 검사만 */
const TYPE_CHECK_DETAIL = new RegExp(
  `\\b(?:no_api_path_object_types|no_property_less_types|no_identifier_only_types|no_dropped_field_bundles) (\\[(?:[^\\]"]|"(?:[^"\\\\]|\\\\.)*")*\\])`,
  'g',
)

/**
 * 검증 오류 문구의 타입 검사 detail 에서 원인 SaaS(대시보드 provider 이름)를 뽑는다. 처음 나온 순서, 같은 SaaS 는 한 번만.
 * 연구 provider(jira, confluence)는 provider-map 으로 atlassian 이 된다. 뽑을 수 없는 문구는 빈 목록
 */
export function validationFailureProviders(msg: string): string[] {
  const found = new Set<string>()
  for (const m of msg.matchAll(TYPE_CHECK_DETAIL)) {
    let types: unknown
    try {
      types = JSON.parse(m[1]!)
    } catch {
      continue
    }
    if (!Array.isArray(types)) continue
    for (const t of types) {
      const provider = typeof t === 'string' ? /^([a-z][a-z0-9_-]*):/i.exec(t)?.[1] : undefined
      if (provider) found.add(dashProvider(provider.toLowerCase()))
    }
  }
  return [...found]
}

let normalizerFingerprintCache: string | undefined

function readGitCommitHash(startDir: string): string | null {
  try {
    let dir = path.resolve(startDir)
    let gitDir: string | null = null
    for (let i = 0; i < 4; i++) {
      const candidate = path.join(dir, '.git')
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate)
        if (stat.isDirectory()) {
          gitDir = candidate
        } else if (stat.isFile()) {
          const text = fs.readFileSync(candidate, 'utf8')
          const m = /^gitdir:\s*(.+)$/m.exec(text)
          if (m) gitDir = path.resolve(dir, m[1]!.trim())
        }
        break
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
    if (!gitDir || !fs.existsSync(path.join(gitDir, 'HEAD'))) return null
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim()
    if (!head) return null
    if (!head.startsWith('ref: ')) return head
    const ref = head.slice(5).trim()
    const commonDirFile = path.join(gitDir, 'commondir')
    const commonDir = fs.existsSync(commonDirFile)
      ? path.resolve(gitDir, fs.readFileSync(commonDirFile, 'utf8').trim())
      : gitDir
    for (const base of [gitDir, commonDir]) {
      const refFile = path.join(base, ...ref.split('/'))
      if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim() || null
    }
    for (const base of [gitDir, commonDir]) {
      const packed = path.join(base, 'packed-refs')
      if (!fs.existsSync(packed)) continue
      for (const line of fs.readFileSync(packed, 'utf8').split(/\r?\n/)) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue
        const [sha, refName] = line.split(' ')
        if (refName === ref && sha) return sha.trim()
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * 정규화 코드(프로파일·overlay·runner)의 지문. profile-binding 아래 모든 파일과 설치판 묶음(dist/aegi.mjs)을 경로순으로 sha256 한다.
 * 설치판은 profile-binding/runner 를 싣지 않고 dist/aegi.mjs 에 묶으므로 묶음 파일이 있으면 함께 해시한다.
 * 저장소 실행(dist/aegi.mjs 없음)에서는 package.json 의 version 과 git 커밋 해시(있으면)를 함께 해시한다
 */
export function computeNormalizerFingerprint(homeDir = HOME, opts: { gitCommitHash?: string | null } = {}): string {
  const normalizerDir = path.join(homeDir, 'engine', 'scripts', 'collect', 'profile-binding')
  const files: string[] = []
  const walk = (dir: string, rel: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(dir, e.name), r)
      else if (e.isFile()) files.push(r)
    }
  }
  if (fs.existsSync(normalizerDir)) walk(normalizerDir, '')
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const hash = createHash('sha256')
  for (const rel of files) {
    hash.update(rel).update('\0').update(fs.readFileSync(path.join(normalizerDir, ...rel.split('/')))).update('\0')
  }
  const bundleFile = path.join(homeDir, 'dist', 'aegi.mjs')
  if (fs.existsSync(bundleFile)) {
    hash.update('dist/aegi.mjs').update('\0').update(fs.readFileSync(bundleFile)).update('\0')
  } else {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(homeDir, 'package.json'), 'utf8')) as { version?: unknown }
      if (typeof pkg.version === 'string' && pkg.version) {
        hash.update('package.json:version').update('\0').update(pkg.version).update('\0')
      }
    } catch { /* package.json 없음 또는 읽기 실패 */ }
    const commitHash = opts.gitCommitHash !== undefined ? opts.gitCommitHash : readGitCommitHash(homeDir)
    if (commitHash) {
      hash.update('git:HEAD').update('\0').update(commitHash).update('\0')
    }
  }
  return hash.digest('hex')
}

/**
 * 프로세스에서 한 번만 계산하는 정규화 코드 지문. 검증 오류는 이 코드의 결함으로도 나므로, 코드가 바뀌면 이전 게시 실패 기록은 믿지 않는다
 */
export function normalizerFingerprint(): string {
  if (normalizerFingerprintCache) return normalizerFingerprintCache
  normalizerFingerprintCache = computeNormalizerFingerprint()
  return normalizerFingerprintCache
}

/** 저장된 게시 실패 기록. 원본 실행 기록이 지워진 것은 버리고, 지문이 지금과 다르거나 없는 것은 stale 로 센다. 파일이 없거나 깨졌으면 빈 목록 */
function loadPublishFailures(fingerprint: () => string): { kept: PublishFailureRecord[]; stale: number } {
  let list: unknown
  try {
    list = JSON.parse(fs.readFileSync(publishFailuresFile(), 'utf8'))?.failures
  } catch {
    return { kept: [], stale: 0 }
  }
  if (!Array.isArray(list)) return { kept: [], stale: 0 }
  const live = list.filter((f): f is PublishFailureRecord =>
    typeof f?.run_id === 'string' && typeof f?.provider === 'string' && Array.isArray(f?.call_ids) &&
    fs.existsSync(path.join(COLLECTED_DIR, 'runs', `${f.run_id}.json`)))
  if (!live.length) return { kept: [], stale: 0 }
  const current = fingerprint()
  const kept = live.filter(f => f.normalizer === current)
  return { kept, stale: live.length - kept.length }
}

/** 지금 정규화 코드 지문으로 기록된 게시 실패 기록. 다음 쓰기 때 옛 기록은 파일에서도 빠진다 */
export function readPublishFailures(fingerprint: () => string = normalizerFingerprint): PublishFailureRecord[] {
  return loadPublishFailures(fingerprint).kept
}

const publishedRunKey = (runId: string, provider: string) => `${runId}\0${provider}`

/** 게시에 성공한 적이 있는 실행(실행 ID·SaaS). 검증 오류가 났을 때 원인 후보에서 뺀다 */
function readPublishedRuns(): Array<{ run_id: string; provider: string }> {
  let list: unknown
  try {
    list = JSON.parse(fs.readFileSync(publishFailuresFile(), 'utf8'))?.published
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list.filter((f): f is { run_id: string; provider: string } =>
    typeof f?.run_id === 'string' && typeof f?.provider === 'string' &&
    fs.existsSync(path.join(COLLECTED_DIR, 'runs', `${f.run_id}.json`)))
}

function writePublishState(failures: PublishFailureRecord[], published: Array<{ run_id: string; provider: string }>): void {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(publishFailuresFile(), JSON.stringify({ version: 1, failures, published }, null, 2))
}

function recordPublishFailure(rec: PublishFailureRecord, fingerprint: () => string): void {
  const failures = [...readPublishFailures(fingerprint).filter(f => !(f.run_id === rec.run_id && f.provider === rec.provider)), rec]
  writePublishState(failures, readPublishedRuns())
}

function recordPublishedRuns(runs: Array<{ run_id: string; provider: string }>, fingerprint: () => string): void {
  const seen = new Set<string>()
  const published = [...readPublishedRuns(), ...runs].filter(r => {
    const k = publishedRunKey(r.run_id, r.provider)
    return seen.has(k) ? false : (seen.add(k), true)
  })
  writePublishState(readPublishFailures(fingerprint), published)
}

/**
 * 이번에 받지 못한 호출은 이전 실행에서 보완한다. 중단된 설정 수집은 이전의 완료된 설정을 덮지 않는다.
 * - 완료된 실행을 우선하고, 비정상 종료된 실행은 기록된 원본이 있는 호출만 가져온다.
 * - `SL-13`·`SL-15` 는 `SL-11` 과 같은 실행에서만 고른다.
 * - 원본은 기록에 있는 호출의 쪽만 복사한다. 붙일 호출이 없으면 null.
 */
export function mergeLatestRuns(
  collectedDir: string,
  run: RunRecord,
  mergedDir: string,
  runSourceDir = collectedDir,
  opts: {
    excludeProviders?: ReadonlySet<string> | string[]
    excludeCalls?: ReadonlySet<string> | string[]
    /** 게시를 막았던 실행의 호출(`failedRunCallKey`). 그 실행에서는 고르지 않고 더 이전 실행을 찾는다 */
    excludeRunCalls?: ReadonlySet<string>
    excludeRunIds?: ReadonlySet<string>
    /** 이번 세션에서 게시 실패한 SaaS. 이 SaaS 는 `publishedRuns` 에 있는 실행만 병합에 남긴다 */
    onlyPublishedProviders?: ReadonlySet<string>
    publishedRuns?: ReadonlySet<string>
  } = {},
): { root: string; runId: string; added: Array<{ provider: string; runId: string }> } | null {
  const excluded = opts.excludeProviders instanceof Set
    ? opts.excludeProviders
    : new Set(opts.excludeProviders ?? [])
  const excludedCalls = opts.excludeCalls instanceof Set
    ? opts.excludeCalls
    : new Set(opts.excludeCalls ?? [])
  const onlyPublished = opts.onlyPublishedProviders
  const publishedSet = opts.publishedRuns
  const providerBlocked = (runId: string, provider: string): boolean => {
    if (excluded.has(provider)) return true
    if (onlyPublished?.has(provider)) {
      return !publishedSet?.has(publishedRunKey(runId, provider))
    }
    return false
  }
  const usable = (c: RunRecord['calls'][number]) => c.completeness === 'full' || c.completeness === 'partial'
  const callKey = (provider: string, callId: string) => `${provider}\0${callId}`
  const blocked = (runId: string, provider: string, callId: string) => Boolean(opts.excludeRunCalls?.has(failedRunCallKey(runId, provider, callId)))

  const interruptedSettings = new Set(run.calls.filter(c => (c.completeness === 'partial' || c.completeness === 'skipped') &&
    !AUDIT_LOG_CALL_IDS.has(c.call_id) && c.reasons?.some(reason =>
      reason === 'stopped' || reason === 'network_interrupted' || reason.startsWith('time_limit:'),
    )).map(c => callKey(c.provider, c.call_id)))
  const covered = new Set(run.calls.filter(c => usable(c) && !interruptedSettings.has(callKey(c.provider, c.call_id)))
    .map(c => callKey(c.provider, c.call_id)))
  // 이번 실행에 이미 SL-11 이 있으면 SL-13·SL-15 도 같은 실행 기준이므로 이전 실행에서 가져오지 않는다
  if (covered.has(callKey('slack', 'SL-11')) || excludedCalls.has('slack:SL-11')) {
    covered.add(callKey('slack', 'SL-13'))
    covered.add(callKey('slack', 'SL-15'))
  }

  const allOtherRuns = readRuns(path.join(collectedDir, 'runs'))
    .reverse()
    .filter(r => r.run_id !== run.run_id && !opts.excludeRunIds?.has(r.run_id))
  // 끝 기록이 있는 완료 실행을 먼저 보고, 없으면 끝 기록 없는(비정상 종료) 실행에서 끝난 호출을 살린다
  const candidateRuns = [
    ...allOtherRuns.filter(r => Boolean(r.finished_at)),
    ...allOtherRuns.filter(r => !r.finished_at),
  ]

  const hasCallRaw = (runId: string, provider: string, callId: string): boolean => {
    const dir = path.join(collectedDir, 'raw', runId, provider)
    if (!fs.existsSync(dir)) return false
    return fs.readdirSync(dir).some(f => /^(.+)-\d+\.json$/.exec(f)?.[1] === callId)
  }

  const picked: Array<{ provider: string; call: RunRecord['calls'][number]; run: RunRecord }> = []
  const interruptedRuns = new Set<string>(run.interrupted_runs ?? [])
  if (!run.finished_at) interruptedRuns.add(run.run_id)
  const addInterrupted = (c: RunRecord['calls'][number], r: RunRecord): RunRecord['calls'][number] => {
    if (r.finished_at) return c
    interruptedRuns.add(r.run_id)
    const reasons = c.reasons ?? []
    return reasons.includes('interrupted_run') ? c : { ...c, reasons: [...reasons, 'interrupted_run'] }
  }
  let slackAuditRunId: string | null = null

  // 1) SL-11 이 아직 없으면 SL-11 의 가장 최근 실행을 먼저 결정해 SL-13·SL-15 와 같은 실행으로 묶는다
  if (!excluded.has('slack') && !excludedCalls.has('slack:SL-11') && !covered.has(callKey('slack', 'SL-11'))) {
    for (const older of candidateRuns) {
      if (providerBlocked(older.run_id, 'slack')) continue
      const sl11 = older.calls.find(c => c.provider === 'slack' && c.call_id === 'SL-11' && usable(c))
      if (!sl11 || blocked(older.run_id, 'slack', 'SL-11') || !hasCallRaw(older.run_id, 'slack', 'SL-11')) continue
      slackAuditRunId = older.run_id
      covered.add(callKey('slack', 'SL-11'))
      picked.push({ provider: 'slack', call: addInterrupted(sl11, older), run: older })
      for (const depId of SLACK_AUDIT_DEPENDENT_CALLS) {
        covered.add(callKey('slack', depId))
        const dep = older.calls.find(c => c.provider === 'slack' && c.call_id === depId && usable(c))
        if (dep && !blocked(older.run_id, 'slack', depId) && hasCallRaw(older.run_id, 'slack', depId)) {
          picked.push({ provider: 'slack', call: addInterrupted(dep, older), run: older })
        }
      }
      break
    }
    // SL-11 을 못 찾았으면 SL-13·SL-15 도 다른 실행에서 섞지 않는다
    if (!slackAuditRunId) {
      covered.add(callKey('slack', 'SL-13'))
      covered.add(callKey('slack', 'SL-15'))
    }
  }

  // 2) 나머지 모든 호출을 최신 실행부터 호출 단위로 고른다
  for (const older of candidateRuns) {
    for (const c of older.calls) {
      const key = callKey(c.provider, c.call_id)
      if (providerBlocked(older.run_id, c.provider) || excludedCalls.has(`${c.provider}:${c.call_id}`) || covered.has(key) || !usable(c)) continue
      if (interruptedSettings.has(key) && (c.completeness !== 'full' || !older.finished_at)) continue
      if (blocked(older.run_id, c.provider, c.call_id) || !hasCallRaw(older.run_id, c.provider, c.call_id)) continue
      covered.add(key)
      picked.push({ provider: c.provider, call: addInterrupted(c, older), run: older })
    }
  }

  if (!picked.length) return null

  const runId = `${run.run_id}-merged`
  const replaced = new Set(picked.map(p => callKey(p.provider, p.call.call_id)))
  const keptCalls = run.calls.filter(c => !replaced.has(callKey(c.provider, c.call_id)))
  fs.rmSync(mergedDir, { recursive: true, force: true })
  const rawOut = path.join(mergedDir, 'raw', runId)
  fs.mkdirSync(rawOut, { recursive: true })
  fs.mkdirSync(path.join(mergedDir, 'runs'), { recursive: true })

  // 이번 실행(run)의 기록된 원본 복사
  for (const provider of new Set(keptCalls.map(c => c.provider))) {
    const from = path.join(runSourceDir, 'raw', run.run_id, provider)
    if (!fs.existsSync(from)) continue
    const recorded = new Set(keptCalls.filter(c => c.provider === provider).map(c => c.call_id))
    const to = path.join(rawOut, provider)
    fs.mkdirSync(to, { recursive: true })
    for (const file of fs.readdirSync(from)) {
      const callId = /^(.+)-\d+\.json$/.exec(file)?.[1]
      if (callId && recorded.has(callId)) fs.copyFileSync(path.join(from, file), path.join(to, file))
    }
  }

  // 이전 실행에서 고른 호출의 원본 복사
  for (const p of picked) {
    const from = path.join(collectedDir, 'raw', p.run.run_id, p.provider)
    if (!fs.existsSync(from)) continue
    const to = path.join(rawOut, p.provider)
    fs.mkdirSync(to, { recursive: true })
    for (const file of fs.readdirSync(from)) {
      const callId = /^(.+)-\d+\.json$/.exec(file)?.[1]
      if (callId === p.call.call_id) linkOrCopyFile(path.join(from, file), path.join(to, file))
    }
  }

  const calls = [...keptCalls, ...picked.map(p => p.call)]
  fs.writeFileSync(
    path.join(mergedDir, 'runs', `${runId}.json`),
    JSON.stringify(
      {
        ...run,
        run_id: runId,
        ...(interruptedRuns.size > 0 ? { interrupted_runs: [...interruptedRuns].sort() } : {}),
        calls,
      },
      null,
      2,
    ),
  )

  const addedSeen = new Set<string>()
  const added: Array<{ provider: string; runId: string }> = []
  for (const p of picked) {
    const k = `${p.provider}\0${p.run.run_id}`
    if (addedSeen.has(k)) continue
    addedSeen.add(k)
    added.push({ provider: p.provider, runId: p.run.run_id })
  }
  return { root: mergedDir, runId, added }
}

/**
 * 이미 있는 수집 폴더(runs/, raw/ 가 든 폴더)의 한 실행을 정규화해 올린다. 수집 폴더는 읽기만 한다.
 * 다른 PC 에서 수집해 온 원본으로 시연할 때 쓴다.
 */
export async function importCollection(
  local: LocalDb,
  rawDir: string,
  runId: string | undefined,
  log: Log,
  opts: { exclude?: string[] | string; normalizeAndPublish?: typeof normalizeAndPublish } = {},
): Promise<PublishResult> {
  const normPub = opts.normalizeAndPublish ?? normalizeAndPublish
  const runs = readRuns(path.join(rawDir, 'runs'))
  const run = runId ? runs.find(r => r.run_id === runId) : runs.filter(r => Boolean(r.finished_at)).at(-1)
  if (!run) throw new Error(`${rawDir} 에 수집 실행${runId ? ` ${runId}` : ''} 이 없다 (runs/*.json)`)

  const rawExclude = opts.exclude === undefined
    ? []
    : (Array.isArray(opts.exclude) ? opts.exclude : opts.exclude.split(','))
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
  const excludeSet = new Set(rawExclude)
  if (excludeSet.size > 0) {
    const knownProviders = new Set(runs.flatMap(r => r.calls.map(c => c.provider)))
    const unknown = [...excludeSet].filter(p => !knownProviders.has(p))
    if (unknown.length > 0) {
      throw new Error(`모르는 provider: ${unknown.join(', ')} (${rawDir} 의 실행에 있는 provider: ${[...knownProviders].sort().join(', ') || '없음'})`)
    }
  }

  let targetRoot = rawDir
  let targetRunId = run.run_id
  if (excludeSet.size > 0) {
    const filteredRun: RunRecord = { ...run, calls: run.calls.filter(c => !excludeSet.has(c.provider)) }
    const sessionMerged = mergeSessionRuns(rawDir, [filteredRun], path.join(DATA_DIR, 'merged-import-session'))
    const merged = !runId
      ? mergeLatestRuns(rawDir, sessionMerged.run, path.join(DATA_DIR, 'merged-import'), sessionMerged.root, { excludeProviders: excludeSet })
      : null
    if (merged) {
      log(`이전 수집 호출을 함께 가져옴: ${merged.added.map(a => `${a.provider}(${a.runId})`).join(', ')}`)
      targetRoot = merged.root
      targetRunId = merged.runId
    } else {
      if (filteredRun.calls.length === 0) {
        throw new Error(`제외(${[...excludeSet].join(', ')}) 후 게시할 호출이 없습니다`)
      }
      targetRoot = sessionMerged.root
      targetRunId = sessionMerged.runId
    }
  } else if (!runId) {
    const merged = mergeLatestRuns(rawDir, run, path.join(DATA_DIR, 'merged-import'), rawDir)
    if (merged) {
      log(`이전 수집 호출을 함께 가져옴: ${merged.added.map(a => `${a.provider}(${a.runId})`).join(', ')}`)
      targetRoot = merged.root
      targetRunId = merged.runId
    }
  }

  try {
    return await normPub(local, targetRoot, targetRunId, log, 1)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const causes = validationFailureProviders(msg)
    const example = causes[0] ?? '<SaaS>'
    const hint = `특정 SaaS 를 빼고 다시 게시하려면 aegi import --raw ${rawDir} --exclude ${example}`
    log(hint)
    throw new Error(`${msg}\n${hint}`)
  }
}

/**
 * 정규화를 돌리고 건수만 돌려준다. 정규화 결과(객체·관계 전체, EA 행)를 받는 await 를 이 함수 안에 가둔다.
 * 부른 쪽 async 함수에서 바로 await 하면 V8 이 멈춘 함수의 레지스터에 결과를 남겨 다음 await(판정·게시) 내내 쥔다(1배에서 약 3.5GB)
 */
export async function normalizeCounts(
  options: Parameters<typeof normalizeProfiles>[0],
  run: (o: Parameters<typeof normalizeProfiles>[0]) => Promise<{ report: { counts: Record<string, number> } }> = normalizeProfiles,
): Promise<Record<string, number>> {
  const { report } = await run(options)
  return report.counts
}

export async function normalizeAndPublishInProcess(local: LocalDb, rawDir: string, runId: string, log: Log, step: number, skipPrune = false): Promise<PublishResult> {
  const total = step + 1
  log(`${step}/${total} 정규화 (run ${runId})`)
  const out = path.join(DATASETS_DIR, runId)
  fs.rmSync(out, { recursive: true, force: true })
  // 엔진 정규화(IM Profile)를 같은 프로세스에서 부른다. CLI(npm run normalize)와 같은 옵션 검사를 거친다
  const options = parseOptions(['--raw', rawDir, '--run', runId, '--out', out, '--model', IM_MODEL_DIR])
  // 정규화 결과(files)는 객체·관계 전체라 받지 않고 건수만 남긴다. 판정은 데이터셋 파일을 다시 읽는다(같은 프로세스에서 메모리를 두 벌 쓰지 않게)
  // 결과를 받는 await 는 normalizeCounts 안에 가둔다. 여기서 바로 await 하면 V8 이 이 함수의 레지스터에 결과를 남겨 판정·게시 내내 쥔다
  const c = await normalizeCounts(options)
  log(`객체 ${c.objects}, 관계 ${c.relations}, 동일인 연결 ${c.links}, 증거 ${c.observations} (원본 기록 ${c.records})`)

  log(`${step + 1}/${total} 판정과 게시`)
  // 이 데이터셋의 EA 는 방금 같은 코드로 정규화가 쓴 것이라 게시에서 다시 견주지 않는다(publish.ts 머리말, 근거 시험 test/importEaFresh.test.ts)
  const result = await publishCollectionDataset(
    local, out, () => prepareStandards(rawDir, runId, out), { name: `collected/${runId}`, log, skipPrune },
  )

  // 객체 키가 바뀌었으므로 이전 그래프로 연결한 로그 조회 결과를 버린다
  await clearLogCache(local)
  return result
}

const RESULT_PREFIX = '__AEGI_RESULT__:'
const STDERR_TAIL_LIMIT = 80
const NATIVE_FRAME_RE = /^\d+:\s+[0-9A-Fa-f]{8,}\b/
const JS_FRAME_RE = /^at\s+/
const V8_GC_RE = /^\[\d+:[0-9A-Fa-f]+\]/
const V8_SECTION_RE = /^(?:-----\s*Native stack trace\s*-----|<---\s*Last few GCs\s*--->|<---\s*JS stacktrace\s*--->)$/
const WARNING_DIAG_RE = /^(?:verify warning:|\[경고\]|경고:|\[mem\]|\(node:\d+\)|Warning:|Node\.js v\d+)/

/**
 * 자식 프로세스 stderr 줄들에서 사람에게 보여 줄 핵심 실패 사유를 뽑는다.
 * V8 OOM 등은 맨 끝 줄이 네이티브 스택 프레임이라 뒤에서 그대로 읽으면 원인 문구가 묻힌다.
 */
export function extractChildErrorReason(lines: readonly string[], code: number | null, signal?: NodeJS.Signals | null): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim()
    if (/^FATAL ERROR:\s*.+/.test(line)) return line
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim()
    if (/^\[오류\]\s*.+/.test(line) || /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError|URIError|EvalError)(?:\s+\[[A-Z0-9_]+\])?:\s*.+/.test(line)) {
      return line
    }
  }
  if (signal) {
    return `정규화·게시가 실패했습니다 (종료 코드 ${code}, 시그널 ${signal})`
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim()
    if (!line) continue
    if (NATIVE_FRAME_RE.test(line) || JS_FRAME_RE.test(line) || V8_GC_RE.test(line) || V8_SECTION_RE.test(line) || WARNING_DIAG_RE.test(line)) continue
    return line
  }
  return `정규화·게시가 실패했습니다 (종료 코드 ${code})`
}

export function createStderrCollector(limit = STDERR_TAIL_LIMIT): {
  push: (line: string) => void
  reason: (code: number | null, exitSignal?: NodeJS.Signals | null) => string
} {
  const lines: string[] = []
  let lastFatal = ''
  return {
    push(line: string) {
      const trimmed = line.trim()
      if (!trimmed) return
      if (/^FATAL ERROR:\s*.+/.test(trimmed)) lastFatal = trimmed
      lines.push(trimmed)
      if (lines.length > limit) lines.shift()
    },
    reason(code: number | null, exitSignal?: NodeJS.Signals | null) {
      if (lastFatal) return lastFatal
      return extractChildErrorReason(lines, code, exitSignal)
    },
  }
}

/**
 * 정규화·판정·게시를 별도 자식 프로세스에서 실행해 HTTP 서버 이벤트 루프를 막지 않는다.
 * 중지 신호가 오면 정규화 단계에서는 자식 프로세스를 끊고, 게시 단계는 서버(409 publishing)에서 막는다.
 */
export async function normalizeAndPublish(_local: LocalDb, rawDir: string, runId: string, log: Log, step: number, signal?: AbortSignal, skipPrune = false): Promise<PublishResult> {
  if (signal?.aborted) throw new CollectionCancelledError()
  const bundled = path.join(HOME, 'dist', 'aegi.mjs')
  const source = path.join(HOME, 'bin', 'aegi.ts')
  const args = ['normalize-publish', '--raw', rawDir, '--run', runId, '--step', String(step), ...(skipPrune ? ['--no-prune'] : [])]
  const baseArgv = fs.existsSync(bundled) ? [bundled, ...args] : ['--import', 'tsx', source, ...args]
  const heap = buildNormalizeChildArgv(baseArgv)
  log(formatHeapLimitLog(heap))
  const argv = heap.argv
  return new Promise<PublishResult>((resolve, reject) => {
    const child = spawn(process.execPath, argv, {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: HOME,
      env: { ...process.env, AEGI_HOME: HOME, AEGI_DATA_DIR: DATA_DIR },
    })
    let cancelled = false
    let result: PublishResult | null = null
    const stderr = createStderrCollector()
    const onAbort = () => {
      cancelled = true
      try { child.kill() } catch { /* pass */ }
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const rlOut = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
    rlOut.on('line', line => {
      if (line.startsWith(RESULT_PREFIX)) {
        try { result = JSON.parse(line.slice(RESULT_PREFIX.length)) as PublishResult } catch { /* pass */ }
        return
      }
      log(line)
    })
    const rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity })
    rlErr.on('line', line => {
      stderr.push(line)
      log(line)
    })

    child.on('error', err => {
      signal?.removeEventListener('abort', onAbort)
      reject(cancelled || signal?.aborted ? new CollectionCancelledError() : err)
    })
    child.on('close', (code, exitSignal) => {
      signal?.removeEventListener('abort', onAbort)
      if (cancelled || signal?.aborted) {
        reject(new CollectionCancelledError())
        return
      }
      if (code !== 0 || !result) {
        reject(new Error(stderr.reason(code, exitSignal)))
        return
      }
      resolve(result)
    })
  })
}

/** 내장 샘플: 합성 데이터셋. 감사 로그는 싣지 않는다(Splunk 를 연결하면 그 로그를 본다) */
export async function publishSample(local: LocalDb, log: Log): Promise<PublishResult> {
  const dir = path.join(DATASETS_DIR, 'sample')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(DATASETS_DIR, { recursive: true })
  fs.cpSync(path.join(SAMPLE_DIR, 'dataset'), dir, { recursive: true })
  const result = await publishDataset(local.exec, dir, { name: 'sample', log })
  await clearLogCache(local)
  return result
}

/** 빈 데이터셋: SaaS 연결 전 초기 상태 */
export async function publishEmpty(local: LocalDb, log: Log): Promise<PublishResult> {
  const dir = path.join(DATASETS_DIR, 'empty')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(DATASETS_DIR, { recursive: true })
  fs.cpSync(path.join(SAMPLE_DIR, 'empty-dataset'), dir, { recursive: true })
  const result = await publishDataset(local.exec, dir, { name: 'empty', log })
  await clearLogCache(local)
  return result
}

