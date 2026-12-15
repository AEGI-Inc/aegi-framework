/**
 * 실측 원본 수집 (계획서 5·7절, T-21). 읽기 전용.
 *
 *   npm run collect                              설정된 SaaS 전부, 로그 스트림은 커서부터
 *   npm run collect -- --only github,worker      일부 SaaS 만
 *   npm run collect -- --calls GH-13,GH-17       일부 호출만 (선행 호출이 필요하면 skipped 로 남는다)
 *   npm run collect -- --full                    커서 무시, since 부터 다시 (최종 수집 T-41)
 *   npm run collect -- --checkpoint              감사 로그(SL-11)의 하루 창이 끝날 때마다 커서 저장. 끊기면 다음 실행이 이어 받는다.
 *                                                이어 받은 실행에는 뒤쪽 사건만 있으므로, 앞 실행의 쪽을 함께 읽는 쪽에서만 쓴다
 *   npm run collect -- --list                    호출 목록과 자격증명 준비 상태만 보여 준다 (네트워크 없음)
 *   npm run collect -- --no-api-list             수집 API 목록 호출(RG-…) 없이 손코드 호출만
 *
 * 결과: collected/raw/<run_id>/..., collected/runs/<run_id>.json, collected/cursors.json, collected/labels/correlation.json
 * 자격증명: .env.collector, 설정: scripts/collect/collector.config.json (둘 다 git 제외).
 * 정규화(→ src/data/aegi_inc_measured_v1)는 이 원본만 읽는 별도 단계다 (T-22).
 */
import path from 'path'
import { fileURLToPath } from 'url'
import { Credentials, loadConfig, loadEnv } from './config'
import { slackApiBase, slackApiBaseWarning } from './lib/auth'
import { fetchTransport, HttpLayer, logHttpWait } from './lib/http'
import { CollectStore } from './lib/store'
import { Runner, type CallDef } from './lib/runner'
import type { ProviderContext } from './providers/common'
import { apiListCalls } from './providers/apiList'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export { PROVIDERS, newRunId } from './calls'
import { newRunId, selectCalls as selectProviderCalls } from './calls'

