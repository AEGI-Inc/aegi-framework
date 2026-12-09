/**
 * 수집 화면이 서버 동작과 같은 말을 하도록 서버가 넘기는 값과 화면 도우미를 시험한다.
 * - 시간 상한으로 일부만 받은 SaaS 를 결과(timeLimitedProviders)에 싣는다
 * - 받은 것이 없을 때 중지하면 「실패」가 아니라 「중지됨」이다
 * - 「처음부터 다시 받기」(resume:false)가 수집으로 넘어간다
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-stop-screen-'))
process.env.AEGI_DATA_DIR = tmpRoot
process.env.AEGI_ENV_FILE = path.join(tmpRoot, '.env')
fs.writeFileSync(process.env.AEGI_ENV_FILE, '', 'utf8')

test.after(() => {
  if (path.resolve(tmpRoot).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(tmpRoot, { recursive: true, force: true })
})

const { collectAndPublish } = await import('../src/pipeline.ts')
const { COLLECTED_DIR } = await import('../src/paths.ts')
const { openDb, migrate } = await import('../src/db.ts')
const { startServer } = await import('../src/server.ts')
const { timeLimitedLines } = await import('../dashboard/src/credentials/collectProgress.ts')

const ENV: Record<string, string> = {
  OKTA_ORG_URL: 'https://example.test',
  OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
  OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
  OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
  SLACK_TEAM_ID: 'T12345',
  SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
}

test('collectAndPublish: 시간 상한에 걸린 SaaS 를 결과의 timeLimitedProviders 에 싣는다', async () => {
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  let seq = 0
  const result = await collectAndPublish({ exec: async () => ({ rows: [] }) } as any, ENV, () => {}, {
    hooks: {
      runCollector: async args => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-ss-${++seq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        const limited = p === 'okta' && seq === 1 && calls.length >= 3
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-09T00:00:00Z',
          finished_at: '2026-12-09T02:00:00Z',
          ended: limited ? 'time_limit' : 'complete',
          calls: calls.map((c, i) => limited
            ? { provider: p, call_id: c, completeness: i === 0 ? 'full' : i === 1 ? 'partial' : 'skipped', pages: 1, record_count: 1, reasons: i === 0 ? [] : ['time_limit:120'], notes: [] }
            : { provider: p, call_id: c, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] }),
        }))
      },
      normalizeAndPublish: async (_l, _raw, runId) => ({ snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }),
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  }) as any
  assert.ok(Array.isArray(result.timeLimitedProviders), 'timeLimitedProviders 가 없다')
  assert.equal(result.timeLimitedProviders.length, 1)
  const t = result.timeLimitedProviders[0]
  assert.equal(t.provider, 'okta')
  assert.equal(t.stage, 'config')
  assert.equal(t.minutes, 120)
  assert.equal(t.doneCalls, 2)
  assert.ok(t.totalCalls >= 3)
  assert.equal(t.notStartedCalls, t.totalCalls - 2)
  assert.equal(t.resume, true)
})

test('timeLimitedLines: SaaS·단계·상한·끝난 호출 수와 다음 수집 안내', () => {
  const lines = timeLimitedLines([
    { provider: 'okta', stage: 'config', minutes: 120, doneCalls: 40, totalCalls: 113, notStartedCalls: 70, resume: true },
    { provider: 'slack', stage: 'log', minutes: 60, doneCalls: 1, totalCalls: 3, notStartedCalls: 2, resume: false },
  ], p => ({ okta: 'Okta' } as Record<string, string>)[p] || p)
  assert.equal(lines[0], 'Okta 설정: 120분 상한에서 멈춤, 호출 40/113개 받음 (시작 못 한 호출 70개). 다음 수집에서 이어 받습니다')
  assert.equal(lines[1], 'slack 로그: 60분 상한에서 멈춤, 호출 1/3개 받음 (시작 못 한 호출 2개). 다음 수집은 처음부터 다시 받습니다')
  assert.deepEqual(timeLimitedLines(undefined), [])
})

async function withServer(runner: Parameters<typeof startServer>[0]['collectRunner'], fn: (base: string) => Promise<void>) {
  const local = openDb(path.join(tmpRoot, `s-${Math.random().toString(36).slice(2)}.sqlite`))
  await migrate(local)
  const server = await startServer({ host: '127.0.0.1', port: 0, env: {}, local, logs: null, collectRunner: runner })
  try {
    await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
  } finally {
    server.close()
    local.close()
  }
}

async function waitEnd(base: string) {
  for (let i = 0; i < 200; i++) {
    const st = await (await fetch(`${base}/__aegi/collect-status`)).json() as { state: string; error: string | null }
    if (!['running', 'cancelling', 'idle'].includes(st.state)) return st
    await new Promise(r => setTimeout(r, 15))
  }
  throw new Error('수집 상태가 끝나지 않음')
}

test('collect-cancel: 받은 것이 없을 때 수집 중 중지하면 「실패」가 아니라 cancelled', async () => {
  await withServer(async (_p, log, _signal, sc) => {
    log?.('1/4 설정 수집 [1/1] okta')
    await new Promise<void>(resolve => sc?.onSoftStop(resolve))
    // 파이프라인은 게시할 것이 없으면 이렇게 던진다
    throw new Error('받은 호출이 없다. `aegi doctor` 로 자격증명과 식별값을 확인한다')
  }, async base => {
    assert.equal((await fetch(`${base}/__aegi/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 202)
    await new Promise(r => setTimeout(r, 20))
    assert.equal((await fetch(`${base}/__aegi/collect-cancel`, { method: 'POST' })).status, 200)
    const st = await waitEnd(base)
    assert.equal(st.state, 'cancelled')
    assert.equal(st.error, null)
  })
})
