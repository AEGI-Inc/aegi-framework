/**
 * AEGI 로컬 설치판 명령.
 *
 *   aegi start [--port 5199] [--host 127.0.0.1] [--no-open]   대시보드를 연다. 게시된 데이터가 없으면 내장 샘플을 먼저 올린다
 *   aegi collect [--only github,okta] [--serve]                .env 의 SaaS 를 수집 → 정규화 → 판정 → 게시 (→ 대시보드)
 *   aegi import --raw <수집 폴더> [--run <id>] [--serve]          다른 PC 에서 수집한 원본을 정규화 → 판정 → 게시
 *   aegi doctor [--estimate]                                    Node, Python, .env, AI 키, 수집 자격증명, 데이터, 규모 예측, Splunk 연결을 점검
 *   aegi splunk                                                 Splunk 연결과 출처별 최근 7일 이벤트 수만 점검
 *   aegi sample                                                 내장 샘플을 다시 올리고 current 로
 *   aegi reset --yes                                            data/ 를 지운다(수집 원본, 데이터셋, SQLite)
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { getHead, getSnapshot } from '../engine/scripts/loader/snapshot.ts'
import { collectorConfig, missingIdentifiers } from '../src/collectorConfig.ts'
import { migrate, openDb, type LocalDb } from '../src/db.ts'
import { accessPassword, assistantEnv, loadEnv } from '../src/env.ts'
import { effectiveMaxHeapMb } from '../src/heap.ts'
import { createLogServices } from '../src/logs.ts'
import { checkSplunk, tlsLabel } from '../src/splunk.ts'
import { DATA_DIR, DB_FILE, ENV_FILE, HOME, WEB_DIR } from '../src/paths.ts'
import { collectAndPublish, importCollection, normalizeAndPublishInProcess, normalizeOnlyInProcess, publishEmpty, publishOnlyInProcess, publishSample, runCollector } from '../src/pipeline.ts'
import { estimateFromOktaUserCount, formatDurationCompact, formatEstimateWarnings, summarizeCollectedScale } from '../src/scaleEstimate.ts'
import { buildPortWarning, startServer } from '../src/server.ts'
import { collectorStatusLive, readRuns } from '../src/status.ts'
import { slackApiBaseWarning } from '../engine/scripts/collect/lib/auth.ts'
import { findPython } from '../src/standards.ts'

const args = process.argv.slice(2)
const USAGE = `AEGI 로컬 설치판

  aegi start [--port 5199] [--host 127.0.0.1] [--no-open]   대시보드를 연다. 명령을 안 쓰면 start
  aegi collect [--only github,okta] [--serve]                .env 의 SaaS 를 수집 → 정규화 → 판정 → 게시
  aegi import --raw <수집 폴더> [--run <id>] [--serve]          다른 PC 에서 수집한 원본을 정규화 → 판정 → 게시
  aegi doctor [--estimate]                                    Node, Python, .env, AI 키, 수집 자격증명, 데이터, 규모 예측, Splunk 연결 점검
  aegi splunk                                                 Splunk 연결과 출처별 최근 7일 이벤트 수만 점검
  aegi sample                                                 내장 샘플을 다시 올리고 current 로
  aegi reset --yes                                            data/ 를 지운다(수집 원본, 데이터셋, SQLite)
  aegi help                                                   이 목록`
if (args[0] === 'help' || args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'start'
const option = (name: string) => { const i = args.indexOf(name); const v = i >= 0 ? args[i + 1] : undefined; return v && !v.startsWith('--') ? v : undefined }
const log = (line: string) => console.log(`  ${line}`)

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major! < 22 || (major === 22 && minor! < 13)) throw new Error(`Node ${process.versions.node} 이다. Node 22.13 이상(권장 24 LTS)이 필요하다`)
}

async function open(): Promise<LocalDb> {
  const local = openDb(DB_FILE)
  const ran = await migrate(local)
  if (ran.length) log(`DB 준비: ${DB_FILE} (마이그레이션 ${ran.length}개)`)
  return local
}

async function current(local: LocalDb) {
  const head = await getHead(local.exec)
  return head ? await getSnapshot(local.exec, head.snapshot_id) : null
}

async function serve(local: LocalDb, env: Record<string, string>) {
  if (!fs.existsSync(WEB_DIR)) throw new Error(`화면 빌드가 없다: ${WEB_DIR}`)
  const host = option('--host') ?? env.AEGI_HOST ?? '127.0.0.1'
  const port = Number(option('--port') ?? env.AEGI_PORT ?? 5199)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`올바른 포트 번호(1~65535)가 아니다: ${option('--port') ?? env.AEGI_PORT}`)
  if (host !== '127.0.0.1' && host !== 'localhost' && !accessPassword(env)) throw new Error('127.0.0.1 밖으로 열려면 .env 에 AEGI_PASSWORD 를 둔다')
  // Splunk 설정이 틀려도(출처 설정 파일 없음 등) 서버는 띄우고 로그 기능만 끈다. 화면의 Splunk 카드에서 고친다
  let logs: ReturnType<typeof createLogServices> = null
  try { logs = createLogServices(local, env) } catch (err) { console.log(`[주의] Splunk 를 켜지 못했다: ${err instanceof Error ? err.message : err}`) }
  await startServer({ host, port, env, local, logs })
  const snap = await current(local)
  const ai = assistantEnv(env)
  const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/`
  console.log(`\nAEGI: ${url}`)
  const snapLabel = snap ? (snap.dataset_name === 'empty' ? '연결 전(빈 데이터)' : snap.dataset_name) : '없음'
  console.log(`  데이터: ${snapLabel} (${snap?.id ?? '-'})`)
  console.log(`  Splunk: ${logs ? `${logs.settings.searchBase}, 출처 ${logs.workspace.sources.length}개 (점검: aegi splunk)` : '꺼짐 (.env 에 SPLUNK_URL, SPLUNK_TOKEN 을 넣으면 Timeline 과 AI 로그 검색이 켜진다)'}`)
  console.log(`  AI: ${ai.AEGI_ASSISTANT_API_KEY ? `${ai.AEGI_ASSISTANT_PROVIDER ?? 'anthropic'} / ${ai.AEGI_ASSISTANT_MODEL}` : '꺼짐 (.env 에 ANTHROPIC_API_KEY 등을 넣는다)'}`)
  console.log(`  로그인: ${accessPassword(env) ? '비밀번호(AEGI_PASSWORD)' : '생략 (이 PC 에서만 열림)'}`)
  const portWarn = buildPortWarning(port)
  if (portWarn) console.log(`  [주의] ${portWarn}`)
  console.log('  끝내려면 Ctrl+C\n')
  if (!args.includes('--no-open') && env.AEGI_NO_BROWSER !== '1') {
    const [cmd, cmdArgs] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
    execFile(cmd as string, cmdArgs as string[], () => undefined)
  }
}

async function doctor(local: LocalDb, env: Record<string, string>) {
  const ok = (b: boolean) => (b ? '✓' : '✗')
  const pkgPath = path.join(HOME, 'package.json')
  const runtimeVer = fs.existsSync(pkgPath) ? ((JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }).version ?? 'unknown') : 'unknown'
  console.log(`AEGI 점검`)
  console.log(`  ${ok(true)} Node ${process.versions.node}`)
  const python = findPython()
  console.log(`  ${ok(!!python)} Python 3: ${python ?? '없음 (컴플라이언스 「관리자 인증 보호」 검사와 기준별 설정 판정을 건너뛴다)'}`)
  console.log(`  ${ok(true)} 런타임 버전: ${runtimeVer}`)
  console.log(`  ${ok(fs.existsSync(ENV_FILE))} 설정 파일: ${ENV_FILE}${fs.existsSync(ENV_FILE) ? '' : ' (없음. .env.example 을 복사한다)'}`)
  const ai = assistantEnv(env)
  console.log(`  ${ok(!!ai.AEGI_ASSISTANT_API_KEY)} AI: ${ai.AEGI_ASSISTANT_API_KEY ? `${ai.AEGI_ASSISTANT_PROVIDER ?? 'anthropic'} / ${ai.AEGI_ASSISTANT_MODEL}` : '키 없음 (AI 질문 기능이 꺼진다)'}`)
  const status = await collectorStatusLive(env)
  console.log(`\n수집 자격증명`)
  for (const c of status.credentials) {
    const filled = c.keys.filter(k => k.set).length
    if (!filled) { console.log(`  · ${c.id}: 없음`); continue }
    const callable = c.calls.filter(x => !x.unavailable).length
    const afterPrev = c.calls.filter(x => x.unavailable?.startsWith('depends_on:')).length
    const blocked = c.calls.length - callable - afterPrev
    const detail = blocked > 0
      ? `즉시 호출 ${callable}/${c.calls.length}, 선행 호출 뒤 ${afterPrev}개, 제한 ${blocked}개`
      : afterPrev > 0
        ? `바로 부를 수 있는 호출 ${callable}/${c.calls.length}, 나머지는 앞 호출 결과로 부름`
        : `호출 ${callable}/${c.calls.length} 가능`
    if (c.live?.state === 'rejected') { console.log(`  ✗ ${c.id}: 준비 안 됨 (Slack auth.test 거부: ${c.live.code}. 토큰을 다시 받아 넣는다)`); continue }
    const liveNote = c.live?.state === 'unknown' ? `, 토큰 확인 못 함: ${c.live.reason}` : c.live?.state === 'ok' ? ', auth.test 통과' : ''
    console.log(`  ${ok(c.ready)} ${c.id}: ${c.ready ? `준비됨 (${detail}${liveNote})` : `빠짐 ${c.keys.filter(k => !k.set).map(k => k.name).join(', ')}`}`)
  }
  for (const m of missingIdentifiers(env)) console.log(`  ✗ 식별값 없음: ${m}`)
  if (status.callsProblem) console.log(`  ✗ ${status.callsProblem}`)
  const slackWarn = slackApiBaseWarning({ ...env, ...(process.env.AEGI_SLACK_API_BASE !== undefined ? { AEGI_SLACK_API_BASE: process.env.AEGI_SLACK_API_BASE } : {}) })
  if (slackWarn) console.log(`  [주의] ${slackWarn}`)
  const snap = await current(local)
  console.log(`\n데이터`)
  const currentLabel = snap
    ? (snap.dataset_name === 'empty' ? `연결 전(빈 데이터) (${snap.id})` : `${snap.dataset_name} (${snap.id})`)
    : '없음 (aegi start 가 빈 데이터셋을 올린다)'
  console.log(`  ${ok(!!snap)} current: ${currentLabel}`)
  console.log(`  수집 실행 ${status.runs}회${status.lastRun ? `, 마지막 ${status.lastRun.runId}` : ''}`)
  const heapLimitMb = effectiveMaxHeapMb({ env })
  const scale = summarizeCollectedScale(readRuns())
  if (scale.providers.length > 0) {
    console.log(`\n규모 예측 (지난 수집 기록)`)
    for (const p of scale.providers) {
      console.log(`  ✓ ${p.provider}: ${p.recordCount.toLocaleString()}건, 호출 시간 합계 ${formatDurationCompact(p.durationMs)} (최근 실행 ${p.runId})`)
    }
    if (scale.okta) {
      const countLabel = (count: number | null, unit: string) => count === null ? '미확인' : `${count.toLocaleString()}${unit}`
      console.log(`  · Okta 상세: 사용자(OK-02) ${countLabel(scale.okta.users, '명')}, 그룹·멤버(OK-03) ${countLabel(scale.okta.groupMembers, '건')}, 앱·배정(OK-07) ${countLabel(scale.okta.appAssignments, '건')}`)
      console.log(`  · 예상 분석 메모리(Okta 수집 기록 기준): 약 ${(scale.estimatedMemoryMb / 1024).toFixed(1)}GB (분석 한도 ${(heapLimitMb / 1024).toFixed(1)}GB)`)
    } else if (scale.providers.some(p => p.provider === 'okta')) {
      console.log('  · Okta 설정 수집이 완료된 기록이 없어 사용자 수와 예상 메모리를 표시하지 않습니다.')
    }
    for (const w of formatEstimateWarnings({ estimatedMemoryMb: scale.estimatedMemoryMb, heapLimitMb })) console.log(w)
  }
  if (args.includes('--estimate')) {
    console.log(`\n규모 예측 (--estimate)`)
    const oktaReady = status.credentials.some(c => c.id.startsWith('CRED-OK-') && c.ready) && missingIdentifiers(env, 'okta').length === 0
    if (!oktaReady) {
      console.log(`  · Okta 자격증명 또는 식별값(OKTA_ORG_URL)이 준비되지 않아 --estimate 를 건너뛴다`)
    } else {
      const estimateDir = path.join(DATA_DIR, 'estimate')
      fs.rmSync(estimateDir, { recursive: true, force: true })
      fs.mkdirSync(estimateDir, { recursive: true })
      try {
        const configFile = path.join(estimateDir, 'collector.config.json')
        fs.writeFileSync(configFile, JSON.stringify(collectorConfig(env), null, 2))
        await runCollector(['--config', configFile, '--env', ENV_FILE, '--out', estimateDir, '--only', 'okta', '--calls', 'OK-02'], line => console.log(`  · ${line}`))
        const users = summarizeCollectedScale(readRuns(path.join(estimateDir, 'runs'))).okta?.users
        if (users === undefined || users === null) {
          console.log('  ✗ Okta 사용자 조회(OK-02)를 끝까지 받지 못해 규모를 예상할 수 없습니다.')
        } else {
          const est = estimateFromOktaUserCount(users)
          console.log(`  ✓ Okta 사용자(OK-02): ${est.users.toLocaleString()}명`)
          console.log(`  · 예상 Okta 설정 수집 시간: 약 ${est.collectMinHours.toFixed(1)}~${est.collectMaxHours.toFixed(1)}시간 (동시 호출 적용 전 실측 기준)`)
          console.log(`  · 예상 분석 메모리(Okta만): 약 ${(est.estimatedMemoryMb / 1024).toFixed(1)}GB (분석 한도 ${(heapLimitMb / 1024).toFixed(1)}GB)`)
          for (const w of formatEstimateWarnings({ ...est, heapLimitMb })) console.log(w)
        }
      } catch (err) {
        console.log(`  ✗ Okta 규모 확인 실패: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        fs.rmSync(estimateDir, { recursive: true, force: true })
      }
    }
  }
  await splunk(local, env)
}

/** Splunk 연결 점검: 설정, 인증, 인증서, 출처별 최근 7일 이벤트 수 */
async function splunk(local: LocalDb, env: Record<string, string>) {
  const ok = (b: boolean) => (b ? '✓' : '✗')
  console.log(`\nSplunk`)
  let logs: ReturnType<typeof createLogServices>
  // 점검은 켜져 있는 서버의 작업 폴더(data/jobs)를 건드리지 않게 따로 쓴다
  try { logs = createLogServices(local, env, { jobDir: path.join(DATA_DIR, 'jobs-check') }) } catch (err) { console.log(`  ✗ ${err instanceof Error ? err.message : err}`); return false }
  if (!logs) { console.log('  · 연결 안 함 (.env 에 SPLUNK_URL, SPLUNK_TOKEN 이 없다. Timeline 과 AI 로그 검색이 꺼진다)'); return true }
  console.log(`  주소: ${logs.settings.searchBase}, 인증서: ${tlsLabel(logs.settings)}`)
  console.log(`  출처 설정: ${logs.settings.sourcesFile} (${logs.workspace.sources.length}개)`)
  const r = await checkSplunk(logs.transport, logs.workspace)
  if (!r.ok) { console.log(`  ✗ ${r.error}`); return false }
  console.log(`  ${ok(true)} 검색 인증 성공`)
  for (const s of r.sources) {
    const note = s.tenantFiltered ? ' (index 전체 수, 조회 때 tenant 로 거른다)' : ''
    console.log(`  ${ok(s.events > 0)} ${s.ref}: index=${s.index} sourcetype=${s.sourcetype} → 최근 7일 ${s.events}건${s.latest ? `, 마지막 ${s.latest}` : ''}${note}`)
  }
  if (r.sources.every(s => !s.events)) console.log('  ✗ 모든 출처가 0건이다. splunk.sources.json 의 index, sourcetype 이 기업 Splunk 와 맞는지 확인한다')
  return true
}