export function selectCalls(ctx: ProviderContext, only?: string[], callIds?: string[], opts: { apiList?: boolean } = {}): CallDef[] {
  const wantsApiList = opts.apiList || (callIds ?? []).some(c => /^RG-/i.test(c))
  return selectProviderCalls(ctx, only, callIds, wantsApiList ? apiListCalls : undefined)
}

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const only = argValue(args, '--only')?.split(',').map(s => s.trim()).filter(Boolean)
  const callIds = argValue(args, '--calls')?.split(',').map(s => s.trim()).filter(Boolean)
  const configFile = path.resolve(ROOT, argValue(args, '--config') ?? 'scripts/collect/collector.config.json')
  const envFile = path.resolve(ROOT, argValue(args, '--env') ?? '.env.collector')
  const outDir = path.resolve(ROOT, argValue(args, '--out') ?? 'collected')

  const config = loadConfig(configFile)
  // `_FILE` 경로는 .env 파일이 있는 폴더 기준이다 (다른 체크아웃의 .env.collector 를 가리켜도 열쇠 파일을 찾는다)
  // 갱신한 토큰(Slack 설정 토큰 등)은 이 env 파일에 원자 갱신으로 다시 쓴다
  const creds = new Credentials(loadEnv(envFile), path.dirname(envFile), undefined, envFile)
  // 공급자와 실행기가 읽는 수집 상한과 Slack API 주소는 셸에서 지정한 값을 우선한다.
  for (const name of ['AEGI_COLLECT_FANOUT_LIMIT', 'AEGI_COLLECT_MAX_PAGES', 'AEGI_COLLECT_GITHUB_MAX_PAGES', 'AEGI_SLACK_API_BASE']) {
    const value = creds.get(name)
    if (process.env[name] === undefined && value !== undefined) process.env[name] = value
  }
  const ctx: ProviderContext = { config, creds, transport: fetchTransport }
  const apiList = !args.includes('--no-api-list')
  const calls = selectCalls(ctx, only, callIds, { apiList })

  if (args.includes('--list')) {
    for (const c of calls) {
      const reason = c.unavailable?.()
      console.log(`${reason ? '–' : '•'} [${c.provider}] ${c.id} — ${c.title}${reason ? `  (${reason})` : ''}`)
    }
    return
  }

  const now = new Date()
  const runId = newRunId(now)
  const store = new CollectStore(outDir, runId)

  let stopRequested = false
  const onSignal = () => {
    stopRequested = true
  }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  let stdinBuf = ''
  const onStdinData = (chunk: Buffer | string) => {
    stdinBuf += String(chunk)
    const lines = stdinBuf.split(/\r?\n/)
    stdinBuf = lines.pop() ?? ''
    if (lines.some(l => l.trim() === 'stop')) {
      stopRequested = true
    }
  }
  if (process.stdin && !process.stdin.destroyed) {
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', onStdinData)
    process.stdin.resume()
    if (typeof process.stdin.unref === 'function') process.stdin.unref()
  }

  const deadlineArg = argValue(args, '--deadline')
  const limitMinArg = argValue(args, '--time-limit-minutes')
  const timeLimitMinutes = limitMinArg !== undefined && Number.isFinite(Number(limitMinArg))
    ? Math.max(0, Math.round(Number(limitMinArg)))
    : deadlineArg
      ? Math.max(1, Math.round((Date.parse(deadlineArg) - now.getTime()) / 60000))
      : undefined

  const rawResumeHours = process.env.AEGI_COLLECT_RESUME_HOURS ?? creds.get('AEGI_COLLECT_RESUME_HOURS')
  const resumeHours = rawResumeHours !== undefined && rawResumeHours.trim() !== '' && Number.isFinite(Number(rawResumeHours))
    ? Math.max(0, Number(rawResumeHours))
    : 72
  // 오래 걸리는 호출(yieldable) 하나가 한 번에 쓰는 시간(분). 넘기면 시작하지 않은 호출을 먼저 돌린다. 0 또는 off 면 끈다
  const rawSlice = (process.env.AEGI_COLLECT_CALL_SLICE_MINUTES ?? creds.get('AEGI_COLLECT_CALL_SLICE_MINUTES'))?.trim()
  const callSliceMinutes = rawSlice === undefined || rawSlice === '' ? undefined
    : rawSlice.toLowerCase() === 'off' ? 0
      : Number.isFinite(Number(rawSlice)) ? Math.max(0, Number(rawSlice)) : undefined

  const runner = new Runner({
    store,
    http: new HttpLayer({ transport: fetchTransport, retryDelayMs: 1000, onWait: logHttpWait }),
    period: { since: config.since, until: now.toISOString() },
    ignoreCursors: args.includes('--full'),
    checkpointCursors: args.includes('--checkpoint'),
    noResume: args.includes('--no-resume'),
    resumeHours,
    shouldStop: () => stopRequested,
    deadline: deadlineArg,
    timeLimitMinutes,
    callSliceMinutes,
    log: line => console.log(line),
  })
  try {
    slackApiBase(process.env)
  } catch {
    console.warn('[경고] AEGI_SLACK_API_BASE 값이 주소가 아니어서 Slack 을 수집하지 않습니다')
  }
  const slackWarn = slackApiBaseWarning(process.env)
  if (slackWarn) console.warn(`[경고] ${slackWarn}`)
  console.log(`수집 시작 run_id=${runId}, 기간 ${config.since} ~ ${now.toISOString()}${args.includes('--full') ? ' (커서 무시)' : ''}\n`)
  let run
  try {
    run = await runner.runAll(calls, { only: only ?? null, calls: callIds ?? null, full: args.includes('--full'), checkpoint: args.includes('--checkpoint'), registry: apiList })
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    if (process.stdin && !process.stdin.destroyed) {
      process.stdin.off('data', onStdinData)
      process.stdin.pause()
    }
  }

  const count = (c: string) => run.calls.filter(r => r.completeness === c).length
  const pages = run.calls.reduce((n, r) => n + r.pages, 0)
  console.log(`\n완료: full ${count('full')} · partial ${count('partial')} · failed ${count('failed')} · skipped ${count('skipped')} · 원본 ${pages}쪽 · 라벨 ${runner.labels.length}건`)
  console.log(`실행 기록: ${path.relative(ROOT, path.join(outDir, 'runs', `${runId}.json`))}`)
  if (run.ended === 'stopped' || run.ended === 'time_limit') process.exitCode = 3
  else if (count('failed')) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
