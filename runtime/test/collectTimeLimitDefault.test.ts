import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-time-limit-default-'))
const prevDataDir = process.env.AEGI_DATA_DIR
const prevEnvFile = process.env.AEGI_ENV_FILE
process.env.AEGI_DATA_DIR = tmpRoot
process.env.AEGI_ENV_FILE = path.join(tmpRoot, '.env')

test.after(() => {
  if (prevDataDir === undefined) delete process.env.AEGI_DATA_DIR
  else process.env.AEGI_DATA_DIR = prevDataDir
  if (prevEnvFile === undefined) delete process.env.AEGI_ENV_FILE
  else process.env.AEGI_ENV_FILE = prevEnvFile
  if (path.resolve(tmpRoot).startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('1. 설정 없음 -> 120분, 출처 default', async () => {
  const { providerTimeLimitMinutes, DEFAULT_COLLECT_TIME_LIMIT_MINUTES } = await import('../src/pipeline.ts') as any
  assert.equal(DEFAULT_COLLECT_TIME_LIMIT_MINUTES, 120)
  assert.deepEqual(providerTimeLimitMinutes({}, 'okta'), { minutes: 120, source: 'default' })
})

test('2. 전역 30 -> 30(global), SaaS별 45 + 전역 30 -> 45(provider)', async () => {
  const { providerTimeLimitMinutes } = await import('../src/pipeline.ts') as any
  assert.deepEqual(
    providerTimeLimitMinutes({ AEGI_COLLECT_TIME_LIMIT_MINUTES: '30' }, 'okta'),
    { minutes: 30, source: 'global' },
  )
  assert.deepEqual(
    providerTimeLimitMinutes(
      { AEGI_COLLECT_TIME_LIMIT_MINUTES: '30', AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA: '45' },
      'okta',
    ),
    { minutes: 45, source: 'provider' },
  )
})

test('3. SaaS별 0, off, OFF -> 그 SaaS만 상한 없음(전역 30 있어도), 다른 SaaS는 전역 30', async () => {
  const { providerTimeLimitMinutes } = await import('../src/pipeline.ts') as any
  for (const offVal of ['0', 'off', 'OFF']) {
    const env = { AEGI_COLLECT_TIME_LIMIT_MINUTES: '30', AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA: offVal }
    assert.equal(providerTimeLimitMinutes(env, 'okta'), undefined)
    assert.deepEqual(providerTimeLimitMinutes(env, 'slack'), { minutes: 30, source: 'global' })
  }
})

test('4. 전역 0 / off -> SaaS별 값 없는 SaaS는 상한 없음, SaaS별 값 있는 SaaS는 그 값', async () => {
  const { providerTimeLimitMinutes } = await import('../src/pipeline.ts') as any
  for (const offVal of ['0', 'off']) {
    const env = { AEGI_COLLECT_TIME_LIMIT_MINUTES: offVal, AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA: '45' }
    assert.equal(providerTimeLimitMinutes(env, 'slack'), undefined)
    assert.deepEqual(providerTimeLimitMinutes(env, 'okta'), { minutes: 45, source: 'provider' })
  }
})

test('5. 잘못된 값(abc, -5, 0.4) -> 다음 순위로 넘어가고 같은 키 경고는 한 번만', async () => {
  const { providerTimeLimitMinutes } = await import('../src/pipeline.ts') as any
  for (const badVal of ['abc', '-5', '0.4']) {
    const logs: string[] = []
    const warned = new Set<string>()
    const env = { AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA: badVal, AEGI_COLLECT_TIME_LIMIT_MINUTES: '30' }
    assert.deepEqual(
      providerTimeLimitMinutes(env, 'okta', (m: string) => logs.push(m), warned),
      { minutes: 30, source: 'global' },
    )
    // 두 번째 호출에서는 같은 키 경고를 다시 내지 않는다
    assert.deepEqual(
      providerTimeLimitMinutes(env, 'okta', (m: string) => logs.push(m), warned),
      { minutes: 30, source: 'global' },
    )
    assert.equal(logs.length, 1)
    assert.equal(logs[0], `경고: AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA 값 "${badVal}" 를 읽지 못해 무시합니다`)
  }
})

test('6. collectAndPublish: 첫 SaaS가 time_limit로 끝나도 받은 데까지 게시하고 경고 로그를 남긴 뒤 다음 SaaS 수집 진행', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }

  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })

  let seq = 0
  const collectedProviders: string[] = []
  const publishedCallsByStage: Array<{ runId: string; calls: string[] }> = []
  const logs: string[] = []

  await collectAndPublish(fakeLocal, env, m => logs.push(m), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        collectedProviders.push(p)
        seq++
        const runId = `run-tl-${seq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        if (p === 'okta' && calls.length >= 3) {
          const c0 = calls[0] ?? 'OK-01'
          const c1 = calls[1] ?? 'OK-02'
          const c2 = calls[2] ?? 'OK-03'
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: '2026-12-08T00:00:00Z',
            finished_at: '2026-12-08T02:00:00Z',
            ended: 'time_limit',
            calls: [
              { provider: 'okta', call_id: c0, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] },
              { provider: 'okta', call_id: c1, completeness: 'partial', pages: 1, record_count: 1, reasons: ['time_limit:120'], notes: [] },
              { provider: 'okta', call_id: c2, completeness: 'partial', pages: 1, record_count: 1, reasons: ['time_limit:120'], notes: [] },
            ],
          }))
          return
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-08T02:00:00Z',
          finished_at: '2026-12-08T02:01:00Z',
          ended: 'complete',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        publishedCallsByStage.push({
          runId,
          calls: runJson.calls.map((c: any) => `${c.provider}:${c.call_id}`),
        })
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(collectedProviders.includes('okta'))
  assert.ok(collectedProviders.includes('slack'))
  const stage1Publish = publishedCallsByStage[0]!
  assert.ok(stage1Publish.calls.some(c => c.startsWith('okta:')))
  assert.ok(stage1Publish.calls.some(c => c.startsWith('slack:')))

  const tlWarnings = logs.filter(l => l.includes('시간 상한 120분에 도달했습니다.'))
  assert.equal(tlWarnings.length, 1)
  assert.match(
    tlWarnings[0]!,
    /^경고: okta 설정 수집 시간 상한 120분에 도달했습니다\. 끝난 호출 3\/\d+개\(일부만 받은 호출 2개 포함\)는 받은 데까지 게시하고, 다음 수집에서 이어 받습니다 \(기본값\. AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA 로 바꾸거나 0 으로 끕니다\)$/,
  )
})

test('7. 수집기 인자: 설정 없음이면 --deadline 과 --time-limit-minutes 120 전달, off 면 둘 다 생략', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const baseEnv: Record<string, string> = {
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }

  const runArgsWithCapture = async (extraEnv: Record<string, string>) => {
    fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
    fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
    const capturedArgs: string[][] = []
    let seq = 0
    await collectAndPublish(fakeLocal, { ...baseEnv, ...extraEnv }, () => {}, {
      only: 'slack',
      hooks: {
        runCollector: async (args) => {
          capturedArgs.push(args)
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          seq++
          const runId = `run-args-${seq}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) {
            fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
          }
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: '2026-12-08T00:00:00Z',
            finished_at: '2026-12-08T00:00:10Z',
            ended: 'complete',
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] })),
          }))
        },
        normalizeAndPublish: async (_l, _r, runId) => ({ snapshotId: `snap-${runId}`, reused: false, findings: 0, accessGaps: 0, blast: 0 }),
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    })
    return capturedArgs
  }

  const defaultArgs = await runArgsWithCapture({})
  assert.ok(defaultArgs.length >= 1)
  for (const args of defaultArgs) {
    assert.ok(args.includes('--deadline'))
    const idx = args.indexOf('--time-limit-minutes')
    assert.notEqual(idx, -1)
    assert.equal(args[idx + 1], '120')
  }

  const offArgs = await runArgsWithCapture({ AEGI_COLLECT_TIME_LIMIT_MINUTES: 'off' })
  assert.ok(offArgs.length >= 1)
  for (const args of offArgs) {
    assert.equal(args.includes('--deadline'), false)
    assert.equal(args.includes('--time-limit-minutes'), false)
  }
})

