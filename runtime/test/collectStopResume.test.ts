import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-collect-stop-resume-'))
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

import { HttpLayer, type HttpRequest, type HttpResponse } from '../engine/scripts/collect/lib/http.ts'
import { Runner, type CallDef } from '../engine/scripts/collect/lib/runner.ts'
import { CollectStore } from '../engine/scripts/collect/lib/store.ts'
import { buildCoverage } from '../engine/scripts/collect/shared/coverage.ts'
import { loadRawRun, RawSet } from '../engine/scripts/collect/shared/raw.ts'

test('1. 멈춤 요청: 쪽 3개짜리 호출 중 2쪽째에서 요청 → partial+stopped, 뒤 호출 skipped+stopped, ended=stopped, finished_at 있음, 2쪽 파일 있음', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't1-'))
  const store = new CollectStore(outDir, 'run-t1')
  let stopRequested = false
  let pageHits = 0

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    pageHits++
    const u = new URL(req.url)
    const p = Number(u.searchParams.get('page') ?? '1')
    if (p === 2) stopRequested = true
    const headers: Record<string, string> = {}
    if (p < 3) headers['link'] = `<https://example.test/items?page=${p + 1}>; rel="next"`
    return { status: 200, headers, body: { items: [{ id: `item-${p}` }] } }
  }

  const runner = new Runner({
    store,
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    shouldStop: () => stopRequested,
  })

  const calls: CallDef[] = [
    {
      id: 'T-01',
      provider: 'okta',
      title: 'Three pages',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({
          url: 'https://example.test/items?page=1',
          auth: null,
          paginate: { kind: 'link' },
          items: b => b?.items ?? [],
        })
      },
    },
    {
      id: 'T-02',
      provider: 'okta',
      title: 'Second call',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.get({ url: 'https://example.test/second', auth: null })
      },
    },
  ]

  const run = await runner.runAll(calls, {})
  assert.equal(pageHits, 2)
  assert.equal((run as any).ended, 'stopped')
  assert.ok(run.finished_at)
  assert.equal(run.calls[0]?.completeness, 'partial')
  assert.ok(run.calls[0]?.reasons.includes('stopped'))
  assert.equal(run.calls[0]?.pages, 2)
  assert.equal(run.calls[1]?.completeness, 'skipped')
  assert.ok(run.calls[1]?.reasons.includes('stopped'))
  const rawDir = path.join(outDir, 'raw', 'run-t1', 'okta')
  assert.deepEqual(fs.readdirSync(rawDir).sort(), ['T-01-0001.json', 'T-01-0002.json'])
})

test('2. fanout 부모 처리 도중 멈춤 요청 → 받은 부모까지만', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't2-'))
  const store = new CollectStore(outDir, 'run-t2')
  let stopRequested = false
  const childHits: string[] = []

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const u = new URL(req.url)
    if (u.pathname === '/parents') {
      return { status: 200, headers: {}, body: { parents: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] } }
    }
    const id = u.pathname.split('/')[2]!
    childHits.push(id)
    if (id === 'p1') stopRequested = true
    return { status: 200, headers: {}, body: { members: [{ id: `${id}-m1` }] } }
  }

  const runner = new Runner({
    store,
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    shouldStop: () => stopRequested,
  })

  const calls: CallDef[] = [
    {
      id: 'T-FAN',
      provider: 'okta',
      title: 'Fanout call',
      credential: 'CRED-OK-01',
      run: async api => {
        const parents = await api.list({
          url: 'https://example.test/parents',
          auth: null,
          paginate: { kind: 'none' },
          items: b => b?.parents ?? [],
        })
        for (const p of parents) {
          await api.get({ url: `https://example.test/parents/${p.id}/members`, auth: null, params: { parent: p.id } })
        }
      },
    },
  ]

  const run = await runner.runAll(calls, {})
  assert.deepEqual(childHits, ['p1'])
  assert.equal((run as any).ended, 'stopped')
  assert.equal(run.calls[0]?.completeness, 'partial')
  assert.ok(run.calls[0]?.reasons.includes('stopped'))
  assert.equal(run.calls[0]?.pages, 2)
})

