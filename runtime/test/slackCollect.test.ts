import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { handleOAuthCallback, lookupSlackWorkspaceTeamId, startOAuth } from '../src/oauth.ts'
import { HttpLayer, type Transport } from '../engine/scripts/collect/lib/http'
import { Runner } from '../engine/scripts/collect/lib/runner'
import { CollectStore } from '../engine/scripts/collect/lib/store'
import { slackCalls, SLACK_AUDIT_MAX_RETRY_429 } from '../engine/scripts/collect/providers/slack'
import { slackApiBase, slackApiBaseWarning } from '../engine/scripts/collect/lib/auth'
import { ensureSlackConfigToken } from '../engine/scripts/collect/lib/slackConfigToken'
import { SOURCES, trustedHost } from '../engine/scripts/collect/api-list/sources'

const ok = (body: Record<string, unknown>) => ({ status: 200, headers: {}, body: { ok: true, ...body } })

const teams = (...ids: string[]): Transport => async req => {
  assert.doesNotMatch(req.url, /admin\.teams\.list/)
  return ok({ teams: ids.map(id => ({ id, name: `ws-${id}` })) })
}

test('워크스페이스 탐지: 앱이 추가된 곳이 하나면 고르고, 여러 개면 정해 둔 값만 쓴다', async () => {
  assert.equal((await lookupSlackWorkspaceTeamId('xoxp-x', '', teams('T2'))).teamId, 'T2')

  const many = await lookupSlackWorkspaceTeamId('xoxp-x', '', teams('T1', 'T2'))
  assert.equal(many.teamId, undefined)
  assert.equal(many.candidates?.length, 2)
  assert.match(many.reason ?? '', /ws-T2=T2/)

  assert.equal((await lookupSlackWorkspaceTeamId('xoxp-x', '', teams('T1', 'T2'), 'T2')).teamId, 'T2')
})

test('워크스페이스 탐지: auth.teams.list 를 못 쓰는 일반 워크스페이스 토큰은 auth.test 를 쓴다', async () => {
  const found = await lookupSlackWorkspaceTeamId('', 'xoxb-x', async req => req.url.includes('auth.test')
    ? ok({ team_id: 'T9' })
    : { status: 200, headers: {}, body: { ok: false, error: 'not_allowed_token_type' } })
  assert.deepEqual(found, { teamId: 'T9', source: 'auth.test' })
})

async function collect(callIds: string[], enterpriseId: string, transport: Transport) {
  const config = { since: '2026-01-01T00:00:00Z', slack: { teamId: 'T1', enterpriseId } }
  const creds = { get: () => 'xoxp-test', has: () => true }
  const calls = slackCalls({ config, creds, transport } as never).filter(c => callIds.includes(c.id))
  const runner = new Runner({
    store: new CollectStore(null, 'run-slack'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: config.since, until: '2026-01-03T00:00:00Z' },
  })
  const run = await runner.runAll(calls, { only: null, calls: null, full: true })
  return new Map(run.calls.map(c => [c.call_id, c]))
}

test('SL-08: 조직 id 가 설정에 없으면 빈 값을 보내지 않고 auth.test 값을 쓴다', async () => {
  const urls: URL[] = []
  const transport: Transport = async req => {
    urls.push(new URL(req.url))
    if (req.url.includes('auth.test')) return ok({ enterprise_id: 'E1' })
    if (req.url.includes('team.info')) return ok({ team: { id: 'T1', enterprise_id: 'E1' } })
    return ok({ teams: [], approved_apps: [], restricted_apps: [] })
  }
  await collect(['SL-00', 'SL-08'], '', transport)
  const approved = urls.filter(u => u.pathname.endsWith('admin.apps.approved.list'))
  assert.deepEqual(approved.map(u => u.searchParams.get('team_id') ?? u.searchParams.get('enterprise_id')), ['T1', 'E1'])

  urls.length = 0
  await collect(['SL-08'], '', transport)
  assert.equal(urls.filter(u => u.searchParams.get('enterprise_id') === '').length, 0)
})

