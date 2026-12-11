import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Transport } from '../lib/http.ts'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-vercel-test-'))
process.env.AEGI_DATA_DIR = tmpDir
process.env.AEGI_ENV_FILE = path.join(tmpDir, 'synthetic-credentials')
const { Runner } = await import('../engine/scripts/collect/lib/runner.ts')
const { HttpLayer } = await import('../engine/scripts/collect/lib/http.ts')
const { CollectStore } = await import('../engine/scripts/collect/lib/store.ts')
const { Credentials } = await import('../engine/scripts/collect/config.ts')
const { selectCalls } = await import('../engine/scripts/collect/calls.ts')
const { collectorConfig } = await import('../src/collectorConfig.ts')
const { ALLOWED_ENV_KEYS, NON_SECRET_HINT_KEYS } = await import('../src/env.ts')
const { testCredentialConnection } = await import('../src/oauth.ts')
const { collectorStatus } = await import('../src/status.ts')
const { openDb } = await import('../src/db.ts')
const { getHead } = await import('../engine/scripts/loader/snapshot.ts')
const { vercelDeploymentSummary } = await import('../dashboard/src/credentials/adapterCardState.ts')
const { vercelCalls, deriveGeneratedUrlExposure, parseSafePositiveInt, safeHost } = await import('../engine/scripts/collect/providers/vercel.ts')
const { loadCrosswalk, matchObject } = await import('../engine/scripts/collect/shared/crosswalk.ts')
const { runJoin } = await import('../engine/scripts/collect/shared/join.ts')
const TEAM_ID = 'team_fixture'
const TOKEN = 'synthetic-vercel-token'
const SECRET_SENTINEL = 'synthetic-secret-never-persist'
const SINCE = '2026-12-01T00:00:00Z'
const UNTIL = '2026-12-09T00:00:00Z'
const NEXT_DEPLOYMENT_PAGE = String(Date.parse('2026-12-05T00:00:00Z'))

