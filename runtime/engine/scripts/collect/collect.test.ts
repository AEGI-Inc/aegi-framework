/**
 * 수집기 테스트 — 가짜 SaaS 로 돌린다 (네트워크 없음).
 * engine#637(Slack 감사 로그 하루 창, --checkpoint, 실행 기록 조기 저장) 이식 검증.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { atomicUpdateEnvFile, Credentials, parseEnvFile, type CollectorConfig } from './config'
import { formatHttpWait, HttpLayer, rateLimitWaitSeconds, type HttpRequest, type HttpResponse, type HttpWait, type Transport } from './lib/http'
import { CollectStore, type Envelope } from './lib/store'
import { CallError, Runner, type CallDef } from './lib/runner'
import { slackCalls } from './providers/slack'
import { oktaCalls, OktaPacer, OKTA_FANOUT_CONCURRENCY, oktaRateBucket } from './providers/okta'
import { atlassianCalls, ATLASSIAN_FANOUT_CONCURRENCY } from './providers/atlassian'
import { microsoftCalls, M365_FANOUT_CONCURRENCY } from './providers/microsoft'
import { mapLimit } from './lib/concurrency'
import { fanoutReadsPage } from './api-list/params'
import { gwsCalls } from './providers/gws'
import { githubCalls } from './providers/github'
import { apiListCalls, GITHUB_MAX_PAGES, loadApiList } from './providers/apiList'
import type { ApiListEntry } from './api-list/build'
import * as crypto from 'node:crypto'
import type { ProviderContext } from './providers/common'

const FAKE_BOT = ['xoxb', '1234567890', 'abcdefghijklmnop'].join('-')

const CONFIG: CollectorConfig = {
  since: '2026-09-17T00:00:00Z',
  github: { org: 'test-org', enterprise: 'test-ent', repos: ['repo-a'] },
  okta: { scopes: ['okta.orgs.read', 'okta.users.read'], policyTypes: ['OKTA_SIGN_ON'] },
  slack: { teamId: 'T1', enterpriseId: 'E1', extraChannels: ['C1'], appIds: [] },
  gws: { adminSubject: 'admin@test', driveUsers: [], forms: [], scripts: [], reportApplications: [] },
  worker: { baseUrl: 'https://worker.test', tables: ['slash-requests'] },
}

type Handler = (req: HttpRequest) => HttpResponse | undefined
const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status, headers, body })

class FakeSaaS {
  requests: HttpRequest[] = []
  constructor(private handlers: Handler[]) {}
  transport: Transport = async req => {
    this.requests.push(req)
    for (const h of this.handlers) {
      const res = h(req)
      if (res) return res
    }
    return json(404, { message: 'Not Found' })
  }
}

const route = (method: string, pathPrefix: string, fn: (req: HttpRequest) => HttpResponse): Handler => req =>
  req.method === method && new URL(req.url).pathname.startsWith(pathPrefix) ? fn(req) : undefined

function harness(handlers: Handler[], env: Record<string, string>, store = new CollectStore(null, 'run-test')) {
  const saas = new FakeSaaS(handlers)
  const ctx: ProviderContext = { config: CONFIG, creds: new Credentials(env, '/'), transport: saas.transport }
  const runner = (opts: { ignoreCursors?: boolean; checkpointCursors?: boolean } = {}) =>
    new Runner({ store, http: new HttpLayer({ transport: saas.transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z'), ...opts })
  return { saas, ctx, store, runner }
}

function rawFiles(store: CollectStore): Envelope[] {
  return [...store.memory.entries()].filter(([k]) => k.startsWith('raw/')).map(([, v]) => JSON.parse(v) as Envelope)
}

test('SL-11: 감사 로그를 쪽당 1000건으로 받고, 여러 쪽에 걸친 마지막 시각과 사용자 그룹 id 를 잃지 않으며 쪽을 보관하지 않는다', async () => {
  const user = ['xoxp', '1234567890', 'abcdefghijklmnop'].join('-')
  const pages: Record<string, any> = {
    '': { entries: [{ entity: { type: 'channel' }, date_create: 1790000000 }], response_metadata: { next_cursor: 'c2' } },
    c2: { entries: [{ entity: { type: 'usergroup', usergroup: { id: 'S_IDP_PAGE2' } }, details: { idp_group_member_count: 3 }, date_create: 1790000100 }], response_metadata: { next_cursor: 'c3' } },
    c3: { entries: [{ entity: { type: 'usergroup', usergroup: { id: 'S_PAGE3' } }, details: {}, date_create: 1790000200 }], response_metadata: { next_cursor: '' } },
  }
  const h = harness([
    route('GET', '/audit/v1/actions', () => json(200, { actions: [] })),
    // 세 건은 모두 같은 하루 창에 있다. 그 창만 세 쪽을 주고 나머지 창은 비어 있다
    route('GET', '/audit/v1/logs', req => {
      const q = new URL(req.url).searchParams
      const inWindow = Number(q.get('oldest')) <= 1790000000 && 1790000200 <= Number(q.get('latest'))
      return json(200, inWindow ? pages[q.get('cursor') ?? ''] : { entries: [], response_metadata: { next_cursor: '' } })
    }),
    route('GET', '/api/usergroups.users.list', () => json(200, { ok: true, users: [] })),
    route('GET', '/api/admin.usergroups.listChannels', () => json(200, { ok: true, channels: [] })),
  ], { SLACK_COLLECTOR_USER_TOKEN: user, SLACK_COLLECTOR_BOT_TOKEN: FAKE_BOT })
  const result = await h.runner().runAll(slackCalls(h.ctx).filter(c => ['SL-11', 'SL-13', 'SL-15'].includes(c.id)), {})
  const sl11 = result.calls.find(c => c.call_id === 'SL-11')!
  assert.equal(sl11.completeness, 'full', sl11.reasons.join('; '))
  assert.equal(sl11.record_count, 4, '감사 동작 목록(actions) 1건 + 감사 로그 3건')
  const logReqs = h.saas.requests.filter(r => new URL(r.url).pathname === '/audit/v1/logs' && new URL(r.url).searchParams.get('oldest') === String(1789603200 + 4 * 86400))
  assert.equal(logReqs.length, 3)
  assert.ok(logReqs.every(r => new URL(r.url).searchParams.get('limit') === '1000'), '쪽당 1000건')
  const cursors = JSON.parse(h.store.memory.get('cursors.json')!)
  assert.equal(cursors['slack.audit'].last_event_at, new Date(1790000200 * 1000).toISOString())
  const ids = (method: string, param: string) => h.saas.requests.filter(r => new URL(r.url).pathname === `/api/${method}`).map(r => new URL(r.url).searchParams.get(param)).sort()
  assert.deepEqual(ids('admin.usergroups.listChannels', 'usergroup_id'), ['S_IDP_PAGE2'])
  assert.deepEqual(ids('usergroups.users.list', 'usergroup'), ['S_IDP_PAGE2', 'S_PAGE3'])
})

/** SL-11 하루 창 테스트용 가짜 감사 로그: 날마다 한 건(id = d<일 번호>), 창(oldest~latest, 양끝 포함)에 든 것만 준다 */
function slackAuditDays(opts: { failFrom?: number } = {}) {
  const SINCE = 1789603200 // CONFIG.since 2026-09-17T00:00:00Z
  const events = Array.from({ length: 10 }, (_, d) => ({ id: `d${d}`, entity: { type: 'channel' }, date_create: SINCE + d * 86400 + 3600 }))
  const windows: Array<[number, number]> = []
  /** 창 요청이 올 때마다 그 시점에 저장돼 있던 커서 */
  const cursorAtRequest: Array<string | null> = []
  const user = ['xoxp', '1234567890', 'abcdefghijklmnop'].join('-')
  const make = (store: CollectStore) => harness([
    route('GET', '/audit/v1/actions', () => json(200, { actions: [] })),
    route('GET', '/audit/v1/logs', req => {
      const q = new URL(req.url).searchParams
      const [oldest, latest] = [Number(q.get('oldest')), Number(q.get('latest'))]
      windows.push([oldest, latest])
      cursorAtRequest.push(JSON.parse(store.memory.get('cursors.json') ?? '{}')['slack.audit']?.last_event_at ?? null)
      if (opts.failFrom !== undefined && oldest >= SINCE + opts.failFrom * 86400) return json(500, { ok: false, error: 'internal_error' })
      return json(200, { entries: events.filter(e => oldest <= e.date_create && e.date_create <= latest), response_metadata: { next_cursor: '' } })
    }),
  ], { SLACK_COLLECTOR_USER_TOKEN: user }, store)
  const ids = (store: CollectStore) => rawFiles(store).filter(e => e.call_id === 'SL-11').flatMap(e => ((e.payload as any)?.entries ?? []).map((x: any) => x.id as string))
  const iso = (d: number) => new Date((SINCE + d * 86400 + 3600) * 1000).toISOString()
  return { SINCE, events, windows, cursorAtRequest, make, ids, iso }
}
const sl11Only = (ctx: ProviderContext) => slackCalls(ctx).filter(c => c.id === 'SL-11')

test('SL-11: 감사 로그를 오래된 날부터 하루 창으로 나눠 받는다 (창은 겹치지 않고 기간 전체를 덮는다)', async () => {
  const f = slackAuditDays()
  const h = f.make(new CollectStore(null, 'run-a'))
  const run = await h.runner().runAll(sl11Only(h.ctx), {})
  assert.equal(run.calls[0].completeness, 'full', run.calls[0].reasons.join('; '))
  assert.equal(f.windows[0][0], f.SINCE)
  assert.equal(f.windows.at(-1)![1], Date.parse('2026-09-27T00:00:00Z') / 1000, '마지막 창은 until 에서 끝난다')
  for (let i = 1; i < f.windows.length; i++) assert.equal(f.windows[i][0], f.windows[i - 1][1] + 1, '양끝 포함이라 다음 창은 앞 창 끝 + 1초')
  assert.ok(f.windows.every(([a, b]) => b - a < 86400), '창 하나는 하루를 넘지 않는다')
  assert.deepEqual(f.ids(h.store).sort(), f.events.map(e => e.id).sort())
  assert.equal(JSON.parse(h.store.memory.get('cursors.json')!)['slack.audit'].last_event_at, f.iso(9))
})

test('SL-11: checkpointCursors 가 없으면 실행이 끝나기 전에는 커서를 쓰지 않는다 (지금까지의 동작)', async () => {
  const f = slackAuditDays()
  const h = f.make(new CollectStore(null, 'run-a'))
  await h.runner().runAll(sl11Only(h.ctx), {})
  assert.ok(f.cursorAtRequest.every(c => c === null))
})