/** okta 하나를 time_limit 로 끝내는 수집을 돌리고 시간 상한 경고 줄을 돌려준다. calls 는 실행 기록에 들어갈 호출 기록 */
async function timeLimitWarning(calls: Array<{ completeness: string; reasons: string[]; pages: number }>, opts: { resume?: boolean; env?: Record<string, string> } = {}): Promise<string[]> {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const logs: string[] = []
  let seq = 0
  await collectAndPublish(fakeLocal, {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    ...(opts.env ?? {}),
  }, m => logs.push(m), {
    only: 'okta',
    resume: opts.resume,
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const ids = args[args.indexOf('--calls') + 1]!.split(',')
        seq++
        const runId = `run-tl-count-${seq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        if (seq === 1) {
          const recs = calls.map((c, i) => ({ provider: p, call_id: ids[i] ?? `OK-X${i}`, record_count: c.pages, notes: [], ...c }))
          for (const r of recs) if (r.pages > 0) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${r.call_id}-0001.json`), JSON.stringify({ provider: p, call_id: r.call_id }))
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({ run_id: runId, started_at: '2026-12-08T00:00:00Z', finished_at: '2026-12-08T02:00:00Z', ended: 'time_limit', calls: recs }))
          return
        }
        for (const c of ids) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({ run_id: runId, started_at: '2026-12-08T02:00:00Z', finished_at: '2026-12-08T02:01:00Z', ended: 'complete', calls: ids.map(c => ({ provider: p, call_id: c, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] })) }))
      },
      normalizeAndPublish: async (_l, _r, runId) => ({ snapshotId: `snap-${runId}`, reused: false, findings: 0, accessGaps: 0, blast: 0 }),
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })
  return logs.filter(l => l.includes('시간 상한') && l.includes('도달했습니다'))
}