function mockVercelTransport(): Transport {
  const projectId = 'prj_git'
  const cliProjectId = 'prj_cli'
  const memberUid = 'usr_alice'
  return async req => {
    const u = new URL(req.url)
    const p = u.pathname
    const json = (body: unknown, status = 200) => ({
      status,
      headers: { 'content-type': 'application/json' },
      body,
    })

    if (p === `/v2/teams/${TEAM_ID}`) {
      return json({
        id: TEAM_ID,
        slug: 'fixture-team',
        name: 'Fixture Team',
        billing: { plan: 'enterprise' },
        defaultDeploymentProtection: {
          ssoProtection: { deploymentType: 'preview' },
          passwordProtection: null,
        },
      })
    }
    if (p === `/v3/teams/${TEAM_ID}/members`) {
      return json({
        members: [
          { uid: memberUid, username: 'alice', email: 'alice@example.test', name: 'Alice', role: 'OWNER', confirmed: true },
        ],
        pagination: { next: null },
      })
    }
    if (p === '/v10/projects') {
      return json({
        projects: [
          {
            id: projectId,
            accountId: TEAM_ID,
            name: 'web-app',
            description: `raw-description-${SECRET_SENTINEL}`,
            framework: 'nextjs',
            link: { type: 'github', repoId: 42, org: 'acme', repo: 'web-app' },
            ssoProtection: { deploymentType: 'preview' },
            passwordProtection: null,
            trustedIps: null,
            passport: null,
            env: [{ key: 'API_KEY', value: SECRET_SENTINEL }],
            connectConfigurations: [{ connectConfigurationId: 'scn_1', envId: 'env_prod', passive: false, buildsEnabled: true }],
          },
          {
            id: cliProjectId,
            accountId: TEAM_ID,
            name: 'cli-app',
            ssoProtection: null,
            passwordProtection: null,
          },
        ],
        pagination: { next: null },
      })
    }
    if (p === `/v9/projects/${projectId}` || p === `/v9/projects/${cliProjectId}`) {
      return json({
        id: p.endsWith(projectId) ? projectId : cliProjectId,
        accountId: TEAM_ID,
        name: p.endsWith(projectId) ? 'web-app' : 'cli-app',
        ssoProtection: p.endsWith(projectId) ? { deploymentType: 'preview' } : null,
        passwordProtection: null,
      })
    }
    if (p.endsWith('/custom-environments')) return json({ environments: [] })
    if (p.endsWith('/members')) return json({ members: [] })
    if (p === '/v1/access-groups') return json({ accessGroups: [], pagination: { next: null } })
    if (p === '/v7/deployments') {
      assert.equal(u.searchParams.get('since'), String(Date.parse(SINCE)))
      const cursor = u.searchParams.get('until')
      assert.ok(cursor === String(Date.parse(UNTIL)) || cursor === NEXT_DEPLOYMENT_PAGE)
      const firstPage = cursor !== NEXT_DEPLOYMENT_PAGE
      return json({
        deployments: firstPage ? [
          {
            uid: 'dpl_prod_exposed',
            name: 'web-app',
            url: 'web-app-abc123.vercel.app',
            projectId,
            target: 'production',
            source: 'git',
            readyState: 'READY',
            state: 'READY',
            creator: { uid: memberUid },
            gitSource: { type: 'github', repoId: 42, ref: 'main', sha: 'deadbeef1234' },
          },
        ] : [
          {
            uid: 'dpl_preview_gated',
            name: 'web-app',
            url: 'web-app-prev456.vercel.app',
            projectId,
            target: 'preview',
            source: 'cli',
            readyState: 'READY',
            state: 'READY',
            creator: { uid: memberUid },
          },
        ],
        pagination: { next: firstPage ? NEXT_DEPLOYMENT_PAGE : null },
      })
    }
    if (p === '/v4/aliases') {
      assert.equal(u.searchParams.get('since'), String(Date.parse(SINCE)))
      assert.equal(u.searchParams.get('until'), String(Date.parse(UNTIL)))
      return json({
        aliases: [
          { uid: 'als_1', alias: 'app.example.test', projectId, deploymentId: 'dpl_prod_exposed' },
        ],
        pagination: { next: null },
      })
    }
    if (p === '/v4/aliases/legacy.example.test') {
      assert.equal(u.searchParams.get('teamId'), TEAM_ID)
      assert.equal(u.searchParams.get('projectId'), projectId)
      assert.equal(u.searchParams.has('since'), false)
      return json({ uid: 'als_legacy', alias: 'legacy.example.test', projectId, deploymentId: 'dpl_legacy', createdAt: Date.parse('2026-11-01T00:00:00Z') })
    }
    if (p === '/v13/deployments/dpl_legacy') {
      assert.equal(u.searchParams.get('teamId'), TEAM_ID)
      return json({ id: 'dpl_legacy', projectId, ownerId: TEAM_ID, url: 'legacy-dpl.vercel.app', target: 'production', readyState: 'READY', createdAt: Date.parse('2026-11-01T00:00:00Z') })
    }
    if (p === '/v5/domains') {
      return json({
        domains: [{ id: 'dom_1', name: 'example.test', verified: true }],
        pagination: { next: null },
      })
    }
    if (p === `/v9/projects/${projectId}/domains`) {
      return json({
        domains: [
          { name: 'app.example.test', apexName: 'example.test', verified: true },
          { name: 'legacy.example.test', apexName: 'example.test', verified: true },
          { name: 'unverified.example.test', apexName: 'example.test', verified: false },
          { name: 'redirect.example.test', apexName: 'example.test', verified: true, redirect: `https://other.example.test/${SECRET_SENTINEL}` },
        ],
        pagination: { next: null },
      })
    }
    if (p === `/v9/projects/${cliProjectId}/domains`) return json({ domains: [], pagination: { next: null } })
    if (p === '/v1/security/firewall/config') return json({ active: { id: 'waf_1', firewallEnabled: true, rules: [] } })
    if (p === '/v1/security/firewall/bypass') {
      if (u.searchParams.get('projectId') !== projectId) return json({ result: [] })
      const offset = u.searchParams.get('offset')
      assert.ok(offset === null || offset === 'byp_1')
      const id = offset ? 'byp_2' : 'byp_1'
      const result = [{ Id: id, Domain: 'app.example.test', Ip: '203.0.113.10', Action: 'bypass', ActorId: memberUid, ProjectId: projectId, IsProjectRule: true, Note: SECRET_SENTINEL }]
      return json({ result, ...(offset ? {} : { pagination: { Id: id, OwnerId: TEAM_ID } }) })
    }
    if (p === '/v1/connect/networks') {
      return json([{ id: 'scn_1', name: 'prod-vpc', region: 'iad1', status: 'ready', awsRegion: 'us-east-1', awsAccountId: '111122223333', vpcId: 'vpc-123', projects: [projectId] }])
    }
    if (p === '/v1/integrations/configurations') {
      return json([{ id: 'ic_1', slug: 'github', status: 'enabled', projects: [projectId], accessToken: SECRET_SENTINEL }])
    }
    if (p === '/v1/webhooks') {
      return json([
        { id: 'wh_atl', url: `https://acme.atlassian.net/webhook/${SECRET_SENTINEL}?token=${SECRET_SENTINEL}`, projectIds: [projectId], events: ['deployment.succeeded'] },
        { id: 'wh_slack_global', url: `https://hooks.slack.com/services/T123/B456/${SECRET_SENTINEL}`, projectIds: [projectId], events: ['deployment.error'] },
      ])
    }
    if (p === '/v1/drains') {
      return json({ drains: [
        { id: 'dr_1', name: 'siem', delivery: { type: 'http', endpoint: `https://logs.example.test/${SECRET_SENTINEL}`, secret: SECRET_SENTINEL } },
        { id: 'dr_2', name: 'otel-logs', delivery: { type: 'otlp', endpoint: { logs: `https://otel.example.test/v1/logs?key=${SECRET_SENTINEL}` } } },
        { id: 'dr_3', name: 'legacy', url: `https://legacy-logs.example.test/${SECRET_SENTINEL}`, headers: { Authorization: `Bearer ${SECRET_SENTINEL}` } },
      ] })
    }
    if (p === '/v5/user/tokens/current') {
      return json({ token: { id: 'tok_1', name: 'readonly', type: 'token', token: SECRET_SENTINEL } })
    }
    return json({ error: `unmocked ${p}` }, 404)
  }
}

