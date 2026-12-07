// Cross-SaaS 위협 시나리오 판정 룰 V2 시험 (aegi-knowledge PR #383·384·393·397·401·403·406)
// 각 시나리오가 ThreatV2(snap_findings rule_id 'threat-v2') 형태로 판정·묶기·조치 지점까지 생성되는지 검증한다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceStore, buildGraphStoreV2 } from '../../src/data/datasetStore'
import { EdgeIndex } from '../../src/detection/v2/engine/edges'
import { outsideAccounts } from '../../src/detection/threat/boundary'
import { judgeGraphFromIndex } from '../../src/detection/threat/fromIndex'
import { judge } from '../../src/detection/threat/judge'
import { assemble } from '../../src/detection/threat/assemble'
import { addCuts } from '../../src/detection/threat/cuts'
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

const mkStrongLink = (id: string, members: { key: string; provider: string }[]): IdentityLink => ({
  link_id: id,
  kind: 'same_person',
  level: 'resolved',
  source: { method: 'deterministic_rule', confidence: 0.99 },
  set: members.map(m => ({ object_key: m.key, provider: m.provider, match: { key: 'email', confidence: 0.99 } })),
} as unknown as IdentityLink)

function runThreatV2(objects: FixtureObject[], relations: FixtureRelation[], links: IdentityLink[] = []) {
  const graph = buildGraphStoreV2(objects, relations, links)
  const ix = new EdgeIndex(graph, buildEvidenceStore([], []))
  const outside = new Set(outsideAccounts(graph).keys())
  const g = judgeGraphFromIndex(ix, { outside })
  const judged = judge(g)
  const threatsV2 = assemble(g, judged.threats, judged.trace, undefined, judged)
  addCuts(g, threatsV2, { verify: true, callers: judged.callers })
  return { graph, g, judged, threatsV2 }
}

