/**
 * 수집기 테스트 — 가짜 SaaS 로 돌린다 (네트워크 없음).
 * engine#637(Slack 감사 로그 하루 창, --checkpoint, 실행 기록 조기 저장) 이식 검증.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Credentials, type CollectorConfig } from './config'
import { HttpLayer, type HttpRequest, type HttpResponse, type Transport } from './lib/http'
import { CollectStore, type Envelope } from './lib/store'
import { CallError, Runner } from './lib/runner'
import { slackCalls } from './providers/slack'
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