test('Vercel collector + profile normalization smoke: normalizes objects, binds alias->deployment, strips secrets', async () => {
  const rawDir = path.join(tmpDir, 'collect-out')
  const normDir = path.join(tmpDir, 'datasets', 'vc-smoke')
  const store = new CollectStore(rawDir, 'vc-smoke')
  const config = { ...collectorConfig({ VERCEL_TEAM_ID: TEAM_ID }), since: SINCE }
  const creds = new Credentials({ VERCEL_ACCESS_TOKEN: TOKEN }, tmpDir)
  const runner = new Runner({
    store,
    http: new HttpLayer({ transport: mockVercelTransport(), retryDelayMs: 0 }),
    period: { since: SINCE, until: UNTIL },
  })

  const run = await runner.runAll([
    ...selectCalls({ config, creds, transport: mockVercelTransport() }, ['vercel']),
    {
      id: 'GH-01', provider: 'github', title: 'GitHub organization fixture', credential: 'CRED-GH-01',
      async run(api) {
        api.record({
          endpoint: 'https://api.github.com/orgs/fixture-org',
          body: { id: 123, login: 'fixture-org', name: 'Fixture organization' },
        })
      },
    },
    {
      id: 'GH-05', provider: 'github', title: 'GitHub repository fixture', credential: 'CRED-GH-01',
      async run(api) {
        api.record({
          endpoint: 'https://api.github.com/orgs/fixture-org/repos',
          body: [{ id: 42, name: 'web-app', full_name: 'fixture-org/web-app', private: true, visibility: 'private' }],
        })
      },
    },
  ], {})
  assert.equal(run.calls[0].completeness, 'full')
  assert.ok(run.calls.every(c => c.completeness === 'full'), `calls not full: ${JSON.stringify(run.calls.filter(c => c.completeness !== 'full'))}`)

  const runtimeRoot = path.resolve(import.meta.dirname, '..')
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'bin/aegi.ts', 'normalize-publish', '--raw', rawDir, '--run', 'vc-smoke'],
    { cwd: runtimeRoot, stdio: 'pipe' },
  )
  const replay = openDb(path.join(tmpDir, 'aegi.sqlite'))
  try {
    const head = () => replay.db.prepare(
      "SELECT s.run_id, r.source_snapshot_id FROM standard_head s JOIN standard_runs r ON r.id = s.run_id WHERE s.name = 'current'",
    ).get() as { run_id: string; source_snapshot_id: string } | undefined
    const first = head()
    if (first) {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'bin/aegi.ts', 'normalize-publish', '--raw', rawDir, '--run', 'vc-smoke'],
        { cwd: runtimeRoot, stdio: 'pipe' },
      )
      assert.equal(head()?.source_snapshot_id, (await getHead(replay.exec))?.snapshot_id)
      assert.equal(replay.db.prepare('SELECT source_snapshot_id FROM standard_runs WHERE id = ?').get(first.run_id)?.source_snapshot_id, first.source_snapshot_id)
    }
  } finally {
    replay.close()
  }
  execFileSync(
    process.execPath,
    ['engine/scripts/collect/profile-binding/runner/verify-output.mjs', '--dataset', normDir],
    { cwd: runtimeRoot, stdio: 'pipe' },
  )

  const objects = JSON.parse(fs.readFileSync(path.join(normDir, 'objects.json'), 'utf8')) as any[]
  const relations = JSON.parse(fs.readFileSync(path.join(normDir, 'relations.json'), 'utf8')) as any[]
  const byType = (t: string) => objects.filter(o => o.canonical.object_type === t)

  assert.equal(byType('Team').length, 1)
  assert.equal(byType('Project').length, 2)
  assert.equal(byType('ProjectBuildAutomation').length, 1) // Only prj_git, NOT prj_cli
  assert.equal(byType('Deployment').length, 3)
  assert.deepEqual(vercelDeploymentSummary(objects), { total: 3, exposed: 2, notExposed: 1, unknown: 0 })
  assert.equal(byType('DeploymentAlias').length, 2)
  assert.equal(byType('ProjectDomain').length, 4)
  assert.deepEqual(byType('Drain').map(d => d.canonical.properties.host).sort(), ['legacy-logs.example.test', 'logs.example.test', 'otel.example.test'])
  assert.equal(byType('SecureComputeNetwork').length, 1)
  assert.equal(byType('FirewallBypassRule').length, 2)
  assert.equal(byType('Webhook').length, 2)

  const prodDpl = byType('Deployment').find(d => (d.canonical.identifiers.id?.value ?? d.canonical.identifiers.id) === 'dpl_prod_exposed')
  const prevDpl = byType('Deployment').find(d => (d.canonical.identifiers.id?.value ?? d.canonical.identifiers.id) === 'dpl_preview_gated')
  assert.ok(prodDpl, 'prodDpl missing')
  assert.ok(prevDpl, 'prevDpl missing')
  assert.equal(prodDpl.canonical.properties.url, 'web-app-abc123.vercel.app')
  assert.equal(prodDpl.canonical.properties.generated_url_exposure, true)
  assert.equal(prevDpl.canonical.properties.generated_url_exposure, false)
  assert.ok(prodDpl.canonical.references.creator?.targets?.length === 1)
  assert.ok(!relations.some(r =>
    r.canonical.relation_type === 'owned_by' &&
    r.canonical.references.source.value === prodDpl.fixture_key,
  ), 'a deployment creator does not establish ownership')

  // Alias -> actual Deployment binding
  assert.ok(relations.some(r =>
    r.canonical.relation_type === 'contained_in' &&
    r.canonical.references.source.object_type === 'DeploymentAlias' &&
    r.canonical.references.target.object_type === 'Deployment' &&
    r.canonical.references.target.value === prodDpl.fixture_key,
  ))

  // ProjectDomain has references.parent -> Project
  const verifiedDomain = byType('ProjectDomain').find(d => d.canonical.properties.name === 'app.example.test')
  assert.ok(verifiedDomain.canonical.references.parent?.targets?.length === 1)
  const legacyAlias = byType('DeploymentAlias').find(d => d.canonical.properties.alias === 'legacy.example.test')
  const legacyDeployment = byType('Deployment').find(d => d.canonical.properties.url === 'legacy-dpl.vercel.app')
  assert.ok(legacyAlias && legacyDeployment)
  assert.ok(legacyDeployment.canonical.properties.createdAt < Date.parse(SINCE))
  assert.ok(relations.some(r =>
    r.canonical.relation_type === 'contained_in' &&
    r.canonical.references.source.value === legacyAlias.fixture_key &&
    r.canonical.references.target.value === legacyDeployment.fixture_key,
  ), 'an alias outside the collection window still links to its current deployment')
  assert.equal(verifiedDomain.canonical.properties.binds_project, true)
  const redirectDomain = byType('ProjectDomain').find(d => d.canonical.properties.name === 'redirect.example.test')
  assert.equal(redirectDomain.canonical.properties.binds_project, false)
  const build = byType('ProjectBuildAutomation')[0]
  const repo = byType('Repository').find(o => o.canonical.provider === 'github')
  assert.ok(repo, 'normalized GitHub repository')
  assert.ok(relations.some(r =>
    r.canonical.relation_type === 'triggered_by' &&
    r.canonical.references.source.value === build.fixture_key &&
    r.canonical.references.target.value === repo.fixture_key,
  ), 'the normalizer runs the shipped Vercel to GitHub crosswalk')

  const local = openDb(path.join(tmpDir, 'aegi.sqlite'))
  try {
    const head = await getHead(local.exec)
    assert.ok(head, 'the Framework CLI published a current snapshot')
    const deployments = await local.exec.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM snap_objects WHERE snapshot_id = ? AND provider = 'vercel' AND json_extract(detail, '$.canonical.object_type') = 'Deployment'",
      [head.snapshot_id],
    )
    assert.equal(deployments[0]?.n, 3)
    for (const [type, from, to] of [
      ['triggered_by', build.fixture_key, repo.fixture_key],
      ['contained_in', legacyAlias.fixture_key, legacyDeployment.fixture_key],
    ]) {
      const stored = await local.exec.query(
        'SELECT id FROM snap_relations WHERE snapshot_id = ? AND type = ? AND from_key = ? AND to_key = ?',
        [head.snapshot_id, type, from, to],
      )
      assert.equal(stored.length, 1)
    }
  } finally {
    local.close()
  }

  // Secrets and raw descriptions must never appear
  const rawFiles = fs.readdirSync(path.join(rawDir, 'raw', 'vc-smoke', 'vercel'))
  for (const f of rawFiles) {
    const txt = fs.readFileSync(path.join(rawDir, 'raw', 'vc-smoke', 'vercel', f), 'utf8')
    assert.ok(!txt.includes(SECRET_SENTINEL), `secret leaked in raw ${f}`)
    assert.ok(!txt.includes(TOKEN), `token leaked in raw ${f}`)
  }
  const objText = fs.readFileSync(path.join(normDir, 'objects.json'), 'utf8')
  assert.ok(!objText.includes(SECRET_SENTINEL))
  assert.ok(!objText.includes(TOKEN))
})

