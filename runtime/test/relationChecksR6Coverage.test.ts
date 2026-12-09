import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceStore, buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { EdgeIndex } from '../engine/src/detection/v2/engine/edges.ts'
import type { CoverageFile } from '../engine/src/detection/v2/engine/types.ts'
import type { FixtureObject } from '../engine/src/model/object.ts'
import type { FixtureRelation } from '../engine/src/model/relation.ts'
import type { IdentityLink } from '../engine/src/model/link.ts'
import { evaluateR6, type CheckTarget } from '../engine/scripts/standards/relation_checks.ts'

// 인증 수단 호출(Okta OK-04)이 시간 상한·중지·권한으로 끝까지 돌지 못하면, 수단이 안 보이는 사람은
// 「없음」이 아니라 「못 봄」이다. 이때 R6 는 fail 대신 not_collected 를 내야 한다.

const mkObj = (fixture_key: string, provider: string, object_type: string, interfaces: string[], properties: Record<string, unknown>): FixtureObject => ({
  fixture_key,
  canonical: {
    provider,
    object_type,
    interfaces,
    properties,
    identifiers: { primary: ['id'], id: { value: fixture_key } },
    source: { observations: ['obs-1'] },
  },
} as unknown as FixtureObject)

const mkRel = (relation_type: string, source: string, target: string): FixtureRelation => ({
  fixture_key: `R|${relation_type}|${source}|${target}`,
  canonical: {
    provider: source.split(':')[0],
    relation_type,
    references: { source: { value: source }, target: { value: target } },
    properties: { basis: 'stated' },
  },
} as unknown as FixtureRelation)

const RULES = {
  common: { inactive_states: ['suspended', 'deprovisioned', 'deleted'] },
  patterns: { R6: {} },
  tables: {
    no_mfa_data: ['slack', 'atlassian', 'github'],
    mfa_factors: [
      { provider: 'okta', object_type: 'UserFactor', status_path: 'status', status_ok: ['ACTIVE'] },
      { provider: 'okta', object_type: 'AuthenticatorMethodBase', status_path: 'status', status_ok: ['ACTIVE'] },
    ],
    mfa_properties: [{ provider: 'gws', object_type: 'User', path: 'isEnrolledIn2Sv', values: [true] }],
    mfa_policies: [{ provider: 'okta', object_type: 'Policy', path: 'type', values: ['MFA_ENROLL'] }],
    sso_delegation: [{ provider: 'salesforce', sso_object: 'SamlSsoConfig', idp: 'okta' }],
  },
}

function graphOf() {
  const objects: FixtureObject[] = [
    mkObj('okta:Tenant:t1', 'okta', 'Tenant', ['Tenant'], { name: 'okta' }),
    // u1 은 수단을 받았고, u2 는 수단이 안 보인다(받기 전에 끊겼거나 정말 없음)
    mkObj('okta:User:u1', 'okta', 'User', ['Principal'], { name: 'u1', email: 'u1@example.test', account_state: 'active' }),
    mkObj('okta:User:u2', 'okta', 'User', ['Principal'], { name: 'u2', email: 'u2@example.test', account_state: 'active' }),
    mkObj('okta:UserFactor:f1', 'okta', 'UserFactor', ['Credential'], { status: 'ACTIVE' }),
    mkObj('salesforce:Tenant:t1', 'salesforce', 'Tenant', ['Tenant'], { name: 'sf' }),
    mkObj('salesforce:SamlSsoConfig:sso1', 'salesforce', 'SamlSsoConfig', ['Integration'], { name: 'Okta SSO' }),
    mkObj('salesforce:User:s2', 'salesforce', 'User', ['Principal'], { name: 's2', email: 'u2@example.test', account_state: 'active' }),
  ]
  const relations: FixtureRelation[] = [mkRel('authenticates_with', 'okta:User:u1', 'okta:UserFactor:f1')]
  const links: IdentityLink[] = []
  const graph = buildGraphStoreV2(objects, relations, links)
  return { graph, ix: new EdgeIndex(graph, buildEvidenceStore([], [])), links }
}

const coverage = (okta04: string | null): CoverageFile => ({
  format: 'aegi-coverage/v1',
  calls: [
    { provider: 'okta', call_id: 'OK-02', completeness: 'full' },
    ...(okta04 ? [{ provider: 'okta', call_id: 'OK-04', completeness: okta04, reasons: okta04 === 'full' ? [] : ['time_limit:120'] }] : []),
  ],
})

const targetOf = (targets: CheckTarget[], key: string) => targets.find(t => t.key === key)

test('R6: OK-04 가 partial 이면 수단이 안 보이는 Okta 사람은 fail 이 아니라 not_collected', () => {
  const { graph, ix, links } = graphOf()
  const item = evaluateR6(graph, ix, { links, coverage: coverage('partial') }, RULES, 'okta', 't')
  assert.equal(targetOf(item.targets, 'okta:User:u1')?.status, 'pass')
  const u2 = targetOf(item.targets, 'okta:User:u2')
  assert.equal(u2?.status, 'not_collected')
  assert.match(String(u2?.value), /OK-04 partial/)
  assert.notEqual(item.status, 'fail')
})

test('R6: OK-04 가 skipped 거나 기록이 없으면(시작 전에 끊김) 역시 not_collected', () => {
  for (const c of ['skipped', null]) {
    const { graph, ix, links } = graphOf()
    const item = evaluateR6(graph, ix, { links, coverage: coverage(c) }, RULES, 'okta', 't')
    assert.equal(targetOf(item.targets, 'okta:User:u2')?.status, 'not_collected', `OK-04=${c}`)
  }
})

test('R6: OK-04 가 full 이면 수단이 없는 사람은 전처럼 fail', () => {
  const { graph, ix, links } = graphOf()
  const item = evaluateR6(graph, ix, { links, coverage: coverage('full') }, RULES, 'okta', 't')
  assert.equal(targetOf(item.targets, 'okta:User:u2')?.status, 'fail')
  assert.equal(item.status, 'fail')
})

test('R6: coverage 가 없는 데이터셋은 전과 같이 fail (판단 근거가 없어 바꾸지 않는다)', () => {
  const { graph, ix, links } = graphOf()
  const item = evaluateR6(graph, ix, { links }, RULES, 'okta', 't')
  assert.equal(targetOf(item.targets, 'okta:User:u2')?.status, 'fail')
})

test('R6: SSO 를 Okta 에 맡긴 SaaS 도 Okta OK-04 가 끝나지 않았으면 not_collected', () => {
  const { graph, ix, links } = graphOf()
  const partial = evaluateR6(graph, ix, { links, coverage: coverage('partial') }, RULES, 'salesforce', 't')
  assert.equal(targetOf(partial.targets, 'salesforce:User:s2')?.status, 'not_collected')
  const full = evaluateR6(graph, ix, { links, coverage: coverage('full') }, RULES, 'salesforce', 't')
  assert.equal(targetOf(full.targets, 'salesforce:User:s2')?.status, 'fail')
})
