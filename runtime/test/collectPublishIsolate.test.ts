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

test('게시에 실패한 실행은 다시 시작한 뒤의 수집에도 합치지 않고, 그 전의 정상 데이터와 이후 정상 수집은 게시한다', async () => {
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
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }

  // 며칠 전 정상 게시된 okta 실행
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-a-good-okta', 'okta'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-a-good-okta.json'), JSON.stringify({
    run_id: 'run-a-good-okta',
    started_at: '2026-12-05T00:00:00Z',
    finished_at: '2026-12-05T00:01:00Z',
    calls: [{ provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-a-good-okta', 'okta', 'OK-01-0001.json'), JSON.stringify({ src_run: 'run-a-good-okta', bad: false }))

  let runSeq = 0
  let oktaIsBad = true
  const session = async (only?: string) => {
    const published: string[][] = []
    const result = await collectAndPublish(fakeLocal, env, () => {}, {
      only,
      hooks: {
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          const runId = `run-b-${String(++runSeq).padStart(2, '0')}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) {
            fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, bad: p === 'okta' && oktaIsBad }))
          }
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: `2026-12-07T03:${String(runSeq).padStart(2, '0')}:00Z`,
            finished_at: `2026-12-07T03:${String(runSeq).padStart(2, '0')}:10Z`,
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        // 원본에 bad 가 섞이면 검증 실패. 게시한 원본이 어느 실행 것인지 적어 둔다
        normalizeAndPublish: async (_local, rawDir, runId) => {
          const sources: string[] = []
          const base = path.join(rawDir, 'raw', runId)
          for (const p of fs.readdirSync(base)) {
            for (const f of fs.readdirSync(path.join(base, p))) {
              const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
              if (raw.bad) throw new Error('IM Profile validation failed: no_property_less_types')
              sources.push(`${p}:${raw.src_run}`)
            }
          }
          published.push([...new Set(sources)].sort())
          return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
        },
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    })
    return { result, last: published.at(-1) ?? [] }
  }

  // 1차: okta 게시 실패, slack 은 게시
  const first = await session()
  assert.deepEqual(first.result.failedProviders?.map(f => f.provider), ['okta'])
  const badOktaRuns = fs.readdirSync(path.join(COLLECTED_DIR, 'raw')).filter(r => r.startsWith('run-b-') && fs.existsSync(path.join(COLLECTED_DIR, 'raw', r, 'okta')))
  assert.ok(badOktaRuns.length > 0)

  // 2차(프로세스를 다시 시작한 것과 같다): slack 만 수집 → 게시 성공, 실패한 okta 실행은 안 들어오고 그 전의 정상 okta 는 남는다
  const second = await session('slack')
  assert.equal(second.result.failedProviders, undefined)
  assert.equal(second.last.some(s => badOktaRuns.some(r => s === `okta:${r}`)), false, '실패한 okta 실행이 다시 합쳐졌다')
  assert.ok(second.last.includes('okta:run-a-good-okta'), '그 전의 정상 okta 데이터가 빠졌다')
  assert.ok(second.last.some(s => s.startsWith('slack:')))

  // 3차: okta 를 정상으로 다시 수집 → 게시 성공, 새 okta 실행이 들어간다
  oktaIsBad = false
  const third = await session('okta')
  assert.equal(third.result.failedProviders, undefined)
  assert.ok(third.last.some(s => s.startsWith('okta:run-b-')), '새 정상 okta 수집이 게시되지 않았다')
  assert.equal(third.last.some(s => badOktaRuns.some(r => s === `okta:${r}`)), false)
  assert.ok(third.last.some(s => s.startsWith('slack:')), '기존 slack 데이터가 빠졌다')
})

test('기록에 없던 이전 실행이 새 SaaS 게시를 막으면 그 이전 실행 쪽에 기록하고, 새 수집은 게시한다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }
  const seed = (runId: string, day: string, bad: boolean) => {
    fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, 'okta'), { recursive: true })
    fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      started_at: `2026-12-${day}T00:00:00Z`,
      finished_at: `2026-12-${day}T00:01:00Z`,
      calls: [{ provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 }],
    }))
    fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, 'okta', 'OK-01-0001.json'), JSON.stringify({ src_run: runId, bad }))
  }
  seed('run-a-good-okta', '04', false)
  seed('run-a-bad-okta', '05', true) // 게시를 막았지만 기록이 남지 않은 실행

  let runSeq = 0
  const session = async (only: string) => {
    const published: string[][] = []
    const result = await collectAndPublish(fakeLocal, env, () => {}, {
      only,
      hooks: {
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          const runId = `run-c-${String(++runSeq).padStart(2, '0')}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, bad: false }))
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: `2026-12-07T04:${String(runSeq).padStart(2, '0')}:00Z`,
            finished_at: `2026-12-07T04:${String(runSeq).padStart(2, '0')}:10Z`,
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        normalizeAndPublish: async (_local, rawDir, runId) => {
          const sources: string[] = []
          const base = path.join(rawDir, 'raw', runId)
          for (const p of fs.readdirSync(base)) {
            for (const f of fs.readdirSync(path.join(base, p))) {
              const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
              if (raw.bad) throw new Error('IM Profile validation failed: no_property_less_types')
              sources.push(`${p}:${raw.src_run}`)
            }
          }
          published.push([...new Set(sources)].sort())
          return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
        },
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    })
    return { result, last: published.at(-1) ?? [] }
  }

  // slack 만 수집: 이전 okta 실행이 게시를 막지만 slack 은 게시되고, 기록은 okta 실행에 남는다
  const first = await session('slack')
  assert.equal(first.result.failedProviders, undefined)
  assert.ok(first.last.some(s => s.startsWith('slack:run-c-')), '새 slack 수집이 게시되지 않았다')
  assert.ok(first.last.includes('okta:run-a-good-okta'), '그 전의 정상 okta 데이터가 빠졌다')
  assert.deepEqual(readPublishFailures().map(f => `${f.provider}:${f.run_id}`), ['okta:run-a-bad-okta'])

  // 이후 okta 를 정상으로 수집: slack 은 그대로 남는다
  const second = await session('okta')
  assert.equal(second.result.failedProviders, undefined)
  assert.ok(second.last.some(s => s.startsWith('okta:run-c-')))
  assert.ok(second.last.some(s => s.startsWith('slack:run-c-')), '기존 slack 데이터가 빠졌다')
  assert.deepEqual(readPublishFailures().map(f => `${f.provider}:${f.run_id}`), ['okta:run-a-bad-okta'])
})

