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
  assert.deepEqual([...new Set(readPublishFailures().map(f => f.provider))], ['okta'])
  assert.equal(publishCalls - before, 1, '다시 게시해 보는 단계가 끼었다')

  // 다시 시작한 뒤 slack 만 수집: 막힌 okta 실행 없이 한 번에 게시된다
  const mid = publishCalls
  const slack = await session('slack', false)
  assert.equal(slack.error, null)
  assert.equal(slack.last.some(s => s.startsWith('okta:')), false)
  assert.equal(publishCalls - mid, slackPublishCalls, '다시 게시해 보는 단계가 끼었다')
})

test('validationFailureProviders: 타입 검사 detail 의 "provider:Type (n)" 에서 SaaS 이름을 뽑는다', async () => {
  const { validationFailureProviders } = await import('../src/pipeline.ts')
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]'), ['atlassian'])
  // 여러 검사와 여러 SaaS, 같은 SaaS 는 한 번만, 검사 이름이 detail 없는 것은 건너뛴다
  assert.deepEqual(
    validationFailureProviders('IM Profile validation failed: object_shape, no_property_less_types ["okta:User (2)","slack:Bot (1)","okta:Group (1)"], no_identifier_only_types ["gws:Drive (3)"]'),
    ['okta', 'slack', 'gws'],
  )
  // 연구 provider(jira, confluence)는 대시보드 provider(atlassian)로 바꾼다. 경로형 타입 이름도 첫 콜론 앞만 본다
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_api_path_object_types ["jira:parent:rest/{}","confluence:Space (1)"]'), ['atlassian'])
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_dropped_field_bundles ["salesforce:Account Permissions* (25)"]'), ['salesforce'])
  // 못 뽑는 문구
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_property_less_types'), [])
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_secret_values'), [])
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: no_property_less_types [깨진'), [])
  assert.deepEqual(validationFailureProviders('IM Profile validation failed: membership_enforced_consistent ["okta:User (1)"]'), [])
  assert.deepEqual(validationFailureProviders('boom'), [])
})

/** 합성 수집 폴더와 가짜 게시 훅. 원본에 들어 있는 SaaS 이름(예: bad:okta)을 보고 지정한 문구로 검증 실패를 흉내 낸다 */
function isolateHarness(failures: Record<string, string>) {
  const attempts: string[][] = []
  let runSeq = 0
  const hooks = (COLLECTED_DIR: string) => ({
    runCollector: async (args: string[]) => {
      const p = args[args.indexOf('--only') + 1]!
      const calls = args[args.indexOf('--calls') + 1]!.split(',')
      const runId = `run-iso-${String(++runSeq).padStart(2, '0')}`
      fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
      for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId }))
      fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
        run_id: runId,
        started_at: `2026-12-09T05:${String(runSeq).padStart(2, '0')}:00Z`,
        finished_at: `2026-12-09T05:${String(runSeq).padStart(2, '0')}:10Z`,
        calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
      }))
    },
    normalizeAndPublish: async (_local: unknown, rawDir: string, runId: string) => {
      const base = path.join(rawDir, 'raw', runId)
      const sources = fs.readdirSync(base).flatMap(p => fs.readdirSync(path.join(base, p)).map(f => `${p}:${JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8')).src_run}`))
      attempts.push([...new Set(sources)].sort())
      for (const [provider, message] of Object.entries(failures)) {
        if (sources.some(s => s.startsWith(`${provider}:`))) throw new Error(message)
      }
      return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
    },
    getHead: async () => null,
    deleteIntermediateSnapshot: async () => {},
    pruneSnapshots: async () => {},
  })
  return { attempts, hooks }
}

const isolateEnv: Record<string, string> = {
  OKTA_ORG_URL: 'https://example.test',
  OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
  OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
  OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
  SLACK_TEAM_ID: 'T12345',
  SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
}

test('이전에 게시된 적 있는 Atlassian 실행이 Slack 게시를 막으면 원인 SaaS 만 빼고 Slack 은 게시한다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const cause = 'IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]'

  // 이전에 정상 게시된 Atlassian 실행(게시 기록에 있다)
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-iso-old-atlassian', 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-iso-old-atlassian.json'), JSON.stringify({
    run_id: 'run-iso-old-atlassian',
    started_at: '2026-12-08T00:00:00Z',
    finished_at: '2026-12-08T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-iso-old-atlassian', 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: 'run-iso-old-atlassian' }))
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({ version: 1, failures: [], published: [{ run_id: 'run-iso-old-atlassian', provider: 'atlassian' }] }))

  const h = isolateHarness({ atlassian: cause })
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), { only: 'slack', hooks: h.hooks(COLLECTED_DIR) as any })

  assert.deepEqual(h.attempts.map(a => a.some(s => s.startsWith('atlassian:'))), [true, false, ...h.attempts.slice(2).map(() => false)], 'Atlassian 을 뺀 게시가 이어져야 한다')
  assert.ok(h.attempts.at(-1)!.some(s => s.startsWith('slack:')), 'Slack 이 게시되지 않았다')
  assert.equal(h.attempts.some((a, i) => i > 0 && a.some(s => s.startsWith('atlassian:'))), false)
  assert.deepEqual(result.failedProviders, [{ provider: 'atlassian', stage: 'config', reason: cause }])
  assert.ok(logs.some(l => l.includes('atlassian') && l.includes(cause) && l.includes('원인')), '원인 SaaS 와 오류가 로그에 있어야 한다')
  // 다시 시작해도 그 이전 실행은 합치지 않는다
  assert.deepEqual(readPublishFailures().map(f => `${f.provider}:${f.run_id}`), ['atlassian:run-iso-old-atlassian'])
})