test('3. 끝 기록 없는 실행 → mergeLatestRuns 가 끝난 두 호출을 쓰고 interrupted_run 이 남음, 미기록 3번째 호출 원본은 안 씀', async () => {
  const { mergeLatestRuns } = await import('../src/pipeline.ts')
  const dir = fs.mkdtempSync(path.join(tmpRoot, 't3-'))
  const collected = path.join(dir, 'collected')
  fs.mkdirSync(path.join(collected, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(collected, 'raw', 'crash-run', 'okta'), { recursive: true })
  fs.mkdirSync(path.join(collected, 'raw', 'cur-run', 'github'), { recursive: true })

  // 끝 기록(finished_at)이 없고, OK-01(full), OK-02(partial)만 기록됨. OK-03은 받던 중 죽어 기록 없음
  fs.writeFileSync(path.join(collected, 'runs', 'crash-run.json'), JSON.stringify({
    run_id: 'crash-run',
    started_at: '2026-12-06T10:00:00Z',
    calls: [
      { provider: 'okta', call_id: 'OK-01', completeness: 'full', run_id: 'crash-run', pages: 1, record_count: 1, reasons: [], notes: [] },
      { provider: 'okta', call_id: 'OK-02', completeness: 'partial', run_id: 'crash-run', pages: 1, record_count: 1, reasons: ['some_reason'], notes: [] },
    ],
  }))
  fs.writeFileSync(path.join(collected, 'raw', 'crash-run', 'okta', 'OK-01-0001.json'), '{"provider":"okta","call_id":"OK-01"}')
  fs.writeFileSync(path.join(collected, 'raw', 'crash-run', 'okta', 'OK-02-0001.json'), '{"provider":"okta","call_id":"OK-02"}')
  fs.writeFileSync(path.join(collected, 'raw', 'crash-run', 'okta', 'OK-03-0001.json'), '{"provider":"okta","call_id":"OK-03"}')

  const curRun: any = {
    run_id: 'cur-run',
    started_at: '2026-12-07T10:00:00Z',
    finished_at: '2026-12-07T10:01:00Z',
    calls: [{ provider: 'github', call_id: 'GH-01', completeness: 'full', run_id: 'cur-run', pages: 1, record_count: 1, reasons: [], notes: [] }],
  }
  fs.writeFileSync(path.join(collected, 'runs', 'cur-run.json'), JSON.stringify(curRun))
  fs.writeFileSync(path.join(collected, 'raw', 'cur-run', 'github', 'GH-01-0001.json'), '{"provider":"github","call_id":"GH-01"}')

  const merged = mergeLatestRuns(collected, curRun, path.join(dir, 'merged'))
  assert.ok(merged)
  const mergedRun = JSON.parse(fs.readFileSync(path.join(merged.root, 'runs', `${merged.runId}.json`), 'utf8'))
  const ok01 = mergedRun.calls.find((c: any) => c.call_id === 'OK-01')
  const ok02 = mergedRun.calls.find((c: any) => c.call_id === 'OK-02')
  assert.equal(ok01.completeness, 'full')
  assert.ok(ok01.reasons.includes('interrupted_run'))
  assert.equal(ok02.completeness, 'partial')
  assert.ok(ok02.reasons.includes('interrupted_run'))
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', merged.runId, 'okta')).sort(), ['OK-01-0001.json', 'OK-02-0001.json'])

  const cov = buildCoverage(new RawSet([loadRawRun(merged.root, merged.runId)]), '2026-12-07T10:02:00Z') as any
  assert.ok(Array.isArray(cov.interrupted_runs) && cov.interrupted_runs.includes('crash-run'))
})

test('4. 재생: 멈춘 실행 뒤 새 실행 → 앞 2쪽 네트워크 호출 0번, 3쪽째부터 실제 호출, 하드링크 존재, --no-resume 면 처음부터 호출', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't4-'))
  let stopRequested = false
  const hitPages: number[] = []

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const p = Number(new URL(req.url).searchParams.get('page') ?? '1')
    hitPages.push(p)
    if (p === 2 && !stopRequested && hitPages.length === 2) stopRequested = true
    const headers: Record<string, string> = {}
    if (p < 3) headers['link'] = `<https://example.test/items?page=${p + 1}>; rel="next"`
    return { status: 200, headers, body: { items: [{ id: `item-${p}` }] } }
  }

  const makeCalls = (): CallDef[] => [
    {
      id: 'T-01',
      provider: 'okta',
      title: 'Three pages',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({
          url: 'https://example.test/items?page=1',
          auth: null,
          paginate: { kind: 'link' },
          items: b => b?.items ?? [],
        })
      },
    },
  ]

  // 1차 실행: 2쪽에서 멈춤
  const r1 = new Runner({
    store: new CollectStore(outDir, 'run-1'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    shouldStop: () => stopRequested,
  })
  const run1 = await r1.runAll(makeCalls(), {})
  assert.equal((run1 as any).ended, 'stopped')
  assert.deepEqual(hitPages, [1, 2])

  // 2차 실행 (이어 받기): 앞 2쪽은 네트워크 0번, 3쪽째만 호출
  hitPages.length = 0
  stopRequested = false
  const logs: string[] = []
  const r2 = new Runner({
    store: new CollectStore(outDir, 'run-2'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    resumeFromRunId: 'run-1',
    log: l => logs.push(l),
  } as any)
  const run2 = await r2.runAll(makeCalls(), {})
  assert.equal((run2 as any).ended, 'complete')
  assert.deepEqual(hitPages, [3])
  assert.equal(run2.calls[0]?.pages, 3)
  assert.ok(run2.calls[0]?.notes.includes('replayed:2'))
  assert.ok(logs.some(l => l.includes('okta: 이전 실행 run-1 를 이어 받습니다 (재생 2쪽)')))
  const rawDir2 = path.join(outDir, 'raw', 'run-2', 'okta')
  assert.deepEqual(fs.readdirSync(rawDir2).sort(), ['T-01-0001.json', 'T-01-0002.json', 'T-01-0003.json'])
  const st1 = fs.statSync(path.join(outDir, 'raw', 'run-1', 'okta', 'T-01-0001.json'))
  const st2 = fs.statSync(path.join(rawDir2, 'T-01-0001.json'))
  assert.equal(st1.ino, st2.ino)

  // 3차 실행 (resumeFromRunId 없음 = --no-resume): 처음부터 1, 2, 3 모두 호출
  hitPages.length = 0
  const r3 = new Runner({
    store: new CollectStore(outDir, 'run-3'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
  })
  await r3.runAll(makeCalls(), {})
  assert.deepEqual(hitPages, [1, 2, 3])
})

test('5. 재생 열쇠가 다르면(쿼리·POST 본문 다름) 재생하지 않음', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't5-'))
  let hits = 0
  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    hits++
    return { status: 200, headers: {}, body: { ok: true, hits } }
  }

  const r1 = new Runner({
    store: new CollectStore(outDir, 'run-1'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
  })
  await r1.runAll([
    {
      id: 'T-Q',
      provider: 'github',
      title: 'Query',
      credential: 'CRED-GH-01',
      run: async api => { await api.get({ url: 'https://example.test/items?a=1', auth: null }) },
    },
    {
      id: 'T-P',
      provider: 'github',
      title: 'Post',
      credential: 'CRED-GH-01',
      run: async api => {
        await api.get({
          url: 'https://example.test/graphql',
          method: 'POST',
          body: JSON.stringify({ query: '{ viewer { login } }' }),
          readOnlyPost: 'graphql',
          auth: null,
        })
      },
    },
  ], {})
  assert.equal(hits, 2)

  // 쿼리와 POST 본문을 바꿔서 재생 시도 -> 둘 다 재생되지 않고 실제 호출됨
  hits = 0
  const r2 = new Runner({
    store: new CollectStore(outDir, 'run-2'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    resumeFromRunId: 'run-1',
  } as any)
  await r2.runAll([
    {
      id: 'T-Q',
      provider: 'github',
      title: 'Query',
      credential: 'CRED-GH-01',
      run: async api => { await api.get({ url: 'https://example.test/items?a=2', auth: null }) },
    },
    {
      id: 'T-P',
      provider: 'github',
      title: 'Post',
      credential: 'CRED-GH-01',
      run: async api => {
        await api.get({
          url: 'https://example.test/graphql',
          method: 'POST',
          body: JSON.stringify({ query: '{ organization(login: "x") { name } }' }),
          readOnlyPost: 'graphql',
          auth: null,
        })
      },
    },
  ], {})
  assert.equal(hits, 2)
})

