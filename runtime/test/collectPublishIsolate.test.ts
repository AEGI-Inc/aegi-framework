import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-publish-isolate-'))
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

test('mergeLatestRuns excludes providers listed in excludeProviders', async () => {
  const { mergeLatestRuns } = await import('../src/pipeline.ts')
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'merge-excl-'))
  const collected = path.join(dir, 'collected')
  const merged = path.join(dir, 'merged')
  fs.mkdirSync(path.join(collected, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(collected, 'raw', 'run-old', 'okta'), { recursive: true })
  fs.mkdirSync(path.join(collected, 'raw', 'run-old', 'github'), { recursive: true })
  fs.mkdirSync(path.join(collected, 'raw', 'run-cur', 'slack'), { recursive: true })

  fs.writeFileSync(path.join(collected, 'runs', 'run-old.json'), JSON.stringify({
    run_id: 'run-old',
    started_at: '2026-12-07T01:00:00Z',
    finished_at: '2026-12-07T01:01:00Z',
    calls: [
      { provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 },
      { provider: 'github', call_id: 'GH-01', completeness: 'full', page_count: 1 },
    ],
  }))
  fs.writeFileSync(path.join(collected, 'raw', 'run-old', 'okta', 'OK-01-0001.json'), '{"provider":"okta"}')
  fs.writeFileSync(path.join(collected, 'raw', 'run-old', 'github', 'GH-01-0001.json'), '{"provider":"github"}')

  const curRun = {
    run_id: 'run-cur',
    started_at: '2026-12-07T02:00:00Z',
    finished_at: '2026-12-07T02:01:00Z',
    calls: [{ provider: 'slack', call_id: 'SL-01', completeness: 'full' as const, page_count: 1 }],
  }
  fs.writeFileSync(path.join(collected, 'runs', 'run-cur.json'), JSON.stringify(curRun))
  fs.writeFileSync(path.join(collected, 'raw', 'run-cur', 'slack', 'SL-01-0001.json'), '{"provider":"slack"}')

  const res = mergeLatestRuns(collected, curRun, merged, collected, { excludeProviders: ['okta'] })
  assert.ok(res)
  assert.deepEqual(res.added.map(a => a.provider), ['github'])
  const mergedRun = JSON.parse(fs.readFileSync(path.join(res.root, 'runs', `${res.runId}.json`), 'utf8'))
  const providers = [...new Set(mergedRun.calls.map((c: any) => c.provider))].sort()
  assert.deepEqual(providers, ['github', 'slack'])
})

test('collectAndPublish continues to second SaaS when first SaaS publishSession fails', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }

  // 이전 okta 실행이 data/collected 에 이미 있어도, 실패한 okta 는 다시 끌어오지 않아야 한다
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-prev-okta', 'okta'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-prev-okta.json'), JSON.stringify({
    run_id: 'run-prev-okta',
    started_at: '2026-12-06T00:00:00Z',
    finished_at: '2026-12-06T00:01:00Z',
    calls: [{ provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-prev-okta', 'okta', 'OK-01-0001.json'), '{"provider":"okta"}')

  let runSeq = 0
  const publishedCallsByRun: Record<string, string[]> = {}
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-test-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T03:00:00Z',
          finished_at: '2026-12-07T03:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const providers = [...new Set(runJson.calls.map((c: any) => c.provider))]
        publishedCallsByRun[runId] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}`)
        if (providers.includes('okta')) {
          throw new Error('IM Profile validation failed: no_secret_values')
        }
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  // 둘째 SaaS(slack) 게시 병합에 okta 호출이 없어야 한다
  const slackPublishEntry = Object.entries(publishedCallsByRun).find(([, calls]) => calls.some(c => c.startsWith('slack:')))
  assert.ok(slackPublishEntry, 'slack publish should have run')
  assert.equal(slackPublishEntry[1].some(c => c.startsWith('okta:')), false, 'okta calls must not be in slack publish')

  assert.ok(logs.some(l => l.includes('경고: okta 정규화·게시 실패 (IM Profile validation failed: no_secret_values) — 이 SaaS 를 빼고 다음 SaaS 를 계속 진행합니다')))
  assert.ok(logs.some(l => l.includes('이전 실행의 okta 데이터도 이번 스냅샷 병합에서 제외')))
  assert.ok(logs.some(l => l.includes('게시하지 못한 SaaS: okta(IM Profile validation failed: no_secret_values)')))
  assert.ok(logs.some(l => l.includes('aegi import --raw')))
  assert.deepEqual(result.failedProviders, [{ provider: 'okta', stage: 'config', reason: 'IM Profile validation failed: no_secret_values' }])

  // cleanup check
  assert.ok(path.resolve(DATA_DIR).startsWith(path.resolve(os.tmpdir()) + path.sep))
})

test('collectAndPublish preserves phase 1 config data when phase 2 log publish fails', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_USER_TOKEN: 'xoxp-test-slack-user-token',
    SLACK_COLLECTOR_BOT_TOKEN: 'xoxb-test-slack-bot-token',
  }

  let runSeq = 0
  const publishedSnapshots: string[][] = []
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-p2-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T04:00:00Z',
          finished_at: '2026-12-07T04:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const callTags: string[] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}`)
        // 2단계 Okta 로그(OK-12)가 섞인 게시만 실패 시뮬레이션
        if (callTags.includes('okta:OK-12')) {
          throw new Error('log normalize failed')
        }
        publishedSnapshots.push(callTags)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  const lastSnap = publishedSnapshots.at(-1)!
  assert.ok(lastSnap.some(c => c.startsWith('slack:')), 'last snapshot should include slack')
  assert.ok(lastSnap.some(c => c.startsWith('okta:') && c !== 'okta:OK-12'), 'phase 1 okta config calls must be preserved after phase 2 log failure')
  assert.equal(lastSnap.includes('okta:OK-12'), false, 'failed okta log call must not be in last snapshot')
})

test('collectAndPublish throws publish failure reason instead of empty-calls error when all providers fail publish', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
  }

  let runSeq = 0
  await assert.rejects(
    () => collectAndPublish(fakeLocal, env, () => {}, {
      only: 'okta',
      hooks: {
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          runSeq++
          const runId = `run-allfail-${runSeq}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) {
            fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
          }
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: '2026-12-07T05:00:00Z',
            finished_at: '2026-12-07T05:00:10Z',
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        normalizeAndPublish: async () => {
          throw new Error('boom-normalize')
        },
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    }),
    /boom-normalize/,
  )
})

test('collectAndPublish treats publish as succeeded even if post-publish snapshot cleanup throws', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
  }

  let runSeq = 0
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    only: 'okta',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-cleanup-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T06:00:00Z',
          finished_at: '2026-12-07T06:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, _rawDir, runId) => ({
        snapshotId: `snap-${runId}`,
        reused: false,
        findings: 2,
        accessGaps: 0,
        blast: 0,
      }),
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => { throw new Error('sqlite busy delete') },
      pruneSnapshots: async () => { throw new Error('sqlite busy prune') },
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.equal(result.failedProviders, undefined)
  assert.ok(logs.some(l => l.includes('스냅샷 정리 실패')))
  assert.equal(logs.some(l => l.includes('정규화·게시 실패')), false)
})