test('일괄 게시가 한 SaaS 때문에 막히면 SaaS 별로 나누지 않고 그 SaaS 만 빼고 한 번에 다시 게시한다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const cause = 'IM Profile validation failed: no_property_less_types ["okta:User (2)"]'

  const h = isolateHarness({ okta: cause })
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), { hooks: h.hooks(COLLECTED_DIR) as any })

  const withOkta = h.attempts.filter(a => a.some(s => s.startsWith('okta:')))
  assert.equal(withOkta.length, 1, 'Okta 가 든 게시는 일괄 게시 한 번뿐이어야 한다')
  assert.deepEqual(h.attempts[0]!.map(s => s.split(':')[0]), ['okta', 'slack'])
  assert.deepEqual(h.attempts[1]!.map(s => s.split(':')[0]), ['slack'])
  assert.equal(logs.some(l => l.includes('SaaS 별로 분리해')), false)
  assert.deepEqual(result.failedProviders, [{ provider: 'okta', stage: 'config', reason: cause }])
})

test('오류 문구에서 원인 SaaS 를 못 뽑거나 이번 게시에 없는 이름이면 기존 동작(SaaS 별 분리)을 따른다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  for (const cause of ['IM Profile validation failed: no_property_less_types', 'IM Profile validation failed: no_property_less_types ["zzz:Thing (1)"]']) {
    fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
    fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
    fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
    const h = isolateHarness({ okta: cause })
    const logs: string[] = []
    const result = await collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), { hooks: h.hooks(COLLECTED_DIR) as any })
    assert.ok(logs.some(l => l.includes('SaaS 별로 분리해')), cause)
    assert.deepEqual(result.failedProviders?.map(f => f.provider), ['okta'], cause)
    assert.deepEqual(h.attempts[0]!.map(s => s.split(':')[0]), ['okta', 'slack'], cause)
  }
})

test('게시 실패 기록은 정규화 코드 지문이 같을 때만 병합에서 뺀다. 지문이 다르거나 없는 옛 기록은 버리고 그 실행을 다시 합친다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'test-slack-token',
  }
  const failuresFile = path.join(DATA_DIR, 'publish-failures.json')
  const seedRuns = () => {
    fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
    fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
    for (const [runId, day] of [['run-fp-good-okta', '04'], ['run-fp-bad-okta', '05']] as const) {
      fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, 'okta'), { recursive: true })
      fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
        run_id: runId,
        started_at: `2026-12-${day}T00:00:00Z`,
        finished_at: `2026-12-${day}T00:01:00Z`,
        calls: [{ provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 }],
      }))
      fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, 'okta', 'OK-01-0001.json'), JSON.stringify({ src_run: runId }))
    }
  }
  const writeFailure = (normalizer?: string) => {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.writeFileSync(failuresFile, JSON.stringify({
      version: 1,
      failures: [{ run_id: 'run-fp-bad-okta', provider: 'okta', call_ids: ['OK-01'], stage: 'config', reason: 'IM Profile validation failed', recorded_at: '2026-12-05T01:00:00Z', ...(normalizer === undefined ? {} : { normalizer }) }],
      published: [],
    }))
  }
  let runSeq = 0
  const session = async (fingerprint: string) => {
    const published: string[][] = []
    const logs: string[] = []
    await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
      only: 'slack',
      hooks: {
        normalizerFingerprint: () => fingerprint,
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          const runId = `run-fp-c-${String(++runSeq).padStart(2, '0')}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId }))
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: `2026-12-07T05:${String(runSeq).padStart(2, '0')}:00Z`,
            finished_at: `2026-12-07T05:${String(runSeq).padStart(2, '0')}:10Z`,
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        normalizeAndPublish: async (_local, rawDir, runId) => {
          const sources: string[] = []
          const base = path.join(rawDir, 'raw', runId)
          for (const p of fs.readdirSync(base)) {
            for (const f of fs.readdirSync(path.join(base, p))) sources.push(`${p}:${JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8')).src_run}`)
          }
          published.push([...new Set(sources)].sort())
          return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
        },
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    })
    return { last: published.at(-1) ?? [], logs }
  }

  // 같은 지문의 기록: 그 실행은 계속 병합에서 빠지고 정상 실행이 대신 들어간다
  seedRuns()
  writeFailure('fp-A')
  assert.deepEqual(readPublishFailures(() => 'fp-A').map(f => f.run_id), ['run-fp-bad-okta'])
  const same = await session('fp-A')
  assert.ok(same.last.includes('okta:run-fp-good-okta'))
  assert.ok(!same.last.includes('okta:run-fp-bad-okta'))
  assert.ok(!same.logs.some(l => l.includes('이전 게시 실패 기록')))

  // 지문이 다른 기록과 칸이 없는 옛 기록: 무시하고 그 실행을 다시 합친다
  for (const stored of ['fp-A', undefined]) {
    seedRuns()
    writeFailure(stored)
    assert.deepEqual(readPublishFailures(() => 'fp-B'), [])
    const changed = await session('fp-B')
    assert.ok(changed.last.includes('okta:run-fp-bad-okta'), `${stored ?? '칸 없음'}: 옛 기록 때문에 실행이 빠졌다`)
    assert.ok(!changed.last.includes('okta:run-fp-good-okta'))
    assert.ok(changed.logs.some(l => l.includes('정규화 코드가 바뀌어 이전 게시 실패 기록 1건을 지웁니다')))
    assert.deepEqual(readPublishFailures(() => 'fp-B'), [])
  }
})

