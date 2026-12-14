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