test('6. 공급자 상태 의존: 호출 A 가 채운 목록을 호출 B 가 쓰는 구조에서 B 도중 멈춘 뒤 이어 받기 → B 정상 종료', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't6-'))
  let stopRequested = false
  const netCalls: string[] = []

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const u = new URL(req.url)
    netCalls.push(u.pathname)
    if (u.pathname === '/users') return { status: 200, headers: {}, body: { users: [{ id: 'u1' }, { id: 'u2' }] } }
    if (u.pathname === '/users/u1/roles') {
      if (!stopRequested) stopRequested = true
      return { status: 200, headers: {}, body: { roles: ['admin'] } }
    }
    return { status: 200, headers: {}, body: { roles: ['member'] } }
  }

  const makeCalls = (): CallDef[] => {
    const state = { users: [] as Array<{ id: string }> }
    return [
      {
        id: 'T-A',
        provider: 'okta',
        title: 'Users',
        credential: 'CRED-OK-01',
        run: async api => {
          state.users = await api.list({ url: 'https://example.test/users', auth: null, paginate: { kind: 'none' }, items: b => b?.users ?? [] })
        },
      },
      {
        id: 'T-B',
        provider: 'okta',
        title: 'User roles',
        credential: 'CRED-OK-01',
        run: async api => {
          for (const u of state.users) {
            await api.get({ url: `https://example.test/users/${u.id}/roles`, auth: null, params: { user_id: u.id } })
          }
        },
      },
    ]
  }

  const r1 = new Runner({
    store: new CollectStore(outDir, 'run-1'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    shouldStop: () => stopRequested,
  })
  const run1 = await r1.runAll(makeCalls(), {})
  assert.equal((run1 as any).ended, 'stopped')
  assert.deepEqual(netCalls, ['/users', '/users/u1/roles'])

  netCalls.length = 0
  stopRequested = false
  const r2 = new Runner({
    store: new CollectStore(outDir, 'run-2'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    resumeFromRunId: 'run-1',
  } as any)
  const run2 = await r2.runAll(makeCalls(), {})
  assert.equal((run2 as any).ended, 'complete')
  assert.equal(run2.calls[0]?.completeness, 'full')
  assert.equal(run2.calls[1]?.completeness, 'full')
  assert.deepEqual(netCalls, ['/users/u2/roles'])
})

test('7. 감사 로그 하루 창 커서: 멈춘 뒤 cursors.json 에 마지막 끝난 창 저장, 이어 받기 후 같은 사건 중복 없음', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't7-'))
  let stopRequested = false
  const netPages: string[] = []

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const u = new URL(req.url)
    const day = u.searchParams.get('day')!
    const page = Number(u.searchParams.get('page') ?? '1')
    netPages.push(`${day}:p${page}`)
    if (day === 'd2' && page === 1 && !stopRequested) stopRequested = true
    const headers: Record<string, string> = {}
    if (day === 'd2' && page === 1) headers['link'] = '<https://example.test/logs?day=d2&page=2>; rel="next"'
    return { status: 200, headers, body: { events: [{ id: `ev-${day}-p${page}` }] } }
  }

  const makeCalls = (): CallDef[] => [
    {
      id: 'T-LOG',
      provider: 'slack',
      title: 'Audit logs',
      credential: 'CRED-SL-01',
      run: async api => {
        const cur = api.cursor('slack:T-LOG')?.last_event_at
        const days = cur === '2026-12-01T23:59:59Z' ? ['d2', 'd3'] : ['d1', 'd2', 'd3']
        for (const d of days) {
          await api.stream(
            { url: `https://example.test/logs?day=${d}&page=1`, auth: null, paginate: { kind: 'link' }, items: b => b?.events ?? [] },
            () => {},
          )
          if (d === 'd1') api.checkpoint('slack:T-LOG', { cursor: null, last_event_at: '2026-12-01T23:59:59Z' })
          if (d === 'd2') api.checkpoint('slack:T-LOG', { cursor: null, last_event_at: '2026-12-02T23:59:59Z' })
          if (d === 'd3') api.checkpoint('slack:T-LOG', { cursor: null, last_event_at: '2026-12-03T23:59:59Z' })
        }
      },
    },
  ]

  const r1 = new Runner({
    store: new CollectStore(outDir, 'run-1'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-04T00:00:00Z' },
    checkpointCursors: true,
    shouldStop: () => stopRequested,
  })
  const run1 = await r1.runAll(makeCalls(), {})
  assert.equal((run1 as any).ended, 'stopped')
  const cursors1 = JSON.parse(fs.readFileSync(path.join(outDir, 'cursors.json'), 'utf8'))
  assert.equal(cursors1['slack:T-LOG']?.last_event_at, '2026-12-01T23:59:59Z')
  assert.deepEqual(netPages, ['d1:p1', 'd2:p1'])

  netPages.length = 0
  stopRequested = false
  const r2 = new Runner({
    store: new CollectStore(outDir, 'run-2'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-04T00:00:00Z' },
    checkpointCursors: true,
    resumeFromRunId: 'run-1',
  } as any)
  const run2 = await r2.runAll(makeCalls(), {})
  assert.equal((run2 as any).ended, 'complete')
  // d2:p1 은 재생(네트워크 0), d2:p2 와 d3:p1 만 네트워크 호출
  assert.deepEqual(netPages, ['d2:p2', 'd3:p1'])
  const files = fs.readdirSync(path.join(outDir, 'raw', 'run-2', 'slack')).sort()
  assert.deepEqual(files, ['T-LOG-0001.json', 'T-LOG-0002.json', 'T-LOG-0003.json'])
  const payloads = files.map(f => JSON.parse(fs.readFileSync(path.join(outDir, 'raw', 'run-2', 'slack', f), 'utf8')).payload.events[0].id)
  assert.deepEqual(payloads, ['ev-d2-p1', 'ev-d2-p2', 'ev-d3-p1'])
})