test('정규화 코드 지문: 한 번만 계산해 기억하고 64자리 sha256 이다', async () => {
  const { normalizerFingerprint } = await import('../src/pipeline.ts')
  const a = normalizerFingerprint()
  assert.match(a, /^[0-9a-f]{64}$/)
  assert.equal(normalizerFingerprint(), a)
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

test('1. 게시 실패한 SaaS 도 이전에 게시에 성공한 실행은 다음 스냅샷 병합에 남기고 실패 실행만 뺀다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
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
  let slackBad = false
  const session = async (only?: string) => {
    const published: string[][] = []
    const logs: string[] = []
    const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
      only,
      hooks: {
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          const runId = `run-keep-${String(++runSeq).padStart(2, '0')}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) {
            fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, bad: p === 'slack' && slackBad }))
          }
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: `2026-12-10T01:${String(runSeq).padStart(2, '0')}:00Z`,
            finished_at: `2026-12-10T01:${String(runSeq).padStart(2, '0')}:10Z`,
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        normalizeAndPublish: async (_local, rawDir, runId) => {
          const sources: string[] = []
          const base = path.join(rawDir, 'raw', runId)
          for (const p of fs.readdirSync(base)) {
            for (const f of fs.readdirSync(path.join(base, p))) {
              const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
              if (raw.bad) throw new Error('IM Profile validation failed: no_secret_values')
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
    return { result, last: published.at(-1) ?? [], logs }
  }

  // 1차: Slack 첫 수집 게시 성공
  const first = await session('slack')
  assert.equal(first.result.failedProviders, undefined)
  const firstSlackSources = first.last.filter(s => s.startsWith('slack:'))
  assert.ok(firstSlackSources.length > 0, '첫 Slack 실행이 게시되어야 한다')

  // 2차: Slack 수집은 실패하고 Okta 는 성공
  slackBad = true
  const second = await session()
  assert.deepEqual(second.result.failedProviders?.map(f => f.provider), ['slack'])
  assert.ok(second.logs.some(l => l.includes('slack 는 이번 수집을 게시하지 못해 지난 게시 결과를 그대로 씁니다')))
  assert.equal(second.logs.some(l => l.includes('이전 실행의 slack 데이터도 이번 스냅샷 병합에서 제외')), false)
  for (const s of firstSlackSources) {
    assert.ok(second.last.includes(s), `지난 Slack 게시 실행(${s})이 병합에 남아야 한다`)
  }
  assert.ok(
    second.last.filter(s => s.startsWith('slack:')).every(s => firstSlackSources.includes(s)),
    '실패한 새 Slack 실행은 빠져야 한다',
  )
  assert.ok(second.last.some(s => s.startsWith('okta:')))
})

test('2. excludeCauseProvider 는 게시된 적 없는 이전 후보 실행을 모두 실패 기록에 남겨 다음 세션의 헛도는 정규화를 막는다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const cause = 'IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]'

  const seedAtlassian = (runId: string, day: string, bad: boolean) => {
    fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, 'atlassian'), { recursive: true })
    fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      started_at: `2026-12-${day}T00:00:00Z`,
      finished_at: `2026-12-${day}T00:01:00Z`,
      calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
    }))
    fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: runId, bad }))
  }
  seedAtlassian('run-cause-pub', '01', false)
  seedAtlassian('run-cause-unpub-1', '02', true)
  seedAtlassian('run-cause-unpub-2', '03', true)
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [{ run_id: 'run-cause-pub', provider: 'atlassian' }],
  }))

  let runSeq = 0
  let publishAttempts = 0
  const published: string[][] = []
  const runSlack = () => collectAndPublish(fakeLocal, isolateEnv, () => {}, {
    only: 'slack',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-cause-sl-${String(++runSeq).padStart(2, '0')}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, bad: false }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: `2026-12-10T02:${String(runSeq).padStart(2, '0')}:00Z`,
          finished_at: `2026-12-10T02:${String(runSeq).padStart(2, '0')}:10Z`,
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        publishAttempts++
        const sources: string[] = []
        const base = path.join(rawDir, 'raw', runId)
        for (const p of fs.readdirSync(base)) {
          for (const f of fs.readdirSync(path.join(base, p))) {
            const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
            if (raw.bad) throw new Error(cause)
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

  await runSlack()
  const recorded = readPublishFailures().map(f => `${f.provider}:${f.run_id}`).sort()
  assert.deepEqual(recorded, ['atlassian:run-cause-unpub-1', 'atlassian:run-cause-unpub-2'])

  // 다음 세션: 미게시 실패 실행 둘 다 이미 막혀 있으므로 게시된 실행(run-cause-pub)을 바로 합쳐 1·2단계 각 1번씩만 게시한다
  const before = publishAttempts
  await runSlack()
  assert.equal(publishAttempts - before, 2, '헛도는 정규화 없이 1·2단계 각 한 번씩만 게시되어야 한다')
  assert.ok(published.at(-1)!.includes('atlassian:run-cause-pub'))
})

test('3. 원인으로 빠졌던 SaaS 가 SaaS 별 게시에서 자기 이번 실행으로 성공하면 failedProviders 에서 뺀다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any

  // 이전 slack 실행(원인 오류)을 심어 두어 okta 단독 게시 때 함께 합쳐지게 한다
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-old-bad-slack', 'slack'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-old-bad-slack.json'), JSON.stringify({
    run_id: 'run-old-bad-slack',
    started_at: '2026-12-09T00:00:00Z',
    finished_at: '2026-12-09T00:01:00Z',
    calls: [{ provider: 'slack', call_id: 'SL-01', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-old-bad-slack', 'slack', 'SL-01-0001.json'), JSON.stringify({ src_run: 'run-old-bad-slack', oldBad: true }))

  let runSeq = 0
  let batchForced = false
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-recover-${String(++runSeq).padStart(2, '0')}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: `2026-12-10T03:${String(runSeq).padStart(2, '0')}:00Z`,
          finished_at: `2026-12-10T03:${String(runSeq).padStart(2, '0')}:10Z`,
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const base = path.join(rawDir, 'raw', runId)
        const providers = fs.readdirSync(base)
        // 첫 일괄 게시는 detail 없는 검증 오류로 SaaS 별 분리 경로로 보낸다
        if (!batchForced && providers.includes('okta') && providers.includes('slack')) {
          batchForced = true
          throw new Error('IM Profile validation failed: no_property_less_types')
        }
        for (const p of providers) {
          for (const f of fs.readdirSync(path.join(base, p))) {
            const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
            if (raw.oldBad) throw new Error('IM Profile validation failed: no_property_less_types ["slack:Bot (1)"]')
          }
        }
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.equal(result.failedProviders, undefined)
  assert.equal(logs.some(l => l.includes('게시하지 못한 SaaS:')), false)
})

test('4. retryWithoutOlder 첫머리 causes.length 갈래: 단독 게시가 이전 원인 SaaS 로 막히면 그 SaaS 만 빼고 다시 게시한다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const cause = 'IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]'

  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-rwo-old-atl', 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-rwo-old-atl.json'), JSON.stringify({
    run_id: 'run-rwo-old-atl',
    started_at: '2026-12-09T00:00:00Z',
    finished_at: '2026-12-09T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-rwo-old-atl', 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: 'run-rwo-old-atl', bad: true }))

  let runSeq = 0
  let batchForced = false
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-rwo-${String(++runSeq).padStart(2, '0')}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: `2026-12-10T04:${String(runSeq).padStart(2, '0')}:00Z`,
          finished_at: `2026-12-10T04:${String(runSeq).padStart(2, '0')}:10Z`,
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const base = path.join(rawDir, 'raw', runId)
        const providers = fs.readdirSync(base)
        if (!batchForced && providers.includes('okta') && providers.includes('slack')) {
          batchForced = true
          throw new Error('IM Profile validation failed: no_property_less_types')
        }
        if (providers.includes('atlassian')) throw new Error(cause)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.deepEqual(result.failedProviders, [{ provider: 'atlassian', stage: 'config', reason: cause }])
  assert.ok(logs.some(l => l.includes('atlassian') && l.includes('원인')))
})

test('5. 정규화 코드 지문은 설치판 묶음(dist/aegi.mjs)이나 프로파일 입력이 바뀌면 달라진다', async () => {
  const { computeNormalizerFingerprint } = await import('../src/pipeline.ts')
  const homeDir = fs.mkdtempSync(path.join(tmpRoot, 'norm-fp-'))
  const bindingDir = path.join(homeDir, 'engine', 'scripts', 'collect', 'profile-binding')
  const distDir = path.join(homeDir, 'dist')
  fs.mkdirSync(bindingDir, { recursive: true })
  fs.mkdirSync(distDir, { recursive: true })
  fs.writeFileSync(path.join(bindingDir, 'runtime-config.json'), '{"v":1}')
  fs.writeFileSync(path.join(distDir, 'aegi.mjs'), 'console.log("v1")\n')

  const fp1 = computeNormalizerFingerprint(homeDir)
  assert.match(fp1, /^[0-9a-f]{64}$/)

  fs.writeFileSync(path.join(distDir, 'aegi.mjs'), 'console.log("v2")\n')
  const fp2 = computeNormalizerFingerprint(homeDir)
  assert.notEqual(fp2, fp1)

  fs.writeFileSync(path.join(bindingDir, 'runtime-config.json'), '{"v":2}')
  const fp3 = computeNormalizerFingerprint(homeDir)
  assert.notEqual(fp3, fp2)
})

test('F: 저장소 실행(dist/aegi.mjs 없음)에서는 package.json version 과 git 커밋 해시가 바뀌면 지문이 바뀐다', async () => {
  const { computeNormalizerFingerprint } = await import('../src/pipeline.ts')
  const homeDir = fs.mkdtempSync(path.join(tmpRoot, 'norm-repo-fp-'))
  const bindingDir = path.join(homeDir, 'engine', 'scripts', 'collect', 'profile-binding')
  fs.mkdirSync(bindingDir, { recursive: true })
  fs.writeFileSync(path.join(bindingDir, 'runtime-config.json'), '{"v":1}')
  fs.writeFileSync(path.join(homeDir, 'package.json'), JSON.stringify({ name: 'aegi-runtime', version: '0.1.0' }))

  const a = computeNormalizerFingerprint(homeDir, { gitCommitHash: '1111111111111111111111111111111111111111' } as never)
  const b = computeNormalizerFingerprint(homeDir, { gitCommitHash: '2222222222222222222222222222222222222222' } as never)
  assert.notEqual(a, b)

  fs.writeFileSync(path.join(homeDir, 'package.json'), JSON.stringify({ name: 'aegi-runtime', version: '0.2.0' }))
  const c = computeNormalizerFingerprint(homeDir, { gitCommitHash: '2222222222222222222222222222222222222222' } as never)
  assert.notEqual(c, b)
})

test('collectAndPublish collects stage 2 logs when stage 1 config publish fails, without publishing stage 2', async () => {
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
    SLACK_COLLECTOR_BOT_TOKEN: 'xoxb-test-slack-bot-token',
  }

  let runSeq = 0
  const collectedCalls: string[] = []
  const withoutFull: string[] = []
  const publishedCallsByRun: Record<string, string[]> = {}
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        for (const c of calls) collectedCalls.push(`${p}:${c}`)
        if (!args.includes('--full')) withoutFull.push(p)
        runSeq++
        const runId = `run-s2-${runSeq}`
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
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const callTags: string[] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}`)
        publishedCallsByRun[runId] = callTags
        if (callTags.some(t => t.startsWith('okta:'))) {
          throw new Error('config normalize failed')
        }
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.ok(collectedCalls.includes('okta:OK-12'), '1단계 게시가 실패해도 2단계 로그(OK-12) 수집은 실행된다')
  // 게시하지 않은 로그 실행은 실패로 남겨 병합에서 빼도 된다: 수집은 늘 --full(커서 무시)이라 다음 수집이 같은 기간을 다시 받는다
  assert.deepEqual(withoutFull, [], '화면 수집은 커서를 읽지 않고 수집 기간 전체를 다시 받는다')
  assert.equal(
    Object.values(publishedCallsByRun).some(tags => tags.includes('okta:OK-12')),
    false,
    '1단계 게시가 실패한 SaaS 의 로그 호출은 2단계 게시에 들어가지 않는다',
  )
  assert.ok(
    logs.some(l => l.includes('okta 는 설정 게시가 실패해 감사 로그는 받기만 하고 게시하지 않습니다. 다음 수집이 같은 기간(AEGI_COLLECT_DAYS)을 다시 받아')),
    '경고 문구가 찍혀야 한다',
  )
  assert.deepEqual(result.failedProviders, [{ provider: 'okta', stage: 'config', reason: 'config normalize failed' }])
})

test('D-1: 이미 실패한 SaaS(P)의 게시된 옛 실행이 detail 없는 검증 오류를 내면 P 를 통째로 빼고 뒤의 SaaS(Q)는 게시한다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    ...isolateEnv,
    ATLASSIAN_SITE_URL: 'https://example.atlassian.net',
    ATLASSIAN_COLLECTOR_EMAIL: 'bot@example.test',
    ATLASSIAN_COLLECTOR_API_TOKEN: 'fake-atlassian-token',
  }

  // atlassian 의 게시된 옛 실행이 detail 없는 Lineage validation failed 를 내고, 이번 세션 새 atlassian 실행도 실패하는 상황
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-d1-old-atl', 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-d1-old-atl.json'), JSON.stringify({
    run_id: 'run-d1-old-atl',
    started_at: '2026-12-08T00:00:00Z',
    finished_at: '2026-12-08T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-d1-old-atl', 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: 'run-d1-old-atl', badOld: true }))
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1, failures: [], published: [{ run_id: 'run-d1-old-atl', provider: 'atlassian' }],
  }))

  let seq = 0
  const publishedProviders: string[][] = []
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, env, l => logs.push(l), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-d1-${++seq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, newAtl: p === 'atlassian' }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: `2026-12-09T01:${String(seq).padStart(2, '0')}:00Z`,
          finished_at: `2026-12-09T01:${String(seq).padStart(2, '0')}:10Z`,
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const base = path.join(rawDir, 'raw', runId)
        const providers = fs.readdirSync(base).sort()
        for (const p of providers) {
          for (const f of fs.readdirSync(path.join(base, p))) {
            const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
            if (raw.newAtl) throw new Error('IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]')
            if (raw.badOld) throw new Error('Lineage validation failed: orphan reference')
          }
        }
        publishedProviders.push(providers)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.deepEqual(result.failedProviders?.map(f => f.provider), ['atlassian'])
  assert.deepEqual(publishedProviders.at(-1), ['okta', 'slack'])
  assert.equal(readPublishFailures().some(f => f.provider === 'slack' || f.provider === 'okta'), false)
  assert.ok(logs.some(l => l.includes('atlassian 의 지난 게시 결과도 이번 검증에 걸려 이번 스냅샷에서 뺍니다') && l.includes('빠집니다')))
})