test('SL-11: checkpointCursors 면 하루 창이 끝날 때마다 커서를 저장하고, 중간에 끊긴 뒤 다음 실행이 그 지점부터 이어 받는다', async () => {
  // 첫 실행: 5일째 창부터 500. 0~4일째는 받았고 호출은 failed 로 끝난다
  const first = slackAuditDays({ failFrom: 5 })
  const a = first.make(new CollectStore(null, 'run-a'))
  const runA = await a.runner({ checkpointCursors: true }).runAll(sl11Only(a.ctx), {})
  assert.equal(runA.calls[0].completeness, 'failed')
  assert.deepEqual(first.cursorAtRequest.slice(0, 6), [null, first.iso(0), first.iso(1), first.iso(2), first.iso(3), first.iso(4)], '창 k+1 을 부를 때 창 k 까지의 커서가 저장돼 있다')
  assert.equal(JSON.parse(a.store.memory.get('cursors.json')!)['slack.audit'].last_event_at, first.iso(4), '실패한 호출도 끝난 창까지의 커서는 남는다')
  assert.deepEqual(first.ids(a.store).sort(), ['d0', 'd1', 'd2', 'd3', 'd4'])

  // 둘째 실행: 같은 저장소(커서)에서 이어 받는다
  const second = slackAuditDays()
  const storeB = new CollectStore(null, 'run-b')
  storeB.memory.set('cursors.json', a.store.memory.get('cursors.json')!)
  const b = second.make(storeB)
  const runB = await b.runner({ checkpointCursors: true }).runAll(sl11Only(b.ctx), {})
  assert.equal(runB.calls[0].completeness, 'full', runB.calls[0].reasons.join('; '))
  assert.equal(second.windows[0][0], Date.parse(first.iso(4)) / 1000, '끝난 마지막 사건 시각부터')
  // 두 실행에서 받은 사건을 id 로 합치면 한 번에 받은 것과 같다 (경계 사건 d4 는 두 번 온다)
  assert.deepEqual([...new Set([...first.ids(a.store), ...second.ids(storeB)])].sort(), second.events.map(e => e.id).sort())
  assert.ok(second.ids(storeB).length <= 6)
})

test('SL-11: --full(ignoreCursors) 은 저장된 커서가 있어도 since 부터 다시 받는다', async () => {
  const f = slackAuditDays()
  const store = new CollectStore(null, 'run-c')
  store.memory.set('cursors.json', JSON.stringify({ 'slack.audit': { cursor: null, last_success_at: '2026-09-26T00:00:00Z', last_event_at: f.iso(7) } }))
  const h = f.make(store)
  await h.runner({ ignoreCursors: true, checkpointCursors: true }).runAll(sl11Only(h.ctx), {})
  assert.equal(f.windows[0][0], f.SINCE)
  assert.equal(f.ids(store).length, 10)
})

test('실행 기록은 첫 호출이 끝나기 전에도 있다 (중간에 죽은 실행의 쪽을 찾을 수 있게)', async () => {
  const store = new CollectStore(null, 'run-d')
  let seen: string | undefined
  const { runner } = harness([], {}, store)
  await runner().runAll([{ id: 'X-01', provider: 'okta', title: 'x', credential: 'CRED-X', run: async () => { seen = store.memory.get('runs/run-d.json') } }], {})
  assert.ok(seen, '호출이 도는 동안 runs/<id>.json 이 있다')
  assert.equal(JSON.parse(seen!).finished_at, undefined)
})

test('SaaS 에 꺼진 기능을 부른 호출은 실패가 아니라 건너뜀으로 남는다 (Slack feature_not_enabled, Okta E0000015)', async () => {
  const user = ['xoxp', '1234567890', 'abcdefghijklmnop'].join('-')
  const h = harness([
    route('GET', '/api/admin.barriers.list', () => json(200, { ok: false, error: 'feature_not_enabled' })),
  ], { SLACK_COLLECTOR_USER_TOKEN: user, SLACK_COLLECTOR_BOT_TOKEN: FAKE_BOT })
  const run = await h.runner().runAll(slackCalls(h.ctx).filter(c => c.id === 'SL-18'), {})
  const sl18 = run.calls.find(c => c.call_id === 'SL-18')!
  assert.equal(sl18.completeness, 'skipped')
  assert.match(sl18.reasons[0], /^feature_not_enabled:/)

  const { runner } = harness([], {}, new CollectStore(null, 'run-f'))
  const okta = await runner().runAll([{ id: 'OK-X', provider: 'okta', title: 'x', credential: 'CRED-OK-01', run: async () => { throw new CallError('forbidden', 401, 'feature_not_enabled', 'E0000015') } }], {})
  assert.equal(okta.calls[0].completeness, 'skipped')
  assert.match(okta.calls[0].reasons[0], /^feature_not_enabled:/)
})

test('OK-09: 기능이 꺼진 org(E0000015)는 첫 사용자에서 멈추고 partial 이 아니라 건너뜀(feature_not_enabled)이다 (#192)', async () => {
  const runOk09 = async (firstUserOk: boolean) => {
    const clientCalls: string[] = []
    const transport: Transport = async req => {
      const u = new URL(req.url)
      if (u.pathname === '/api/v1/users') return json(200, [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }])
      const m = /^\/api\/v1\/users\/(u\d)\/clients$/.exec(u.pathname)
      if (m) {
        clientCalls.push(m[1]!)
        if (firstUserOk && m[1] === 'u1') return json(200, [])
        return json(401, { errorCode: 'E0000015', errorSummary: 'You do not have permission to access the feature you are requesting' })
      }
      return json(404, {})
    }
    const ctx: ProviderContext = { config: CONFIG, creds: new Credentials({ OKTA_ORG_URL: 'https://org.okta.test', OKTA_API_TOKEN: 'fake-token' }, '/'), transport }
    const runner = new Runner({ store: new CollectStore(null, 'run-ok09'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    const run = await runner.runAll(oktaCalls(ctx).filter(c => c.id === 'OK-02' || c.id === 'OK-09'), {})
    return { rec: run.calls.find(c => c.call_id === 'OK-09')!, clientCalls }
  }

  const off = await runOk09(false)
  assert.equal(off.rec.completeness, 'skipped', off.rec.reasons.join('; '))
  assert.equal(off.rec.reasons.length, 1)
  assert.match(off.rec.reasons[0]!, /^feature_not_enabled:/)
  assert.deepEqual(off.clientCalls, ['u1'])

  // 받은 뒤에 꺼졌다는 답이 오면 받은 것은 두고 partial, 사용자별 사유는 늘어놓지 않는다
  const later = await runOk09(true)
  assert.equal(later.rec.completeness, 'partial')
  assert.deepEqual(later.rec.reasons, ['feature_not_enabled'])
  assert.deepEqual(later.clientCalls, ['u1', 'u2'])
})

test('1. 같은 다음 쪽이 반복되면 모든 paginate 방식에서 partial(page_token_repeated)로 멈춘다', async () => {
  const cases: Array<{ name: string; paginate: any; res: () => HttpResponse }> = [
    { name: 'slack', paginate: { kind: 'slack' }, res: () => json(200, { items: [{ id: 1 }], response_metadata: { next_cursor: 'same-cursor' } }) },
    { name: 'google', paginate: { kind: 'google' }, res: () => json(200, { items: [{ id: 1 }], nextPageToken: 'same-token' }) },
    { name: 'link', paginate: { kind: 'link' }, res: () => json(200, { items: [{ id: 1 }] }, { link: '<https://example.test/items?page=2>; rel="next"' }) },
    { name: 'jira-token', paginate: { kind: 'jira-token' }, res: () => json(200, { items: [{ id: 1 }], nextPageToken: 'same-jira', isLast: false }) },
    { name: 'confluence', paginate: { kind: 'confluence' }, res: () => json(200, { items: [{ id: 1 }], _links: { next: '/items?cursor=same-conf' } }) },
    { name: 'salesforce', paginate: { kind: 'salesforce' }, res: () => json(200, { items: [{ id: 1 }], nextRecordsUrl: '/items?next=same-sf', done: false }) },
  ]
  for (const c of cases) {
    let count = 0
    const h = harness([
      route('GET', '/items', () => {
        count++
        if (count > 5) throw new Error(`${c.name}: infinite pagination loop`)
        return c.res()
      }),
    ], {})
    const run = await h.runner().runAll([{
      id: `PAG-${c.name}`, provider: 'slack', title: c.name, credential: 'CRED-X',
      run: async api => {
        await api.list({ url: 'https://example.test/items', auth: null, paginate: c.paginate, items: b => b.items })
      },
    }], {})
    assert.ok(count <= 2, `${c.name}: 요청 수 ${count} <= 2`)
    assert.equal(run.calls[0].completeness, 'partial', `${c.name}: partial`)
    assert.ok(run.calls[0].reasons.includes('page_token_repeated'), `${c.name}: reasons=${run.calls[0].reasons}`)
  }
})

test('1-1. Jira getPlans 처럼 startAt 을 무시하고 nextPageCursor 로만 넘어가는 목록은 cursor 로 넘겨 175건을 full 로 받는다', async () => {
  const all = Array.from({ length: 175 }, (_, i) => ({ planId: i + 1 }))
  const queries: URLSearchParams[] = []
  const h = harness([
    route('GET', '/plans', req => {
      const q = new URL(req.url).searchParams
      queries.push(q)
      if (queries.length > 10) throw new Error('infinite pagination loop')
      // startAt 은 무시한다. cursor 가 없으면 첫 쪽
      const from = Number(q.get('cursor') ?? 0)
      const values = all.slice(from, from + 50)
      const last = from + 50 >= all.length
      return json(200, { values, total: all.length, isLast: last, ...(last ? {} : { nextPageCursor: String(from + 50) }) })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'PLANS-01', provider: 'atlassian', title: 'plans', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/plans?startAt=0&maxResults=50', auth: null, paginate: { kind: 'offset', pageSize: 50 }, items: b => b.values })
    },
  }], {})
  assert.equal(run.calls[0].record_count, 175)
  assert.equal(run.calls[0].completeness, 'full', `reasons=${run.calls[0].reasons}`)
  assert.equal(queries.length, 4)
  // cursor 를 넘기는 요청에는 startAt 을 붙이지 않는다
  assert.ok(queries.slice(1).every(q => q.has('cursor') && !q.has('startAt')))
})

test('1-2. startAt 쪽 넘김(nextPageCursor 없음)은 그대로 startAt 을 늘린다', async () => {
  const all = Array.from({ length: 120 }, (_, i) => ({ id: i }))
  const h = harness([
    route('GET', '/issues', req => {
      const q = new URL(req.url).searchParams
      const at = Number(q.get('startAt') ?? 0)
      return json(200, { values: all.slice(at, at + 50), total: all.length, startAt: at })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'OFF-01', provider: 'atlassian', title: 'off', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/issues?startAt=0&maxResults=50', auth: null, paginate: { kind: 'offset', pageSize: 50 }, items: b => b.values })
    },
  }], {})
  assert.equal(run.calls[0].record_count, 120)
  assert.equal(run.calls[0].completeness, 'full')
})

test('1-3. 주소는 매번 다르지만 본문이 같은 쪽이 되풀이되면 2쪽째에서 partial(page_body_repeated)로 멈춘다', async () => {
  let count = 0
  const h = harness([
    route('GET', '/loop', () => {
      count++
      if (count > 6) throw new Error('infinite pagination loop')
      return json(200, { items: [{ id: 1 }, { id: 2 }], total: 1000, isLast: false })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'LOOP-01', provider: 'atlassian', title: 'loop', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/loop?startAt=0&maxResults=2', auth: null, paginate: { kind: 'offset', pageSize: 2 }, items: b => b.items })
    },
  }], {})
  assert.equal(count, 2)
  assert.equal(run.calls[0].completeness, 'partial')
  assert.ok(run.calls[0].reasons.includes('page_body_repeated'), `reasons=${run.calls[0].reasons}`)
})

test('1-4. 비어 있는 쪽이 이어지는 것은 page_body_repeated 가 아니다', async () => {
  const h = harness([
    route('GET', '/empty', () => json(200, { items: [] })),
  ], {})
  const run = await h.runner().runAll([{
    id: 'EMPTY-01', provider: 'slack', title: 'empty', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/empty', auth: null, paginate: { kind: 'none' }, items: b => b.items })
    },
  }], {})
  assert.equal(run.calls[0].completeness, 'full')
})

test('1-5. 반복 판정된 쪽은 원본 파일로 남지 않고 pages·record_count 에도 들어가지 않는다', async () => {
  let count = 0
  const h = harness([
    route('GET', '/loop-raw', () => {
      count++
      if (count > 5) throw new Error('infinite pagination loop')
      return json(200, { items: [{ id: 1 }, { id: 2 }], total: 1000, isLast: false })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'LOOP-RAW-01', provider: 'atlassian', title: 'loop raw', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/loop-raw?startAt=0&maxResults=2', auth: null, paginate: { kind: 'offset', pageSize: 2 }, items: b => b.items })
    },
  }], {})
  assert.equal(count, 2)
  assert.equal(rawFiles(h.store).length, 1)
  assert.equal(run.calls[0].pages, 1)
  assert.equal(run.calls[0].record_count, 2)
  assert.ok(run.calls[0].reasons.includes('page_body_repeated'), `reasons=${run.calls[0].reasons}`)
})

test('1-6. 지나간 쪽 해시를 Set 으로 기억해 번갈아 반복(A,B,A,B)과 나중 반복(A,B,C,A)도 잡는다', async () => {
  for (const [name, uniqueCount, pages] of [
    ['번갈아 반복 A,B,A,B', 2, [[{ id: 1 }], [{ id: 2 }], [{ id: 1 }], [{ id: 2 }]]],
    ['나중 반복 A,B,C,A', 3, [[{ id: 1 }], [{ id: 2 }], [{ id: 3 }], [{ id: 1 }]]],
  ] as const) {
    let idx = 0
    const h = harness([
      route('GET', '/cycle', () => {
        if (idx >= pages.length + 2) throw new Error(`${name}: infinite pagination loop`)
        const items = pages[Math.min(idx, pages.length - 1)]
        idx++
        return json(200, { items, total: 1000, isLast: false })
      }),
    ], {})
    const run = await h.runner().runAll([{
      id: `CYC-${name}`, provider: 'atlassian', title: name, credential: 'CRED-X',
      run: async api => {
        await api.list({ url: 'https://example.test/cycle?startAt=0&maxResults=1', auth: null, paginate: { kind: 'offset', pageSize: 1 }, items: b => b.items })
      },
    }], {})
    assert.equal(idx, uniqueCount + 1, `${name}: idx`)
    assert.equal(rawFiles(h.store).length, uniqueCount, `${name}: rawFiles`)
    assert.equal(run.calls[0].pages, uniqueCount, `${name}: pages`)
    assert.equal(run.calls[0].record_count, uniqueCount, `${name}: record_count`)
    assert.ok(run.calls[0].reasons.includes('page_body_repeated'), `${name}: reasons=${run.calls[0].reasons}`)
  }
})

test('1-7. offset 과 nextPageCursor 에서 last: true 만 오고 nextPageCursor 가 없으면 다음 요청 없이 full 로 끝난다', async () => {
  let count = 0
  const h = harness([
    route('GET', '/last-only', () => {
      count++
      if (count > 3) throw new Error('infinite pagination loop')
      return json(200, { values: [{ id: 1 }, { id: 2 }], total: 100, last: true })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'LAST-01', provider: 'atlassian', title: 'last', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/last-only?startAt=0&maxResults=2', auth: null, paginate: { kind: 'offset', pageSize: 2 }, items: b => b.values })
    },
  }], {})
  assert.equal(count, 1)
  assert.equal(run.calls[0].completeness, 'full', `reasons=${run.calls[0].reasons}`)
  assert.equal(run.calls[0].record_count, 2)
})

test('1-8. offset 과 nextPageCursor 에서 빈 쪽에 nextPageCursor 가 계속 와도 요청 1번에 full 로 끝난다', async () => {
  let count = 0
  const h = harness([
    route('GET', '/empty-cursor', () => {
      count++
      if (count > 3) throw new Error('infinite pagination loop')
      return json(200, { values: [], isLast: false, nextPageCursor: `cursor-${count}` })
    }),
  ], {})
  const run = await h.runner().runAll([{
    id: 'EMPTY-CURSOR-01', provider: 'atlassian', title: 'empty-cursor', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/empty-cursor?startAt=0&maxResults=50', auth: null, paginate: { kind: 'offset', pageSize: 50 }, items: b => b.values })
    },
  }], {})
  assert.equal(count, 1)
  assert.equal(run.calls[0].completeness, 'full', `reasons=${run.calls[0].reasons}`)
  assert.equal(run.calls[0].record_count, 0)
})