test('8. 시간 상한: deadline 이 지나면 time_limit:<분> 사유, ended=time_limit', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't8-'))
  let fakeNowMs = Date.parse('2026-12-07T00:00:00Z')
  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const p = Number(new URL(req.url).searchParams.get('page') ?? '1')
    // 1쪽 처리 후 61분 경과
    if (p === 1) fakeNowMs += 61 * 60_000
    const headers: Record<string, string> = {}
    if (p < 3) headers['link'] = `<https://example.test/items?page=${p + 1}>; rel="next"`
    return { status: 200, headers, body: { items: [{ id: p }] } }
  }

  const runner = new Runner({
    store: new CollectStore(outDir, 'run-t8'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    now: () => new Date(fakeNowMs),
    deadline: '2026-12-07T01:00:00Z',
    timeLimitMinutes: 60,
  })

  const run = await runner.runAll([
    {
      id: 'T-01',
      provider: 'okta',
      title: 'Paged',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({ url: 'https://example.test/items?page=1', auth: null, paginate: { kind: 'link' }, items: b => b?.items ?? [] })
      },
    },
    {
      id: 'T-02',
      provider: 'okta',
      title: 'Next',
      credential: 'CRED-OK-01',
      run: async api => { await api.get({ url: 'https://example.test/next', auth: null }) },
    },
  ], {})

  assert.equal((run as any).ended, 'time_limit')
  assert.equal(run.calls[0]?.completeness, 'partial')
  assert.ok(run.calls[0]?.reasons.includes('time_limit:60'))
  assert.equal(run.calls[1]?.completeness, 'skipped')
  assert.ok(run.calls[1]?.reasons.includes('time_limit:60'))
})

test('9. 상한: 기본값이면 부모 300개 모두 부르고, AEGI_COLLECT_FANOUT_LIMIT=10 이면 10개+limit:fanout=10, AEGI_COLLECT_MAX_PAGES=2 면 2쪽+limit:max_pages=2', async () => {
  const { applyFanoutLimit, envPositiveInt } = await import('../engine/scripts/collect/lib/runner.ts') as any
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't9-'))

  // 기본값 (env 미설정): 300개 부모 모두 처리, 5쪽 모두 처리
  delete process.env.AEGI_COLLECT_FANOUT_LIMIT
  delete process.env.AEGI_COLLECT_MAX_PAGES
  const parents300 = Array.from({ length: 300 }, (_, i) => ({ id: `p${i + 1}` }))
  let fanoutCount = 0
  const runnerDefault = new Runner({
    store: new CollectStore(outDir, 'run-t9-def'),
    http: new HttpLayer({
      transport: async req => {
        const u = new URL(req.url)
        if (u.pathname === '/pages') {
          const p = Number(u.searchParams.get('page') ?? '1')
          return { status: 200, headers: p < 5 ? { link: `<https://example.test/pages?page=${p + 1}>; rel="next"` } : {}, body: { items: [p] } }
        }
        return { status: 200, headers: {}, body: { ok: true } }
      },
      retryDelayMs: 0,
    }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
  })
  const runDef = await runnerDefault.runAll([
    {
      id: 'T-F',
      provider: 'okta',
      title: 'Fanout 300',
      credential: 'CRED-OK-01',
      run: async api => {
        const list = applyFanoutLimit(api, parents300, envPositiveInt('AEGI_COLLECT_FANOUT_LIMIT'))
        fanoutCount = list.length
      },
    },
    {
      id: 'T-P',
      provider: 'okta',
      title: 'Pages 5',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({ url: 'https://example.test/pages?page=1', auth: null, paginate: { kind: 'link' }, items: b => b?.items ?? [] })
      },
    },
  ], {})
  assert.equal(fanoutCount, 300)
  assert.equal(runDef.calls[0]?.completeness, 'full')
  assert.equal(runDef.calls[1]?.pages, 5)
  assert.equal(runDef.calls[1]?.completeness, 'full')

  // env 상한 설정
  process.env.AEGI_COLLECT_FANOUT_LIMIT = '10'
  process.env.AEGI_COLLECT_MAX_PAGES = '2'
  try {
    const runnerLim = new Runner({
      store: new CollectStore(outDir, 'run-t9-lim'),
      http: new HttpLayer({
        transport: async req => {
          const p = Number(new URL(req.url).searchParams.get('page') ?? '1')
          return { status: 200, headers: p < 5 ? { link: `<https://example.test/pages?page=${p + 1}>; rel="next"` } : {}, body: { items: [p] } }
        },
        retryDelayMs: 0,
      }),
      period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    })
    const runLim = await runnerLim.runAll([
      {
        id: 'T-F',
        provider: 'okta',
        title: 'Fanout 10',
        credential: 'CRED-OK-01',
        run: async api => {
          const list = applyFanoutLimit(api, parents300, envPositiveInt('AEGI_COLLECT_FANOUT_LIMIT'))
          fanoutCount = list.length
        },
      },
      {
        id: 'T-P',
        provider: 'okta',
        title: 'Pages 2',
        credential: 'CRED-OK-01',
        run: async api => {
          await api.list({ url: 'https://example.test/pages?page=1', auth: null, paginate: { kind: 'link' }, items: b => b?.items ?? [] })
        },
      },
    ], {})
    assert.equal(fanoutCount, 10)
    assert.equal(runLim.calls[0]?.completeness, 'partial')
    assert.ok(runLim.calls[0]?.reasons.includes('limit:fanout=10'))
    assert.equal(runLim.calls[1]?.pages, 2)
    assert.equal(runLim.calls[1]?.completeness, 'partial')
    assert.ok(runLim.calls[1]?.reasons.includes('limit:max_pages=2'))
  } finally {
    delete process.env.AEGI_COLLECT_FANOUT_LIMIT
    delete process.env.AEGI_COLLECT_MAX_PAGES
  }
})