test('게시된 적이 있는 이전 실행은 원인 후보에서 빼고, 실패한 새 수집을 바로 기록한다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }
  let runSeq = 0
  let publishCalls = 0
  const session = async (only: string, bad: boolean) => {
    const published: string[][] = []
    let error: string | null = null
    try {
      await collectAndPublish(fakeLocal, env, () => {}, {
        only,
        hooks: {
          runCollector: async (args) => {
            const p = args[args.indexOf('--only') + 1]!
            const calls = args[args.indexOf('--calls') + 1]!.split(',')
            const runId = `run-d-${String(++runSeq).padStart(2, '0')}`
            fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
            for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, bad }))
            fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
              run_id: runId,
              started_at: `2026-12-07T05:${String(runSeq).padStart(2, '0')}:00Z`,
              finished_at: `2026-12-07T05:${String(runSeq).padStart(2, '0')}:10Z`,
              calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
            }))
          },
          normalizeAndPublish: async (_local, rawDir, runId) => {
            publishCalls++
            const sources: string[] = []
            const base = path.join(rawDir, 'raw', runId)
            for (const p of fs.readdirSync(base)) {
              for (const f of fs.readdirSync(path.join(base, p))) {
                const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
                if (raw.bad) throw new Error('IM Profile validation failed: no_property_less_types')
                sources.push(`${p}:${raw.src_run}`)
              }
            }
            published.push([...new Set(sources)].sort())
            return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
          },
          getHead: async () => null,
          deleteIntermediateSnapshot: async () => {},
          pruneSnapshots: async () => {},
        },
      })
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    return { error, last: published.at(-1) ?? [] }
  }

  // slack 을 정상 수집·게시해 둔다
  assert.equal((await session('slack', false)).error, null)
  const slackPublishCalls = publishCalls

  // okta 수집이 검증에서 막힌다. 함께 합친 slack 은 게시된 적이 있으므로 다시 게시해 보지 않고 okta 실행을 바로 기록한다
  const before = publishCalls
  const okta = await session('okta', true)
  assert.match(okta.error ?? '', /validation failed/)
  assert.deepEqual(readPublishFailures().map(f => f.provider), ['okta'])
  assert.equal(publishCalls - before, 1, '다시 게시해 보는 단계가 끼었다')

  // 다시 시작한 뒤 slack 만 수집: 막힌 okta 실행 없이 한 번에 게시된다
  const mid = publishCalls
  const slack = await session('slack', false)
  assert.equal(slack.error, null)
  assert.equal(slack.last.some(s => s.startsWith('okta:')), false)
  assert.equal(publishCalls - mid, slackPublishCalls, '다시 게시해 보는 단계가 끼었다')
})