test('2. 200 HTML 본문이면 html_response 오류로 실패하고, items 가 배열이 아니면 partial(items_not_array)로 0건 처리한다', async () => {
  const hHtml = harness([
    route('GET', '/html', () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: '  <!DOCTYPE html><html><body>SSO Login</body></html>' })),
  ], {})
  const runHtml = await hHtml.runner().runAll([{
    id: 'HTML-01', provider: 'slack', title: 'html', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/html', auth: null, paginate: { kind: 'none' }, items: b => b })
    },
  }], {})
  assert.equal(runHtml.calls[0].completeness, 'failed')
  assert.equal(runHtml.calls[0].error_code, 'html_response')
  assert.equal(runHtml.calls[0].record_count, 0)
  assert.equal(rawFiles(hHtml.store).length, 0)

  const hObj = harness([
    route('GET', '/obj', () => json(200, { unexpected: 'object' })),
  ], {})
  const runObj = await hObj.runner().runAll([{
    id: 'OBJ-01', provider: 'slack', title: 'obj', credential: 'CRED-X',
    run: async api => {
      await api.list({ url: 'https://example.test/obj', auth: null, paginate: { kind: 'none' }, items: b => b })
    },
  }], {})
  assert.equal(runObj.calls[0].completeness, 'partial')
  assert.ok(runObj.calls[0].reasons.includes('items_not_array'))
  assert.equal(runObj.calls[0].record_count, 0)
})

test('3. Retry-After 는 숫자 상한(3700)과 HTTP 날짜 형식을 모두 처리한다', () => {
  const nowMs = Date.UTC(2026, 9, 21, 7, 26, 0) // 2026-10-21T07:26:00Z
  assert.equal(rateLimitWaitSeconds({ status: 429, headers: { 'retry-after': '86400' }, body: {} }, 1, nowMs), 3700)
  const futureHttpDate = new Date(nowMs + 120_000).toUTCString() // 120초 뒤
  assert.equal(rateLimitWaitSeconds({ status: 429, headers: { 'retry-after': futureHttpDate }, body: {} }, 1, nowMs), 121)
  assert.equal(rateLimitWaitSeconds({ status: 429, headers: { 'retry-after': 'not-a-date' }, body: {} }, 1, nowMs), 1)
  assert.equal(rateLimitWaitSeconds({ status: 429, headers: { 'retry-after': '-5' }, body: {} }, 1, nowMs), 1)
})