test('10. 쪽 넘김 되풀이 → 멈추고 partial(page_token_repeated)', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't10-'))
  const runner = new Runner({
    store: new CollectStore(outDir, 'run-t10'),
    http: new HttpLayer({
      transport: async () => ({
        status: 200,
        headers: { link: '<https://example.test/items?cursor=same>; rel="next"' },
        body: { items: [{ id: 1 }] },
      }),
      retryDelayMs: 0,
    }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
  })
  const run = await runner.runAll([
    {
      id: 'T-LOOP',
      provider: 'okta',
      title: 'Looping cursor',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({ url: 'https://example.test/items?cursor=same', auth: null, paginate: { kind: 'link' }, items: b => b?.items ?? [] })
      },
    },
  ], {})
  assert.equal(run.calls[0]?.completeness, 'partial')
  assert.ok(run.calls[0]?.reasons.includes('page_token_repeated'))
  assert.equal(run.calls[0]?.pages, 1)
})

test('11. 연결 끊김: terminated(cause 없음), UND_ERR_SOCKET, 본문 읽다 끊김(other side closed) → 6회 재시도, 실패+받은 쪽 있음 → partial+network_interrupted, 받은 쪽 없음 → failed', async () => {
  // 11a) 세 종류의 네트워크 오류가 1번씩 나고 4번째에 성공 → 재시도로 성공
  let attempt = 0
  const httpOk = new HttpLayer({
    retryDelayMs: 0,
    transport: async () => {
      attempt++
      if (attempt === 1) throw new TypeError('terminated')
      if (attempt === 2) {
        const err = new TypeError('fetch failed') as any
        err.cause = { code: 'UND_ERR_SOCKET' }
        throw err
      }
      if (attempt === 3) throw new Error('other side closed')
      return { status: 200, headers: {}, body: { ok: true } }
    },
  })
  const resOk = await httpOk.send('https://example.test/ok', null)
  assert.equal(resOk.status, 200)
  assert.equal(attempt, 4)

  // 11b) 6회 재시도(총 7회 시도) 모두 실패: 2쪽째에서 끊기면 partial+network_interrupted, 1쪽째에서 끊기면 failed
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't11-'))
  let fail2Hits = 0
  let fail1Hits = 0
  const runner = new Runner({
    store: new CollectStore(outDir, 'run-t11'),
    http: new HttpLayer({
      retryDelayMs: 0,
      transport: async req => {
        const u = new URL(req.url)
        if (u.pathname === '/two-pages') {
          const p = Number(u.searchParams.get('page') ?? '1')
          if (p === 1) {
            return { status: 200, headers: { link: '<https://example.test/two-pages?page=2>; rel="next"' }, body: { items: [1] } }
          }
          fail2Hits++
          throw new TypeError('terminated')
        }
        fail1Hits++
        throw new Error('other side closed')
      },
    }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
  })
  const run = await runner.runAll([
    {
      id: 'T-NET-PARTIAL',
      provider: 'gws',
      title: 'Partial on 2nd page',
      credential: 'CRED-GW-01',
      run: async api => {
        await api.list({ url: 'https://example.test/two-pages?page=1', auth: null, paginate: { kind: 'link' }, items: b => b?.items ?? [] })
      },
    },
    {
      id: 'T-NET-FAIL',
      provider: 'gws',
      title: 'Fail on 1st page',
      credential: 'CRED-GW-01',
      run: async api => {
        await api.get({ url: 'https://example.test/one-page', auth: null })
      },
    },
  ], {})

  assert.equal(fail2Hits, 7)
  assert.equal(fail1Hits, 7)
  assert.equal(run.calls[0]?.completeness, 'partial')
  assert.ok(run.calls[0]?.reasons.includes('network_interrupted'))
  assert.equal(run.calls[0]?.pages, 1)
  assert.equal(run.calls[1]?.completeness, 'failed')
})