test('Vercel collector stops all subsequent calls when team ID mismatches', async () => {
  const store = new CollectStore(null, 'vc-mismatch')
  const config = { since: '2026-12-01T00:00:00Z', vercel: { teamId: TEAM_ID } } as any
  const creds = new Credentials({ VERCEL_ACCESS_TOKEN: TOKEN }, tmpDir)
  const transport: Transport = async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: { id: 'team_wrong' } })
  const runner = new Runner({
    store,
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: config.since, until: '2026-12-09T00:00:00Z' },
  })
  const run = await runner.runAll(vercelCalls({ config, creds, transport }), {})
  assert.equal(run.calls[0].completeness, 'failed')
  assert.ok(run.calls.slice(1).filter(c => c.id !== 'VC-token').every(c =>
    c.completeness === 'skipped' && (c.reasons.includes('team_not_verified') || c.reasons.includes('aborted_after:VC-team')),
  ))
})

test('Vercel does not accept a referenced deployment from a different project', async () => {
  const fallback = mockVercelTransport()
  const transport: Transport = async req => {
    if (new URL(req.url).pathname !== '/v13/deployments/dpl_legacy') return fallback(req)
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: { id: 'dpl_legacy', projectId: 'prj_other', ownerId: TEAM_ID, url: 'unrelated.vercel.app' },
    }
  }
  const runner = new Runner({
    store: new CollectStore(null, 'vc-alias-project-mismatch'),
    http: new HttpLayer({ transport, retryDelayMs: 0 }),
    period: { since: SINCE, until: UNTIL },
  })
  const run = await runner.runAll(vercelCalls({
    config: { since: SINCE, vercel: { teamId: TEAM_ID } } as any,
    creds: new Credentials({ VERCEL_ACCESS_TOKEN: TOKEN }, tmpDir),
    transport,
  }), {})
  const deployments = run.calls.find(call => call.call_id === 'VC-deployments')
  assert.equal(deployments?.pages, 2)
  assert.equal(deployments?.error_code, 'tenant_mismatch')
})