test('1. Cross-SaaS Shadow IAM: Okta 비활성화 뒤 남은 Salesforce·Snowflake·M365 활성 계정이 ThreatV2 비인가 접근과 데이터 반출로 판정 (SC-M365-04, SC-SF-03, SC-SNOW-03)', () => {
  const objects: FixtureObject[] = [
    mkObj('OKTA-T', 'okta', 'Tenant', ['Tenant']),
    mkObj('OKTA-EX', 'okta', 'User', ['Principal'], { principal_kind: 'human', status: 'SUSPENDED', account_state: 'suspended' }),
    mkObj('SF-T', 'salesforce', 'Organization', ['Tenant']),
    mkObj('SF-EX', 'salesforce', 'User', ['Principal'], { principal_kind: 'human', IsActive: true, account_state: 'active' }),
    mkObj('SF-OPP', 'salesforce', 'Opportunity', ['Resource'], { name: 'Enterprise Deal' }),
    mkObj('SNOW-T', 'snowflake', 'Tenant', ['Tenant']),
    mkObj('SNOW-EX', 'snowflake', 'User', ['Principal'], { principal_kind: 'human', status: 'active', account_state: 'active', rsa_public_key_fp: 'SHA256:abc' }),
    mkObj('SNOW-TBL', 'snowflake', 'Table', ['Resource'], { name: 'FINANCE_DB.LEDGER' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'OKTA-EX', 'OKTA-T'),
    mkRel('contained_in', 'SF-EX', 'SF-T'),
    mkRel('contained_in', 'SF-OPP', 'SF-T'),
    mkRel('has_role_on', 'SF-EX', 'SF-OPP', {}, { name: 'read' }),
    mkRel('contained_in', 'SNOW-EX', 'SNOW-T'),
    mkRel('contained_in', 'SNOW-TBL', 'SNOW-T'),
    mkRel('has_role_on', 'SNOW-EX', 'SNOW-TBL', {}, { name: 'read' }),
  ]
  const links = [
    mkStrongLink('link-ex-emp', [
      { key: 'OKTA-EX', provider: 'okta' },
      { key: 'SF-EX', provider: 'salesforce' },
      { key: 'SNOW-EX', provider: 'snowflake' },
    ]),
  ]

  const { threatsV2 } = runThreatV2(objects, relations, links)
  const sfThreat = threatsV2.find(t => t.targets.includes('SF-OPP') && t.primaryType === '데이터 반출' && t.types.includes('비인가 접근'))
  const snowThreat = threatsV2.find(t => t.targets.includes('SNOW-TBL') && t.primaryType === '데이터 반출' && t.types.includes('비인가 접근'))
  assert.ok(sfThreat, 'Okta 비활성화 뒤 남은 활성 Salesforce 계정의 기회 열람이 ThreatV2 비인가 접근과 데이터 반출로 나와야 한다(퇴사자는 조직 밖, 2026-12-07 결정)')
  assert.equal(sfThreat.certainty, '확정')
  assert.ok(snowThreat, 'Okta 비활성화 뒤 남은 활성 Snowflake 계정의 테이블 조회가 ThreatV2 비인가 접근과 데이터 반출로 나와야 한다(퇴사자는 조직 밖, 2026-12-07 결정)')
  assert.equal(snowThreat.certainty, '확정')
})

test('2. GWS 메일 위임(Delegate) -> 연결된 활성 M365 계정 SSPR 가로채기가 ThreatV2 로 판정 (SC-M365-13)', () => {
  const objects: FixtureObject[] = [
    mkObj('GWS-T', 'gws', 'Customer', ['Tenant'], { customerDomain: 'acme.com' }),
    mkObj('GWS-VICTIM', 'gws', 'User', ['Principal'], { principal_kind: 'human', primaryEmail: 'exec@acme.com', account_state: 'active' }),
    mkObj('GWS-DELEGATE-USER', 'gws', 'User', ['Principal'], { principal_kind: 'human', primaryEmail: 'assistant@acme.com', account_state: 'active' }),
    mkObj('GWS-DELEGATE', 'gws', 'Delegate', ['Integration'], { userKey: 'GWS-VICTIM', delegateEmail: 'assistant@acme.com' }),
    mkObj('M365-T', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-VICTIM', 'microsoft', 'User', ['Principal'], { principal_kind: 'human', userPrincipalName: 'exec@acme.com', account_state: 'active' }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'Board Confidential' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'GWS-VICTIM', 'GWS-T'),
    mkRel('contained_in', 'GWS-DELEGATE-USER', 'GWS-T'),
    mkRel('contained_in', 'GWS-DELEGATE', 'GWS-VICTIM'),
    mkRel('contained_in', 'M365-VICTIM', 'M365-T'),
    mkRel('contained_in', 'M365-SITE', 'M365-T'),
    mkRel('has_role_on', 'M365-VICTIM', 'M365-SITE', {}, { name: 'write' }),
  ]
  const links = [
    mkStrongLink('link-exec', [
      { key: 'GWS-VICTIM', provider: 'gws' },
      { key: 'M365-VICTIM', provider: 'microsoft' },
    ]),
  ]

  const { threatsV2 } = runThreatV2(objects, relations, links)
  const hit = threatsV2.find(t =>
    t.point === 'GWS-DELEGATE'
    && t.targets.includes('M365-SITE')
    && t.subjects.some(s => s.person === 'GWS-DELEGATE-USER'),
  )
  assert.ok(hit, 'GWS Delegate 를 통한 M365 계정 SSPR 가로채기가 ThreatV2 로 나와야 한다')
  assert.equal(hit.primaryType, '비인가 접근')
  assert.ok(hit.cuts && hit.cuts.length >= 1, '조치 지점(cuts)이 생성되어야 한다')
})

test('3. Snowflake GitHub Actions OIDC WIF -> SERVICE User -> DB/Table (SC-SNOW-04, SC-SNOW-29)', () => {
  const objects: FixtureObject[] = [
    mkObj('GH-ORG', 'github', 'Organization', ['Tenant']),
    mkObj('GH-DEV', 'github', 'User Account', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('GH-REPO', 'github', 'Repository', ['Resource'], { full_name: 'acme/data-pipelines' }),
    mkObj('SNOW-T', 'snowflake', 'Tenant', ['Tenant']),
    mkObj('SNOW-SVC', 'snowflake', 'User', ['Principal'], {
      principal_kind: 'service',
      type: 'SERVICE',
      account_state: 'active',
      workload_identity: {
        issuer: 'https://token.actions.githubusercontent.com',
        subject: 'repo:acme/data-pipelines:environment:prod',
      },
    }),
    mkObj('SNOW-PROD-DB', 'snowflake', 'Database', ['Resource'], { name: 'PROD_DB' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'GH-DEV', 'GH-ORG'),
    mkRel('contained_in', 'GH-REPO', 'GH-ORG'),
    mkRel('has_role_on', 'GH-DEV', 'GH-REPO', {}, { name: 'write' }),
    mkRel('contained_in', 'SNOW-SVC', 'SNOW-T'),
    mkRel('contained_in', 'SNOW-PROD-DB', 'SNOW-T'),
    mkRel('has_role_on', 'SNOW-SVC', 'SNOW-PROD-DB', {}, { name: 'write' }),
  ]

  const { threatsV2 } = runThreatV2(objects, relations)
  const hit = threatsV2.find(t =>
    t.targets.includes('SNOW-PROD-DB')
    && t.subjects.some(s => s.person === 'GH-DEV'),
  )
  assert.ok(hit, 'GitHub OIDC -> Snowflake SERVICE User WIF 경로가 ThreatV2 로 판정되어야 한다')
  assert.ok(hit.types.includes('비인가 접근'))
  assert.ok(hit.cuts && hit.cuts.length >= 1, '조치 지점(cuts)이 생성되어야 한다')
})

test('4. Salesforce NamedCredential(slack.com) -> Slack Bot 권한 투영 (SC-SF-01)', () => {
  const objects: FixtureObject[] = [
    mkObj('SF-T', 'salesforce', 'Organization', ['Tenant']),
    mkObj('SF-CS', 'salesforce', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('SF-NC', 'salesforce', 'NamedCredential', ['Credential', 'Integration'], {
      Endpoint: { host: 'slack.com', url: 'https://slack.com/api' },
    }),
    mkObj('SLACK-T', 'slack', '200.team', ['Tenant']),
    mkObj('SLACK-BOT', 'slack', 'Bot', ['Principal', 'Integration'], { principal_kind: 'service' }),
    mkObj('SLACK-CH', 'slack', 'Channel', ['Resource'], { name: 'eng-release' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'SF-CS', 'SF-T'),
    mkRel('contained_in', 'SF-NC', 'SF-T'),
    mkRel('has_role_on', 'SF-CS', 'SF-NC', {}, { name: 'write' }),
    mkRel('contained_in', 'SLACK-BOT', 'SLACK-T'),
    mkRel('contained_in', 'SLACK-CH', 'SLACK-T'),
    mkRel('has_role_on', 'SLACK-BOT', 'SLACK-CH', {}, { name: 'read' }),
  ]

  const { threatsV2 } = runThreatV2(objects, relations)
  const hit = threatsV2.find(t =>
    t.targets.includes('SLACK-CH')
    && t.subjects.some(s => s.person === 'SF-CS'),
  )
  assert.ok(hit, 'Salesforce NamedCredential -> Slack Bot -> Channel 경로가 ThreatV2 로 판정되어야 한다')
  assert.equal(hit.primaryType, '비인가 접근')
})

test('5. GitHub WorkflowRequestEndpoint(1password.com) -> 1Password ServiceAccount -> Vault (SC-1P-01, SC-1P-02)', () => {
  const objects: FixtureObject[] = [
    mkObj('GH-ORG', 'github', 'Organization', ['Tenant']),
    mkObj('GH-DEV', 'github', 'User Account', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('GH-WRE', 'github', 'WorkflowRequestEndpoint', ['Endpoint', 'Automation'], { url_host: 'my.1password.com' }),
    mkObj('OP-T', 'onepassword', 'Account', ['Tenant']),
    mkObj('OP-SA', 'onepassword', 'ServiceAccount', ['Principal'], { principal_kind: 'service' }),
    mkObj('OP-VAULT', 'onepassword', 'Vault', ['Resource'], { name: 'Prod DB Secrets' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('member_of', 'GH-DEV', 'GH-ORG'),
    mkRel('contained_in', 'GH-WRE', 'GH-ORG'),
    mkRel('has_role_on', 'GH-DEV', 'GH-WRE', {}, { name: 'write' }),
    mkRel('contained_in', 'OP-SA', 'OP-T'),
    mkRel('contained_in', 'OP-VAULT', 'OP-T'),
    mkRel('has_role_on', 'OP-SA', 'OP-VAULT', {}, { name: 'read' }),
  ]

  const { threatsV2 } = runThreatV2(objects, relations)
  const hit = threatsV2.find(t =>
    t.targets.includes('OP-VAULT')
    && t.subjects.some(s => s.person === 'GH-DEV'),
  )
  assert.ok(hit, 'GitHub Workflow -> 1Password ServiceAccount -> Vault 경로가 ThreatV2 로 판정되어야 한다')
  assert.equal(hit.primaryType, '비인가 접근')
})

test('6. Gemini Enterprise DataConnector(jira) -> 데이터 흐름 -> GCP 열람자 비인가 접근 (SC-GEM-08)', () => {
  const objects: FixtureObject[] = [
    mkObj('ATL-SITE', 'atlassian', 'Site', ['Tenant']),
    mkObj('ATL-SEC-PROJ', 'atlassian', 'Project', ['Resource'], { name: 'SEC Private Project' }),
    mkObj('GCP-PROJ', 'gcp', 'Project', ['Tenant']),
    mkObj('GCP-VIEWER', 'gcp', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('GEM-CONN', 'gcp', 'DataConnector', ['Integration', 'Resource'], { data_source: 'jira', display_name: 'Jira Cloud Connector' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'ATL-SEC-PROJ', 'ATL-SITE'),
    mkRel('contained_in', 'GCP-VIEWER', 'GCP-PROJ'),
    mkRel('contained_in', 'GEM-CONN', 'GCP-PROJ'),
    mkRel('has_role_on', 'GCP-VIEWER', 'GEM-CONN', {}, { name: 'read' }),
  ]

  const { threatsV2 } = runThreatV2(objects, relations)
  const hit = threatsV2.find(t =>
    t.targets.includes('ATL-SEC-PROJ')
    && t.subjects.some(s => s.person === 'GCP-VIEWER'),
  )
  assert.ok(hit, 'Gemini DataConnector 데이터 흐름을 통한 Jira 비인가 접근이 ThreatV2 로 판정되어야 한다')
  assert.equal(hit.primaryType, '비인가 접근')
})

test('7. Atlassian RovoConnector(SharePoint) -> M365 ServicePrincipal 권한 투영 (SC-M365-32)', () => {
  const objects: FixtureObject[] = [
    mkObj('ATL-SITE', 'atlassian', 'Site', ['Tenant']),
    mkObj('ATL-USER', 'atlassian', 'User', ['Principal'], { principal_kind: 'human', account_state: 'active' }),
    mkObj('ATL-ROVO', 'atlassian', 'RovoConnector', ['Integration', 'Automation'], { connector_type: 'sharepoint', display_name: 'Rovo SharePoint Connector' }),
    mkObj('M365-T', 'microsoft', 'Tenant', ['Tenant']),
    mkObj('M365-SP', 'microsoft', 'ServicePrincipal', ['Principal', 'Integration'], { appId: 'rovo-sp-app', principal_kind: 'service' }),
    mkObj('M365-ARA', 'microsoft', 'AppRoleAssignment', ['Assignment'], {
      principal_id: 'M365-SP',
      principal_type: 'ServicePrincipal',
      app_role_value: 'Sites.Read.All',
    }),
    mkObj('M365-SITE', 'microsoft', 'Site', ['Resource'], { displayName: 'HR Docs' }),
  ]
  const relations: FixtureRelation[] = [
    mkRel('contained_in', 'ATL-USER', 'ATL-SITE'),
    mkRel('contained_in', 'ATL-ROVO', 'ATL-SITE'),
    mkRel('has_role_on', 'ATL-USER', 'ATL-ROVO', {}, { name: 'write' }),
    mkRel('contained_in', 'M365-SP', 'M365-T'),
    mkRel('contained_in', 'M365-SITE', 'M365-T'),
  ]

  const { threatsV2 } = runThreatV2(objects, relations)
  const hit = threatsV2.find(t =>
    t.targets.includes('M365-SITE')
    && t.subjects.some(s => s.person === 'ATL-USER'),
  )
  assert.ok(hit, 'Atlassian RovoConnector -> M365 ServicePrincipal -> SharePoint Site 경로가 ThreatV2 로 판정되어야 한다')
  assert.equal(hit.primaryType, '비인가 접근')
})
