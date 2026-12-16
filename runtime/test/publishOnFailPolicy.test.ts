import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-publish-on-fail-'))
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

const OOM_ERROR = () => new Error('FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory')

function seedOlderRun(collectedDir: string, runId: string, provider: string, callId: string): void {
  fs.mkdirSync(path.join(collectedDir, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(collectedDir, 'raw', runId, provider), { recursive: true })
  fs.writeFileSync(path.join(collectedDir, 'runs', `${runId}.json`), JSON.stringify({
    run_id: runId,
    started_at: '2026-12-06T00:00:00Z',
    finished_at: '2026-12-06T00:01:00Z',
    calls: [{ provider, call_id: callId, completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(collectedDir, 'raw', runId, provider, `${callId}-0001.json`), JSON.stringify({ provider, call_id: callId, source: 'old' }))
}

function resetCollectedState(dataDir: string, collectedDir: string): void {
  fs.rmSync(collectedDir, { recursive: true, force: true })
  fs.rmSync(path.join(dataDir, 'publish-failures.json'), { force: true })
  fs.mkdirSync(path.join(collectedDir, 'runs'), { recursive: true })
}

test('1. resolvePublishOnFail: 기본값, 전체·SaaS별·CLI 우선순위, 대소문자·공백, 모르는 값 경고', async () => {
  const { resolvePublishOnFail } = await import('../src/pipeline.ts')
  assert.equal(resolvePublishOnFail({}, 'okta'), 'keep-previous')
  assert.equal(resolvePublishOnFail({ AEGI_PUBLISH_ON_FAIL: 'exclude' }, 'okta'), 'exclude')
  assert.equal(
    resolvePublishOnFail({ AEGI_PUBLISH_ON_FAIL: 'keep-previous', AEGI_PUBLISH_ON_FAIL_OKTA: 'stop' }, 'okta'),
    'stop',
  )
  assert.equal(
    resolvePublishOnFail({ AEGI_PUBLISH_ON_FAIL: 'stop', AEGI_PUBLISH_ON_FAIL_OKTA: 'exclude' }, 'okta', 'keep-previous'),
    'keep-previous',
  )
  assert.equal(
    resolvePublishOnFail({ AEGI_PUBLISH_ON_FAIL: '  ExClUdE  ' }, 'slack'),
    'exclude',
  )
  assert.equal(
    resolvePublishOnFail({}, 'slack', '  StOp '),
    'stop',
  )

  const warnings: string[] = []
  assert.equal(
    resolvePublishOnFail({ AEGI_PUBLISH_ON_FAIL: 'unknown-mode' }, 'okta', undefined, msg => warnings.push(msg)),
    'keep-previous',
  )
  assert.ok(warnings.some(w => w.includes('AEGI_PUBLISH_ON_FAIL 값 "unknown-mode" 을 모릅니다. keep-previous 를 씁니다')))
  assert.throws(() => resolvePublishOnFail({}, 'okta', 'invalid-cli'), /--on-fail/)
})

test('2. keep-previous: P 지난 게시 기록 있음, 새 P 실패 후 옛 P 포함 게시 성공', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  seedOlderRun(COLLECTED_DIR, 'run-old-okta-2', 'okta', 'OK-01')
  seedOlderRun(COLLECTED_DIR, 'run-old-slack-2', 'slack', 'SL-01')
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [
      { run_id: 'run-old-okta-2', provider: 'okta' },
      { run_id: 'run-old-slack-2', provider: 'slack' },
    ],
  }))

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  let lastPublishedCalls: string[] = []
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    only: 'okta',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-t2-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T00:30:00Z',
          finished_at: '2026-12-07T00:30:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const tags: string[] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}`)
        const ok01Path = path.join(rawDir, 'raw', runId, 'okta', 'OK-01-0001.json')
        const ok01Source = fs.existsSync(ok01Path) ? JSON.parse(fs.readFileSync(ok01Path, 'utf8')).source : undefined
        if (ok01Source !== 'old' && tags.includes('okta:OK-01')) {
          throw OOM_ERROR()
        }
        lastPublishedCalls = tags.map(t => (t === 'okta:OK-01' && ok01Source === 'old' ? 'okta:OLD' : t))
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.ok(lastPublishedCalls.includes('okta:OLD'))
  assert.ok(lastPublishedCalls.includes('slack:SL-01'))
})

test('3. keep-previous: 옛 P 포함 게시도 실패하면 P 를 빼고 한 번 더 게시해 성공한다 (B-1)', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  seedOlderRun(COLLECTED_DIR, 'run-old-okta', 'okta', 'OK-01')
  seedOlderRun(COLLECTED_DIR, 'run-old-slack', 'slack', 'SL-01')
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [
      { run_id: 'run-old-okta', provider: 'okta' },
      { run_id: 'run-old-slack', provider: 'slack' },
    ],
  }))

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  const publishedProviders: string[][] = []
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    only: 'okta',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-b1-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T01:00:00Z',
          finished_at: '2026-12-07T01:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const providers = [...new Set(runJson.calls.map((c: any) => c.provider as string))].sort()
        if (providers.includes('okta')) {
          throw OOM_ERROR()
        }
        publishedProviders.push(providers)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.deepEqual(publishedProviders.at(-1), ['slack'])
  assert.ok(result.failedProviders?.some(f => f.provider === 'okta'))
  assert.ok(logs.some(l => l.includes('지난 게시 결과로도 게시하지 못해')))
})

