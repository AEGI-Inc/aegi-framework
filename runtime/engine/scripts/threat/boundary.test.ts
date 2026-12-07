// 조직 경계 표 시험
import test from 'node:test'
import assert from 'node:assert/strict'
import { HR_LEFT_REASON, LEFTOVER_REASON, isLeftReason, outsideAccounts } from '../../src/detection/threat/boundary'
import type { GraphStoreV2 } from '../../src/model/graph'

const obj = (key: string, provider: string, type: string, properties: Record<string, unknown>) =>
  ({ fixture_key: key, canonical: { provider, object_type: type, properties } })

function graphOf(objs: ReturnType<typeof obj>[]): GraphStoreV2 {
  const byProvider = new Map<string, unknown[]>()
  for (const o of objs) byProvider.set(o.canonical.provider, [...(byProvider.get(o.canonical.provider) ?? []), o])
  return { objectsByProvider: byProvider } as unknown as GraphStoreV2
}

test('벤더가 밝힌 게스트, 고객, 외부 워크스페이스 계정만 조직 밖', () => {
  const g = graphOf([
    obj('ws', 'slack', '200.team', { id: 'T1' }),
    obj('s-in', 'slack', '200.members[*]', { team_id: 'T1', is_restricted: false }),
    obj('s-guest', 'slack', '200.members[*]', { team_id: 'T1', is_restricted: true }),
    obj('s-connect', 'slack', '200.members[*]', { team_id: 'T9' }),
    obj('g-guest', 'gws', 'User', { isGuestUser: true }),
    obj('g-in', 'gws', 'User', { isGuestUser: false }),
    obj('a-cust', 'atlassian', 'User', { accountType: 'customer' }),
    obj('a-app', 'atlassian', 'User', { accountType: 'app' }),
    obj('sf-portal', 'salesforce', 'User', { UserType: 'CspLitePortal' }),
    obj('sf-std', 'salesforce', 'User', { UserType: 'Standard' }),
  ])
  const out = outsideAccounts(g)
  assert.deepEqual([...out.keys()].sort(), ['a-cust', 'g-guest', 's-connect', 's-guest', 'sf-portal'])
  assert.equal(out.get('s-connect'), '외부 워크스페이스')
})

test('수집한 워크스페이스를 모르면 team_id 로 정하지 않는다', () => {
  const g = graphOf([obj('s-x', 'slack', '200.members[*]', { team_id: 'T9' })])
  assert.equal(outsideAccounts(g).size, 0)
})

test('같은 Enterprise Grid 조직의 다른 워크스페이스 계정은 조직 안', () => {
  const g = graphOf([
    obj('team', 'slack', '200.team', { id: 'T1', enterprise_id: 'E1' }),
    obj('s-grid', 'slack', '200.members[*]', { team_id: 'T2', enterprise_user: { enterprise_id: 'E1' } }),
    obj('s-other', 'slack', '200.members[*]', { team_id: 'T3', enterprise_user: { enterprise_id: 'E9' } }),
  ])
  const out = outsideAccounts(g)
  assert.ok(!out.has('s-grid'))
  assert.equal(out.get('s-other'), '외부 워크스페이스')
})

// 인사 자료 퇴사자. 메일과 값은 지어낸 것이다
function hrGraph() {
  const p = (key: string, provider: string, properties: Record<string, unknown>, identifiers: Record<string, unknown> = {}) =>
    ({ fixture_key: key, canonical: { provider, object_type: 'User', interfaces: ['Principal'], properties, identifiers: { primary: ['id'], ...identifiers } } })
  const objs = [
    p('okta-a', 'okta', { login: 'A@example.test', status: 'ACTIVE', account_state: 'active' }),
    p('sf-a', 'salesforce', { IsActive: true }, { email: { value: 'a@example.test' } }),
    p('slack-a', 'slack', { account_state: 'active' }),
    p('gh-a', 'github', {}),
    p('gws-b', 'gws', { primaryEmail: 'b@example.test', suspended: true }),
    p('okta-c', 'okta', { login: 'c@example.test', account_state: 'active' }),
    p('okta-d', 'okta', { login: 'd@example.test', account_state: 'active' }),
  ]
  const links = [
    { link_id: 'L-a', level: 'resolved', set: [{ object_key: 'okta-a' }, { object_key: 'slack-a' }] },
    { link_id: 'L-a2', level: 'weak_hint', set: [{ object_key: 'okta-a' }, { object_key: 'gh-a' }] },
  ]
  return {
    objectsByProvider: new Map<string, unknown[]>(),
    objectsByKey: new Map(objs.map(o => [o.fixture_key, o])),
    linksById: new Map(links.map(l => [l.link_id, l])),
  } as unknown as GraphStoreV2
}

test('인사 자료 퇴사자: 같은 메일 계정과 강하게 이어진 계정을 퇴사 표시, 비활성 계정과 약한 연결은 뺀다', () => {
  const hr = [
    { email: 'a@example.test', left: true, terminated_at: '2026-11-24T03:53:00.000Z' },
    { email: 'b@example.test', left: true, terminated_at: '2026-11-20T00:00:00.000Z' },
    { email: 'c@example.test', left: false, terminated_at: null },
    { email: 'd@example.test', left: true, terminated_at: '2026-12-10T00:00:00.000Z' },
    { email: null, left: true, terminated_at: null },
  ]
  const out = outsideAccounts(hrGraph(), { hr, asOf: '2026-12-03T00:00:00.000Z' })
  // 대소문자가 달라도 같은 메일. IdP 가 아직 활성이어도 퇴사자. 강한 연결(Slack)은 표시, 약한 연결(GitHub)은 뺌
  assert.deepEqual([...out.keys()].sort(), ['okta-a', 'sf-a', 'slack-a'])
  assert.ok([...out.values()].every(isLeftReason))
  assert.equal(out.get('okta-a'), HR_LEFT_REASON)
  // 제때 정지된 계정(gws-b), 재직(okta-c), 퇴사 시각이 기준 뒤(okta-d)는 표시하지 않는다
  assert.ok(!out.has('gws-b') && !out.has('okta-c') && !out.has('okta-d'))
})

test('인사 자료 퇴사자: 퇴사 시각이 없거나 기준 시각을 모르면 퇴사 레코드만으로 표시하고, 인사 자료가 없으면 그대로', () => {
  const noTime = outsideAccounts(hrGraph(), { hr: [{ email: 'c@example.test', left: true, terminated_at: null }], asOf: '2026-12-03T00:00:00.000Z' })
  assert.deepEqual([...noTime.keys()], ['okta-c'])
  const noAsOf = outsideAccounts(hrGraph(), { hr: [{ email: 'd@example.test', left: true, terminated_at: '2026-12-10T00:00:00.000Z' }] })
  assert.deepEqual([...noAsOf.keys()], ['okta-d'])
  assert.equal(outsideAccounts(hrGraph()).size, 0)
  assert.ok(isLeftReason(LEFTOVER_REASON) && !isLeftReason('게스트') && !isLeftReason(undefined))
})
