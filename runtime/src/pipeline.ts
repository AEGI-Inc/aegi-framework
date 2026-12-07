/**
 * 수집 → 정규화 → 판정·게시. 감사 로그는 기업 Splunk 에서 조회 때 읽는다(src/logs.ts). 수집은 엔진 CLI 를 자식 프로세스로, 정규화는 엔진 함수를 같은 프로세스에서 돌린다.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { Credentials } from '../engine/scripts/collect/config.ts'
import { saveEnvValues } from './env.ts'
import { buildNormalizeChildArgv, formatHeapLimitLog } from './heap.ts'
import { fetchTransport } from '../engine/scripts/collect/lib/http.ts'
import { selectCalls } from '../engine/scripts/collect/run.ts'
import { getHead, pruneSnapshots, SNAPSHOT_TABLES } from '../engine/scripts/loader/snapshot.ts'
import { collectorConfig, missingIdentifiers } from './collectorConfig.ts'
import type { LocalDb } from './db.ts'
import { clearLogCache } from './logs.ts'
import { COLLECTED_DIR, DATA_DIR, DATASETS_DIR, ENGINE_DIR, ENV_FILE, HOME, IM_MODEL_DIR, SAMPLE_DIR } from './paths.ts'
import { publishDataset, type PublishResult } from './publish.ts'
import { judgeStandards } from './standards.ts'
import { readRuns } from './status.ts'
import { listGitHubOrganizations, resolveGithubAppPem, resolveSlackTeamId } from './oauth.ts'
import type { RunRecord } from '../engine/scripts/collect/lib/store.ts'
// @ts-expect-error 엔진 정규화기는 JS(.mjs)라 타입이 없다
import { normalizeProfiles } from '../engine/scripts/collect/profile-binding/runner/normalize.mjs'
// @ts-expect-error 위와 같다
import { parseOptions } from '../engine/scripts/collect/profile-binding/runner/options.mjs'

type Log = (line: string) => void

export class CollectionCancelledError extends Error {
  constructor(message = '수집이 사용자에 의해 중지되었습니다.') {
    super(message)
    this.name = 'CollectionCancelledError'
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
export async function runCollector(args: string[], log: Log, extraEnv: Record<string, string> = {}, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new CollectionCancelledError()
  const bundled = path.join(HOME, 'dist', 'collect.mjs')
  const source = path.join(ENGINE_DIR, 'scripts', 'collect', 'run.ts')
  const baseArgv = fs.existsSync(bundled) ? [bundled, ...args] : ['--import', 'tsx', source, ...args]
  const heap = buildNormalizeChildArgv(baseArgv)
  log(formatHeapLimitLog(heap))
  const argv = heap.argv
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'], cwd: HOME, env: { ...process.env, ...extraEnv, AEGI_HOME: HOME } })
    let cancelled = false
    const onAbort = () => {
      cancelled = true
      try {
        child.kill()
      } catch {
        // pass
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const rlOut = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
    rlOut.on('line', line => log(line))
    const rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity })
    rlErr.on('line', line => log(line))

    child.on('error', err => {
      signal?.removeEventListener('abort', onAbort)
      rlOut.close(); rlErr.close()
      reject(cancelled || signal?.aborted ? new CollectionCancelledError() : err)
    })
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      if (cancelled || signal?.aborted) {
        reject(new CollectionCancelledError())
        return
      }
      // 종료 코드 1 은 일부 호출 실패다. 받은 것만으로 계속하고, 받은 것이 없으면 아래에서 멈춘다
      if (code !== 0 && code !== 1) reject(new Error(`수집이 실패했다 (종료 코드 ${code})`))
      else resolve()
    })
  })
}

async function deleteIntermediateSnapshot(local: LocalDb, snapshotId: string, restorePrevSnapshotId: string | null): Promise<void> {
  await local.exec.query(`UPDATE graph_head SET previous_snapshot_id = ? WHERE name = 'current'`, [restorePrevSnapshotId])
  const statements = SNAPSHOT_TABLES.map(t => ({ sql: `DELETE FROM ${t} WHERE snapshot_id = ?`, params: [snapshotId] }))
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
}

export interface FailedPublishProvider {
  provider: string
  stage: 'config' | 'log'
  reason: string
}

export type CollectPublishResult = PublishResult & {
  failedProviders?: FailedPublishProvider[]
}

export async function collectAndPublish(
  local: LocalDb,
  env: Record<string, string>,
  log: Log,
  opts: { only?: string; signal?: AbortSignal; hooks?: CollectPublishHooks } = {},
): Promise<CollectPublishResult> {
  if (opts.signal?.aborted) throw new CollectionCancelledError()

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
  const failedLogPublishProviders = new Map<string, string>()
  const failedLogCalls = new Set<string>()
  // 이전 세션에서 검증 오류로 게시를 막았던 실행. 다시 시작한 뒤에도 그 실행은 합치지 않는다
  const blockedRunCalls = new Set<string>()
  for (const f of readPublishFailures()) for (const id of f.call_ids) blockedRunCalls.add(failedRunCallKey(f.run_id, f.provider, id))
  // 직전 게시에 함께 합쳤던 이전 실행. 검증 오류의 원인이 이번 수집인지 이전 실행인지 가를 때 쓴다
  let lastMergedOlder: Array<{ provider: string; runId: string }> = []
  // 게시에 성공한 적이 있는 실행. 원인 후보에서 뺀다
  const publishedRuns = new Set(readPublishedRuns().map(r => publishedRunKey(r.run_id, r.provider)))
  const rememberFailure = (run: RunRecord, provider: string, stage: PublishFailureRecord['stage'], reason: string): void => {
    const callIds = run.calls.filter(c => c.provider === provider).map(c => c.call_id)
    for (const id of callIds) blockedRunCalls.add(failedRunCallKey(run.run_id, provider, id))
    try {
      recordPublishFailure({ run_id: run.run_id, provider, call_ids: callIds, stage, reason, recorded_at: new Date().toISOString() })
    } catch (err) {
      log(`경고: 게시 실패 기록을 저장하지 못했습니다 (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  let lastPublishedSnapId: string | null = null
  let lastResult: PublishResult | null = null

  const publishSession = async (stageLabel: string, providerName: string): Promise<void> => {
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
        excludeProviders: failedPublishProviders.size ? new Set(failedPublishProviders.keys()) : undefined,
        excludeCalls: failedLogCalls.size ? failedLogCalls : undefined,
        excludeRunCalls: blockedRunCalls.size ? blockedRunCalls : undefined,
      },
    )
    lastMergedOlder = latestMerged?.added ?? []
    let res: PublishResult
    if (latestMerged) {
      log(`이전 수집 호출을 함께 게시: ${latestMerged.added.map(a => `${a.provider}(${a.runId})`).join(', ')}`)
      res = await normPub(local, latestMerged.root, latestMerged.runId, log, 2, opts.signal, true)
    } else {
      res = await normPub(local, sessionMerged.root, sessionMerged.runId, log, 2, opts.signal, true)
    }
    const prevSnapId = lastPublishedSnapId
    lastPublishedSnapId = res.snapshotId
    lastResult = res
    log(`${stageLabel} ${providerName} 게시 완료 (${res.snapshotId})`)
    const nowPublished = [
      ...sessionRuns.flatMap(r => [...new Set(r.calls.map(c => c.provider))].map(provider => ({ run_id: r.run_id, provider }))),
      ...lastMergedOlder.map(o => ({ run_id: o.runId, provider: o.provider })),
    ].filter(r => !publishedRuns.has(publishedRunKey(r.run_id, r.provider)))
    if (nowPublished.length) {
      for (const r of nowPublished) publishedRuns.add(publishedRunKey(r.run_id, r.provider))
      try {
        recordPublishedRuns(nowPublished)
      } catch (err) {
        log(`경고: 게시 성공 기록을 저장하지 못했습니다 (${err instanceof Error ? err.message : String(err)})`)
      }
    }
    try {
      if (prevSnapId && prevSnapId !== res.snapshotId) {
        await delSnap(local, prevSnapId, preHead?.snapshot_id ?? null)
      }
      await pruneSnaps(local.exec)
    } catch (err) {
      log(`경고: 스냅샷 정리 실패 (${err instanceof Error ? err.message : String(err)}) — 게시 결과(${res.snapshotId})는 유지됩니다`)
    }
  }

  const runStagePerProvider = async (
    stageLabel: '1단계' | '2단계',
    stepPrefix: string,
    stepSuffix: string,
    providers: string[],
    callsByProvider: Record<string, string[]>,
    onProviderDone?: (p: string) => void,
  ): Promise<void> => {
    for (let i = 0; i < providers.length; i++) {
      const p = providers[i]!
      if (failedPublishProviders.has(p)) continue
      const pCalls = callsByProvider[p] ?? []
      if (!pCalls.length) continue
      if (opts.signal?.aborted) throw new CollectionCancelledError()
      log(`1/4 ${stepPrefix} [${i + 1}/${providers.length}] ${p} (${stepSuffix})`)
      const before = new Set(readRuns().map(r => r.run_id))
      try {
        await runCol(
          ['--config', configFile, '--env', ENV_FILE, '--out', COLLECTED_DIR, '--full', '--only', p, '--calls', pCalls.join(',')],
          log,
          extraEnv,
          opts.signal,
        )
      } catch (err) {
        if (err instanceof CollectionCancelledError || opts.signal?.aborted) throw new CollectionCancelledError()
        log(`경고: ${p} ${stepPrefix} 실패 (${err instanceof Error ? err.message : String(err)}) — 다음 SaaS 를 계속 진행합니다`)
        continue
      }
      if (opts.signal?.aborted) throw new CollectionCancelledError()
      const pRun = readRuns().filter(r => !before.has(r.run_id) && Boolean(r.finished_at)).at(-1)
      if (!pRun) {
        log(`경고: ${p} ${stepPrefix} 완료 기록이 없어 건너뜁니다`)
        continue
      }
      if (countDone(pRun) === 0) continue
      sessionRuns.push(pRun)
      onProviderDone?.(p)
      try {
        await publishSession(stageLabel, p)
      } catch (err) {
        if (err instanceof CollectionCancelledError || opts.signal?.aborted) throw new CollectionCancelledError()
        const msg = err instanceof Error ? err.message : String(err)
        if (isValidationFailure(msg)) {
          // 게시에 성공한 적이 있는 이전 실행은 원인 후보가 아니다
          const older = lastMergedOlder.filter(o => !publishedRuns.has(publishedRunKey(o.runId, o.provider)))
          if (!older.length) {
            // 함께 합친 이전 실행이 없거나 모두 게시된 적이 있으니 원인은 이번 수집이다
            rememberFailure(pRun, p, stageLabel === '2단계' ? 'log' : 'config', msg)
          } else {
            // 게시된 적이 없는 이전 실행을 빼고 한 번 더 게시한다. 되면 원인은 이전 실행이고, 안 되면 어느 쪽인지 알 수 없어 기록하지 않는다
            const all = readRuns()
            const keys = older.flatMap(o => (all.find(r => r.run_id === o.runId)?.calls ?? [])
              .filter(c => c.provider === o.provider).map(c => failedRunCallKey(o.runId, o.provider, c.call_id)))
              .filter(k => !blockedRunCalls.has(k))
            for (const k of keys) blockedRunCalls.add(k)
            try {
              log(`${p} 게시가 검증에서 막혀, 함께 합친 이전 실행(${older.map(o => `${o.provider}(${o.runId})`).join(', ')})을 빼고 다시 게시합니다`)
              await publishSession(stageLabel, p)
              // 이전 실행이 하나일 때만 원인이 분명하므로 저장한다. 여럿이면 이번 세션에서만 뺀다
              const olderRun = older.length === 1 ? all.find(r => r.run_id === older[0]!.runId) : undefined
              if (olderRun) rememberFailure(olderRun, older[0]!.provider, 'older', msg)
              continue
            } catch (retryErr) {
              if (retryErr instanceof CollectionCancelledError || opts.signal?.aborted) throw new CollectionCancelledError()
              for (const k of keys) blockedRunCalls.delete(k)
            }
          }
        }
        if (stageLabel === '2단계' && completedConfigProviders.has(p)) {
          log(`경고: ${p} 로그 정규화·게시 실패 (${msg}) — 1단계 설정 게시 결과는 유지하고 다음 SaaS 를 계속 진행합니다`)
          failedLogPublishProviders.set(p, msg)
          const idx = sessionRuns.lastIndexOf(pRun)
          if (idx >= 0) sessionRuns.splice(idx, 1)
          for (const c of pRun.calls) failedLogCalls.add(`${c.provider}:${c.call_id}`)
        } else {
          log(`경고: ${p} 정규화·게시 실패 (${msg}) — 이 SaaS 를 빼고 다음 SaaS 를 계속 진행합니다 (이전 실행의 ${p} 데이터도 이번 스냅샷 병합에서 제외됩니다)`)
          failedPublishProviders.set(p, msg)
          completedConfigProviders.delete(p)
          for (let idx = sessionRuns.length - 1; idx >= 0; idx--) {
            if (sessionRuns[idx]!.calls.every(c => c.provider === p)) sessionRuns.splice(idx, 1)
          }
        }
      }
    }
  }

  // 1단계: SaaS별 설정 수집 (감사 로그 제외) -> SaaS 하나 끝날 때마다 즉시 게시
  const configProviders = targetProviders.filter(p => (plan.configCallsByProvider[p]?.length ?? 0) > 0)
  await runStagePerProvider('1단계', '설정 수집', '감사 로그 제외', configProviders, plan.configCallsByProvider, p => {
    completedConfigProviders.add(p)
  })

  // 2단계: SaaS별 로그 수집 (감사 로그) -> SaaS 하나 끝날 때마다 1단계와 합쳐 재게시
  const logProviders = targetProviders.filter(p => (plan.logCallsByProvider[p]?.length ?? 0) > 0)
  await runStagePerProvider('2단계', '로그 수집', '감사 로그 — 오래 걸릴 수 있음', logProviders, plan.logCallsByProvider)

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
  return failedProviders.length > 0 ? { ...lastResult, failedProviders } : lastResult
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

  for (const r of runs) {
    const rawRoot = path.join(collectedDir, 'raw', r.run_id)
    if (!fs.existsSync(rawRoot)) continue
    for (const provider of new Set(r.calls.map(c => c.provider))) {
      const from = path.join(rawRoot, provider)
      if (!fs.existsSync(from)) continue
      const recorded = new Set(r.calls.filter(c => c.provider === provider).map(c => c.call_id))
      const to = path.join(rawOut, provider)
      fs.mkdirSync(to, { recursive: true })
      for (const file of fs.readdirSync(from)) {
        const callId = /^(.+)-\d+\.json$/.exec(file)?.[1]
        if (callId && recorded.has(callId)) fs.copyFileSync(path.join(from, file), path.join(to, file))
      }
    }
  }

  const callsMap = new Map<string, RunRecord['calls'][number]>()
  for (const r of runs) {
    for (const c of r.calls) callsMap.set(`${c.provider}:${c.call_id}`, c)
  }
  const nextArgs = { ...(lastRun.args ?? {}) }
  if (opts.only && opts.only.length > 0) nextArgs.only = opts.only
  else delete nextArgs.only

  const mergedRun: RunRecord = {
    ...lastRun,
    run_id: runId,
    started_at: firstRun.started_at,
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
}

const publishFailuresFile = () => path.join(DATA_DIR, 'publish-failures.json')
export const failedRunCallKey = (runId: string, provider: string, callId: string) => `${runId}\0${provider}\0${callId}`
/** 정규화 검증 단계가 던지는 오류(`IM Profile validation failed`·`Lineage validation failed`)만 기록한다. 그 밖의 게시 오류는 다음 수집에서 다시 시도한다 */
const isValidationFailure = (msg: string) => /validation failed/i.test(msg)