test('4. exclude: P 지난 게시 기록이 있어도 옛 P 를 넣은 게시 시도가 없고 P 를 뺀 게시가 성공한다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  seedOlderRun(COLLECTED_DIR, 'run-old-okta-4', 'okta', 'OK-01')
  seedOlderRun(COLLECTED_DIR, 'run-old-slack-4', 'slack', 'SL-01')
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [
      { run_id: 'run-old-okta-4', provider: 'okta' },
      { run_id: 'run-old-slack-4', provider: 'slack' },
    ],
  }))

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  const attempts: string[][] = []

  const result = await collectAndPublish(fakeLocal, env, () => {}, {
    only: 'okta',
    onFail: 'exclude',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-t4-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T01:30:00Z',
          finished_at: '2026-12-07T01:30:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const ok01Path = path.join(rawDir, 'raw', runId, 'okta', 'OK-01-0001.json')
        const ok01Source = fs.existsSync(ok01Path) ? JSON.parse(fs.readFileSync(ok01Path, 'utf8')).source : undefined
        const tags: string[] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}${c.provider === 'okta' && c.call_id === 'OK-01' && ok01Source === 'old' ? ':OLD' : ''}`)
        attempts.push(tags)
        if (tags.some(t => t.startsWith('okta:'))) {
          throw OOM_ERROR()
        }
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.equal(attempts.some(tags => tags.includes('okta:OK-01:OLD')), false, 'must never attempt publishing old okta')
  assert.ok(attempts.at(-1)!.includes('slack:SL-01'))
})

test('5. stop: 첫 실패 뒤 normalizeAndPublish 호출이 더 없고, 실패 SaaS 와 aegi import --raw 안내를 담은 오류로 끝난다', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  let normCount = 0
  const logs: string[] = []

  await assert.rejects(
    collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
      onFail: 'stop',
      hooks: {
        runCollector: async (args) => {
          const p = args[args.indexOf('--only') + 1]!
          const calls = args[args.indexOf('--calls') + 1]!.split(',')
          runSeq++
          const runId = `run-t5-${runSeq}`
          fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
          for (const c of calls) {
            fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
          }
          fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
            run_id: runId,
            started_at: '2026-12-07T01:45:00Z',
            finished_at: '2026-12-07T01:45:10Z',
            calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
          }))
        },
        normalizeAndPublish: async () => {
          normCount++
          throw OOM_ERROR()
        },
        getHead: async () => null,
        deleteIntermediateSnapshot: async () => {},
        pruneSnapshots: async () => {},
      },
    }),
    err => {
      assert.ok(err instanceof Error)
      assert.ok(err.message.includes('okta'))
      assert.ok(err.message.includes('aegi import --raw'))
      return true
    },
  )

  assert.equal(normCount, 1)
  assert.ok(logs.some(l => l.includes('aegi import --raw')))
})

test('6. SaaS 별 설정: AEGI_PUBLISH_ON_FAIL=keep-previous, AEGI_PUBLISH_ON_FAIL_OKTA=exclude 에서 okta 실패 시 exclude 동작', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  seedOlderRun(COLLECTED_DIR, 'run-old-okta-6', 'okta', 'OK-01')
  seedOlderRun(COLLECTED_DIR, 'run-old-slack-6', 'slack', 'SL-01')
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [
      { run_id: 'run-old-okta-6', provider: 'okta' },
      { run_id: 'run-old-slack-6', provider: 'slack' },
    ],
  }))

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    AEGI_PUBLISH_ON_FAIL: 'keep-previous',
    AEGI_PUBLISH_ON_FAIL_OKTA: 'exclude',
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  const attempts: string[][] = []

  const result = await collectAndPublish(fakeLocal, env, () => {}, {
    only: 'okta',
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-t6-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T01:55:00Z',
          finished_at: '2026-12-07T01:55:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const ok01Path = path.join(rawDir, 'raw', runId, 'okta', 'OK-01-0001.json')
        const ok01Source = fs.existsSync(ok01Path) ? JSON.parse(fs.readFileSync(ok01Path, 'utf8')).source : undefined
        const tags: string[] = runJson.calls.map((c: any) => `${c.provider}:${c.call_id}${c.provider === 'okta' && c.call_id === 'OK-01' && ok01Source === 'old' ? ':OLD' : ''}`)
        attempts.push(tags)
        if (tags.some(t => t.startsWith('okta:'))) {
          throw OOM_ERROR()
        }
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.equal(attempts.some(tags => tags.includes('okta:OK-01:OLD')), false)
  assert.ok(attempts.at(-1)!.includes('slack:SL-01'))
})

test('7. 두 SaaS 수집 중 okta 지난 게시 기록 포함 게시가 OOM 으로 실패하면 okta 만 빼고 slack 은 게시된다 (B-2)', async () => {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)

  seedOlderRun(COLLECTED_DIR, 'run-old-okta-b2', 'okta', 'OK-01')
  fs.writeFileSync(path.join(DATA_DIR, 'publish-failures.json'), JSON.stringify({
    version: 1,
    failures: [],
    published: [{ run_id: 'run-old-okta-b2', provider: 'okta' }],
  }))

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
  }

  let runSeq = 0
  const publishedProviders: string[][] = []
  const logs: string[] = []

  const result = await collectAndPublish(fakeLocal, env, msg => logs.push(msg), {
    hooks: {
      runCollector: async (args) => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        runSeq++
        const runId = `run-b2-${runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) {
          fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        }
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T02:00:00Z',
          finished_at: '2026-12-07T02:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const runJson = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const providers = [...new Set(runJson.calls.map((c: any) => c.provider as string))].sort()
        if (providers.includes('okta')) {
          throw OOM_ERROR()
        }
        publishedProviders.push(providers)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })

  assert.ok(result.snapshotId.startsWith('snap-'))
  assert.deepEqual(publishedProviders.at(-1), ['slack'])
  assert.equal(result.failedProviders?.some(f => f.provider === 'slack'), false)
  assert.ok(result.failedProviders?.some(f => f.provider === 'okta'))
})