test('D-2: 원인 detail 이 이미 실패 목록에 있는 P 를 가리키면 Q 를 원인으로 기록하지 않고 P 를 통째로 빼고 Q 를 게시한다', async () => {
  const { collectAndPublish, readPublishFailures } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    ...isolateEnv,
    ATLASSIAN_SITE_URL: 'https://example.atlassian.net',
    ATLASSIAN_COLLECTOR_EMAIL: 'bot@example.test',
    ATLASSIAN_COLLECTOR_API_TOKEN: 'fake-atlassian-token',
  }

  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-d2-old-atl', 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-d2-old-atl.json'), JSON.stringify({
    run_id: 'run-d2-old-atl',
    started_at: '2026-12-08T00:00:00Z',
    finished_at: '2026-12-08T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-d2-old-atl', 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: 'run-d2-old-atl', badOld: true }))
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1, failures: [], published: [{ run_id: 'run-d2-old-atl', provider: 'atlassian' }],
  }))

  let seq = 0
  const publishedProviders: string[][] = []
  const result = await collectAndPublish(fakeLocal, env, () => {}, {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-d2-${++seq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ src_run: runId, newAtl: p === 'atlassian' }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: `2026-12-09T02:${String(seq).padStart(2, '0')}:00Z`,
          finished_at: `2026-12-09T02:${String(seq).padStart(2, '0')}:10Z`,
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const base = path.join(rawDir, 'raw', runId)
        const providers = fs.readdirSync(base).sort()
        for (const p of providers) {
          for (const f of fs.readdirSync(path.join(base, p))) {
            const raw = JSON.parse(fs.readFileSync(path.join(base, p, f), 'utf8'))
            if (raw.newAtl) throw new Error('IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]')
            if (raw.badOld) throw new Error('IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]')
          }
        }
        publishedProviders.push(providers)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.deepEqual(result.failedProviders?.map(f => f.provider), ['atlassian'])
  assert.deepEqual(publishedProviders.at(-1), ['okta', 'slack'])
  assert.equal(readPublishFailures().some(f => f.provider === 'slack' || f.provider === 'okta'), false)
})