test('SL-05: 봇이 없는 채널이 많아도 사유는 채널 수만 짧게 남기고, 채널 id 는 기록에 앞 20개만 둔다 (#192)', async () => {
  const channels = Array.from({ length: 50 }, (_, i) => ({ id: `C${String(i).padStart(3, '0')}`, name: `ch-${i}`, is_member: false }))
  const transport: Transport = async req => {
    if (req.url.includes('conversations.list')) return ok({ channels })
    if (req.url.includes('admin.conversations.search')) return ok({ conversations: [] })
    return ok({ messages: [] })
  }
  const calls = await collect(['SL-03', 'SL-05'], 'E1', transport)
  const sl05 = calls.get('SL-05')!
  assert.equal(sl05.completeness, 'partial')
  assert.equal(sl05.record_count, 0)
  assert.deepEqual(sl05.reasons, ['bot_not_member:channels=50/50'])
  const note = sl05.notes.find(n => n.startsWith('bot_not_member_channels:'))
  assert.ok(note, sl05.notes.join('\n'))
  assert.match(note, /^bot_not_member_channels:C000,C001,.*,C019 외 30개$/)
})

test('SL-11: 429 가 안 풀리면 받은 감사 로그를 partial 로 남기고, 받은 것이 없으면 실패한다', async () => {
  let logRequests = 0
  const limited = (allowed: number): Transport => async req => {
    if (!req.url.includes('/logs?')) return ok({ actions: {} })
    logRequests++
    return logRequests <= allowed
      ? { status: 200, headers: {}, body: { entries: [{ id: 'a', date_create: 1767225700 }] } }
      : { status: 429, headers: { 'retry-after': '1' }, body: { ok: false, error: 'ratelimited' } }
  }
  const some = (await collect(['SL-11'], 'E1', limited(1))).get('SL-11')!
  assert.equal(some.completeness, 'partial')
  assert.match(some.reasons.join(), /audit_rate_limited:complete_before:2026-01-02T00:00:00/)
  assert.equal(logRequests, 1 + 1 + SLACK_AUDIT_MAX_RETRY_429)

  logRequests = 0
  const none = (await collect(['SL-11'], 'E1', limited(0))).get('SL-11')!
  assert.equal(none.completeness, 'failed')
})