test('deriveGeneratedUrlExposure handles true, false, and unknown strictly', () => {
  const team = { id: TEAM_ID, plan: 'pro' }
  const openProj = { id: 'p1', ssoProtection: null, passwordProtection: null }
  const previewOnlySsoProj = { id: 'p2', ssoProtection: { deploymentType: 'preview' }, passwordProtection: null }
  const allExceptCustomProj = { id: 'p3', ssoProtection: { deploymentType: 'all_except_custom_domains' }, passwordProtection: null }
  const missingProtProj = { id: 'p4' }
  const unknownModeProj = { id: 'p5', ssoProtection: { deploymentType: 'future_mode' }, passwordProtection: null }

  const readyProd = { uid: 'd1', url: 'a.vercel.app', target: 'production', readyState: 'READY' }
  const readyPrev = { uid: 'd2', url: 'b.vercel.app', target: 'preview', readyState: 'READY' }
  const buildingProd = { uid: 'd3', url: 'c.vercel.app', target: 'production', readyState: 'BUILDING' }

  assert.equal(deriveGeneratedUrlExposure(readyProd, openProj, team), true)
  assert.equal(deriveGeneratedUrlExposure(readyProd, previewOnlySsoProj, team), true)
  assert.equal(deriveGeneratedUrlExposure(readyPrev, previewOnlySsoProj, team), false)
  assert.equal(deriveGeneratedUrlExposure(readyProd, allExceptCustomProj, team), false)
  assert.equal(deriveGeneratedUrlExposure(readyProd, { ...openProj, passport: { deploymentType: 'all' } }, team), false)
  assert.equal(deriveGeneratedUrlExposure(readyProd, { ...openProj, trustedIps: { deploymentType: 'all' } }, team), 'unknown')
  assert.equal(deriveGeneratedUrlExposure(buildingProd, openProj, team), false)
  assert.equal(deriveGeneratedUrlExposure(readyProd, missingProtProj, team), 'unknown')
  assert.equal(deriveGeneratedUrlExposure(readyProd, unknownModeProj, team), 'unknown')
  assert.equal(deriveGeneratedUrlExposure(readyProd, undefined, team), 'unknown')
  assert.equal(deriveGeneratedUrlExposure(readyProd, openProj, undefined), 'unknown')
  assert.equal(deriveGeneratedUrlExposure({ uid: 'd4', target: 'production', readyState: 'READY' }, openProj, team), 'unknown')
  assert.equal(deriveGeneratedUrlExposure({ uid: 'd5', url: 'x.vercel.app', target: 'production' }, openProj, team), 'unknown')

  assert.equal(parseSafePositiveInt(42), '42')
  assert.equal(parseSafePositiveInt(0), undefined)
  assert.equal(parseSafePositiveInt(-5), undefined)
  assert.equal(parseSafePositiveInt(9007199254740993), undefined)
  assert.equal(safeHost('https://acme.atlassian.net/secret/path?x=1'), 'acme.atlassian.net')
  assert.equal(safeHost('ftp://acme.atlassian.net'), undefined)
})

