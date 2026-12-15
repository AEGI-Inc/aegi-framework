import test from 'node:test'
import assert from 'node:assert/strict'
import { collectorStatusLive } from '../src/status.ts'
import type { Transport } from '../engine/scripts/collect/lib/http'

const USER_TOKEN = ['xoxp', '1111111111', 'syntheticuser'].join('-')
const BOT_TOKEN = ['xoxb', '2222222222', 'syntheticbot'].join('-')
const GATEWAY = 'https://gateway.example.test/slack-api'

const slackRow = (status: Awaited<ReturnType<typeof collectorStatusLive>>, id = 'CRED-SL-01') => status.credentials.find(c => c.id === id)!

function fake(fn: (req: { url: string; token: string }) => { status?: number; body: unknown } | Error) {
  const seen: Array<{ url: string; token: string }> = []
  const transport: Transport = async req => {
    const token = String(req.headers?.Authorization ?? '').replace(/^Bearer\s+/, '')
    seen.push({ url: req.url, token })
    const out = fn({ url: req.url, token })
    if (out instanceof Error) throw out
    return { status: out.status ?? 200, headers: {}, body: out.body }
  }
  return { transport, seen }
}

test('Slack 연결 상태: auth.test ok:true 면 준비됨', async () => {
  const { transport, seen } = fake(() => ({ body: { ok: true, team_id: 'T1' } }))
  const row = slackRow(await collectorStatusLive({ SLACK_COLLECTOR_USER_TOKEN: USER_TOKEN }, { transport, ttlMs: 0 }))
  assert.equal(row.ready, true)
  assert.deepEqual(row.live, { state: 'ok' })
  assert.deepEqual(seen.map(s => s.url), ['https://slack.com/api/auth.test'])
})

test('Slack 연결 상태: ok:false invalid_auth 면 준비 안 됨, 오류 코드가 남고 토큰 값은 응답에 없다', async () => {
  const { transport } = fake(() => ({ body: { ok: false, error: 'invalid_auth' } }))
  const status = await collectorStatusLive({ SLACK_COLLECTOR_USER_TOKEN: USER_TOKEN, SLACK_COLLECTOR_BOT_TOKEN: BOT_TOKEN }, { transport, ttlMs: 0 })
  for (const id of ['CRED-SL-01', 'CRED-SL-02']) {
    const row = slackRow(status, id)
    assert.equal(row.ready, false, id)
    assert.deepEqual(row.live, { state: 'rejected', code: 'invalid_auth' }, id)
  }
  const text = JSON.stringify(status)
  assert.ok(!text.includes(USER_TOKEN) && !text.includes(BOT_TOKEN))
})

test('Slack 연결 상태: 네트워크 오류나 일시 오류는 확인 못 함으로 구분하고 준비됨은 그대로 둔다', async () => {
  const net = fake(() => new Error(`connect ECONNREFUSED while sending Bearer ${USER_TOKEN}`))
  const a = slackRow(await collectorStatusLive({ SLACK_COLLECTOR_USER_TOKEN: USER_TOKEN }, { transport: net.transport, ttlMs: 0 }))
  assert.equal(a.live?.state, 'unknown')
  assert.equal(a.ready, true)
  assert.ok(!JSON.stringify(a).includes(USER_TOKEN))

  const rate = fake(() => ({ status: 429, body: { ok: false, error: 'ratelimited' } }))
  const b = slackRow(await collectorStatusLive({ SLACK_COLLECTOR_USER_TOKEN: USER_TOKEN }, { transport: rate.transport, ttlMs: 0 }))
  assert.equal(b.live?.state, 'unknown')
  assert.equal(b.ready, true)
})

test('Slack 연결 상태: 값이 없는 자격증명은 부르지 않고, AEGI_SLACK_API_BASE 주소로 부른다', async () => {
  const none = fake(() => ({ body: { ok: true } }))
  const s0 = await collectorStatusLive({}, { transport: none.transport, ttlMs: 0 })
  assert.equal(none.seen.length, 0)
  assert.equal(slackRow(s0).live, undefined)

  const gw = fake(() => ({ body: { ok: true } }))
  await collectorStatusLive({ SLACK_COLLECTOR_BOT_TOKEN: BOT_TOKEN, AEGI_SLACK_API_BASE: `${GATEWAY}/` }, { transport: gw.transport, ttlMs: 0 })
  assert.deepEqual(gw.seen.map(s => s.url), [`${GATEWAY}/auth.test`])
  assert.equal(gw.seen[0].token, BOT_TOKEN)
})