test('12. 파이프라인: 성공 시 게시 2번(1단계, 2단계), 1단계 합친 게시 실패 시 SaaS별 분리 게시, 부드러운 중지 시 받은 데까지 1번 게시, 종료 코드 9 강제 종료 시 끝난 호출 게시', async () => {
  const { collectAndPublish, CollectStopController } = await import('../src/pipeline.ts') as any
  const { COLLECTED_DIR } = await import('../src/paths.ts')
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

  const makeFakeCollector = (seqRef: { n: number }, opts: { crashOn?: string; exitWith?: number } = {}) =>
    async (args: string[]) => {
      const p = args[args.indexOf('--only') + 1]!
      const calls = args[args.indexOf('--calls') + 1]!.split(',')
      seqRef.n++
      const runId = `run-pipe-${seqRef.n}`
      fs.mkdirSync(path.join(COLLECTED_DIR, 'raw', runId, p), { recursive: true })
      if (opts.crashOn === p) {
        // 1개 호출만 끝내고 강제 종료(finished_at 없음)
        const doneCall = calls[0]!
        fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${doneCall}-0001.json`), JSON.stringify({ provider: p, call_id: doneCall }))
        fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
          run_id: runId,
          started_at: '2026-12-07T01:00:00Z',
          calls: [{ provider: p, call_id: doneCall, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] }],
        }))
        throw new Error(`수집이 실패했다 (종료 코드 ${opts.exitWith ?? 9})`)
      }
      for (const c of calls) {
        fs.writeFileSync(path.join(COLLECTED_DIR, 'raw', runId, p, `${c}-0001.json`), JSON.stringify({ provider: p, call_id: c }))
      }
      fs.writeFileSync(path.join(COLLECTED_DIR, 'runs', `${runId}.json`), JSON.stringify({
        run_id: runId,
        started_at: '2026-12-07T01:00:00Z',
        finished_at: '2026-12-07T01:00:10Z',
        ended: 'complete',
        calls: calls.map(c => ({ provider: p, call_id: c, completeness: 'full', pages: 1, record_count: 1, reasons: [], notes: [] })),
      }))
    }

  // 12a) 성공: 게시 정확히 2번 (1단계 끝, 2단계 끝)
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  let publishCount = 0
  await collectAndPublish(fakeLocal, env, () => {}, {
    hooks: {
      runCollector: makeFakeCollector({ n: 0 }),
      normalizeAndPublish: async (_l: any, _r: any, runId: string) => {
        publishCount++
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })
  assert.equal(publishCount, 2)

  // 12b) 두 번째 SaaS 를 처리하기 전 첫 번째 SaaS 의 정상 결과를 게시한다.
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const pubSnapshots: string[][] = []
  const resIsolate = await collectAndPublish(fakeLocal, env, () => {}, {
    hooks: {
      runCollector: makeFakeCollector({ n: 10 }),
      normalizeAndPublish: async (_l: any, rawDir: string, runId: string) => {
        const r = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        const tags: string[] = r.calls.map((c: any) => `${c.provider}:${c.call_id}`)
        if (tags.some(t => t.startsWith('slack:'))) throw new Error('slack normalize error')
        pubSnapshots.push(tags)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })
  assert.deepEqual(resIsolate.failedProviders?.map((failure: { provider: string }) => failure.provider), ['slack'])
  assert.ok(pubSnapshots.at(-1)?.some(t => t.startsWith('okta:')))

  // 12c) 부드러운 중지: 1단계 첫 SaaS 수집 후 softStop → 남은 SaaS 안 돌고 받은 데까지 1번 게시
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const stopCtrl = new CollectStopController()
  const ranProviders: string[] = []
  let stopPubCount = 0
  const stopLogs: string[] = []
  const baseCol = makeFakeCollector({ n: 20 })
  await collectAndPublish(fakeLocal, env, m => stopLogs.push(m), {
    stopController: stopCtrl,
    hooks: {
      runCollector: async (args, log, extraEnv, signal, stopControl) => {
        const p = args[args.indexOf('--only') + 1]!
        ranProviders.push(p)
        await baseCol(args)
        stopCtrl.requestSoftStop()
        void log; void extraEnv; void signal; void stopControl
      },
      normalizeAndPublish: async (_l: any, _r: any, runId: string) => {
        stopPubCount++
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })
  assert.equal(ranProviders.length, 1)
  assert.equal(stopPubCount, 1)
  assert.ok(stopLogs.some(l => l.includes('중지: 받은 데까지 게시합니다')))

  // 12d) 종료 코드 9 강제 종료: 끝난 호출은 게시 대상에 포함되고 경고 로그 남음
  fs.rmSync(COLLECTED_DIR, { recursive: true, force: true })
  fs.mkdirSync(path.join(COLLECTED_DIR, 'runs'), { recursive: true })
  const crashLogs: string[] = []
  const crashPubCalls: string[] = []
  await collectAndPublish(fakeLocal, env, m => crashLogs.push(m), {
    only: 'okta',
    hooks: {
      runCollector: makeFakeCollector({ n: 30 }, { crashOn: 'okta', exitWith: 9 }),
      normalizeAndPublish: async (_l: any, rawDir: string, runId: string) => {
        const r = JSON.parse(fs.readFileSync(path.join(rawDir, 'runs', `${runId}.json`), 'utf8'))
        for (const c of r.calls) crashPubCalls.push(`${c.provider}:${c.call_id}`)
        return { snapshotId: `snap-${runId}`, reused: false, findings: 1, accessGaps: 0, blast: 0 }
      },
      getHead: async () => null,
      deleteIntermediateSnapshot: async () => {},
      pruneSnapshots: async () => {},
    },
  })
  assert.ok(crashLogs.some(l => l.includes('경고: okta 수집이 비정상 종료됐습니다. 끝난 호출 1개는 게시합니다')))
  assert.ok(crashPubCalls.some(c => c.startsWith('okta:')))
})

test('13. 디스크: 하드링크 실패(EXDEV) 시 복사, 데이터셋 폴더 정리, statfs 2GB 미만이면 시작 안 함', async () => {
  const { collectAndPublish, linkOrCopyFile, cleanupDatasetDirs } = await import('../src/pipeline.ts') as any
  const { DATASETS_DIR } = await import('../src/paths.ts')

  // 13a) EXDEV 흉내 시 복사
  const d1 = fs.mkdtempSync(path.join(tmpRoot, 't13-link-'))
  const src = path.join(d1, 'a.json')
  const dst = path.join(d1, 'b.json')
  fs.writeFileSync(src, '{"ok":true}')
  linkOrCopyFile(src, dst, () => {
    const e = new Error('EXDEV') as any
    e.code = 'EXDEV'
    throw e
  })
  assert.equal(fs.readFileSync(dst, 'utf8'), '{"ok":true}')

  // 13b) 데이터셋 폴더 정리: 스냅샷이 쓰는 폴더와 최신 폴더, sample/empty 만 남기고 삭제
  fs.rmSync(DATASETS_DIR, { recursive: true, force: true })
  for (const name of ['r-keep-snap', 'r-old-delete', 'r-current', 'sample']) {
    fs.mkdirSync(path.join(DATASETS_DIR, name), { recursive: true })
  }
  const fakeLocalSnap = {
    exec: {
      query: async (sql: string) => {
        if (sql.includes('graph_snapshots')) return { rows: [{ dataset_name: 'collected/r-keep-snap' }] }
        return { rows: [] }
      },
    },
  } as any
  await cleanupDatasetDirs(fakeLocalSnap, 'r-current')
  assert.deepEqual(fs.readdirSync(DATASETS_DIR).sort(), ['r-current', 'r-keep-snap', 'sample'])

  // 13c) statfs 2GB 미만이면 시작 안 함
  const env: Record<string, string> = {
    OKTA_ORG_URL: 'https://example.test',
    OKTA_COLLECTOR_CLIENT_ID: 'fake-okta-client-id',
    OKTA_COLLECTOR_KEY_ID: 'fake-okta-key-id',
    OKTA_COLLECTOR_PRIVATE_KEY: 'fake-okta-private-key',
  }
  await assert.rejects(
    () => collectAndPublish(fakeLocalSnap, env, () => {}, {
      only: 'okta',
      hooks: {
        statfsSync: () => ({ bavail: 1024, bsize: 1024 * 1024 } as any), // 1GB < 2GB
      },
    }),
    /디스크 여유가 .*GB 라 시작하지 않습니다/,
  )
})

test('14. 재생 준비 메모리: 원본 1,000개가 있어도 준비 단계에서 전체 JSON.parse 를 부르지 않고 replayQueues 에 payload 를 올리지 않는다', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't14-'))
  const rawDir = path.join(outDir, 'raw', 'run-1', 'okta')
  fs.mkdirSync(rawDir, { recursive: true })
  fs.mkdirSync(path.join(outDir, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(outDir, 'runs', 'run-1.json'), JSON.stringify({
    run_id: 'run-1',
    started_at: '2026-12-06T00:00:00Z',
    ended: 'stopped',
    calls: [{ provider: 'okta', call_id: 'T-01', completeness: 'partial', run_id: 'run-1', pages: 1000, record_count: 1000, reasons: ['stopped'], notes: [] }],
  }))

  for (let i = 1; i <= 1000; i++) {
    const num = String(i).padStart(4, '0')
    const url = `https://example.test/bulk?page=${i}`
    const env = {
      provider: 'okta',
      call_id: 'T-01',
      page: i,
      method: 'GET',
      endpoint: url,
      request_params: {},
      collected_at: '2026-12-06T00:00:00Z',
      http_status: 200,
      response_sha256: 'abc',
      payload_sha256: 'def',
      collector_version: 'test',
      credential_ref: 'CRED-OK-01',
      sanitization: { secrets: 0, content_fields: 0, dropped_fields: 0, correlation_ids: 0 },
      request_key: `v2:${i.toString(16).padStart(64, '0')}`,
      replayable: true,
      payload: { items: [{ id: `bulk-${i}`, pad: 'x'.repeat(512) }] },
    }
    fs.writeFileSync(path.join(rawDir, `T-01-${num}.json`), JSON.stringify(env, null, 2) + '\n')
  }

  let parseCount = 0
  const origParse = JSON.parse
  JSON.parse = ((text: string, reviver?: any) => {
    parseCount++
    return origParse(text, reviver)
  }) as typeof JSON.parse

  try {
    const r = new Runner({
      store: new CollectStore(outDir, 'run-2'),
      http: new HttpLayer({
        transport: async () => ({ status: 200, headers: {}, body: { items: [] } }),
        retryDelayMs: 0,
      }),
      period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
      resumeFromRunId: 'run-1',
      now: () => new Date('2026-12-07T00:00:00Z'),
    } as any)
    // runAll 에서 매칭되지 않는 URL 1개만 요청해 initReplay 를 트리거
    await r.runAll([{
      id: 'T-02',
      provider: 'okta',
      title: 'Other',
      credential: 'CRED-OK-01',
      run: async api => { await api.get({ url: 'https://example.test/other', auth: null }) },
    }], {})
    // cursors.json (없으면 0번) 외에 1000개 파일을 JSON.parse 하지 않아야 함
    assert.ok(parseCount < 10, `JSON.parse 가 과도하게 호출됨: ${parseCount}회`)
    const queues = (r as any).replayQueues as Map<string, string[]>
    assert.equal(queues.size, 1000)
    for (const q of queues.values()) {
      for (const item of q) {
        assert.equal(typeof item, 'string', '재생 목록에는 원본 파일 경로만 보관한다')
      }
    }
  } finally {
    JSON.parse = origParse
  }
})

test('15. replayable: (가) transform 호출 재요청, (나) 내용 키 지문화 쪽 재요청, (다) nextPageToken 3쪽 중 2쪽 중단 후 이어받기 full', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't15-'))
  let stopRequested = false
  const hits: string[] = []

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    hits.push(req.url)
    const u = new URL(req.url)
    if (u.pathname === '/transform') {
      return { status: 200, headers: {}, body: { wrapped: { id: 'w1' } } }
    }
    if (u.pathname === '/sanitized') {
      return { status: 200, headers: {}, body: { id: 's1', message: 'secret-content' } }
    }
    if (u.pathname === '/tokens') {
      const tok = u.searchParams.get('nextPageToken') ?? 'p1'
      if (tok === 'p1') return { status: 200, headers: {}, body: { items: [{ id: '1' }], nextPageToken: 'p2' } }
      if (tok === 'p2') {
        if (!stopRequested && hits.filter(h => h.includes('/tokens')).length === 2) stopRequested = true
        return { status: 200, headers: {}, body: { items: [{ id: '2' }], nextPageToken: 'p3' } }
      }
      return { status: 200, headers: {}, body: { items: [{ id: '3' }] } }
    }
    return { status: 404, headers: {}, body: {} }
  }

  const makeCalls = (): CallDef[] => [
    {
      id: 'C-01',
      provider: 'okta',
      title: 'With transform',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.get({ url: 'https://example.test/transform', auth: null, transform: b => b?.wrapped })
      },
    },
    {
      id: 'C-02',
      provider: 'okta',
      title: 'With content key',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.get({ url: 'https://example.test/sanitized', auth: null })
      },
    },
    {
      id: 'C-03',
      provider: 'okta',
      title: 'With nextPageToken',
      credential: 'CRED-OK-01',
      run: async api => {
        await api.list({
          url: 'https://example.test/tokens',
          auth: null,
          paginate: { kind: 'jira-token' },
          items: b => b?.items ?? [],
        })
      },
    },
  ]

  // 1차 실행: C-01, C-02 완료, C-03 2쪽에서 멈춤
  const r1 = new Runner({
    store: new CollectStore(outDir, 'run-1'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    shouldStop: () => stopRequested,
  })
  const run1 = await r1.runAll(makeCalls(), {})
  assert.equal((run1 as any).ended, 'stopped')
  assert.equal(run1.calls.find(c => c.call_id === 'C-03')?.pages, 2)

  // 2차 실행 (이어 받기): C-01(transform), C-02(message 지문화)는 네트워크로 다시 받고, C-03 앞 2쪽은 재생, 3쪽째만 네트워크 요청
  hits.length = 0
  stopRequested = false
  const r2 = new Runner({
    store: new CollectStore(outDir, 'run-2'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' },
    resumeFromRunId: 'run-1',
  } as any)
  const run2 = await r2.runAll(makeCalls(), {})
  assert.equal((run2 as any).ended, 'complete')
  assert.deepEqual(hits, [
    'https://example.test/transform',
    'https://example.test/sanitized',
    'https://example.test/tokens?nextPageToken=p3',
  ])
  const c03 = run2.calls.find(c => c.call_id === 'C-03')!
  assert.equal(c03.completeness, 'full')
  assert.equal(c03.pages, 3)
  assert.equal(c03.record_count, 3)
  assert.ok(c03.notes.includes('replayed:2'))
})