test('4. 깨진 cursors.json 은 broken-* 로 옮기고 빈 커서로 수집을 계속하며 실행 로그에 남긴다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-cursor-'))
  try {
    fs.writeFileSync(path.join(dir, 'cursors.json'), '{"slack.audit": {"last_event_at": ', 'utf8')
    const store = new CollectStore(dir, 'run-broken-cursor')
    const logs: string[] = []
    const runner = new Runner({
      store,
      http: new HttpLayer({ transport: async () => json(200, {}), retryDelayMs: 0 }),
      period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' },
      log: line => logs.push(line),
    })
    const run = await runner.runAll([{ id: 'X-01', provider: 'slack', title: 'ok', credential: 'CRED-X', run: async () => {} }], {})
    assert.equal(run.calls[0].completeness, 'full')
    const files = fs.readdirSync(dir)
    assert.ok(files.some(f => f.startsWith('cursors.json.broken-')), `broken 파일이 있어야 함: ${files.join(', ')}`)
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(dir, 'cursors.json'), 'utf8')))
    assert.ok(logs.some(l => l.includes('cursors.json')), `로그에 cursors.json 경고가 있어야 함: ${logs.join(' | ')}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('6. GitHub 403 한도 초과는 대기 후 재시도하고, x-ratelimit-reset 숫자(epoch)도 기다리며, 일반 403 은 forbidden 으로 처리한다', async () => {
  const nowMs = Date.UTC(2026, 9, 21, 7, 0, 0)
  const resetEpoch = Math.floor(nowMs / 1000) + 30
  // 429 + 숫자 x-ratelimit-reset
  assert.equal(rateLimitWaitSeconds({ status: 429, headers: { 'x-ratelimit-reset': String(resetEpoch) }, body: {} }, 1, nowMs), 31)

  // 403 + remaining 0 + reset(지금+30초) 다음 200
  let n1 = 0
  const http1 = new HttpLayer({
    transport: async () => (++n1 === 1 ? json(403, { message: 'rate limit' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetEpoch) }) : json(200, { ok: true })),
    retryDelayMs: 0,
    now: () => nowMs,
  })
  const res1 = await http1.send('https://api.github.com/orgs/test', null)
  assert.equal(res1.status, 200)
  assert.equal(n1, 2)

  // 403 + retry-after 5 다음 200
  let n2 = 0
  const http2 = new HttpLayer({
    transport: async () => (++n2 === 1 ? json(403, { message: 'secondary' }, { 'retry-after': '5' }) : json(200, { ok: true })),
    retryDelayMs: 0,
    now: () => nowMs,
  })
  const res2 = await http2.send('https://api.github.com/orgs/test', null)
  assert.equal(res2.status, 200)
  assert.equal(n2, 2)

  // 403 + 한도 헤더 없음 -> forbidden 그대로
  const hForbid = harness([route('GET', '/forbid', () => json(403, { message: 'Forbidden' }))], {})
  const runForbid = await hForbid.runner().runAll([{
    id: 'GH-403', provider: 'github', title: 'forbid', credential: 'CRED-GH',
    run: async api => { await api.get({ url: 'https://api.github.com/forbid', auth: null }) },
  }], {})
  assert.equal(runForbid.calls[0].completeness, 'failed')
  assert.equal(runForbid.calls[0].error_code, 'http_403')
  assert.equal(hForbid.saas.requests.length, 1)
})

test('8. parseEnvFile 과 atomicUpdateEnvFile 은 줄 앞 export KEY=값 을 허용하고 갱신 시 중복 없이 KEY=새값 으로 쓴다', () => {
  assert.deepEqual(parseEnvFile('export A=1\nB=two#keep\n# export C=3\n'), { A: '1', B: 'two#keep' })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-env-'))
  try {
    const envFile = path.join(dir, '.env')
    fs.writeFileSync(envFile, 'export A=1\nB=2\n', 'utf8')
    atomicUpdateEnvFile(envFile, { A: '2' })
    const updated = fs.readFileSync(envFile, 'utf8')
    assert.deepEqual(parseEnvFile(updated), { A: '2', B: '2' })
    const aLines = updated.split(/\r?\n/).filter(l => l.includes('A='))
    assert.deepEqual(aLines, ['A=2'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('JI-03: 그룹 구성원 조회를 ATLASSIAN_FANOUT_CONCURRENCY 개씩 보내고, 받는 요청과 쪽은 차례로 보낼 때와 같다', async () => {
  let inFlight = 0
  const seen = { max: 0, urls: [] as string[] }
  const transport: Transport = async req => {
    seen.urls.push(req.url)
    inFlight++
    seen.max = Math.max(seen.max, inFlight)
    await new Promise(r => setTimeout(r, 5))
    inFlight--
    const u = new URL(req.url)
    const startAt = Number(u.searchParams.get('startAt') ?? 0)
    if (u.pathname === '/rest/api/3/group/bulk') return json(200, { values: Array.from({ length: 20 }, (_, i) => ({ groupId: `g${i}` })), isLast: true })
    if (u.pathname !== '/rest/api/3/group/member') return json(404, {})
    // 그룹마다 구성원 두 쪽
    const g = u.searchParams.get('groupId')
    return json(200, { values: Array.from({ length: startAt ? 1 : 50 }, (_, i) => ({ accountId: `${g}-u${startAt + i}` })), startAt, maxResults: 50, total: 51, isLast: startAt > 0 })
  }
  const ctx: ProviderContext = {
    config: { ...CONFIG, atlassian: { jira: true, confluence: false, audit: false } } as ProviderContext['config'],
    creds: new Credentials({ ATLASSIAN_SITE_URL: 'https://site.atlassian.test', ATLASSIAN_COLLECTOR_EMAIL: 'c@example.test', ATLASSIAN_COLLECTOR_API_TOKEN: 'fake-token' }, '/'),
    transport,
  }
  const runner = new Runner({ store: new CollectStore(null, 'run-atlassian-fanout'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
  const run = await runner.runAll(atlassianCalls(ctx).filter(c => c.id === 'JI-03'), {})
  const rec = run.calls[0]
  assert.equal(rec.completeness, 'full', rec.reasons.join('; '))
  assert.equal(seen.max, ATLASSIAN_FANOUT_CONCURRENCY)
  // 그룹 목록 1 + 그룹 20개 × 구성원 2쪽
  assert.equal(seen.urls.length, 41)
  assert.equal(new Set(seen.urls).size, 41)
  assert.equal(rec.pages, 41)
  assert.equal(rec.record_count, 20 + 20 * 51)
})

test('M365-03·04: 사용자·그룹별 조회를 M365_FANOUT_CONCURRENCY 개씩 보내고, 인증 수단 조회는 한 번에 하나씩 보낸다', async () => {
  let inFlight = 0
  let authInFlight = 0
  const seen = { max: 0, authMax: 0, urls: [] as string[] }
  const transport: Transport = async req => {
    const u = new URL(req.url)
    if (u.hostname === 'login.microsoftonline.com') return json(200, { access_token: 'fake-token', expires_in: 3600 })
    const auth = u.pathname.endsWith('/authentication/methods')
    seen.urls.push(req.url)
    inFlight++
    if (auth) authInFlight++
    seen.max = Math.max(seen.max, inFlight)
    seen.authMax = Math.max(seen.authMax, authInFlight)
    await new Promise(r => setTimeout(r, 5))
    inFlight--
    if (auth) authInFlight--
    if (u.pathname === '/v1.0/users') return json(200, { value: Array.from({ length: 12 }, (_, i) => ({ id: `u${i}` })) })
    if (u.pathname === '/v1.0/groups') return json(200, { value: Array.from({ length: 20 }, (_, i) => ({ id: `g${i}` })) })
    if (u.pathname.endsWith('/manager')) return json(200, { id: 'boss' })
    return json(200, { value: [{ id: 'x' }] })
  }
  const ctx: ProviderContext = {
    config: { ...CONFIG, microsoft: { tenantId: 'tenant-1' } } as ProviderContext['config'],
    creds: new Credentials({ M365_TENANT_ID: 'tenant-1', M365_CLIENT_ID: 'client-1', M365_CLIENT_SECRET: 'fake-secret' }, '/'),
    transport,
  }
  const runner = new Runner({ store: new CollectStore(null, 'run-m365-fanout'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
  const run = await runner.runAll(microsoftCalls(ctx).filter(c => ['M365-02', 'M365-03', 'M365-04'].includes(c.id)), {})
  for (const rec of run.calls) assert.equal(rec.completeness, 'full', `${rec.id}: ${rec.reasons.join('; ')}`)
  assert.equal(seen.max, M365_FANOUT_CONCURRENCY)
  assert.equal(seen.authMax, 1)
  // 사용자 목록 1 + 사용자 12명 × 3 + 그룹 목록 1 + 그룹 20개 × 2
  assert.equal(seen.urls.length, 1 + 12 * 3 + 1 + 20 * 2)
  assert.equal(new Set(seen.urls).size, seen.urls.length)
})

test('한도 응답(429)을 받으면 같은 호스트로 가는 다른 요청도 풀릴 때까지 기다린다', async () => {
  // a.test 는 다섯 번째 요청부터 60ms 동안 오는 요청에 바로 429 를 준다. Retry-After 1 은 retryDelayMs 100 이라 100ms 다.
  // 응답 시간을 요청마다 달리해 네 작업이 서로 엇갈려 보내게 한다
  let n = 0
  let closedUntil = 0
  let limited = 0
  const transport: Transport = async req => {
    const u = new URL(req.url)
    if (u.host !== 'a.test') return json(200, { ok: true })
    const arrived = Date.now()
    if (++n === 5) closedUntil = arrived + 60
    if (arrived < closedUntil) { limited++; return json(429, {}, { 'retry-after': '1' }) }
    await new Promise(r => setTimeout(r, 4 + (Number(u.pathname.split('/').pop()) % 4) * 6))
    return json(200, { ok: true })
  }
  const http = new HttpLayer({ transport, retryDelayMs: 100 })
  const done: number[] = []
  const other: number[] = []
  const started = Date.now()
  let otherDoneAt = 0
  await Promise.all([
    mapLimit(Array.from({ length: 20 }, (_, i) => i), 4, async i => { const res = await http.send(`https://a.test/items/${i}`, null); if (res.status === 200) done.push(i) }),
    // 다른 호스트는 막히지 않는다
    mapLimit(Array.from({ length: 8 }, (_, i) => i), 4, async i => { const res = await http.send(`https://b.test/items/${i}`, null); if (res.status === 200) other.push(i) }).then(() => { otherDoneAt = Date.now() }),
  ])
  assert.equal(done.length, 20)
  assert.equal(other.length, 8)
  assert.ok(otherDoneAt - started < 60, `다른 호스트가 같이 기다렸다: ${otherDoneAt - started}ms`)
  // 따로 기다리면 나머지 작업이 닫힌 동안 계속 보내 429 를 더 받는다
  assert.equal(limited, 1)
})