async function main() {
  checkNode()
  const env = loadEnv()
  if (command === 'reset') {
    if (!args.includes('--yes')) throw new Error(`${DATA_DIR} 를 지운다. 정말 지우려면 aegi reset --yes`)
    fs.rmSync(DATA_DIR, { recursive: true, force: true })
    console.log(`지웠다: ${DATA_DIR}`)
    return
  }
  if (command === 'normalize-only') {
    const raw = option('--raw')
    const run = option('--run')
    if (!raw || !run) throw new Error('aegi normalize-only --raw <dir> --run <id>')
    const r = await normalizeOnlyInProcess(path.resolve(raw), run, line => console.log(line), Number(option('--step') ?? '2'))
    console.log(`__AEGI_RESULT__:${JSON.stringify(r)}`)
    return
  }
  const local = await open()
  let serving = false
  try {
    if (command === 'doctor') { await doctor(local, env); return }
    if (command === 'splunk') { if (!(await splunk(local, env))) process.exitCode = 1; return }
    if (command === 'sample') { console.log('샘플 게시'); await publishSample(local, log); return }
    if (command === 'normalize-publish') {
      const raw = option('--raw')
      const run = option('--run')
      if (!raw || !run) throw new Error('aegi normalize-publish --raw <dir> --run <id>')
      const r = await normalizeAndPublishInProcess(local, path.resolve(raw), run, line => console.log(line), Number(option('--step') ?? '2'), args.includes('--no-prune'))
      console.log(`__AEGI_RESULT__:${JSON.stringify(r)}`)
      return
    }
    if (command === 'publish-only') {
      const raw = option('--raw')
      const run = option('--run')
      const dataset = option('--dataset')
      if (!raw || !run || !dataset) throw new Error('aegi publish-only --raw <dir> --run <id> --dataset <dir>')
      const r = await publishOnlyInProcess(local, path.resolve(raw), run, path.resolve(dataset), line => console.log(line), Number(option('--step') ?? '2'), args.includes('--no-prune'))
      console.log(`__AEGI_RESULT__:${JSON.stringify(r)}`)
      return
    }
    if (command === 'collect') {
      console.log('수집과 게시')
      const r = await collectAndPublish(local, env, log, { only: option('--only'), resume: !args.includes('--no-resume') })
      console.log(`완료: 위협 ${r.findings}, 권한 차집합 ${r.accessGaps}`)
      if (r.failedProviders?.length) {
        console.log(`경고: 일부 SaaS 게시 실패 — ${r.failedProviders.map(f => `${f.provider}(${f.stage}): ${f.reason}`).join(', ')}`)
      }
      if (args.includes('--serve')) { await serve(local, env); serving = true }
      return
    }
    if (command === 'import') {
      const raw = option('--raw')
      if (!raw) throw new Error('aegi import --raw <수집 폴더> [--run <run id>]')
      console.log('수집 원본 가져오기')
      const r = await importCollection(local, path.resolve(raw), option('--run'), log)
      console.log(`완료: 위협 ${r.findings}, 권한 차집합 ${r.accessGaps}`)
      if (args.includes('--serve')) { await serve(local, env); serving = true }
      return
    }
    if (command === 'start') {
      if (!(await current(local))) {
        console.log('아직 데이터가 없다. 화면의 Adapters 에서 SaaS 를 연결하고 수집한다. 샘플을 보려면 aegi sample')
        await publishEmpty(local, log)
      }
      await serve(local, env)
      serving = true
      return
    }
    throw new Error(`모르는 명령 ${command}. start | collect | import | doctor | splunk | sample | reset (aegi help 로 목록)`)
  } finally {
    if (!serving) local.close()
  }
}

main().catch(err => {
  console.error(`\n[오류] ${err instanceof Error ? err.message : err}`)
  if (process.env.AEGI_DEBUG) console.error(err)
  process.exit(1)
})