test('8. importCollection: exclude 로 지정한 provider 호출을 빼고 게시하며 모르는 provider 는 오류로 끝낸다', async () => {
  const { importCollection } = await import('../src/pipeline.ts')
  const rawDir = fs.mkdtempSync(path.join(tmpRoot, 'import-excl-'))
  fs.mkdirSync(path.join(rawDir, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(rawDir, 'raw', 'run-imp-old', 'okta'), { recursive: true })
  fs.mkdirSync(path.join(rawDir, 'raw', 'run-imp-cur', 'slack'), { recursive: true })
  fs.mkdirSync(path.join(rawDir, 'raw', 'run-imp-cur', 'github'), { recursive: true })

  fs.writeFileSync(path.join(rawDir, 'runs', 'run-imp-old.json'), JSON.stringify({
    run_id: 'run-imp-old',
    started_at: '2026-12-06T00:00:00Z',
    finished_at: '2026-12-06T00:01:00Z',
    calls: [{ provider: 'okta', call_id: 'OK-01', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(rawDir, 'raw', 'run-imp-old', 'okta', 'OK-01-0001.json'), '{"provider":"okta"}')

  fs.writeFileSync(path.join(rawDir, 'runs', 'run-imp-cur.json'), JSON.stringify({
    run_id: 'run-imp-cur',
    started_at: '2026-12-07T00:00:00Z',
    finished_at: '2026-12-07T00:01:00Z',
    calls: [
      { provider: 'slack', call_id: 'SL-01', completeness: 'full', page_count: 1 },
      { provider: 'github', call_id: 'GH-01', completeness: 'full', page_count: 1 },
    ],
  }))
  fs.writeFileSync(path.join(rawDir, 'raw', 'run-imp-cur', 'slack', 'SL-01-0001.json'), '{"provider":"slack"}')
  fs.writeFileSync(path.join(rawDir, 'raw', 'run-imp-cur', 'github', 'GH-01-0001.json'), '{"provider":"github"}')

  const fakeLocal = { exec: async () => ({ rows: [] }) } as any
  let seenProviders: string[] = []

  const res = await importCollection(fakeLocal, rawDir, undefined, () => {}, {
    exclude: 'okta,github',
    normalizeAndPublish: async (_local, targetRoot, targetRunId) => {
      const runJson = JSON.parse(fs.readFileSync(path.join(targetRoot, 'runs', `${targetRunId}.json`), 'utf8'))
      seenProviders = [...new Set(runJson.calls.map((c: any) => c.provider as string))].sort()
      return { snapshotId: 'snap-import', reused: false, findings: 1, accessGaps: 0, blast: 0 }
    },
  })

  assert.equal(res.snapshotId, 'snap-import')
  assert.deepEqual(seenProviders, ['slack'])

  await assert.rejects(
    importCollection(fakeLocal, rawDir, undefined, () => {}, {
      exclude: 'nonexistent',
      normalizeAndPublish: async () => ({ snapshotId: 'snap-x', reused: false, findings: 0, accessGaps: 0, blast: 0 }),
    }),
    /모르는 provider: nonexistent/,
  )
})

/** 두 SaaS(okta, slack)를 수집하는 시험 실행. 수집기는 가짜이고, 게시 성공 여부는 fails 가 정한다 */
async function runTwoProviders(tag: string, onFailEnv: Record<string, string>, fails: (calls: string[], logCalls: Set<string>, slackSources: string[]) => boolean, seed?: (collectedDir: string, dataDir: string) => void) {
  const { collectAndPublish } = await import('../src/pipeline.ts')
  const { DATA_DIR, COLLECTED_DIR } = await import('../src/paths.ts')
  resetCollectedState(DATA_DIR, COLLECTED_DIR)
  seed?.(COLLECTED_DIR, DATA_DIR)
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_BOT_TOKEN: 'fake-slack-token',
    ...onFailEnv,
  }
  let runSeq = 0
  const seen = new Set<string>()
  const logCalls = new Set<string>()
  const published: string[][] = []
  const logs: string[] = []
  const outcome = await collectAndPublish({ exec: async () => ({ rows: [] }) } as any, env, msg => logs.push(msg), {
    hooks: {
      runCollector: async args => {
        const p = args[args.indexOf('--only') + 1]!
        const calls = args[args.indexOf('--calls') + 1]!.split(',')
        // 같은 SaaS 의 두 번째 수집이 2단계(감사 로그)다
        if (seen.has(p)) for (const c of calls) logCalls.add(`${p}:${c}`)
        seen.add(p)
        const runId = `run-${tag}-${++runSeq}`
        fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
        for (const c of calls) fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T03:00:00Z',
          finished_at: '2026-12-07T03:00:10Z',
          calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', page_count: 1 })),
        }))
      },
      normalizeAndPublish: async (_local, rawDir, runId) => {
        const calls: string[] = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8')).calls.map((c: any) => `${c.provider}:${c.call_id}`)
        // 이번 실행에서 받은 Slack 원본이 들어 있는지(지난 수집분은 source: 'old')
        const slackDir = path.join(rawDir, 'raw', runId, 'slack')
        const slackSources: string[] = fs.existsSync(slackDir) ? fs.readdirSync(slackDir).map(f => JSON.parse(fs.readFileSync(path.join(slackDir, f), 'utf8')).source ?? 'new') : []
        if (fails(calls, logCalls, slackSources)) throw OOM_ERROR()
        published.push(calls)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  }).then(result => ({ result, error: null }), (error: Error) => ({ result: null, error }))
  return { ...outcome, published, logs, logCalls }
}

test('9. stop 을 slack 에만 주면 먼저 게시된 okta 스냅샷은 남고, 오류가 그 사실을 알린다', async () => {
  const r = await runTwoProviders('t9', { AEGI_PUBLISH_ON_FAIL_SLACK: 'stop' }, calls => calls.some(c => c.startsWith('slack:')))
  assert.equal(r.published.length, 1)
  assert.ok(r.published[0]!.every(c => c.startsWith('okta:')))
  assert.match(r.error!.message, /^slack 게시 실패로 중단합니다/)
  assert.match(r.error!.message, /이번 실행에서 먼저 게시한 결과\(1단계 okta\)는 그대로 남습니다/)
  assert.ok(r.logs.some(l => l.includes('이번 실행에서 먼저 게시한 결과(1단계 okta)는 그대로 남습니다')))
})

test('9-2. 지난 Slack 수집분이 함께 게시됐으면 이번에 게시한 것과 나눠 적는다', async () => {
  const r = await runTwoProviders('t92', { AEGI_PUBLISH_ON_FAIL_SLACK: 'stop' }, (_calls, _logCalls, slackSources) => slackSources.includes('new'), (collectedDir, dataDir) => {
    seedOlderRun(collectedDir, 'run-old-slack-92', 'slack', 'SL-01')
    fs.writeFileSync(path.join(dataDir, 'publish-failures.json'), JSON.stringify({ version: 1, failures: [], published: [{ run_id: 'run-old-slack-92', provider: 'slack' }] }))
  })
  assert.ok(r.published.at(-1)!.includes('slack:SL-01'), '지난 Slack 이 함께 게시되어야 시험이 된다')
  assert.match(r.error!.message, /이번 실행에서 먼저 게시한 결과\(1단계 okta, 지난 수집분 slack\)는 그대로 남습니다/)
})

test('9-1. 먼저 게시한 것이 없으면 stop 오류에 그 문구가 없다', async () => {
  const r = await runTwoProviders('t91', { AEGI_PUBLISH_ON_FAIL: 'stop' }, () => true)
  assert.equal(r.published.length, 0)
  assert.doesNotMatch(r.error!.message, /먼저 게시한 결과/)
})

test('10. exclude 여도 감사 로그(2단계)만 실패하면 1단계에서 게시한 설정은 남고 로그만 빠진다', async () => {
  const r = await runTwoProviders('t10', { AEGI_PUBLISH_ON_FAIL_OKTA: 'exclude' }, (calls, logCalls) => calls.some(c => c.startsWith('okta:') && logCalls.has(c)))
  assert.equal(r.error, null)
  assert.ok([...r.logCalls].some(c => c.startsWith('okta:')), '2단계 okta 수집이 있어야 시험이 된다')
  const last = r.published.at(-1)!
  assert.ok(last.some(c => c.startsWith('okta:')), 'okta 설정은 남는다')
  assert.ok(!last.some(c => c.startsWith('okta:') && r.logCalls.has(c)), 'okta 감사 로그는 빠진다')
  assert.deepEqual(r.result!.failedProviders?.map(f => [f.provider, f.stage]), [['okta', 'log']])
})