function mkObj(fixture_key: string, provider: string, object_type: string, properties: Record<string, unknown>, identifiers: Record<string, unknown> = {}, references?: Record<string, any>) {
  return matchObject({
    fixture_key,
    canonical: {
      provider: provider as any,
      object_type,
      interfaces: [],
      identifiers: { primary: ['id'], ...identifiers },
      properties,
      ...(references ? { references } : {}),
      source: { schema_version: 1 },
    },
  })
}

test('Crosswalk: Vercel ProjectBuildAutomation <-> GitHub Repository (positive & negative)', () => {
  const cw = loadCrosswalk()
  const vcAuto = mkObj('vc:auto:1', 'vercel', 'ProjectBuildAutomation', { git_type: 'github', git_repo_id: '42' })
  const vcGitlab = mkObj('vc:auto:gl', 'vercel', 'ProjectBuildAutomation', { git_type: 'gitlab', git_repo_id: '42' })
  const ghRepo = mkObj('gh:repo:42', 'github', 'Repository', { full_name: 'acme/web' }, { id: '42' })
  const ghRepoWrong = mkObj('gh:repo:99', 'github', 'Repository', { full_name: 'acme/other' }, { id: '99' })

  // Positive: unique match
  const pos = runJoin(cw, { [vcAuto.k]: vcAuto, [ghRepo.k]: ghRepo, [ghRepoWrong.k]: ghRepoWrong }, [])
  assert.equal(pos.relations.length, 1)
  assert.equal(pos.relations[0].rt, 'triggered_by')
  assert.equal(pos.relations[0].s, vcAuto.k)
  assert.equal(pos.relations[0].d, ghRepo.k)

  // Negative: wrong git_type (gitlab)
  const wrongType = runJoin(cw, { [vcGitlab.k]: vcGitlab, [ghRepo.k]: ghRepo }, [])
  assert.equal(wrongType.relations.length, 0)

  // Negative: duplicate competing GitHub Repository targets -> ambiguous
  const ghRepoDup = mkObj('gh:repo:42-dup', 'github', 'Repository', { full_name: 'acme/web-dup' }, { id: '42' })
  const dup = runJoin(cw, { [vcAuto.k]: vcAuto, [ghRepo.k]: ghRepo, [ghRepoDup.k]: ghRepoDup }, [])
  assert.equal(dup.relations.length, 0)
  assert.ok(dup.unjoined.some(u => u.why === 'ambiguous' && u.holder === vcAuto.k))
})