test('M365: 사용자마다 도는 무거운 호출(15, 29, 03)은 맨 뒤에 돌아서, 시간 상한에 걸려도 관계와 정책 호출은 먼저 받는다', async () => {
  // 인증 수단 조회 하나가 10분 걸리는 것처럼 시계를 돌린다. 상한은 30분
  let nowMs = Date.UTC(2026, 8, 27, 0, 0, 0)
  const deadline = new Date(nowMs + 30 * 60_000)
  const transport: Transport = async req => {
    const u = new URL(req.url)
    if (u.hostname === 'login.microsoftonline.com') return json(200, { access_token: 'fake-token', expires_in: 3600 * 24 })
    if (u.pathname.endsWith('/authentication/methods')) nowMs += 10 * 60_000
    if (u.pathname === '/v1.0/users') return json(200, { value: Array.from({ length: 12 }, (_, i) => ({ id: `u${i}` })) })
    if (u.pathname.endsWith('/manager')) return json(200, { id: 'boss' })
    return json(200, { value: [{ id: 'x' }] })
  }
  const ctx: ProviderContext = {
    config: { ...CONFIG, microsoft: { tenantId: 'tenant-1' } } as ProviderContext['config'],
    creds: new Credentials({ M365_TENANT_ID: 'tenant-1', M365_CLIENT_ID: 'client-1', M365_CLIENT_SECRET: 'fake-secret' }, '/'),
    transport,
  }
  // 호출은 정의 순서대로 돈다. 로그 호출(src/pipeline.ts 의 AUDIT_LOG_CALL_IDS)을 뺀 설정 호출 목록 전체에서 무거운 호출 셋이 맨 뒤여야 한다
  const LOG = new Set(['M365-16', 'M365-17'])
  const configIds = microsoftCalls(ctx).map(c => c.id).filter(id => !LOG.has(id))
  assert.deepEqual(configIds.slice(-3), ['M365-15', 'M365-29', 'M365-03'])
  const ids = ['M365-02', 'M365-03', 'M365-04', 'M365-05', 'M365-06', 'M365-07', 'M365-08', 'M365-11', 'M365-14']
  const calls = microsoftCalls(ctx).filter(c => ids.includes(c.id))
  const runner = new Runner({ store: new CollectStore(null, 'run-m365-order'), http: new HttpLayer({ transport, retryDelayMs: 0, now: () => nowMs }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date(nowMs), deadline, timeLimitMinutes: 30 })
  const run = await runner.runAll(calls, {})
  const byId = new Map(run.calls.map(c => [c.call_id, c]))
  for (const id of ['M365-02', 'M365-04', 'M365-05', 'M365-06', 'M365-07', 'M365-08', 'M365-11', 'M365-14']) assert.equal(byId.get(id)?.completeness, 'full', `${id}: ${byId.get(id)?.reasons.join('; ')}`)
  const m03 = byId.get('M365-03')!
  assert.notEqual(m03.completeness, 'full')
  assert.ok(m03.reasons.some(r => r.startsWith('time_limit:')), m03.reasons.join('; '))
})

/** 응답이 늦는 가짜 Okta. 그룹 n 개, 그룹마다 구성원 두 쪽. 동시에 떠 있는 요청 수의 최댓값을 잰다 */
function slowOkta(n: number, delayMs: number, headers: (req: HttpRequest) => Record<string, string> = () => ({})) {
  const groups = Array.from({ length: n }, (_, i) => ({ id: `g${i}` }))
  let inFlight = 0
  const seen = { max: 0, urls: [] as string[] }
  const transport: Transport = async req => {
    seen.urls.push(req.url)
    inFlight++
    seen.max = Math.max(seen.max, inFlight)
    await new Promise(r => setTimeout(r, delayMs))
    inFlight--
    const u = new URL(req.url)
    if (u.pathname === '/api/v1/groups') return json(200, groups, headers(req))
    const m = /^\/api\/v1\/groups\/(g\d+)\/users$/.exec(u.pathname)
    if (!m) return json(404, {})
    if (u.searchParams.get('after')) return json(200, [{ id: `${m[1]}-u2` }], headers(req))
    return json(200, [{ id: `${m[1]}-u1` }], { ...headers(req), link: `<${u.origin}${u.pathname}?limit=200&after=x>; rel="next"` })
  }
  const run = async (store: CollectStore, pacer?: OktaPacer) => {
    const ctx: ProviderContext = { config: CONFIG, creds: new Credentials({ OKTA_ORG_URL: 'https://org.okta.test', OKTA_API_TOKEN: 'fake-token' }, '/'), transport }
    const runner = new Runner({ store, http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    return runner.runAll(oktaCalls(ctx, pacer).filter(c => c.id === 'OK-03'), {})
  }
  return { seen, run }
}

test('OK-03: 그룹 구성원 조회를 OKTA_FANOUT_CONCURRENCY 개씩 보내고, 받는 요청과 쪽은 차례로 보낼 때와 같다', async () => {
  const f = slowOkta(20, 5)
  const store = new CollectStore(null, 'run-okta-fanout')
  const run = await f.run(store)
  const rec = run.calls[0]
  assert.equal(rec.completeness, 'full', rec.reasons.join('; '))
  assert.equal(f.seen.max, OKTA_FANOUT_CONCURRENCY)
  // 그룹 목록 1 + 그룹 20개 × 구성원 2쪽
  assert.equal(f.seen.urls.length, 41)
  assert.equal(new Set(f.seen.urls).size, 41)
  assert.equal(rec.pages, 41)
  assert.equal(rec.record_count, 20 + 40)
  const raw = rawFiles(store)
  assert.equal(raw.length, 41)
  // 쪽 순서는 섞여도 쪽마다 어느 그룹 것인지(request_params.group)는 남는다
  const byGroup = new Map<string, string[]>()
  for (const e of raw) if (e.request_params.group) byGroup.set(String(e.request_params.group), [...(byGroup.get(String(e.request_params.group)) ?? []), ...(e.payload as any[]).map(x => x.id)])
  assert.equal(byGroup.size, 20)
  for (const [g, ids] of byGroup) assert.deepEqual(ids.sort(), [`${g}-u1`, `${g}-u2`])
})

test('OK-15: API 서비스 통합 비밀값은 /credentials/secrets 로 읽고 client_secret 은 지문만 남긴다 (#192)', async () => {
  // Okta 명세: GET /integrations/api/v1/api-services/{apiServiceId}/credentials/secrets (listApiServiceIntegrationInstanceSecrets)
  const requested: string[] = []
  const transport: Transport = async req => {
    const u = new URL(req.url)
    requested.push(u.pathname)
    if (u.pathname === '/integrations/api/v1/api-services') return json(200, [{ id: 'svc1' }, { id: 'svc2' }])
    const m = /^\/integrations\/api\/v1\/api-services\/(svc\d)\/credentials\/secrets$/.exec(u.pathname)
    if (m) return json(200, [{ id: `ocs-${m[1]}`, status: 'ACTIVE', client_secret: 'fake-secret-value', secret_hash: 'fake-hash' }])
    return json(405, { errorCode: 'E0000022', errorSummary: 'The endpoint does not support the provided HTTP method' })
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-ok15-'))
  try {
    const ctx: ProviderContext = { config: CONFIG, creds: new Credentials({ OKTA_ORG_URL: 'https://org.okta.test', OKTA_API_TOKEN: 'fake-token' }, '/'), transport }
    const runner = new Runner({ store: new CollectStore(dir, 'run-ok15'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    const run = await runner.runAll(oktaCalls(ctx).filter(c => c.id === 'OK-15'), {})
    const rec = run.calls.find(c => c.call_id === 'OK-15')!
    assert.equal(rec.completeness, 'full', rec.reasons.join('; '))
    assert.deepEqual(requested.filter(p => p.includes('secrets')), ['/integrations/api/v1/api-services/svc1/credentials/secrets', '/integrations/api/v1/api-services/svc2/credentials/secrets'])
    const saved = fs.readdirSync(path.join(dir, 'raw', 'run-ok15', 'okta')).map(f => fs.readFileSync(path.join(dir, 'raw', 'run-ok15', 'okta', f), 'utf8')).join('\n')
    assert.ok(!saved.includes('fake-secret-value'), '비밀값 원문이 원본에 남았다')
    assert.match(saved, /"secret_sha256":\s*"[0-9a-f]{64}"/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('OK-03: 남은 한도가 절반 아래면 창이 풀릴 때까지 보내지 않고, 기다린 시간을 기록에 남긴다', async () => {
  // 가짜 시계: 기다리면 그만큼 앞으로 간다. 한도 10, 창은 60초
  let nowMs = 1_000_000_000_000
  const waits: number[] = []
  const pacer = new OktaPacer(() => nowMs, async ms => { waits.push(ms); nowMs += ms })
  let windowStart = nowMs
  let used = 0
  const sentBelowHalf: number[] = []
  const f = slowOkta(12, 0, () => {
    if (nowMs >= windowStart + 60_000) { windowStart += 60_000 * Math.floor((nowMs - windowStart) / 60_000); used = 0 }
    if (10 - used < 5) sentBelowHalf.push(used)
    used++
    return { 'x-rate-limit-limit': '10', 'x-rate-limit-remaining': String(10 - used), 'x-rate-limit-reset': String(Math.floor((windowStart + 60_000) / 1000)) }
  })
  const run = await f.run(new CollectStore(null, 'run-okta-pace'), pacer)
  assert.equal(run.calls[0].completeness, 'full', run.calls[0].reasons.join('; '))
  assert.equal(f.seen.urls.length, 25)
  assert.ok(waits.length >= 2, '창을 여러 번 넘긴다')
  // 절반 아래로 내려간 것을 본 뒤에는 이미 보낸 요청(최대 동시 실행 수)만 더 나간다
  assert.ok(sentBelowHalf.every(u => u < 6 + OKTA_FANOUT_CONCURRENCY), `한 창에서 쓴 요청: ${sentBelowHalf.join(',')}`)
  assert.ok(run.calls[0].notes.some(n => /^rate_headroom_wait:\d+s$/.test(n)), run.calls[0].notes.join('; '))
})

test('mapLimit: 하나가 실패하면 새 항목을 꺼내지 않고, 보낸 것이 끝난 뒤 첫 오류를 던진다', async () => {
  const started: number[] = []
  const finished: number[] = []
  await assert.rejects(
    mapLimit([0, 1, 2, 3, 4, 5, 6, 7], 3, async i => {
      started.push(i)
      await new Promise(r => setTimeout(r, i === 1 ? 1 : 10))
      if (i === 1) throw new Error('boom')
      finished.push(i)
    }),
    /boom/,
  )
  assert.deepEqual(started, [0, 1, 2])
  assert.deepEqual(finished.sort(), [0, 2])
})

test('OktaPacer: 한 엔드포인트 묶음의 대기가 다른 묶음을 막지 않는다', async () => {
  let nowMs = 1_000_000_000_000
  const waits: number[] = []
  const pacer = new OktaPacer(() => nowMs, async ms => { waits.push(ms); nowMs += ms })
  const apps = oktaRateBucket('https://example.okta.com/api/v1/apps/0oa1b2c3d4e5f6g7h8i9/users?limit=200')
  assert.equal(apps, '/api/v1/apps/{id}/users')
  assert.equal(oktaRateBucket('/.well-known/app-authenticator-configuration'), '/.well-known/app-authenticator-configuration')
  pacer.observe({ status: 200, headers: { 'x-rate-limit-limit': '10', 'x-rate-limit-remaining': '2', 'x-rate-limit-reset': String(Math.floor(nowMs / 1000) + 30) }, body: '' } as HttpResponse, apps)
  await pacer.ready(oktaRateBucket('/api/v1/groups/00g1b2c3d4e5f6g7h8i9/roles'))
  assert.deepEqual(waits, [])
  await pacer.ready(apps)
  assert.equal(waits.length, 1)
})

test('GWS GW-05: 한도 초과 403(userRateLimitExceeded)은 권한 오류로 버리지 않고 다시 보내 받는다. 끝내 안 풀리면 rate_limited 로 남긴다', async () => {
  const limited = (reason: string) => json(403, { error: { code: 403, message: 'User Rate Limit Exceeded', errors: [{ domain: 'usageLimits', reason, message: 'User Rate Limit Exceeded' }] } })
  const hits = new Map<string, number>()
  let tokenPosts = 0
  const { ctx, runner } = harness(
    [
      route('POST', '/token', () => { tokenPosts++; return json(200, { access_token: 'tok', expires_in: 3600 }) }),
      route('GET', '/admin/directory/v1/users/', req => {
        const id = new URL(req.url).pathname.split('/')[5]
        const n = (hits.get(id) ?? 0) + 1
        hits.set(id, n)
        // 2번 사용자는 두 번 막혔다가 풀리고, 3번 사용자는 끝까지 막힌다
        if (id === '2' && n <= 2) return limited('userRateLimitExceeded')
        if (id === '3') return limited('rateLimitExceeded')
        return json(200, { items: [{ clientId: 'c1', displayText: 'App', scopes: [] }] })
      }),
      route('GET', '/admin/directory/v1/users', () => json(200, { users: [{ id: '1', primaryEmail: 'root@test', isAdmin: true }, { id: '2', primaryEmail: 'u2@test' }, { id: '3', primaryEmail: 'u3@test' }] })),
    ],
    { GWS_COLLECTOR_SA_KEY: JSON.stringify({ client_email: 'sa@test.iam', private_key: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }) },
  )
  const result = await runner().runAll(gwsCalls(ctx).filter(c => c.id === 'GW-03' || c.id === 'GW-05'), {})
  const gw05 = result.calls.find(c => c.call_id === 'GW-05')!
  assert.equal(hits.get('2'), 3)
  assert.equal(gw05.record_count, 2)
  assert.deepEqual(gw05.reasons, ['tokens:u3@test:rate_limited'])
  // 토큰 교환은 범위마다 한 번(GW-03, GW-05). 동시에 도는 사용자 3명이 같은 관리자 토큰을 겹쳐 받지 않는다
  assert.equal(tokenPosts, 2)
})

function githubPulls(config: CollectorConfig = CONFIG, graphql: 'ok' | 'forbidden' | 'more_reviews' | 'errors_no_data' | 'one_null' = 'ok') {
  // repo-a 의 PR 을 갱신 시각 내림차순으로 2개씩 준다. 3쪽은 기간보다 앞선 PR 뿐이다
  const pulls = [5, 4, 3, 2, 1, 0].map((number, i) => ({
    number,
    node_id: `PR_${number}`,
    updated_at: ['2026-09-25', '2026-09-20', '2026-09-18', '2026-09-01', '2026-08-01', '2026-07-01'][i] + 'T00:00:00Z',
    user: { login: number === 4 ? 'Copilot' : 'alice', type: number === 4 ? 'Bot' : 'User' },
    state: 'closed',
  }))
  const urls: string[] = []
  const queries: any[] = []
  const transport: Transport = async req => {
    urls.push(req.url)
    const u = new URL(req.url)
    if (u.pathname === '/orgs/test-org/repos') return json(200, [{ name: 'repo-a', default_branch: 'main' }])
    if (u.pathname === '/repos/test-org/repo-a') return json(200, { name: 'repo-a', default_branch: 'main' })
    if (u.pathname === '/repos/test-org/repo-a/pulls') {
      const page = Number(u.searchParams.get('page') ?? '1')
      const next = page < 3 ? { link: `<${u.origin}${u.pathname}?state=all&sort=updated&direction=desc&per_page=2&page=${page + 1}>; rel="next"` } : {}
      return json(200, pulls.slice((page - 1) * 2, page * 2), next)
    }
    if (u.pathname === '/graphql') {
      const body = JSON.parse(String(req.body))
      queries.push(body)
      if (graphql === 'forbidden') return json(403, { message: 'Resource not accessible by integration' })
      if (graphql === 'errors_no_data') return json(200, { data: null, errors: [{ type: 'FORBIDDEN', message: 'no' }] })
      return json(200, { ...(graphql === 'one_null' ? { errors: [{ type: 'NOT_FOUND', path: ['nodes', 1] }] } : {}), data: { nodes: body.variables.ids.map((id: string) => graphql === 'one_null' && id === 'PR_4' ? null : ({
        id,
        databaseId: 900 + Number(id.slice(3)),
        number: Number(id.slice(3)),
        merged: id === 'PR_5',
        mergedBy: id === 'PR_5' ? { login: 'github-actions', __typename: 'Bot', databaseId: 41898282 } : null,
        reviews: {
          pageInfo: { hasNextPage: graphql === 'more_reviews' && id === 'PR_3' },
          nodes: [{ id: `R_${id}`, databaseId: 7000, state: 'APPROVED', body: 'ok', submittedAt: '2026-09-19T00:00:00Z', authorAssociation: 'NONE', commit: { oid: 'abc' }, author: { login: 'copilot-pull-request-reviewer', __typename: 'Bot', databaseId: 175728472 } }],
        },
      })) } })
    }
    if (/^\/repos\/test-org\/repo-a\/pulls\/\d+$/.test(u.pathname)) return json(200, { number: Number(u.pathname.split('/').pop()) })
    if (/\/(reviews|timeline)$/.test(u.pathname)) return json(200, [])
    return json(404, {})
  }
  const store = new CollectStore(null, 'run-gh-12')
  const run = async () => {
    const ctx: ProviderContext = { config, creds: new Credentials({ GITHUB_COLLECTOR_OAUTH_TOKEN: 'ghp_fake' }, '/'), transport }
    const runner = new Runner({ store, http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: config.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    return runner.runAll(githubCalls(ctx).filter(c => c.id === 'GH-05' || c.id === 'GH-12'), {})
  }
  const restPaths = (suffix: string) => urls.map(x => new RegExp(`/pulls/(\\d+)${suffix}$`).exec(new URL(x).pathname)?.[1]).filter(Boolean).map(Number)
  const timelines = () => urls.map(x => /\/issues\/(\d+)\/timeline$/.exec(new URL(x).pathname)?.[1]).filter(Boolean).map(Number)
  const records = () => rawFiles(store).filter(e => e.call_id === 'GH-12')
  return { urls, queries, run, restPaths, timelines, records }
}

test('GH-12: PR 을 갱신 시각 내림차순으로 받다가 수집 기간보다 앞선 PR 이 나온 쪽에서 멈추고, 기간 안 PR 만 GraphQL 로 상세·리뷰를, REST 로 타임라인을 받는다', async () => {
  const f = githubPulls()
  const run = await f.run()
  const rec = run.calls.find(c => c.call_id === 'GH-12')!
  assert.equal(rec.completeness, 'full', rec.reasons.join('; '))
  const lists = f.urls.filter(x => new URL(x).pathname === '/repos/test-org/repo-a/pulls')
  assert.equal(lists.length, 2)
  assert.equal(new URL(lists[0]).searchParams.get('sort'), 'updated')
  assert.equal(new URL(lists[0]).searchParams.get('direction'), 'desc')
  // 상세·리뷰 REST 호출 없이 GraphQL 한 번
  assert.deepEqual(f.restPaths(''), [])
  assert.deepEqual(f.restPaths('/reviews'), [])
  assert.equal(f.queries.length, 1)
  assert.deepEqual(f.queries[0].variables.ids, ['PR_5', 'PR_4', 'PR_3'])
  assert.deepEqual(f.timelines(), [5, 4, 3])
})

test('GH-12: GraphQL 결과를 REST 상세·리뷰와 같은 요청 값과 모양으로 남긴다 (작성자는 목록 값, 앱 로그인은 [bot])', async () => {
  const f = githubPulls()
  await f.run()
  const recs = f.records()
  const detail = (n: number) => recs.find(e => e.request_params.number === n && e.request_params.kind === undefined && !Array.isArray(e.payload))!
  const reviews = (n: number) => recs.find(e => e.request_params.number === n && e.request_params.kind === undefined && Array.isArray(e.payload))!
  assert.equal(detail(5).request_params.repo, 'repo-a')
  assert.match(detail(5).endpoint, /\/repos\/test-org\/repo-a\/pulls\/5$/)
  assert.equal((detail(5).payload as any).merged, true)
  assert.equal((detail(5).payload as any).merged_by.login, 'github-actions[bot]')
  assert.equal((detail(4).payload as any).merged, false)
  assert.equal((detail(4).payload as any).merged_by, null)
  assert.equal((detail(4).payload as any).user.login, 'Copilot')
  const r = (reviews(3).payload as any[])[0]
  assert.equal(r.id, 7000)
  assert.equal(r.user.login, 'copilot-pull-request-reviewer[bot]')
  assert.equal(r.user.type, 'Bot')
  assert.equal(r.state, 'APPROVED')
  assert.equal(r.submitted_at, '2026-09-19T00:00:00Z')
  // GraphQL 응답 자체는 number 가 없어 PR 규칙에 잡히지 않는다
  assert.ok(recs.some(e => e.request_params.kind === 'pull_graphql' && e.request_params.number === undefined))
})

test('GH-12: GraphQL 이 막히면 그 묶음은 REST 상세·리뷰로 받고, 리뷰가 남은 PR 은 REST 리뷰로 이어 받는다', async () => {
  const blocked = githubPulls(CONFIG, 'forbidden')
  const r1 = await blocked.run()
  const rec1 = r1.calls.find(c => c.call_id === 'GH-12')!
  assert.equal(rec1.completeness, 'full', rec1.reasons.join('; '))
  assert.deepEqual(blocked.restPaths(''), [5, 4, 3])
  assert.deepEqual(blocked.restPaths('/reviews'), [5, 4, 3])
  assert.ok(rec1.notes.some(n => n.startsWith('pull_graphql_fallback:repo-a:')), rec1.notes.join('; '))

  // 200 인데 data 없이 오류만 오면 묶음 전체를 REST 로
  const noData = githubPulls(CONFIG, 'errors_no_data')
  const r2 = await noData.run()
  assert.equal(r2.calls.find(c => c.call_id === 'GH-12')!.completeness, 'full')
  assert.deepEqual(noData.restPaths(''), [5, 4, 3])

  // 노드 하나만 null 이면 그 PR 만 REST 로, 호출은 full
  const oneNull = githubPulls(CONFIG, 'one_null')
  const r3 = await oneNull.run()
  const rec3 = r3.calls.find(c => c.call_id === 'GH-12')!
  assert.equal(rec3.completeness, 'full', rec3.reasons.join('; '))
  assert.deepEqual(oneNull.restPaths(''), [4])
  assert.deepEqual(oneNull.restPaths('/reviews'), [4])
  assert.ok(rec3.notes.some(n => n === 'pull_graphql_errors:repo-a:NOT_FOUND'), rec3.notes.join('; '))

  const more = githubPulls(CONFIG, 'more_reviews')
  await more.run()
  assert.deepEqual(more.restPaths(''), [])
  assert.deepEqual(more.restPaths('/reviews'), [3])
  assert.equal(more.records().filter(e => e.request_params.number === 3 && Array.isArray(e.payload) && e.request_params.kind === undefined).length, 1)
})

test('GH-12: 기간 안 PR 이 저장소당 상한(maxPullDetails)을 넘으면 상세·리뷰는 전부, 타임라인은 최근 것만 받고 partial 로 남긴다', async () => {
  const f = githubPulls({ ...CONFIG, github: { ...CONFIG.github, maxPullDetails: 2 } })
  const run = await f.run()
  const rec = run.calls.find(c => c.call_id === 'GH-12')!
  assert.equal(rec.completeness, 'partial')
  assert.ok(rec.reasons.includes('pull_details_capped:repo-a:2/3'), rec.reasons.join('; '))
  assert.deepEqual(f.queries[0].variables.ids, ['PR_5', 'PR_4', 'PR_3'])
  assert.deepEqual(f.timelines(), [5, 4])
})

/** 부모 호출: 그룹 목록 1쪽과 그룹마다 구성원 1쪽을 받는다 (Okta OK-03 과 같은 모양) */
function groupsAndMembers(readers: Array<CallDef['fanoutReads'] | null>) {
  const h = harness([
    route('GET', '/groups/', req => json(200, [{ id: `u-${new URL(req.url).pathname.split('/')[2]}` }])),
    route('GET', '/groups', () => json(200, [{ id: 'g1' }, { id: 'g2' }])),
  ], {})
  const seen: Array<Array<{ url: string; request_params: Record<string, unknown> }>> = []
  const calls: CallDef[] = [{
    id: 'P-01', provider: 'okta', title: 'groups', credential: 'CRED-X',
    run: async api => {
      const groups = await api.list<{ id: string }>({ url: 'https://example.test/groups', auth: null, paginate: { kind: 'none' }, items: b => b })
      for (const g of groups) await api.list({ url: `https://example.test/groups/${g.id}/users`, params: { group: g.id }, auth: null, paginate: { kind: 'none' }, items: b => b })
    },
  }, ...readers.map((reads, i): CallDef => ({
    id: `C-0${i + 1}`, provider: 'okta', title: 'child', credential: 'CRED-X', fanoutFrom: 'P-01', ...(reads ? { fanoutReads: reads } : {}),
    run: async api => { seen.push(api.collected('okta', 'P-01').map(p => ({ url: p.url, request_params: p.request_params }))) },
  }))]
  return { h, calls, seen }
}

test('fanout 부모의 쪽은 자식이 읽는 쪽만 메모리에 둔다 (그룹 목록만 읽는 자식 때문에 구성원 쪽까지 두지 않는다)', async () => {
  const { h, calls, seen } = groupsAndMembers([page => fanoutReadsPage(page, { call: 'P-01', absent: ['group'], items: '*', field: 'id' })])
  const run = await h.runner().runAll(calls, {})
  // 원본 파일은 3쪽 다 남는다. 메모리에는 그룹 목록 쪽만 있다
  assert.equal(run.calls.find(c => c.call_id === 'P-01')!.pages, 3)
  assert.deepEqual(seen[0].map(p => p.url), ['https://example.test/groups'])
})

test('fanout 부모의 쪽: 읽는 쪽을 말하지 않은 자식이 하나라도 있으면 전부 둔다', async () => {
  const { h, calls, seen } = groupsAndMembers([page => fanoutReadsPage(page, { call: 'P-01', absent: ['group'], items: '*', field: 'id' }), null])
  await h.runner().runAll(calls, {})
  assert.equal(seen[1].length, 3)
})

test('fanout 부모의 쪽: 자식마다 읽는 쪽이 다르면 합쳐서 둔다', async () => {
  const { h, calls, seen } = groupsAndMembers([
    page => fanoutReadsPage(page, { call: 'P-01', absent: ['group'], items: '*', field: 'id' }),
    page => fanoutReadsPage(page, { call: 'P-01', items: '*', field: 'id', path_template: '/groups/{group}/users' }),
  ])
  await h.runner().runAll(calls, {})
  assert.equal(seen[0].length, 3)
})

// #132: GitHub 목록 호출의 쪽수 상한, 대기 로그, GH-14 App 하나의 403

/** 저장소 하나의 아티팩트를 끝없이 주는 GitHub (쪽마다 next 가 있다). App 설치 토큰 발급도 받는다 */
function endlessArtifacts() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const env = { GITHUB_APP_ID: '1', GITHUB_APP_INSTALLATION_ID: '2', GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() }
  let listed = 0
  const transport: Transport = async req => {
    const u = new URL(req.url)
    if (req.method === 'POST' && u.pathname === '/app/installations/2/access_tokens') return json(201, { token: 'ghs_fake', expires_at: '2099-01-01T00:00:00Z' })
    if (u.pathname === '/orgs/test-org/actions/artifacts') {
      listed++
      const page = Number(u.searchParams.get('page') ?? '1')
      return json(200, { total_count: 1e6, artifacts: [{ id: page }] }, { link: `<${u.origin}${u.pathname}?per_page=100&page=${page + 1}>; rel="next"` })
    }
    return json(404, {})
  }
  const entry = {
    id: 'RG-GH-test.list-artifacts', operation_id: 'op:gh_rest_ghec_next_2026_03_10_latest:test/list-artifacts', source: 'gh_rest_ghec_next_2026_03_10_latest',
    provider: 'github', method: 'GET', surface: 'rest', path_template: '/orgs/{owner}/actions/artifacts', request: {}, kind: 'read_many', items: 'artifacts',
    profiles: [], object_types: ['artifact'], interfaces: ['Resource'], status: 'approved', scopes: { required: [], basis: 'inventory_document' },
    params: { resolutions: { owner: { kind: 'const', config: 'github.org' } } },
  } as unknown as ApiListEntry
  const run = async () => {
    const ctx: ProviderContext = { config: CONFIG, creds: new Credentials(env, '/'), transport }
    const runner = new Runner({ store: new CollectStore(null, 'run-132'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    return runner.runAll(apiListCalls(ctx, [entry]), {})
  }
  return { run, listed: () => listed }
}

test('#132 GitHub 수집 API 목록 호출은 기본 GITHUB_MAX_PAGES 쪽에서 멈추고 partial(limit:max_pages) 로 남긴다', async () => {
  const before = process.env.AEGI_COLLECT_GITHUB_MAX_PAGES
  delete process.env.AEGI_COLLECT_GITHUB_MAX_PAGES
  try {
    const f = endlessArtifacts()
    const run = await f.run()
    const rec = run.calls.find(c => c.call_id === 'RG-GH-test.list-artifacts')!
    assert.equal(f.listed(), GITHUB_MAX_PAGES)
    assert.equal(rec.completeness, 'partial')
    assert.ok(rec.reasons.includes(`limit:max_pages=${GITHUB_MAX_PAGES}`), rec.reasons.join('; '))
    assert.equal(rec.record_count, GITHUB_MAX_PAGES)
  } finally {
    if (before === undefined) delete process.env.AEGI_COLLECT_GITHUB_MAX_PAGES
    else process.env.AEGI_COLLECT_GITHUB_MAX_PAGES = before
  }
})

test('#132 AEGI_COLLECT_GITHUB_MAX_PAGES 로 GitHub 목록 쪽수 상한을 바꾼다', async () => {
  const before = process.env.AEGI_COLLECT_GITHUB_MAX_PAGES
  process.env.AEGI_COLLECT_GITHUB_MAX_PAGES = '3'
  try {
    const f = endlessArtifacts()
    const run = await f.run()
    const rec = run.calls.find(c => c.call_id === 'RG-GH-test.list-artifacts')!
    assert.equal(f.listed(), 3)
    assert.ok(rec.reasons.includes('limit:max_pages=3'), rec.reasons.join('; '))
  } finally {
    if (before === undefined) delete process.env.AEGI_COLLECT_GITHUB_MAX_PAGES
    else process.env.AEGI_COLLECT_GITHUB_MAX_PAGES = before
  }
})

test('#132 다시 보내기 전 대기(호출 한도, 서버 오류)는 onWait 로 알리고, 10초 넘는 것만 로그 한 줄이 된다', async () => {
  const nowMs = Date.UTC(2026, 9, 21, 7, 0, 0)
  const waits: HttpWait[] = []
  let n = 0
  const http = new HttpLayer({
    transport: async () => {
      n++
      if (n === 1) return json(403, { message: 'secondary' }, { 'retry-after': '600' })
      if (n === 2) return json(502, {})
      return json(200, { ok: true })
    },
    retryDelayMs: 0,
    now: () => nowMs,
    onWait: w => waits.push(w),
  })
  const res = await http.send('https://api.github.com/repos/o/r/actions/artifacts', null)
  assert.equal(res.status, 200)
  assert.deepEqual(waits, [
    { host: 'api.github.com', seconds: 600, reason: 'rate_limit', status: 403, attempt: 1, max: 8 },
    { host: 'api.github.com', seconds: 1, reason: 'server_error', status: 502, attempt: 1, max: 3 },
  ])
  const line = formatHttpWait(waits[0], new Date(nowMs))
  assert.equal(line, '[대기] api.github.com 호출 한도 (HTTP 403): 10분 0초 기다린 뒤 다시 보냅니다 (재시도 1/8, 2026-10-21T07:10:00Z 까지)')
  assert.equal(formatHttpWait(waits[1]), null, '10초보다 짧은 대기는 로그에 남기지 않는다')
})

test('#132 GH-14: App 하나의 조회가 403 이어도 호출은 failed 가 아니라 partial 이고 나머지 App 은 받는다', async () => {
  const urls: string[] = []
  const transport: Transport = async req => {
    urls.push(req.url)
    const u = new URL(req.url)
    if (u.pathname === '/orgs/test-org/installations') return json(200, { installations: [{ app_slug: 'ip-locked' }, { app_slug: 'ok-app' }] })
    if (u.pathname === '/apps/ip-locked') return json(403, { message: 'Although you appear to have the correct authorization credentials, the organization has an IP allow list enabled' })
    if (u.pathname === '/apps/ok-app') return json(200, { slug: 'ok-app' })
    return json(404, {})
  }
  const ctx: ProviderContext = { config: CONFIG, creds: new Credentials({ GITHUB_COLLECTOR_OAUTH_TOKEN: 'ghp_fake' }, '/'), transport }
  const runner = new Runner({ store: new CollectStore(null, 'run-gh-14'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
  const run = await runner.runAll(githubCalls(ctx).filter(c => c.id === 'GH-14'), {})
  const rec = run.calls.find(c => c.call_id === 'GH-14')!
  assert.equal(rec.completeness, 'partial', rec.reasons.join('; '))
  assert.ok(rec.reasons.some(r => r.startsWith('app:ip-locked:')), rec.reasons.join('; '))
  assert.ok(urls.some(x => new URL(x).pathname === '/apps/ok-app'))
})

/** repo-a 의 아티팩트 목록을 주어진 쪽대로 주는 GitHub (마지막 쪽만 next 없음). 실제 api-list 항목과 GH-05 저장소 목록으로 돈다 */
function pagedArtifacts(pages: Array<Array<{ id: number; created_at: string }>>) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const env = { GITHUB_APP_ID: '1', GITHUB_APP_INSTALLATION_ID: '2', GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() }
  const requested: number[] = []
  const transport: Transport = async req => {
    const u = new URL(req.url)
    if (req.method === 'POST' && u.pathname === '/app/installations/2/access_tokens') return json(201, { token: 'ghs_fake', expires_at: '2099-01-01T00:00:00Z' })
    if (u.pathname === '/orgs/test-org/repos') return json(200, [{ name: 'repo-a', default_branch: 'main' }])
    if (u.pathname === '/repos/test-org/repo-a/actions/artifacts') {
      const page = Number(u.searchParams.get('page') ?? '1')
      requested.push(page)
      const next = page < pages.length ? { link: `<${u.origin}${u.pathname}?per_page=100&page=${page + 1}>; rel="next"` } : {}
      return json(200, { total_count: 1e6, artifacts: pages[page - 1] ?? [] }, next)
    }
    return json(404, {})
  }
  const run = async () => {
    const ctx: ProviderContext = { config: CONFIG, creds: new Credentials(env, '/'), transport }
    const runner = new Runner({ store: new CollectStore(null, 'run-132-period'), http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-09-27T00:00:00.000Z' }, now: () => new Date('2026-09-27T00:00:00Z') })
    const calls = [...githubCalls(ctx).filter(c => c.id === 'GH-05'), ...apiListCalls(ctx, loadApiList().filter(e => e.id === 'RG-GH-actions.list-artifacts-for-repo'))]
    const result = await runner.runAll(calls, {})
    return result.calls.find(c => c.call_id === 'RG-GH-actions.list-artifacts-for-repo')!
  }
  return { run, requested }
}

// CONFIG.since 는 2026-09-17
test('#132 아티팩트 목록: 한 쪽이 모두 수집 기간보다 앞서면 다음 쪽을 받지 않고, 멈춘 저장소를 기록에 남긴다', async () => {
  const f = pagedArtifacts([
    [{ id: 10, created_at: '2026-09-25T00:00:00Z' }, { id: 9, created_at: '2026-09-20T00:00:00Z' }],
    // 경계 쪽: 기간 안 하나와 밖 하나가 섞여 있으면 다음 쪽도 받는다
    [{ id: 8, created_at: '2026-09-18T00:00:00Z' }, { id: 7, created_at: '2026-09-01T00:00:00Z' }],
    [{ id: 6, created_at: '2026-08-15T00:00:00Z' }, { id: 5, created_at: '2026-08-01T00:00:00Z' }],
    [{ id: 4, created_at: '2026-07-15T00:00:00Z' }],
  ])
  const rec = await f.run()
  assert.deepEqual(f.requested, [1, 2, 3])
  assert.equal(rec.completeness, 'full', rec.reasons.join('; '))
  assert.equal(rec.notes.filter(n => n.startsWith('period_stop:')).length, 1)
  assert.ok(rec.notes.some(n => n.startsWith('period_stop:test-org/repo-a:')), rec.notes.join('; '))
})

test('#132 아티팩트 목록: 순서가 어긋나 기간 안 항목이 뒤 쪽에 있으면 받지 못하지만, 멈춘 사실은 기록에 남는다', async () => {
  const f = pagedArtifacts([
    [{ id: 10, created_at: '2026-09-25T00:00:00Z' }],
    [{ id: 9, created_at: '2026-08-01T00:00:00Z' }],
    // 순서 가정이 깨진 경우: 기간 안 아티팩트가 셋째 쪽에 있다
    [{ id: 8, created_at: '2026-09-26T00:00:00Z' }],
  ])
  const rec = await f.run()
  assert.deepEqual(f.requested, [1, 2])
  assert.equal(rec.record_count, 2)
  assert.ok(rec.notes.some(n => n.startsWith('period_stop:test-org/repo-a:')), rec.notes.join('; '))
})

test('api-list: Jira 명세(jira_openapi_v3)에 쪽 넘김 인자가 없는 GET 호출 아홉 개는 paginate none 이고, 쪽 넘김 인자가 있는 호출은 offset 으로 남는다', async () => {
  const NINE = [
    'getProjectVersions',
    'getProjectComponents',
    'getAllStatuses',
    'getAllProjectCategories',
    'getAllScreenTabs',
    'getAllApplicationRoles',
    'getAvailableTimeTrackingImplementations',
    'getAllUserDataClassificationLevels',
    'getFeaturesForProject',
  ]
  const PAGINATION_PARAMS = new Set(['startAt', 'maxResults', 'cursor', 'nextPageToken'])
  const specPath = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'apiWatch/baseline/jira_openapi_v3.json')
  const specOps = JSON.parse(fs.readFileSync(specPath, 'utf8')).ops as Record<string, { params?: Record<string, { in?: string }> }>
  const entries = loadApiList()
  const jiraList = entries.filter(e => e.source === 'jira_openapi_v3' && e.status === 'approved' && e.method === 'GET' && e.items !== '')

  for (const e of jiraList) {
    const op = specOps[e.operation_id]
    assert.ok(op, `명세에 operation 이 있어야 함: ${e.operation_id}`)
    const queryNames = Object.entries(op.params ?? {}).filter(([, v]) => v.in === 'query').map(([k]) => k)
    const hasPag = queryNames.some(k => PAGINATION_PARAMS.has(k))
    assert.equal((e as any).paginate, hasPag ? undefined : 'none', `${e.id}: hasPag=${hasPag}`)
  }

  for (const name of NINE) {
    const entry = jiraList.find(e => e.operation_id === `op:jira_openapi_v3:${name}`)
    assert.ok(entry, `아홉 개 중 ${name} 이 approved 목록에 있어야 함`)
    assert.equal((entry as any).paginate, 'none', `${name} 은 paginate: none 이어야 함`)
  }

  // 실제 실행 검증: 배열 50건을 돌려주는 가짜 서버에 RG-JI-getAllApplicationRoles (none) 와 RG-JI-getAllDashboards (offset) 를 돌린다
  const seenUrls: string[] = []
  const creds = new Credentials({
    ATLASSIAN_SITE_URL: 'https://test.atlassian.net',
    ATLASSIAN_COLLECTOR_EMAIL: 'bot@example.test',
    ATLASSIAN_COLLECTOR_API_TOKEN: 'tok-test',
  }, os.tmpdir())
  const transport: Transport = async req => {
    seenUrls.push(req.url)
    const u = new URL(req.url)
    if (u.pathname.endsWith('/applicationrole')) {
      return json(200, Array.from({ length: 50 }, (_, i) => ({ key: `role-${i}` })))
    }
    if (u.pathname.endsWith('/dashboard')) {
      const startAt = Number(u.searchParams.get('startAt') ?? 0)
      return json(200, { dashboards: startAt === 0 ? Array.from({ length: 50 }, (_, i) => ({ id: i })) : [{ id: 50 }], total: 51, isLast: startAt > 0 })
    }
    return json(404, {})
  }
  const h = harness([], {})
  const ctx: ProviderContext = { config: { ...CONFIG, atlassian: { cloudId: 'c1' } }, creds, transport }
  const runner = new Runner({ store: h.store, http: new HttpLayer({ transport, retryDelayMs: 0 }), period: { since: CONFIG.since, until: '2026-10-01T00:00:00Z' }, log: () => {} })
  const targetIds = new Set(['RG-JI-getAllApplicationRoles', 'RG-JI-getAllDashboards'])
  const run = await runner.runAll(apiListCalls(ctx, jiraList.filter(e => targetIds.has(e.id))), {})
  const roles = run.calls.find(c => c.call_id === 'RG-JI-getAllApplicationRoles')!
  const dashboards = run.calls.find(c => c.call_id === 'RG-JI-getAllDashboards')!
  assert.equal(roles.completeness, 'full', `roles reasons=${roles.reasons}`)
  assert.equal(roles.record_count, 50)
  assert.deepEqual(seenUrls.filter(u => u.includes('/applicationrole')), ['https://test.atlassian.net/rest/api/3/applicationrole'])
  assert.equal(dashboards.completeness, 'full', `dashboards reasons=${dashboards.reasons}`)
  assert.equal(dashboards.record_count, 51)
  assert.equal(seenUrls.filter(u => u.includes('/dashboard')).length, 2)
})

test('GW-07: files.list 에 inline permissions 가 오면 permissions.list 를 따로 부르지 않고, 공유 드라이브·누락·잘린 항목만 permissions.list 로 보완한다 (#202)', async () => {
  const seenUrls: string[] = []
  let filesFieldsParam = ''
  const saKey = JSON.stringify({
    client_email: 'sa@example.test',
    private_key: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  })
  const transport: Transport = async req => {
    seenUrls.push(req.url)
    const u = new URL(req.url)
    if (req.method === 'POST' && u.pathname === '/token') {
      return json(200, { access_token: 'tok', expires_in: 3600 })
    }
    if (u.pathname === '/admin/directory/v1/users') {
      return json(200, {
        users: [
          { id: 'u1', primaryEmail: 'alice@example.test' },
          { id: 'u2', primaryEmail: 'bob@example.test' },
        ],
      })
    }
    if (u.pathname === '/drive/v3/files') {
      filesFieldsParam = u.searchParams.get('fields') ?? ''
      // 두 사용자 모두 같은 공유 드라이브 파일(sd-1)을 보고, alice 는 My Drive 파일 2개(정상 inline, 잘린 inline)를 가진다
      return json(200, {
        files: [
          {
            id: 'my-inline-1',
            name: 'Inline Doc',
            mimeType: 'application/vnd.google-apps.document',
            owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-alice' }],
            permissionIds: ['p-alice', 'p-bob'],
            permissions: [
              { id: 'p-alice', type: 'user', role: 'owner', emailAddress: 'alice@example.test' },
              { id: 'p-bob', type: 'user', role: 'reader', emailAddress: 'bob@example.test' },
            ],
          },
          {
            id: 'my-truncated-1',
            name: 'Truncated Doc',
            mimeType: 'application/vnd.google-apps.document',
            owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-alice' }],
            permissionIds: ['p-alice', 'p-bob', 'p-ext'],
            permissions: [
              { id: 'p-alice', type: 'user', role: 'owner', emailAddress: 'alice@example.test' },
            ],
          },
          {
            id: 'sd-1',
            name: 'Shared Drive Sheet',
            mimeType: 'application/vnd.google-apps.spreadsheet',
            driveId: '0ADrive1',
            // Google Drive v3: 공유 드라이브 항목은 owners 와 permissions 가 모두 비어 온다
          },
        ],
      })
    }
    const permMatch = /^\/drive\/v3\/files\/([^/]+)\/permissions$/.exec(u.pathname)
    if (permMatch) {
      const fid = permMatch[1]
      return json(200, {
        permissions: [{ id: `perm-${fid}`, type: 'user', role: 'writer', emailAddress: 'alice@example.test' }],
      })
    }
    return json(404, {})
  }
  const store = new CollectStore(null, 'run-gw07-inline')
  const config: CollectorConfig = { ...CONFIG, gws: { ...CONFIG.gws, driveUsers: ['alice@example.test', 'bob@example.test'] } }
  const ctx: ProviderContext = { config, creds: new Credentials({ GWS_COLLECTOR_SA_KEY: saKey }, '/'), transport }
  const runner = new Runner({
    store,
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: config.since, until: '2026-09-27T00:00:00.000Z' },
    now: () => new Date('2026-09-27T00:00:00Z'),
  })
  const run = await runner.runAll(gwsCalls(ctx).filter(c => c.id === 'GW-07'), {})
  const gw07 = run.calls.find(c => c.call_id === 'GW-07')!
  assert.equal(gw07.completeness, 'full', gw07.reasons.join('; '))
  assert.match(filesFieldsParam, /permissions\([^)]*\)/, 'files.list fields 에 permissions(...) 를 요청해야 한다')

  const permUrls = seenUrls.filter(u => /\/drive\/v3\/files\/[^/]+\/permissions/.test(u))
  const permFileIds = permUrls.map(u => /\/drive\/v3\/files\/([^/]+)\/permissions/.exec(u)![1]).sort()
  // my-inline-1 은 inline 으로 충분하므로 호출하지 않고, my-truncated-1 과 sd-1 만 정확히 1번씩 호출한다
  assert.deepEqual(permFileIds, ['my-truncated-1', 'sd-1'])
})

test('GW-07: 같은 파일이 20명의 files.list 에 반복되면 inline permissions 는 최초 1쪽에만 저장되고 나머지 19쪽에서는 제거된다 (#218)', async () => {
  const seenUrls: string[] = []
  const users = Array.from({ length: 20 }, (_, i) => `user${String(i + 1).padStart(2, '0')}@example.test`)
  const fivePerms = [
    { id: 'p-1', type: 'user', role: 'owner', emailAddress: 'user01@example.test' },
    { id: 'p-2', type: 'user', role: 'writer', emailAddress: 'user02@example.test' },
    { id: 'p-3', type: 'group', role: 'reader', emailAddress: 'eng@example.test' },
    { id: 'p-4', type: 'anyone', role: 'reader', allowFileDiscovery: false },
    { id: 'p-5', type: 'user', role: 'commenter', emailAddress: 'guest@partner.test' },
  ]
  const saKey = JSON.stringify({
    client_email: 'sa@example.test',
    private_key: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  })
  const transport: Transport = async req => {
    seenUrls.push(req.url)
    const u = new URL(req.url)
    if (req.method === 'POST' && u.pathname === '/token') {
      return json(200, { access_token: 'tok', expires_in: 3600 })
    }
    if (u.pathname === '/drive/v3/files') {
      return json(200, {
        files: [
          {
            id: 'shared-doc-1',
            name: 'Shared Handbook',
            mimeType: 'application/vnd.google-apps.document',
            owners: [{ emailAddress: 'user01@example.test', permissionId: 'p-1' }],
            permissionIds: fivePerms.map(p => p.id),
            permissions: fivePerms,
          },
        ],
      })
    }
    return json(404, {})
  }
  const store = new CollectStore(null, 'run-gw07-dedup')
  const config: CollectorConfig = { ...CONFIG, gws: { ...CONFIG.gws, driveUsers: users } }
  const ctx: ProviderContext = { config, creds: new Credentials({ GWS_COLLECTOR_SA_KEY: saKey }, '/'), transport }
  const runner = new Runner({
    store,
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: config.since, until: '2026-09-27T00:00:00.000Z' },
    now: () => new Date('2026-09-27T00:00:00Z'),
  })
  const run = await runner.runAll(gwsCalls(ctx).filter(c => c.id === 'GW-07'), {})
  const gw07 = run.calls.find(c => c.call_id === 'GW-07')!
  assert.equal(gw07.completeness, 'full', gw07.reasons.join('; '))
  assert.equal(seenUrls.filter(u => /\/drive\/v3\/files\/[^/]+\/permissions/.test(u)).length, 0)

  const gw07Pages = rawFiles(store).filter(e => e.call_id === 'GW-07')
  assert.equal(gw07Pages.length, 20)
  const pagesWithPerms = gw07Pages.filter(e => {
    const f = ((e.payload as any)?.files ?? []).find((x: any) => x.id === 'shared-doc-1')
    return Array.isArray(f?.permissions)
  })
  const pagesWithPermIds = gw07Pages.filter(e => {
    const f = ((e.payload as any)?.files ?? []).find((x: any) => x.id === 'shared-doc-1')
    return Array.isArray(f?.permissionIds)
  })
  assert.equal(pagesWithPerms.length, 1, 'permissions 는 20쪽 중 최초 1쪽에만 남아야 한다')
  assert.equal(pagesWithPermIds.length, 1, 'permissionIds 도 20쪽 중 최초 1쪽에만 남아야 한다')
  assert.equal((pagesWithPerms[0].payload as any).files[0].permissions.length, 5)
})
