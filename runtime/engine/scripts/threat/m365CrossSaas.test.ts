// M365 끝점 Cross-SaaS 일반화 탐지 룰 TDD 시험 (하드코딩 없이 그래프·권한 투영·벤더 간선·상태 대조 검증)
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildEvidenceStore, buildGraphStoreV2 } from '../../src/data/datasetStore'
import { EdgeIndex } from '../../src/detection/v2/engine/edges'
import { judgeGraphFromIndex } from '../../src/detection/threat/fromIndex'
import { judge } from '../../src/detection/threat/judge'
import type { FixtureObject } from '../../src/model/object'
import type { FixtureRelation } from '../../src/model/relation'
import type { IdentityLink } from '../../src/model/link'

const mkObj = (
  fixture_key: string,
  provider: string,
  object_type: string,
  interfaces: string[],
  properties: Record<string, unknown> = {},
  identifiers: Record<string, unknown> = {},
): FixtureObject => ({
  fixture_key,
  canonical: {
    provider,
    object_type,
    interfaces,
    display_name: fixture_key,
    properties,
    identifiers: { id: fixture_key, ...identifiers },
  },
} as unknown as FixtureObject)

const mkRel = (
  relation_type: string,
  source: string,
  target: string,
  properties: Record<string, unknown> = {},
  role?: { name: string },
): FixtureRelation => ({
  fixture_key: `R|${relation_type}|${source}|${target}|${role?.name ?? ''}`,
  canonical: {
    relation_type,
    references: {
      source: { value: source },
      target: { value: target },
      ...(role ? { role: { provider: 'test', object_type: null, kind: 'name_key', value: role.name } } : {}),
    },
    properties: { basis: 'stated', ...properties },
  },
} as unknown as FixtureRelation)

function runJudge(objects: FixtureObject[], relations: FixtureRelation[], links: IdentityLink[] = []) {
  const graph = buildGraphStoreV2(objects, relations, links)
  const ix = new EdgeIndex(graph, buildEvidenceStore([], []))
  const g = judgeGraphFromIndex(ix)
  return { graph, g, result: judge(g) }
}