test('Crosswalk: Inbound hosts (GitHub Actions, Atlassian, Slack, Salesforce) -> verified ProjectDomain -> Project', () => {
  const cw = loadCrosswalk()
  const vcProj = mkObj('vc:prj:1', 'vercel', 'Project', { name: 'web' }, { id: 'prj_1' })
  const vcDomVerified = mkObj('vc:dom:1', 'vercel', 'ProjectDomain', { name: 'app.example.test', verified: true, binds_project: true }, {}, {
    parent: { kind: 'parent', targets: [{ value: vcProj.k }] },
  })
  const vcDomUnverified = mkObj('vc:dom:unv', 'vercel', 'ProjectDomain', { name: 'unverified.example.test', verified: false }, {}, {
    parent: { kind: 'parent', targets: [{ value: vcProj.k }] },
  })
  const vcDomRedirect = mkObj('vc:dom:redirect', 'vercel', 'ProjectDomain', { name: 'redirect.example.test', verified: true, binds_project: false }, {}, {
    parent: { kind: 'parent', targets: [{ value: vcProj.k }] },
  })

  const ghAction = mkObj('gh:wfe:1', 'github', 'WorkflowRequestEndpoint', { url_host: 'app.example.test' })
  const atlRule = mkObj('atl:rule:1', 'atlassian', 'AutomationRule', { state: 'ENABLED' })
  const atlEndpoint = mkObj('atl:req:1', 'atlassian', 'AutomationRequestEndpoint', { url_host: 'app.example.test' }, {}, {
    parent: { kind: 'parent', targets: [{ value: atlRule.k }] },
  })
  const slkSlash = mkObj('slk:cmd:1', 'slack', 'Slash Command Request Endpoint', { url_host: 'app.example.test' })
  const sfCred = mkObj('sf:nc:1', 'salesforce', 'NamedCredential', { Endpoint: { host: 'app.example.test' } })

  const objs = {
    [vcProj.k]: vcProj,
    [vcDomVerified.k]: vcDomVerified,
    [vcDomUnverified.k]: vcDomUnverified,
    [ghAction.k]: ghAction,
    [atlRule.k]: atlRule,
    [atlEndpoint.k]: atlEndpoint,
    [slkSlash.k]: slkSlash,
    [sfCred.k]: sfCred,
  }
  const rels = [{ rt: 'contained_in', s: atlEndpoint.k, d: atlRule.k, props: {} }]

  const res = runJoin(cw, objs, rels)
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === ghAction.k && r.d === vcProj.k))
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === atlEndpoint.k && r.d === vcProj.k))
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === slkSlash.k && r.d === vcProj.k))
  assert.ok(res.relations.some(r => r.rt === 'has_role_on' && r.s === sfCred.k && r.d === vcProj.k))

  // Negatives: unverified domain, lookalike host, disabled Atlassian rule, duplicate Project target
  const ghUnverified = mkObj('gh:wfe:unv', 'github', 'WorkflowRequestEndpoint', { url_host: 'unverified.example.test' })
  const ghLookalike = mkObj('gh:wfe:look', 'github', 'WorkflowRequestEndpoint', { url_host: 'evil-app.example.test' })
  const ghRedirect = mkObj('gh:wfe:redirect', 'github', 'WorkflowRequestEndpoint', { url_host: 'redirect.example.test' })
  const atlDisabledRule = mkObj('atl:rule:off', 'atlassian', 'AutomationRule', { state: 'DISABLED' })
  const atlDisabledEnd = mkObj('atl:req:off', 'atlassian', 'AutomationRequestEndpoint', { url_host: 'app.example.test' }, {}, {
    parent: { kind: 'parent', targets: [{ value: atlDisabledRule.k }] },
  })
  const neg = runJoin(cw, {
    [vcProj.k]: vcProj,
    [vcDomVerified.k]: vcDomVerified,
    [vcDomUnverified.k]: vcDomUnverified,
    [vcDomRedirect.k]: vcDomRedirect,
    [ghUnverified.k]: ghUnverified,
    [ghLookalike.k]: ghLookalike,
    [ghRedirect.k]: ghRedirect,
    [atlDisabledRule.k]: atlDisabledRule,
    [atlDisabledEnd.k]: atlDisabledEnd,
  }, [{ rt: 'contained_in', s: atlDisabledEnd.k, d: atlDisabledRule.k, props: {} }])
  assert.equal(neg.relations.length, 0)
  assert.ok(!neg.unjoined.some(entry => entry.kind === 'request_resource' && entry.why === 'no_target'))

  // Duplicate verified domain across two Projects -> ambiguous, 0 relations
  const vcProj2 = mkObj('vc:prj:2', 'vercel', 'Project', { name: 'web2' }, { id: 'prj_2' })
  const vcDomDup = mkObj('vc:dom:2', 'vercel', 'ProjectDomain', { name: 'app.example.test', verified: true, binds_project: true }, {}, {
    parent: { kind: 'parent', targets: [{ value: vcProj2.k }] },
  })
  const dup = runJoin(cw, { [vcProj.k]: vcProj, [vcProj2.k]: vcProj2, [vcDomVerified.k]: vcDomVerified, [vcDomDup.k]: vcDomDup, [ghAction.k]: ghAction }, [])
  assert.equal(dup.relations.length, 0)
  assert.ok(dup.unjoined.some(u => u.why === 'ambiguous' && u.holder === ghAction.k))
})