test('SQLite 정리는 로컬 PRAGMA의 행을 읽고 비어 있는 페이지를 회수한다', async () => {
  const { maybeVacuumDb } = await import('../src/pipeline.ts')
  const { openDb } = await import('../src/db.ts')
  const { DB_FILE } = await import('../src/paths.ts')
  const local = openDb(DB_FILE)
  const logs: string[] = []
  const freePages = () => Number(local.db.prepare('PRAGMA freelist_count').get()?.freelist_count)
  try {
    local.db.exec('CREATE TABLE vacuum_fixture (payload BLOB); INSERT INTO vacuum_fixture VALUES (zeroblob(1048576)); DROP TABLE vacuum_fixture')
    assert.ok(freePages() > 0)
    await maybeVacuumDb(local, line => logs.push(line), () => ({ bavail: 0, bsize: 4096 }) as fs.StatsFs)
    assert.ok(freePages() > 0)
    assert.ok(logs.some(line => line.includes('VACUUM 을 건너뜁니다')))
    await maybeVacuumDb(local, line => logs.push(line), () => ({ bavail: 1024 * 1024, bsize: 4096 }) as fs.StatsFs)
    assert.equal(freePages(), 0)
    assert.ok(logs.some(line => line.includes('VACUUM 으로')))
    assert.ok(!logs.some(line => line.includes('VACUUM 실패')))
  } finally {
    local.close()
  }
})