test('16. 재생과 새로 받는 토큰: 고정 지문(replayIdentity)이 있으면 토큰이 바뀌어도 자기 쪽을 재생하고, 지문이 다르면 재생하지 않는다', async () => {
  const outDir = fs.mkdtempSync(path.join(tmpRoot, 't16-'))
  const URL_ME = 'https://gmail.example.test/users/me/settings'
  const users = ['u1@test', 'u2@test', 'u3@test', 'u4@test']
  let gen = 1
  let tenant = 'tenant-a'
  // 실행마다 토큰 값이 달라지고(gen), 지문은 테넌트와 사용자로만 정해진다
  const as = (u: string) => ({
    ref: 'CRED-T-01',
    replayIdentity: `${tenant}|${u}`,
    headers: async () => ({ Authorization: `Bearer tok:${u}:${gen}` }),
  })
  const live: string[] = []
  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const u = String(req.headers.Authorization).replace('Bearer tok:', '').split(':')[0]!
    live.push(u)
    // 응답이 요청 순서와 다르게 도착한다
    await new Promise(r => setTimeout(r, u === 'u1@test' ? 40 : 2))
    return { status: 200, headers: {}, body: { owner: u } }
  }
  let stop = false
  const got = new Map<string, any>()
  const calls = (): CallDef[] => [
    { id: 'T-01', provider: 'gws', title: '사용자별 설정', credential: 'CRED-T-01', run: async api => {
      await Promise.all(users.map(async u => { got.set(u, await api.get({ url: URL_ME, auth: as(u), params: { user: u } })) }))
    } },
    { id: 'T-02', provider: 'gws', title: '뒤 호출', credential: 'CRED-T-01', run: async api => { stop = true; await api.get({ url: 'https://example.test/after', auth: as('u1@test') }) } },
  ] as CallDef[]
  const period = { since: '2026-12-01T00:00:00Z', until: '2026-12-07T00:00:00Z' }
  const run = (id: string, resumeFromRunId?: string) => new Runner({
    store: new CollectStore(outDir, id), http: new HttpLayer({ transport, retryDelayMs: 0 }), period, shouldStop: () => id === 'run-1' && stop, resumeFromRunId,
  }).runAll(calls(), {})

  const r1 = await run('run-1')
  assert.equal(r1.ended, 'stopped')

  // 2차: 토큰만 새로 받음 → 네 사용자 모두 재생, 각자 자기 응답
  stop = false; gen = 2; live.length = 0; got.clear()
  await run('run-2', 'run-1')
  for (const u of users) assert.equal(got.get(u)?.owner, u, `${u} 가 받은 응답`)
  assert.deepEqual(live, ['u1@test'], '사용자별 호출은 다시 보내지 않고 뒤 호출만 보낸다')

  // 3차: 지문이 다른 자격 증명(다른 테넌트) → 재생 없음
  gen = 3; tenant = 'tenant-b'; live.length = 0; got.clear()
  await run('run-3', 'run-2')
  assert.equal(live.filter(u => users.includes(u)).length >= users.length, true, '다른 자격 증명이면 모두 새로 받는다')
})