test('1. GitHub Actions OIDC -> M365 FederatedIdentityCredential -> Application -> ServicePrincipal 권한 투영 (SC-M365-23, 24)', () => {
  const objects: FixtureObject[] = [
    mkObj('GH-ORG', 'github', 'Organization', ['Tenant']),
    mkObj('GH-DEV', 'github', 'User Account', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('GH-REPO', 'github', 'Repository', ['Resource'], { full_name: 'acme/deploy-ops' }),
    mkObj('M365-TENANT', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-GRAPH-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: '00000003-0000-0000-c000-000000000000', displayName: 'Microsoft Graph' }),
    mkObj('M365-APP', 'microsoft', 'Application', ['Integration'], { appId: 'app-oidc-1', displayName: 'Deploy OIDC App' }),
    mkObj('M365-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: 'app-oidc-1', principal_kind: 'service', account_state: 'active' }),
    mkObj('M365-FIC', 'microsoft', 'FederatedIdentityCredential', ['Credential'], {
      issuer: 'https://token.actions.githubusercontent.com',
      subject: 'repo:acme/deploy-ops:ref:refs/heads/main',
      app_id: 'M365-APP',
    }),
    mkObj('M365-ARA', 'microsoft', 'AppRoleAssignment', ['Assignment'], {
      principal_id: 'M365-SP',
      principal_type: 'ServicePrincipal',
      resource_id: 'M365-GRAPH-SP',
      app_role_value: 'Application.ReadWrite.All',
    }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'Finance Site' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'GH-DEV', 'GH-ORG'),
    mkRel('contained_in', 'GH-REPO', 'GH-ORG'),
    mkRel('has_role_on', 'GH-DEV', 'GH-REPO', {}, { name: 'write' }),
    mkRel('contained_in', 'M365-APP', 'M365-TENANT'),
    mkRel('contained_in', 'M365-SP', 'M365-TENANT'),
    mkRel('contained_in', 'M365-SITE', 'M365-TENANT'),
    mkRel('contained_in', 'M365-FIC', 'M365-APP'),
    mkRel('authenticates_with', 'M365-APP', 'M365-FIC'),
    mkRel('acts_as', 'M365-APP', 'M365-SP'),
    mkRel('has_role_on', 'M365-SP', 'M365-GRAPH-SP', { via_assignment: 'M365-ARA' }, { name: 'Application.ReadWrite.All' }),
  ]
  const { result } = runJudge(objects, relations)
  const devM365 = result.threats.filter(t => t.person === 'GH-DEV' && (t.target === 'M365-TENANT' || t.target === 'M365-SITE' || t.target === 'M365-APP'))
  assert.ok(devM365.length > 0, `GitHub 개발자가 OIDC 를 통해 M365 권한을 얻는 위협이 잡혀야 한다. 실제: ${JSON.stringify(result.threats)}`)
})

test('2. M365 OAuth2PermissionGrant 권한 투영 -> 외부 자동화가 위임 동의로 M365 테넌트 자원 접근 (SC-M365-19, 39, 52)', () => {
  const objects: FixtureObject[] = [
    mkObj('SL-TEAM', 'slack', 'team', ['Tenant']),
    mkObj('SL-USER', 'slack', 'user', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('SL-WF', 'slack', 'workflow', ['Automation'], { displayName: 'Shared M365 Workflow' }),
    mkObj('M365-TENANT', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-GRAPH-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: '00000003-0000-0000-c000-000000000000' }),
    mkObj('M365-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { principal_kind: 'service', account_state: 'active' }),
    mkObj('M365-OAUTH', 'microsoft', 'OAuth2PermissionGrant', ['Assignment'], {
      client_id: 'M365-SP',
      resource_id: 'M365-GRAPH-SP',
      consent_type: 'AllPrincipals',
      scope: 'Files.ReadWrite.All Sites.ReadWrite.All',
    }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'Confidential Site' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'SL-USER', 'SL-TEAM'),
    mkRel('contained_in', 'SL-WF', 'SL-TEAM'),
    mkRel('triggered_by', 'SL-WF', 'SL-USER'),
    mkRel('runs_as', 'SL-WF', 'M365-SP'),
    mkRel('contained_in', 'M365-SP', 'M365-TENANT'),
    mkRel('contained_in', 'M365-SITE', 'M365-TENANT'),
    mkRel('has_role_on', 'M365-SP', 'M365-GRAPH-SP', { via_assignment: 'M365-OAUTH', permissions: ['Files.ReadWrite.All', 'Sites.ReadWrite.All'] }, { name: 'Files.ReadWrite.All Sites.ReadWrite.All' }),
  ]
  const { result } = runJudge(objects, relations)
  const hits = result.threats.filter(t => t.person === 'SL-USER' && (t.target === 'M365-TENANT' || t.target === 'M365-SITE'))
  assert.ok(hits.length > 0, `OAuth2PermissionGrant 권한이 M365 테넌트/자원으로 투영돼야 한다. 실제: ${JSON.stringify(result.threats)}`)
})

test('3. M365 Domain 조직 경계 + MessageRule 외부 자동 전달 데이터 반출 탐지 및 내부 전달 오탐 방지 (M365-RES-19, SC-M365-15, 49)', () => {
  const objects: FixtureObject[] = [
    mkObj('M365-TENANT', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-DOM', 'microsoft', 'Domain', ['Tenant'], { domain_name: 'corp.example', isVerified: true }),
    mkObj('M365-USER', 'microsoft', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active', userPrincipalName: 'alice@corp.example' }),
    mkObj('M365-RULE-EXT', 'microsoft', 'MessageRule', ['Automation'], {
      displayName: 'Forward Out',
      isEnabled: true,
      user_id: 'M365-USER',
      forwards: ['leak@outside-evil.example'],
    }),
    mkObj('M365-RULE-INT', 'microsoft', 'MessageRule', ['Automation'], {
      displayName: 'Forward Internal',
      isEnabled: true,
      user_id: 'M365-USER',
      forwards: ['archive@corp.example'],
    }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'M365-DOM', 'M365-TENANT'),
    mkRel('member_of', 'M365-USER', 'M365-TENANT'),
    mkRel('contained_in', 'M365-RULE-EXT', 'M365-USER'),
    mkRel('runs_as', 'M365-RULE-EXT', 'M365-USER'),
    mkRel('contained_in', 'M365-RULE-INT', 'M365-USER'),
    mkRel('runs_as', 'M365-RULE-INT', 'M365-USER'),
  ]
  const { result } = runJudge(objects, relations)
  const exfil = result.threats.filter(t => t.types.includes('데이터 반출'))
  assert.equal(exfil.length, 1, `외부 도메인 전달만 정확히 1건 데이터 반출로 잡혀야 한다. 실제: ${JSON.stringify(result.threats)}`)
  assert.ok(exfil[0].person.includes('outside-evil.example') || exfil[0].target.includes('M365-USER'))
})

test('5. Salesforce NamedCredential(graph.microsoft.com) -> M365 ServicePrincipal 권한 투영 (SC-M365-42)', () => {
  const objects: FixtureObject[] = [
    mkObj('SF-ORG', 'salesforce', 'Organization', ['Tenant']),
    mkObj('SF-DEV', 'salesforce', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('SF-NC', 'salesforce', 'NamedCredential', ['Automation', 'Endpoint'], { endpoint: 'https://graph.microsoft.com/v1.0' }),
    mkObj('M365-TENANT', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: 'sf-connector-app', principal_kind: 'service', account_state: 'active' }),
    mkObj('M365-ARA', 'microsoft', 'AppRoleAssignment', ['Assignment'], {
      principal_id: 'M365-SP',
      principal_type: 'ServicePrincipal',
      app_role_value: 'Sites.ReadWrite.All',
    }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'Legal Docs' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'SF-DEV', 'SF-ORG'),
    mkRel('contained_in', 'SF-NC', 'SF-ORG'),
    mkRel('triggered_by', 'SF-NC', 'SF-DEV'),
    mkRel('contained_in', 'M365-SP', 'M365-TENANT'),
    mkRel('contained_in', 'M365-SITE', 'M365-TENANT'),
  ]
  const { result } = runJudge(objects, relations)
  const hits = result.threats.filter(t => t.person === 'SF-DEV' && (t.target === 'M365-SITE' || t.target === 'M365-TENANT'))
  assert.ok(hits.length > 0, `Salesforce NamedCredential -> M365 Graph 경로가 잡혀야 한다. 실제: ${JSON.stringify(result.threats)}`)
})

test('6. 11-24 M365 실측본(norm-20261125b) 대상 일반 룰 회귀 검증', () => {
  const dir = 'C:/Users/twyeo/bob/aegi/threat-m365/norm-20261125b'
  if (!fs.existsSync(dir)) return
  const read = (f: string) => fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : []
  const objs = read('objects.json')
  const rels = read('relations.json')
  const links = read('links.json')
  const { result } = runJudge(objs, rels, links)
  assert.ok(result.threats.length >= 1, '기존 실측 판정이 유지돼야 한다')
})

test('9. 실제 수집 모양 Endpoint {host, sha256} 의 Salesforce NamedCredential 도 M365 경로로 잡는다 (SC-M365-42)', () => {
  const objects: FixtureObject[] = [
    mkObj('SF-ORG', 'salesforce', 'Organization', ['Tenant']),
    mkObj('SF-DEV', 'salesforce', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    // 수집기는 엔드포인트를 주소 대신 host 와 지문으로만 남긴다
    mkObj('SF-NC', 'salesforce', 'NamedCredential', ['Automation', 'Endpoint'], { Endpoint: { host: 'graph.microsoft.com', sha256: 'abc' } }),
    mkObj('M365-TENANT', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: 'sf-connector-app', principal_kind: 'service', account_state: 'active' }),
    mkObj('M365-ARA', 'microsoft', 'AppRoleAssignment', ['Assignment'], { principal_id: 'M365-SP', principal_type: 'ServicePrincipal', app_role_value: 'Sites.ReadWrite.All' }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'Legal Docs' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'SF-DEV', 'SF-ORG'),
    mkRel('contained_in', 'SF-NC', 'SF-ORG'),
    mkRel('triggered_by', 'SF-NC', 'SF-DEV'),
    mkRel('contained_in', 'M365-SP', 'M365-TENANT'),
    mkRel('contained_in', 'M365-SITE', 'M365-TENANT'),
  ]
  const { result } = runJudge(objects, relations)
  const hits = result.threats.filter(t => t.person === 'SF-DEV' && (t.target === 'M365-SITE' || t.target === 'M365-TENANT'))
  assert.ok(hits.length > 0, `host 객체 모양 Endpoint 도 잡혀야 한다. 실제: ${JSON.stringify(result.threats)}`)
})