test('8. 시간 상한 경고: 시작하지 못한 호출(skipped, time_limit 사유)은 「일부만 받은 호출」로 세지 않고 따로 센다', async () => {
  // 실측(합성 Okta, 상한 1분): full 2, OK-03 partial 1, 나머지 110 은 skipped 이고 사유가 time_limit:1 이었다
  const tl = ['time_limit:120']
  const warnings = await timeLimitWarning([
    { completeness: 'full', reasons: [], pages: 1 },
    { completeness: 'full', reasons: [], pages: 1 },
    { completeness: 'partial', reasons: tl, pages: 3 },
    { completeness: 'skipped', reasons: tl, pages: 0 },
    { completeness: 'skipped', reasons: tl, pages: 0 },
    { completeness: 'skipped', reasons: tl, pages: 0 },
  ])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /끝난 호출 3\/\d+개\(일부만 받은 호출 1개 포함\)는 받은 데까지 게시하고, 시작하지 못한 호출 3개와 함께 다음 수집에서 이어 받습니다/)
  assert.doesNotMatch(warnings[0]!, /일부만 받은 호출 4개/)
})

test('9. 시간 상한 경고: 이어 받기가 꺼져 있으면(--no-resume, AEGI_COLLECT_RESUME_HOURS=0) 이어 받는다고 말하지 않는다', async () => {
  const tl = ['time_limit:120']
  const calls = [
    { completeness: 'full', reasons: [], pages: 1 },
    { completeness: 'partial', reasons: tl, pages: 3 },
    { completeness: 'skipped', reasons: tl, pages: 0 },
  ]
  for (const opts of [{ resume: false }, { env: { AEGI_COLLECT_RESUME_HOURS: '0' } }]) {
    const warnings = await timeLimitWarning(calls, opts)
    assert.equal(warnings.length, 1)
    assert.doesNotMatch(warnings[0]!, /이어 받습니다/)
    assert.match(warnings[0]!, /이어 받기가 꺼져 있어 다음 수집은 이 SaaS 를 처음부터 다시 받습니다/)
  }
  const on = await timeLimitWarning(calls, { env: { AEGI_COLLECT_RESUME_HOURS: '72' } })
  assert.match(on[0]!, /다음 수집에서 이어 받습니다/)
})