/** 저장된 게시 실패 기록. 원본 실행 기록이 지워진 것은 버린다. 파일이 없거나 깨졌으면 빈 목록 */
export function readPublishFailures(): PublishFailureRecord[] {
  let list: unknown
  try {
    list = JSON.parse(fs.readFileSync(publishFailuresFile(), 'utf8'))?.failures
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list.filter((f): f is PublishFailureRecord =>
    typeof f?.run_id === 'string' && typeof f?.provider === 'string' && Array.isArray(f?.call_ids) &&
    fs.existsSync(path.join(COLLECTED_DIR, 'runs', `${f.run_id}.json`)))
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

function recordPublishFailure(rec: PublishFailureRecord): void {
  const failures = [...readPublishFailures().filter(f => !(f.run_id === rec.run_id && f.provider === rec.provider)), rec]
  writePublishState(failures, readPublishedRuns())
}

function recordPublishedRuns(runs: Array<{ run_id: string; provider: string }>): void {
  const seen = new Set<string>()
  const published = [...readPublishedRuns(), ...runs].filter(r => {
    const k = publishedRunKey(r.run_id, r.provider)
    return seen.has(k) ? false : (seen.add(k), true)
  })
  writePublishState(readPublishFailures(), published)
}

/**
 * 이번 실행에 없는 호출(provider, call_id)마다 `full`·`partial` 로 끝난 가장 최근 완료 실행(`finished_at` 있음)에서
 * 해당 호출을 가져와 한 실행으로 합친다(엔진 collect/merge.ts 와 같은 호출 단위 규칙).
 * - 중지/비정상 종료된 실행(`finished_at` 없음)은 어느 경우에도 합치지 않는다.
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
  } = {},
): { root: string; runId: string; added: Array<{ provider: string; runId: string }> } | null {
  const excluded = opts.excludeProviders instanceof Set
    ? opts.excludeProviders
    : new Set(opts.excludeProviders ?? [])
  const excludedCalls = opts.excludeCalls instanceof Set
    ? opts.excludeCalls
    : new Set(opts.excludeCalls ?? [])
  const usable = (c: RunRecord['calls'][number]) => c.completeness === 'full' || c.completeness === 'partial'
  const callKey = (provider: string, callId: string) => `${provider}\0${callId}`
  const blocked = (runId: string, provider: string, callId: string) => Boolean(opts.excludeRunCalls?.has(failedRunCallKey(runId, provider, callId)))

  const covered = new Set(run.calls.map(c => callKey(c.provider, c.call_id)))
  // 이번 실행에 이미 SL-11 이 있으면 SL-13·SL-15 도 같은 실행 기준이므로 이전 실행에서 가져오지 않는다
  if (covered.has(callKey('slack', 'SL-11')) || excludedCalls.has('slack:SL-11')) {
    covered.add(callKey('slack', 'SL-13'))
    covered.add(callKey('slack', 'SL-15'))
  }

  const finishedRuns = readRuns(path.join(collectedDir, 'runs'))
    .reverse()
    .filter(r => r.run_id !== run.run_id && Boolean(r.finished_at))

  const hasCallRaw = (runId: string, provider: string, callId: string): boolean => {
    const dir = path.join(collectedDir, 'raw', runId, provider)
    if (!fs.existsSync(dir)) return false
    return fs.readdirSync(dir).some(f => /^(.+)-\d+\.json$/.exec(f)?.[1] === callId)
  }

  const picked: Array<{ provider: string; call: RunRecord['calls'][number]; run: RunRecord }> = []
  let slackAuditRunId: string | null = null

  // 1) SL-11 이 아직 없으면 SL-11 의 가장 최근 완료 실행을 먼저 결정해 SL-13·SL-15 와 같은 실행으로 묶는다
  if (!excluded.has('slack') && !excludedCalls.has('slack:SL-11') && !covered.has(callKey('slack', 'SL-11'))) {
    for (const older of finishedRuns) {
      const sl11 = older.calls.find(c => c.provider === 'slack' && c.call_id === 'SL-11' && usable(c))
      if (!sl11 || blocked(older.run_id, 'slack', 'SL-11') || !hasCallRaw(older.run_id, 'slack', 'SL-11')) continue
      slackAuditRunId = older.run_id
      covered.add(callKey('slack', 'SL-11'))
      picked.push({ provider: 'slack', call: sl11, run: older })
      for (const depId of SLACK_AUDIT_DEPENDENT_CALLS) {
        covered.add(callKey('slack', depId))
        const dep = older.calls.find(c => c.provider === 'slack' && c.call_id === depId && usable(c))
        if (dep && !blocked(older.run_id, 'slack', depId) && hasCallRaw(older.run_id, 'slack', depId)) {
          picked.push({ provider: 'slack', call: dep, run: older })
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

  // 2) 나머지 모든 호출을 최신 완료 실행부터 호출 단위로 고른다
  for (const older of finishedRuns) {
    for (const c of older.calls) {
      const key = callKey(c.provider, c.call_id)
      if (excluded.has(c.provider) || excludedCalls.has(`${c.provider}:${c.call_id}`) || covered.has(key) || !usable(c)) continue
      if (blocked(older.run_id, c.provider, c.call_id) || !hasCallRaw(older.run_id, c.provider, c.call_id)) continue
      covered.add(key)
      picked.push({ provider: c.provider, call: c, run: older })
    }
  }

  if (!picked.length) return null

  const runId = `${run.run_id}-merged`
  fs.rmSync(mergedDir, { recursive: true, force: true })
  const rawOut = path.join(mergedDir, 'raw', runId)
  fs.mkdirSync(rawOut, { recursive: true })
  fs.mkdirSync(path.join(mergedDir, 'runs'), { recursive: true })

  // 이번 실행(run)의 기록된 원본 복사
  for (const provider of new Set(run.calls.map(c => c.provider))) {
    const from = path.join(runSourceDir, 'raw', run.run_id, provider)
    if (!fs.existsSync(from)) continue
    const recorded = new Set(run.calls.filter(c => c.provider === provider).map(c => c.call_id))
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
      if (callId === p.call.call_id) fs.copyFileSync(path.join(from, file), path.join(to, file))
    }
  }

  const calls = [...run.calls, ...picked.map(p => p.call)]
  fs.writeFileSync(path.join(mergedDir, 'runs', `${runId}.json`), JSON.stringify({ ...run, run_id: runId, calls }, null, 2))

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
export async function importCollection(local: LocalDb, rawDir: string, runId: string | undefined, log: Log): Promise<PublishResult> {
  const runs = readRuns(path.join(rawDir, 'runs'))
  const run = runId ? runs.find(r => r.run_id === runId) : runs.filter(r => Boolean(r.finished_at)).at(-1)
  if (!run) throw new Error(`${rawDir} 에 수집 실행${runId ? ` ${runId}` : ''} 이 없다 (runs/*.json)`)
  if (!runId) {
    const merged = mergeLatestRuns(rawDir, run, path.join(DATA_DIR, 'merged-import'), rawDir)
    if (merged) {
      log(`이전 수집 호출을 함께 가져옴: ${merged.added.map(a => `${a.provider}(${a.runId})`).join(', ')}`)
      return normalizeAndPublish(local, merged.root, merged.runId, log, 1)
    }
  }
  return normalizeAndPublish(local, rawDir, run.run_id, log, 1)
}

export async function normalizeAndPublishInProcess(local: LocalDb, rawDir: string, runId: string, log: Log, step: number, skipPrune = false): Promise<PublishResult> {
  const total = step + 1
  log(`${step}/${total} 정규화 (run ${runId})`)
  const out = path.join(DATASETS_DIR, runId)
  fs.rmSync(out, { recursive: true, force: true })
  // 엔진 정규화(IM Profile)를 같은 프로세스에서 부른다. CLI(npm run normalize)와 같은 옵션 검사를 거친다
  const options = parseOptions(['--raw', rawDir, '--run', runId, '--out', out, '--model', IM_MODEL_DIR])
  // 정규화 결과(files)는 객체·관계 전체라 받지 않고 건수만 남긴다. 판정은 데이터셋 파일을 다시 읽는다(같은 프로세스에서 메모리를 두 벌 쓰지 않게)
  const c = (await normalizeProfiles(options)).report.counts
  log(`객체 ${c.objects}, 관계 ${c.relations}, 동일인 연결 ${c.links}, 증거 ${c.observations} (원본 기록 ${c.records})`)

  log(`${step + 1}/${total} 판정과 게시`)
  const result = await publishDataset(local.exec, out, { name: `collected/${runId}`, log, computeEa: true, skipPrune })

  // 기준별 판정은 수집 원본을 읽는다. 실패해도 그래프 게시는 그대로 둔다
  const standards = await judgeStandards(local, rawDir, runId, out, result.snapshotId, log)
  if (standards.state === 'skipped') log(`기준별 판정 건너뜀: ${standards.reason}`)

  // 객체 키가 바뀌었으므로 이전 그래프로 연결한 로그 조회 결과를 버린다
  await clearLogCache(local)
  return result
}

const RESULT_PREFIX = '__AEGI_RESULT__:'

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
    let stderrTail = ''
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
      stderrTail = line
      log(line)
    })

    child.on('error', err => {
      signal?.removeEventListener('abort', onAbort)
      reject(cancelled || signal?.aborted ? new CollectionCancelledError() : err)
    })
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      if (cancelled || signal?.aborted) {
        reject(new CollectionCancelledError())
        return
      }
      if (code !== 0 || !result) {
        reject(new Error(stderrTail || `정규화·게시가 실패했습니다 (종료 코드 ${code})`))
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