test('Slack 연결 상태: 같은 토큰 확인은 잠시 다시 부르지 않는다', async () => {
  const { transport, seen } = fake(() => ({ body: { ok: true } }))
  const env = { SLACK_COLLECTOR_USER_TOKEN: `${USER_TOKEN}-cache` }
  await collectorStatusLive(env, { transport })
  await collectorStatusLive(env, { transport })
  assert.equal(seen.length, 1)
})

test('Slack 연결 상태: 셸(process.env)에만 AEGI_SLACK_API_BASE 를 둔 경우에도 그 주소로 확인한다', async () => {
  const before = process.env.AEGI_SLACK_API_BASE
  process.env.AEGI_SLACK_API_BASE = `${GATEWAY}/`
  try {
    const { transport, seen } = fake(() => ({ body: { ok: true } }))
    await collectorStatusLive({ SLACK_COLLECTOR_BOT_TOKEN: BOT_TOKEN }, { transport, ttlMs: 0 })
    assert.deepEqual(seen.map(s => s.url), [`${GATEWAY}/auth.test`])
  } finally {
    if (before === undefined) delete process.env.AEGI_SLACK_API_BASE
    else process.env.AEGI_SLACK_API_BASE = before
  }
})

test('Slack 연결 상태: 확인 못 함(unknown)은 30초 동안 캐시하고 30초가 지나면 다시 확인한다', async () => {
  let n = 0
  const { transport, seen } = fake(() => {
    n++
    return n === 1 ? { status: 429, body: { ok: false, error: 'ratelimited' } } : { body: { ok: true } }
  })
  const env = { SLACK_COLLECTOR_USER_TOKEN: `${USER_TOKEN}-unknown-30s` }
  const t0 = 1_700_000_000_000
  const first = slackRow(await collectorStatusLive(env, { transport, now: new Date(t0) }))
  assert.equal(first.live?.state, 'unknown')
  const second = slackRow(await collectorStatusLive(env, { transport, now: new Date(t0 + 29_000) }))
  assert.equal(second.live?.state, 'unknown')
  assert.equal(seen.length, 1)
  const third = slackRow(await collectorStatusLive(env, { transport, now: new Date(t0 + 30_000) }))
  assert.equal(third.live?.state, 'ok')
  assert.equal(seen.length, 2)
})

test('Slack 연결 상태: 같은 토큰 확인이 진행 중이면 동시에 불러도 transport 는 한 번만 부른다', async () => {
  let calls = 0
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const transport: Transport = async () => {
    calls++
    await gate
    return { status: 200, headers: {}, body: { ok: true } }
  }
  const env = { SLACK_COLLECTOR_USER_TOKEN: `${USER_TOKEN}-inflight` }
  const p1 = collectorStatusLive(env, { transport })
  const p2 = collectorStatusLive(env, { transport })
  release()
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(calls, 1)
  assert.deepEqual(slackRow(r1).live, { state: 'ok' })
  assert.deepEqual(slackRow(r2).live, { state: 'ok' })
})

test('Slack 연결 상태: 응답 없는 transport 는 시간 제한 뒤 unknown(시간 초과)으로 끝난다', async () => {
  const hanging: Transport = () => new Promise(() => {})
  const env = { SLACK_COLLECTOR_USER_TOKEN: `${USER_TOKEN}-timeout` }
  const status = await collectorStatusLive(env, { transport: hanging, ttlMs: 0, timeoutMs: 30 } as Parameters<typeof collectorStatusLive>[1])
  const row = slackRow(status)
  assert.equal(row.live?.state, 'unknown')
  assert.match(row.live?.state === 'unknown' ? row.live.reason : '', /시간 초과/)
  assert.equal(row.ready, true)
})