test('수집 게시는 표준 출처를 함께 전환하고, 저장 실패나 다른 게시가 끼면 기존 결과를 지킨다', async () => {
  const { openDb, migrate } = await import('../src/db.ts')
  const { publishDataset, publishCollectionDataset } = await import('../src/publish.ts')
  const { publishAssessment } = await import('../engine/scripts/standards/history.ts')
  const { getHead } = await import('../engine/scripts/loader/snapshot.ts')
  const { SAMPLE_DIR } = await import('../src/paths.ts')
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const fixture = (name: string) => {
      const dir = path.join(tmpRoot, name)
      const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLE_DIR, 'empty-dataset', 'manifest.json'), 'utf8'))
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, 'objects.json'), '[]')
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, name }))
      return dir
    }
    const firstDir = fixture('publication-initial')
    const nextDir = fixture('publication-next')
    const thirdDir = fixture('publication-third')
    const document = { generated_at: '2026-12-10T00:00:00Z', note: 'fixture', standards: [], findings: [] }
    const assess = () => ({ state: 'prepared' as const, value: document, failed: [] })
    const graphHead = async () => (await getHead(local.exec))?.snapshot_id
    const standardHead = () => local.db.prepare(
      "SELECT h.run_id, r.source_snapshot_id FROM standard_head h JOIN standard_runs r ON r.id=h.run_id WHERE h.name='current'",
    ).get()

    const first = await publishDataset(local.exec, firstDir)
    const legacy = await publishAssessment(local.exec, document, first.snapshotId)
    const firstReport = standardHead()
    const next = await publishCollectionDataset(local, nextDir, async () => {
      assert.equal(await graphHead(), first.snapshotId)
      assert.deepEqual(standardHead(), firstReport)
      return assess()
    })
    const nextReport = standardHead()
    assert.notEqual(next.snapshotId, first.snapshotId)
    assert.equal(await graphHead(), next.snapshotId)
    assert.equal(nextReport?.source_snapshot_id, next.snapshotId)
    assert.notEqual(nextReport?.run_id, legacy.id)
    assert.equal(local.db.prepare('SELECT source_snapshot_id FROM standard_runs WHERE id = ?').get(legacy.id)?.source_snapshot_id, first.snapshotId)

    assert.equal((await publishCollectionDataset(local, nextDir, assess)).snapshotId, next.snapshotId)
    assert.deepEqual(standardHead(), nextReport)

    local.db.exec("CREATE TRIGGER reject_standard_head BEFORE UPDATE ON standard_head BEGIN SELECT RAISE(ABORT, 'test standard write failure'); END")
    await assert.rejects(publishCollectionDataset(local, thirdDir, assess), /test standard write failure/)
    assert.equal(await graphHead(), next.snapshotId)
    assert.deepEqual(standardHead(), nextReport)
    local.db.exec('DROP TRIGGER reject_standard_head')

    await assert.rejects(publishCollectionDataset(local, thirdDir, async () => {
      await publishAssessment(local.exec, { ...document, note: 'concurrent report' }, next.snapshotId)
      return assess()
    }), /다른 게시가 현재 결과를 바꿨습니다/)
    assert.equal(await graphHead(), next.snapshotId)
    assert.equal(standardHead()?.source_snapshot_id, next.snapshotId)

    const skipped = await publishCollectionDataset(local, thirdDir, () => ({ state: 'skipped', reason: 'Python 없음' }))
    assert.equal(await graphHead(), skipped.snapshotId)
    assert.equal(standardHead(), undefined)
    assert.equal(local.db.prepare('SELECT source_snapshot_id FROM standard_runs WHERE id = ?').get(legacy.id)?.source_snapshot_id, first.snapshotId)
  } finally {
    local.close()
  }
})

test('수집 게시 로그는 실패한 판정기 이름 옆에 그 판정기의 마지막 오류 줄을 적는다 (고객 PoC #192 slack_help)', async () => {
  const { openDb, migrate } = await import('../src/db.ts')
  const { publishCollectionDataset } = await import('../src/publish.ts')
  const { SAMPLE_DIR } = await import('../src/paths.ts')
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const dir = path.join(tmpRoot, 'publication-failed-detector')
    const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLE_DIR, 'empty-dataset', 'manifest.json'), 'utf8'))
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'objects.json'), '[]')
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, name: 'publication-failed-detector' }))
    const document = { generated_at: '2026-12-14T00:00:00Z', note: 'fixture', standards: [], findings: [], failed_detectors: ['slack_help', 'other_detector'] }
    const logs: string[] = []
    await publishCollectionDataset(local, dir, () => ({
      state: 'prepared' as const, value: document, failed: ['slack_help', 'other_detector'], causes: { slack_help: 'MemoryError' },
    }), { log: line => logs.push(line) })
    assert.ok(logs.includes('기준별 판정 일부 실패: slack_help (MemoryError), other_detector'), logs.join('\n'))
  } finally {
    local.close()
  }
})