test('E: 유일한 게시 실행이 원인으로 막히면 빠집니다 문구, 다른 게시 실행이 남으면 그대로 씁니다 문구', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const cause = 'IM Profile validation failed: no_property_less_types ["atlassian:Org (1)"]'

  // 1) 유일한 게시 실행이 원인으로 막힌 경우
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-e1-atl', 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-e1-atl.json'), JSON.stringify({
    run_id: 'run-e1-atl',
    started_at: '2026-12-08T00:00:00Z',
    finished_at: '2026-12-08T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-e1-atl', 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: 'run-e1-atl' }))
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1, failures: [], published: [{ run_id: 'run-e1-atl', provider: 'atlassian' }],
  }))
  const h1 = isolateHarness({ atlassian: cause })
  const logs1: string[] = []
  await collectAndPublish(fakeLocal, isolateEnv, l => logs1.push(l), { only: 'slack', hooks: h1.hooks(COLLECTED_DIR) as any })
  const causeLog1 = logs1.find(l => l.includes('atlassian 가 검증 오류의 원인으로 지목되어')) ?? ''
  assert.match(causeLog1, /빠집니다/)
  assert.doesNotMatch(causeLog1, /그대로 씁니다/)

  // 2) 막히지 않은 다른 게시 실행이 남은 경우
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  for (const [runId, day] of [['run-e2-good', '07'], ['run-e2-bad', '08']] as const) {
    fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, 'atlassian'), { recursive: true })
    fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      started_at: `2026-12-${day}T00:00:00Z`,
      finished_at: `2026-12-${day}T00:01:00Z`,
      calls: [{ provider: 'atlassian', call_id: 'AT-02', completeness: 'full', page_count: 1 }],
    }))
    fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, 'atlassian', 'AT-02-0001.json'), JSON.stringify({ src_run: runId }))
  }
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [
      { run_id: 'run-e2-good', provider: 'atlassian' },
      { run_id: 'run-e2-bad', provider: 'atlassian' },
    ],
  }))
  const h2 = isolateHarness({ atlassian: cause })
  const logs2: string[] = []
  await collectAndPublish(fakeLocal, isolateEnv, l => logs2.push(l), { only: 'slack', hooks: h2.hooks(COLLECTED_DIR) as any })
  const causeLog2 = logs2.find(l => l.includes('atlassian 가 검증 오류의 원인으로 지목되어')) ?? ''
  assert.match(causeLog2, /지난 게시 결과를 그대로 씁니다/)
})