test('OAuth 재연결: 직접 정한 SLACK_TEAM_ID 는 목록에 있으면 그대로, 없으면 비운다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-slack-reauth-'))
  try {
    const reconnect = async (current: string) => {
      const env: Record<string, string> = { SLACK_TEAM_ID: current }
      const started = startOAuth({ provider: 'slack', clientId: '1.2', clientSecret: 'test-secret', scopes: ['users:read'] }, { port: 5199, env })
      await handleOAuthCallback(new URLSearchParams({ code: 'c', state: new URL(started.authorizeUrl).searchParams.get('state')! }), {
        port: 5199,
        env,
        envFile: path.join(dir, '.env'),
        transport: async req => req.url.includes('oauth.v2.access')
          ? ok({ authed_user: { access_token: 'xoxp-test' }, enterprise: { id: 'E1' }, team: null })
          : ok({ teams: [{ id: 'T1' }, { id: 'T2' }] }),
      })
      return env.SLACK_TEAM_ID
    }
    assert.equal(await reconnect('T2'), 'T2')
    assert.equal(await reconnect('TOLD'), undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const GATEWAY = 'https://gateway.example.test/slack-api'

async function withSlackBase<T>(value: string | undefined, fn: () => Promise<T> | T): Promise<T> {
  const before = process.env.AEGI_SLACK_API_BASE
  if (value === undefined) delete process.env.AEGI_SLACK_API_BASE
  else process.env.AEGI_SLACK_API_BASE = value
  try {
    return await fn()
  } finally {
    if (before === undefined) delete process.env.AEGI_SLACK_API_BASE
    else process.env.AEGI_SLACK_API_BASE = before
  }
}

test('AEGI_SLACK_API_BASE: 비면 기본 주소, 끝의 / 는 떼고, http(s) 주소가 아니면 오류(값은 문장에 적지 않는다)', () => {
  assert.equal(slackApiBase({}), 'https://slack.com/api')
  assert.equal(slackApiBase({ AEGI_SLACK_API_BASE: '  ' }), 'https://slack.com/api')
  assert.equal(slackApiBase({ AEGI_SLACK_API_BASE: `${GATEWAY}//` }), GATEWAY)
  assert.equal(slackApiBase({ AEGI_SLACK_API_BASE: 'http://127.0.0.1:8080/api' }), 'http://127.0.0.1:8080/api')
  assert.throws(() => slackApiBase({ AEGI_SLACK_API_BASE: 'not a url' }), /AEGI_SLACK_API_BASE/)
  assert.throws(() => slackApiBase({ AEGI_SLACK_API_BASE: 'ftp://gateway.example.test/api' }), /http/)
  assert.throws(() => slackApiBase({ AEGI_SLACK_API_BASE: 'https://user:pw@gateway.example.test/api' }), (err: Error) => !/pw/.test(err.message))
})

test('AEGI_SLACK_API_BASE: http: 주소면 경고를 돌려주되 막지는 않는다', () => {
  assert.equal(slackApiBase({ AEGI_SLACK_API_BASE: 'http://gateway.example.test/api' }), 'http://gateway.example.test/api')
  const warn = slackApiBaseWarning({ AEGI_SLACK_API_BASE: 'http://gateway.example.test/api' })
  assert.ok(warn && /평문/.test(warn) && /게이트웨이/.test(warn), `warn=${warn}`)
  assert.equal(slackApiBaseWarning({ AEGI_SLACK_API_BASE: 'https://gateway.example.test/api' }), null)
  assert.equal(slackApiBaseWarning({}), null)
})

test('AEGI_SLACK_API_BASE: 수집 호출과 수집 API 목록 호스트 검사가 그 주소를 쓴다', async () => {
  await withSlackBase(GATEWAY, async () => {
    const urls: string[] = []
    const transport: Transport = async req => {
      urls.push(req.url)
      return ok({ teams: [], team_id: 'T1' })
    }
    await collect(['SL-00'], 'E1', transport)
    assert.ok(urls.length > 0)
    assert.ok(urls.every(u => u.startsWith(`${GATEWAY}/`) || u.startsWith('https://api.slack.com/audit/')), urls.join('\n'))
    assert.ok(urls.some(u => u.startsWith(`${GATEWAY}/`)))
    assert.equal(trustedHost('slack', 'gateway.example.test'), true)
    assert.equal(trustedHost('slack', 'slack.com'), true)
    assert.equal(trustedHost('slack', 'evil.example.test'), false)
    assert.equal(SOURCES.slack_docs_methods.base, GATEWAY)
  })
  await withSlackBase(undefined, () => {
    assert.equal(trustedHost('slack', 'gateway.example.test'), false)
    assert.equal(SOURCES.slack_docs_methods.base, 'https://slack.com/api')
  })
})

test('AEGI_SLACK_API_BASE: 워크스페이스 탐지, 설정 토큰 확인·갱신, 토큰 교환 요청이 그 주소로 간다', async () => {
  const urls: string[] = []
  const record: Transport = async req => {
    urls.push(req.url)
    return ok({ team_id: 'T9', teams: [], token: 'xoxe.xoxp-1-new', refresh_token: 'xoxe-1-new', exp: 1790000000 })
  }
  await lookupSlackWorkspaceTeamId('xoxp-x', '', record, '', { AEGI_SLACK_API_BASE: GATEWAY })
  assert.ok(urls.length > 0 && urls.every(u => u.startsWith(`${GATEWAY}/`)), urls.join('\n'))

  urls.length = 0
  const env: Record<string, string> = { SLACK_CLIENT_ID: '1.2', SLACK_CLIENT_SECRET: 'test-secret', AEGI_SLACK_API_BASE: GATEWAY }
  const started = startOAuth({ provider: 'slack', clientId: '1.2', clientSecret: 'test-secret', scopes: ['users:read'] }, { port: 5199, env })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-slack-base-'))
  try {
    await handleOAuthCallback(new URLSearchParams({ code: 'c', state: new URL(started.authorizeUrl).searchParams.get('state')! }), {
      port: 5199, env, envFile: path.join(dir, '.env'),
      transport: async req => {
        urls.push(req.url)
        return req.url.includes('oauth.v2.access') ? ok({ authed_user: { access_token: 'xoxp-test' }, team: { id: 'T1' } }) : ok({ team_id: 'T1' })
      },
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  assert.ok(urls.some(u => u === `${GATEWAY}/oauth.v2.access`), urls.join('\n'))

  await withSlackBase(GATEWAY, async () => {
    urls.length = 0
    const creds = { get: (k: string) => (k === 'SLACK_CONFIG_TOKEN' ? 'xoxe.xoxp-1-old' : k === 'SLACK_CONFIG_REFRESH_TOKEN' ? 'xoxe-1-refresh' : undefined), setMany: async () => undefined }
    await ensureSlackConfigToken(creds as never, async req => { urls.push(req.url); return req.url.includes('auth.test') ? { status: 200, headers: {}, body: { ok: false, error: 'token_expired' } } : ok({ token: 'xoxe.xoxp-1-new', refresh_token: 'xoxe-1-new', exp: 1790000000 }) })
    assert.deepEqual(urls, [`${GATEWAY}/auth.test`, `${GATEWAY}/tooling.tokens.rotate`])
  })
})

test('AEGI_SLACK_API_BASE: 잘못된 값이면 Slack 호출은 skipped(slack_api_base_invalid), 다른 provider 는 실행되고, trustedHost·OAuth 는 던지지 않는다', async () => {
  await withSlackBase('slack-gw.corp.example/api', async () => {
    assert.equal(trustedHost('slack', 'slack.com'), true)
    assert.equal(trustedHost('slack', 'slack-gw.corp.example'), false)

    let otherRan = false
    const config = { since: '2026-01-01T00:00:00Z', slack: { teamId: 'T1', enterpriseId: 'E1' } }
    const creds = { get: () => 'xoxp-test', has: () => true }
    const transport: Transport = async () => { throw new Error('Slack transport should not be called') }
    const calls = slackCalls({ config, creds, transport } as never).slice(0, 2)
    calls.push({
      id: 'OTHER-01',
      provider: 'github' as never,
      title: 'other',
      credential: 'CRED-GH-01',
      run: async () => { otherRan = true },
    })
    const runner = new Runner({
      store: new CollectStore(null, 'run-slack-invalid-base'),
      http: new HttpLayer({ transport, retryDelayMs: 0 }),
      period: { since: config.since, until: '2026-01-03T00:00:00Z' },
    })
    const run = await runner.runAll(calls, { only: null, calls: null, full: true })
    const byId = new Map(run.calls.map(c => [c.call_id, c]))
    assert.equal(byId.get('SL-00')?.completeness, 'skipped')
    assert.ok(byId.get('SL-00')?.reasons.includes('slack_api_base_invalid'))
    assert.equal(byId.get('SL-01')?.completeness, 'skipped')
    assert.ok(byId.get('SL-01')?.reasons.includes('slack_api_base_invalid'))
    assert.equal(otherRan, true)
    assert.equal(byId.get('OTHER-01')?.completeness, 'full')

    const teamRes = await lookupSlackWorkspaceTeamId('xoxp-x', '', transport, '', { AEGI_SLACK_API_BASE: 'slack-gw.corp.example/api' })
    assert.equal(teamRes.teamId, undefined)
    assert.match(teamRes.reason ?? '', /AEGI_SLACK_API_BASE/)

    const env: Record<string, string> = { SLACK_CLIENT_ID: '1.2', SLACK_CLIENT_SECRET: 'test-secret', AEGI_SLACK_API_BASE: 'slack-gw.corp.example/api' }
    const started = startOAuth({ provider: 'slack', clientId: '1.2', clientSecret: 'test-secret', scopes: ['users:read'] }, { port: 5199, env })
    const cb = await handleOAuthCallback(new URLSearchParams({ code: 'c', state: new URL(started.authorizeUrl).searchParams.get('state')! }), {
      port: 5199, env, transport,
    })
    assert.equal(cb.ok, false)
    assert.equal(cb.status, 400)
    assert.match(cb.error ?? '', /AEGI_SLACK_API_BASE/)
  })
})