test('Crosswalk: Vercel outbound Webhook -> Atlassian / Salesforce / Okta (positive & negative)', () => {
  const cw = loadCrosswalk()
  const whAtl = mkObj('vc:wh:atl', 'vercel', 'Webhook', { host: 'acme.atlassian.net' })
  const whSf = mkObj('vc:wh:sf', 'vercel', 'Webhook', { host: 'acme.my.salesforce.com' })
  const whOkta = mkObj('vc:wh:okta', 'vercel', 'Webhook', { host: 'acme.okta.com' })
  const whOktaWf = mkObj('vc:wh:oktawf', 'vercel', 'Webhook', { host: 'acme.workflows.okta.com' })
  const whSlackGlobal = mkObj('vc:wh:slack', 'vercel', 'Webhook', { host: 'hooks.slack.com' })
  const whLookalike = mkObj('vc:wh:look', 'vercel', 'Webhook', { host: 'acme.atlassian.net.evil.com' })

  const atlSite = mkObj('atl:site:1', 'atlassian', 'ServerInformation', { baseUrl: 'https://acme.atlassian.net' })
  const sfOrg = mkObj('sf:org:1', 'salesforce', 'Organization', { api_instance_host: 'acme.my.salesforce.com' })
  const oktaOrg = mkObj('okta:org:1', 'okta', 'org', { subdomain: 'acme' })

  const res = runJoin(cw, {
    [whAtl.k]: whAtl,
    [whSf.k]: whSf,
    [whOkta.k]: whOkta,
    [whOktaWf.k]: whOktaWf,
    [whSlackGlobal.k]: whSlackGlobal,
    [whLookalike.k]: whLookalike,
    [atlSite.k]: atlSite,
    [sfOrg.k]: sfOrg,
    [oktaOrg.k]: oktaOrg,
  }, [])

  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === whAtl.k && r.d === atlSite.k))
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === whSf.k && r.d === sfOrg.k))
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === whOkta.k && r.d === oktaOrg.k))
  assert.ok(res.relations.some(r => r.rt === 'receives_into' && r.s === whOktaWf.k && r.d === oktaOrg.k))
  assert.equal(res.relations.filter(r => r.s === whOktaWf.k).length, 1)
  assert.ok(!res.unjoined.some(entry => entry.holder === whOktaWf.k && entry.kind === 'request_host'))
  assert.ok(!res.relations.some(r => r.s === whSlackGlobal.k))
  assert.ok(!res.relations.some(r => r.s === whLookalike.k))
})

test('Runtime registration: env, collectorConfig, and testCredentialConnection(CRED-VC-01)', async () => {
  assert.ok(ALLOWED_ENV_KEYS.has('VERCEL_TEAM_ID'))
  assert.ok(ALLOWED_ENV_KEYS.has('VERCEL_ACCESS_TOKEN'))
  assert.ok(NON_SECRET_HINT_KEYS.has('VERCEL_TEAM_ID'))
  assert.ok(!NON_SECRET_HINT_KEYS.has('VERCEL_ACCESS_TOKEN'))

  assert.deepEqual(collectorConfig({ VERCEL_TEAM_ID: TEAM_ID }).vercel, { teamId: TEAM_ID })
  assert.equal(collectorConfig({}).vercel, undefined)
  const status = collectorStatus({ VERCEL_TEAM_ID: TEAM_ID, VERCEL_ACCESS_TOKEN: TOKEN })
  const vercel = status.credentials.find(credential => credential.id === 'CRED-VC-01')
  assert.ok(vercel?.ready)
  assert.ok(vercel.calls.some(call => call.id === 'VC-team' && call.provider === 'vercel'))
  assert.ok(!JSON.stringify(status).includes(TOKEN))

  const okRes = await testCredentialConnection(
    'CRED-VC-01',
    { VERCEL_TEAM_ID: TEAM_ID, VERCEL_ACCESS_TOKEN: TOKEN },
    {},
    path.join(tmpDir, 'synthetic-credentials'),
    async () => ({ status: 200, headers: {}, body: { id: TEAM_ID, name: 'Fixture Team' } }),
  )
  assert.equal(okRes.ok, true)

  const mismatchRes = await testCredentialConnection(
    'CRED-VC-01',
    { VERCEL_TEAM_ID: TEAM_ID, VERCEL_ACCESS_TOKEN: TOKEN },
    {},
    path.join(tmpDir, 'synthetic-credentials'),
    async () => ({ status: 200, headers: {}, body: { id: 'team_other' } }),
  )
  assert.equal(mismatchRes.ok, false)
})