test('이슈2: --only atlassian 이 이전 5개 SaaS 와 병합 중 OOM(비검증 오류)으로 실패하면 atlassian 을 빼고 이전 5개 SaaS 만으로 게시한다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any

  const olderSaaS: Array<[string, string]> = [
    ['okta', 'OK-01'],
    ['slack', 'SL-01'],
    ['github', 'GH-01'],
    ['gws', 'GW-01'],
    ['salesforce', 'SF-01'],
  ]
  for (const [p, callId] of olderSaaS) {
    const runId = `run-old-${p}`
    fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
    fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      started_at: '2026-12-10T00:00:00Z',
      finished_at: '2026-12-10T00:01:00Z',
      calls: [{ provider: p, call_id: callId, completeness: 'full', page_count: 1 }],
    }))
    fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${callId}-0001.json`), JSON.stringify({ src_run: runId }))
  }
  // 이전 5개 SaaS 가 이미 게시된 적이 있는 상황도 포함해 검증한다
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: olderSaaS.map(([provider]) => ({ run_id: `run-old-${provider}`, provider })),
  }))

  const env: Record<string, string> = {
    ...isolateEnv,
    ATLASSIAN_SITE_URL: 'https://example.atlassian.net',
    ATLASSIAN_COLLECTOR_EMAIL: 'bot@example.test',
    ATLASSIAN_COLLECTOR_API_TOKEN: 'fake-atlassian-token',
  }
  const oomMsg = 'FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory'
  const h = isolateHarness({ atlassian: oomMsg })
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, env, l => logs.push(l), {
    only: 'atlassian',
    hooks: h.hooks(COLLECTED_DIR) as any,
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.deepEqual(result.failedProviders, [{ provider: 'atlassian', stage: 'config', reason: oomMsg }])
  assert.ok(
    logs.some(l => l.includes('경고: 실패한 SaaS(atlassian)를 빼고 이전 수집 SaaS(') && l.includes('만으로 게시를 시도합니다')),
    `격리 재시도 로그가 없다: ${logs.join('\n')}`,
  )
  const lastAttempt = h.attempts.at(-1)!
  assert.equal(lastAttempt.some(s => s.startsWith('atlassian:')), false, '실패한 atlassian 이 마지막 게시에 남았다')
  for (const [p] of olderSaaS) {
    assert.ok(lastAttempt.some(s => s.startsWith(`${p}:`)), `이전 SaaS ${p} 가 게시에서 빠졌다`)
  }
})

test('이슈2: 여러 --only SaaS 가 모두 실패하고 이전 SaaS 도 실패하면 모든 SaaS 실패 오류를 던진다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any

  fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', 'run-old-github', 'github'), { recursive: true })
  fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', 'run-old-github.json'), JSON.stringify({
    run_id: 'run-old-github',
    started_at: '2026-12-10T00:00:00Z',
    finished_at: '2026-12-10T00:01:00Z',
    calls: [{ provider: 'github', call_id: 'GH-01', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', 'run-old-github', 'github', 'GH-01-0001.json'), JSON.stringify({ src_run: 'run-old-github' }))

  const h = isolateHarness({
    okta: 'boom-okta',
    slack: 'boom-slack',
    github: 'boom-github',
  })
  const logs: string[] = []
  await assert.rejects(
    () => collectAndPublish(fakeLocal, isolateEnv, l => logs.push(l), { hooks: h.hooks(COLLECTED_DIR) as any }),
    /모든 SaaS 의 정규화·게시에 실패했습니다/,
  )
  assert.ok(logs.some(l => l.includes('경고: 실패한 SaaS(okta, slack)를 빼고 이전 수집 SaaS(github)만으로 게시를 시도합니다')))
})

test('이슈2: 이전 게시가 있는 --only atlassian 이 OOM 으로 실패하면 이전 게시된 atlassian 실행을 유지한 채 게시한다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { COLLECTED_DIR, DATA_DIR } = await import('../src/paths.ts')
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.rmSync(path.join(DATA_DIR, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const fakeLocal = { exec: async () => ({ rows: [] }) } as any

  const olderSaaS: Array<[string, string]> = [
    ['okta', 'OK-01'],
    ['slack', 'SL-01'],
    ['atlassian', 'AT-01'],
  ]
  for (const [p, callId] of olderSaaS) {
    const runId = `run-old-${p}`
    fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
    fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      started_at: '2026-12-10T00:00:00Z',
      finished_at: '2026-12-10T00:01:00Z',
      calls: [{ provider: p, call_id: callId, completeness: 'full', page_count: 1 }],
    }))
    fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${callId}-0001.json`), JSON.stringify({ src_run: runId }))
  }
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: olderSaaS.map(([provider]) => ({ run_id: `run-old-${provider}`, provider })),
  }))

  const env: Record<string, string> = {
    ...isolateEnv,
    ATLASSIAN_SITE_URL: 'https://example.atlassian.net',
    ATLASSIAN_COLLECTOR_EMAIL: 'bot@example.test',
    ATLASSIAN_COLLECTOR_API_TOKEN: 'fake-atlassian-token',
  }
  const oomMsg = 'FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory'
  const attempts: string[][] = []
  let seq = 0
  const logs: string[] = []
  const result = await collectAndPublish(fakeLocal, env, l => logs.push(l), {
    only: 'atlassian',
    hooks: {
      runCollector: async (args) => {
        const provider = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        const runId = `run-new-${++seq}-${provider}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, provider), { recursive: true })
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-16T00:00:00Z',
          finished_at: '2026-12-16T00:01:00Z',
          calls: calls.map(call_id => ({ provider, call_id, completeness: 'full', page_count: 1 })),
        }))
        for (const call_id of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, provider, `${call_id}-0001.json`), JSON.stringify({ src_run: runId }))
        }
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const rawRoot = path.join(rawDir, 'raw', runId)
        const included: string[] = []
        for (const p of fs.readdirSync(rawRoot).sort()) {
          const files = fs.readdirSync(path.join(rawRoot, p)).filter(f => f.endsWith('.json')).sort()
          const runs = [...new Set(files.map(f => JSON.parse(fs.readFileSync(path.join(rawRoot, p, f), 'utf8')).src_run as string))]
          included.push(`${p}:${runs.join('+')}`)
        }
        attempts.push(included)
        // 새로 수집한 atlassian 실행이 들어 있을 때만 OOM 실패
        if (included.some(s => s.startsWith('atlassian:run-new-'))) throw new Error(oomMsg)
        return { snapshotId: `snap-${attempts.length}`, reused: false, findings: 0, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.deepEqual(result.failedProviders, [{ provider: 'atlassian', stage: 'config', reason: oomMsg }])
  const lastAttempt = attempts.at(-1)!
  assert.ok(lastAttempt.includes('atlassian:run-old-atlassian'), `이전 게시된 atlassian 이 빠졌다: ${lastAttempt.join(', ')}`)
  assert.ok(lastAttempt.includes('okta:run-old-okta'))
  assert.ok(lastAttempt.includes('slack:run-old-slack'))
})
