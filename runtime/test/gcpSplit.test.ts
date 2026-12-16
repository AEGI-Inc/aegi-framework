/**
 * #201: GCP-01 을 프로젝트·조직 목록(GCP-01)과 프로젝트·조직 IAM 명단(GCP-08)으로 나눈다.
 * - IAM 명단(GCP-08)이 한 몫(15분)을 넘겨 쉬거나 시간 상한에 걸려도 GCP-02~07 은 모두 끝까지 돈다.
 * - 정상 실행에서는 GCP-08 이 모은 역할 정의를 GCP-02 가 그대로 받는다.
 * - 정규화(profile-binding)는 나뉜 실행(GCP-01 + GCP-08)과 옛 실행(GCP-01 단일)에서 같은 객체·관계를 만든다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Credentials } from '../engine/scripts/collect/config.ts'
import { HttpLayer, type HttpRequest, type HttpResponse } from '../engine/scripts/collect/lib/http.ts'
import { Runner } from '../engine/scripts/collect/lib/runner.ts'
import { CollectStore } from '../engine/scripts/collect/lib/store.ts'
import { gcpCalls } from '../engine/scripts/collect/providers/gcp.ts'
import { IM_MODEL_DIR } from '../src/paths.ts'
// @ts-expect-error 엔진 정규화기는 JS(.mjs)라 타입이 없다
import { normalizeProfiles } from '../engine/scripts/collect/profile-binding/runner/normalize.mjs'
// @ts-expect-error 위와 같다
import { parseOptions } from '../engine/scripts/collect/profile-binding/runner/options.mjs'

const json = (status: number, body: unknown): HttpResponse => ({ status, headers: {}, body })
const PERIOD = { since: '2026-09-17T00:00:00Z', until: '2026-09-27T00:00:00.000Z' }

function makeGcpCreds(): Credentials {
  return new Credentials({
    GCP_COLLECTOR_CLIENT_ID: 'synthetic-client-id',
    GCP_COLLECTOR_CLIENT_SECRET: 'synthetic-client-secret',
    GCP_COLLECTOR_REFRESH_TOKEN: 'synthetic-refresh-token',
  }, os.tmpdir())
}

function makeFakeGcpTransport(opts: {
  projects: string[]
  iamMinutesPerCall: number
  otherMinutesPerCall?: number
  roleForProject?: (projectId: string) => string
}) {
  let nowMs = Date.UTC(2026, 8, 27, 0, 0, 0)
  const requests: string[] = []
  const roleGets: string[] = []
  const folderGets: string[] = []
  const otherMin = opts.otherMinutesPerCall ?? 0.05

  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    const u = new URL(req.url)
    if (u.hostname === 'oauth2.googleapis.com') {
      return json(200, { access_token: 'synthetic-access-token', expires_in: 3600 })
    }
    requests.push(`${u.hostname}${u.pathname}`)
    if (u.pathname.includes('effectiveIamPolicies:batchGet')) {
      nowMs += opts.iamMinutesPerCall * 60_000
      const names = u.searchParams.get('names') ?? ''
      const m = /projects\/([^/]+)$/.exec(names)
      const role = opts.roleForProject && m ? opts.roleForProject(m[1]) : 'roles/viewer'
      return json(200, {
        policyResults: [{
          fullResourceName: names,
          policies: [{
            attachedResource: '//cloudresourcemanager.googleapis.com/organizations/999000111',
            policy: { bindings: [{ role, members: ['user:member@example.test'] }] },
          }],
        }],
      })
    }
    nowMs += otherMin * 60_000
    if (u.hostname === 'cloudresourcemanager.googleapis.com') {
      const mProj = /^\/v3\/projects\/([^/:]+)$/.exec(u.pathname)
      if (mProj) {
        const idx = opts.projects.indexOf(mProj[1])
        return json(200, {
          name: `projects/${100000000000 + Math.max(idx, 0)}`,
          projectId: mProj[1],
          displayName: `Project ${mProj[1]}`,
          state: 'ACTIVE',
          parent: 'folders/555000111',
        })
      }
      if (u.pathname === '/v3/folders/555000111') {
        folderGets.push(u.pathname)
        return json(200, { name: 'folders/555000111', parent: 'organizations/999000111' })
      }
      return json(200, {})
    }
    if (u.hostname === 'discoveryengine.googleapis.com') {
      if (u.pathname.endsWith('/engines')) {
        return json(200, { engines: [{ name: `${u.pathname.replace(/^\/v1alpha\//, '')}/app-1`, displayName: 'App 1' }] })
      }
      if (u.pathname.endsWith(':getIamPolicy')) {
        return json(200, { bindings: [{ role: 'roles/discoveryengine.admin', members: ['user:admin@example.test'] }] })
      }
      return json(200, {})
    }
    if (u.hostname === 'iam.googleapis.com') {
      if (u.pathname.startsWith('/v1/roles/')) {
        roleGets.push(u.pathname.replace(/^\/v1\//, ''))
        return json(200, { name: u.pathname.replace(/^\/v1\//, ''), title: 'Role', includedPermissions: ['resourcemanager.projects.get'] })
      }
      return json(200, {})
    }
    if (u.hostname === 'logging.googleapis.com') {
      return json(200, { entries: [] })
    }
    return json(200, {})
  }

  return { transport, requests, roleGets, folderGets, now: () => new Date(nowMs), at: () => nowMs }
}

test('#201 IAM 명단(GCP-08)이 한 몫(15분)을 넘겨 쉬고 시간 상한에 걸려도 GCP-02~07 은 모두 완료된다', async () => {
  const projects = Array.from({ length: 10 }, (_, i) => `proj-${i + 1}`)
  const fake = makeFakeGcpTransport({ projects, iamMinutesPerCall: 5 })
  const calls = gcpCalls({
    config: { since: PERIOD.since, gcp: { projects, discoveryLocations: ['global'], regions: ['us-central1'] } },
    creds: makeGcpCreds(),
    transport: fake.transport,
  })

  // GCP-08 이 존재하고 yieldable 이며 GCP-01 에만 의존한다. GCP-02~06 은 GCP-08 이 아니라 GCP-01 만 기다린다.
  const byDef = new Map(calls.map(c => [c.id, c]))
  assert.ok(byDef.has('GCP-08'), 'GCP-08 call must exist')
  assert.equal(byDef.get('GCP-08')!.yieldable, true)
  assert.deepEqual(byDef.get('GCP-08')!.after, ['GCP-01'])
  for (const id of ['GCP-02', 'GCP-03', 'GCP-04', 'GCP-05', 'GCP-06']) {
    assert.deepEqual(byDef.get(id)!.after, ['GCP-01'], `${id} should only wait on GCP-01`)
  }

  const deadline = fake.at() + 35 * 60_000
  const run = await new Runner({
    store: new CollectStore(null, 'run-gcp-split'),
    http: new HttpLayer({ transport: fake.transport, retryDelayMs: 0 }),
    period: PERIOD,
    now: fake.now,
    deadline,
    timeLimitMinutes: 35,
    callSliceMinutes: 15,
  }).runAll(calls, {})

  const byId = new Map(run.calls.map(c => [c.call_id, c]))
  assert.equal(byId.get('GCP-01')!.completeness, 'full')
  for (const id of ['GCP-02', 'GCP-03', 'GCP-04', 'GCP-05', 'GCP-06', 'GCP-07']) {
    assert.equal(byId.get(id)!.completeness, 'full', `${id}: ${byId.get(id)!.reasons.join(',')}`)
  }
  assert.equal(byId.get('GCP-08')!.completeness, 'partial')
  assert.ok(byId.get('GCP-08')!.reasons.includes('time_limit:35'))
  assert.ok(byId.get('GCP-08')!.notes.some(n => n.startsWith('call_slice_yielded:')))
})

test('#201 정상 실행에서 GCP-08 이 모은 역할 정의를 GCP-02 가 함께 받고, 같은 폴더는 한 번만 조회한다', async () => {
  const projects = ['proj-a', 'proj-b']
  const fake = makeFakeGcpTransport({ projects, iamMinutesPerCall: 1 })
  const calls = gcpCalls({
    config: { since: PERIOD.since, gcp: { projects, discoveryLocations: ['global'], regions: ['us-central1'] } },
    creds: makeGcpCreds(),
    transport: fake.transport,
  })

  const run = await new Runner({
    store: new CollectStore(null, 'run-gcp-normal'),
    http: new HttpLayer({ transport: fake.transport, retryDelayMs: 0 }),
    period: PERIOD,
    now: fake.now,
  }).runAll(calls, {})

  assert.equal(run.ended, 'complete')
  for (const r of run.calls) assert.equal(r.completeness, 'full', `${r.call_id}: ${r.reasons.join(',')}`)
  assert.ok(fake.roleGets.includes('roles/viewer'), `expected roles/viewer from GCP-08, got ${fake.roleGets.join(',')}`)
  assert.ok(fake.roleGets.includes('roles/discoveryengine.admin'), `expected roles/discoveryengine.admin from GCP-03, got ${fake.roleGets.join(',')}`)
  assert.equal(fake.folderGets.length, 1, `shared folder should be fetched once, got ${fake.folderGets.length}`)
})

test('#201 GCP-08 이 15분 몫으로 쉬었다가 뒤이어 끝나도 새로 발견한 역할 정의를 모두 수집·정규화한다', async () => {
  const projects = Array.from({ length: 10 }, (_, i) => `proj-${i + 1}`)
  const fake = makeFakeGcpTransport({
    projects,
    iamMinutesPerCall: 5,
    roleForProject: p => `roles/viewer${p.replace('proj-', '')}`,
  })
  const calls = gcpCalls({
    config: { since: PERIOD.since, gcp: { projects, discoveryLocations: ['global'], regions: ['us-central1'] } },
    creds: makeGcpCreds(),
    transport: fake.transport,
  })

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-gcp-yield-roles-'))
  try {
    const rawRoot = path.join(tmp, 'raw')
    const deadline = fake.at() + 600 * 60_000
    const run = await new Runner({
      store: new CollectStore(rawRoot, 'run-gcp-yield-roles'),
      http: new HttpLayer({ transport: fake.transport, retryDelayMs: 0 }),
      period: PERIOD,
      now: fake.now,
      deadline,
      timeLimitMinutes: 600,
      callSliceMinutes: 15,
    }).runAll(calls, {})

    assert.equal(run.ended, 'complete')
    const byId = new Map(run.calls.map(c => [c.call_id, c]))
    for (const id of ['GCP-01', 'GCP-02', 'GCP-03', 'GCP-04', 'GCP-05', 'GCP-06', 'GCP-07', 'GCP-08']) {
      assert.equal(byId.get(id)!.completeness, 'full', `${id}: ${byId.get(id)!.reasons.join(',')}`)
    }
    assert.ok(byId.get('GCP-08')!.notes.some(n => n.startsWith('call_slice_yielded:')), 'GCP-08 should have yielded mid-way')

    const expectedRoles = Array.from({ length: 10 }, (_, i) => `roles/viewer${i + 1}`)
    for (const r of expectedRoles) {
      assert.ok(fake.roleGets.includes(r), `missing role definition ${r}; got: ${fake.roleGets.join(', ')}`)
    }
    assert.equal(new Set(fake.roleGets).size, fake.roleGets.length, `duplicate role fetches: ${fake.roleGets.join(', ')}`)

    const res = await normalizeProfiles(parseOptions(['--raw', rawRoot, '--run', 'run-gcp-yield-roles', '--out', path.join(tmp, 'out'), '--model', IM_MODEL_DIR]))
    assert.equal(res.verification.status, 'passed', JSON.stringify(res.verification.checks.filter((c: { ok: boolean }) => !c.ok)))
    const normalizedRoleIds = new Set(
      res.files.objects
        .filter((o: any) => o.canonical.object_type === 'Role')
        .map((o: any) => o.canonical.properties.role_name),
    )
    for (const r of expectedRoles) {
      assert.ok(normalizedRoleIds.has(r), `missing normalized Role ${r}; got: ${[...normalizedRoleIds].join(', ')}`)
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

function writeGcpRun(root: string, runId: string, split: boolean): void {
  const iamCallId = split ? 'GCP-08' : 'GCP-01'
  fs.mkdirSync(path.join(root, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'raw', runId, 'gcp'), { recursive: true })
  const calls = [
    { provider: 'gcp', call_id: 'GCP-01', completeness: 'full', page_count: split ? 1 : 2 },
    ...(split ? [{ provider: 'gcp', call_id: 'GCP-08', completeness: 'full', page_count: 1 }] : []),
    { provider: 'gcp', call_id: 'GCP-02', completeness: 'full', page_count: 2 },
  ]
  fs.writeFileSync(path.join(root, 'runs', `${runId}.json`), JSON.stringify({
    run_id: runId,
    started_at: '2026-12-10T00:00:00Z',
    finished_at: '2026-12-10T00:00:10Z',
    calls,
  }))
  const envelope = (call_id: string, page: number, endpoint: string, request_params: Record<string, unknown>, payload: unknown) => ({
    provider: 'gcp',
    call_id,
    page,
    method: 'GET',
    endpoint,
    request_params,
    collected_at: '2026-12-10T00:00:05Z',
    http_status: 200,
    response_sha256: 'x',
    payload_sha256: 'x',
    collector_version: 'test',
    credential_ref: 'CRED-GCP-01',
    sanitization: {},
    payload,
  })
  const rawDir = path.join(root, 'raw', runId, 'gcp')
  fs.writeFileSync(path.join(rawDir, 'GCP-01-0001.json'), JSON.stringify(envelope(
    'GCP-01', 1, 'https://cloudresourcemanager.googleapis.com/v3/projects/proj-1', { kind: 'project' },
    { name: 'projects/100000000001', projectId: 'proj-1', displayName: 'Synthetic Project 1', state: 'ACTIVE', parent: 'organizations/999000111' },
  )))
  fs.writeFileSync(path.join(rawDir, `${iamCallId}-${split ? '0001' : '0002'}.json`), JSON.stringify(envelope(
    iamCallId, split ? 1 : 2, 'https://cloudasset.googleapis.com/v1/organizations/999000111/effectiveIamPolicies:batchGet',
    { kind: 'effective_iam', project: 'projects/100000000001', scope: 'organizations/999000111' },
    {
      project: 'projects/100000000001',
      bindings: [
        { role: 'roles/viewer', members: ['user:member@example.test', 'serviceAccount:sa-1@proj-1.iam.gserviceaccount.com'], attached_resource: 'organizations/999000111', inherited: true },
        { role: 'roles/editor', members: ['user:editor@example.test'], attached_resource: 'projects/100000000001', inherited: false },
      ],
    },
  )))
  fs.writeFileSync(path.join(rawDir, 'GCP-02-0001.json'), JSON.stringify(envelope(
    'GCP-02', 1, 'https://iam.googleapis.com/v1/projects/proj-1/serviceAccounts',
    { kind: 'service_accounts', parent: 'projects/proj-1' },
    { accounts: [{ name: 'projects/proj-1/serviceAccounts/sa-1@proj-1.iam.gserviceaccount.com', uniqueId: '111222333', email: 'sa-1@proj-1.iam.gserviceaccount.com', projectId: 'proj-1' }] },
  )))
  fs.writeFileSync(path.join(rawDir, 'GCP-02-0002.json'), JSON.stringify(envelope(
    'GCP-02', 2, 'https://iam.googleapis.com/v1/roles/viewer',
    { kind: 'roles' },
    { roles: [{ name: 'roles/viewer', title: 'Viewer', includedPermissions: ['resourcemanager.projects.get'] }] },
  )))
}

test('#201 정규화(profile-binding)는 나뉜 호출(GCP-01 + GCP-08)과 옛 GCP-01 원본에서 동일한 객체·관계를 만든다', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-gcp-split-norm-'))
  try {
    const rawSplit = path.join(tmp, 'raw-split')
    const rawLegacy = path.join(tmp, 'raw-legacy')
    writeGcpRun(rawSplit, 'run-split', true)
    writeGcpRun(rawLegacy, 'run-legacy', false)

    const resSplit = await normalizeProfiles(parseOptions(['--raw', rawSplit, '--run', 'run-split', '--out', path.join(tmp, 'out-split'), '--model', IM_MODEL_DIR]))
    const resLegacy = await normalizeProfiles(parseOptions(['--raw', rawLegacy, '--run', 'run-legacy', '--out', path.join(tmp, 'out-legacy'), '--model', IM_MODEL_DIR]))

    assert.equal(resSplit.verification.status, 'passed', JSON.stringify(resSplit.verification.checks.filter((c: { ok: boolean }) => !c.ok)))
    assert.equal(resLegacy.verification.status, 'passed', JSON.stringify(resLegacy.verification.checks.filter((c: { ok: boolean }) => !c.ok)))

    const stripObj = (o: any) => ({
      fixture_key: o.fixture_key,
      provider: o.canonical.provider,
      object_type: o.canonical.object_type,
      identifiers: o.canonical.identifiers,
      properties: o.canonical.properties,
    })
    const stripRel = (r: any) => ({
      provider: r.canonical.provider,
      relation_type: r.canonical.relation_type,
      references: r.canonical.references,
      properties: r.canonical.properties,
    })

    const splitObjs = resSplit.files.objects.map(stripObj).sort((a: any, b: any) => a.fixture_key.localeCompare(b.fixture_key))
    const legacyObjs = resLegacy.files.objects.map(stripObj).sort((a: any, b: any) => a.fixture_key.localeCompare(b.fixture_key))
    assert.deepEqual(splitObjs, legacyObjs)

    const splitRels = resSplit.files.relations.map(stripRel).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    const legacyRels = resLegacy.files.relations.map(stripRel).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    assert.deepEqual(splitRels, legacyRels)
    // Project 1개, IamMember 2개(user:member, user:editor), ServiceAccount 1개, has_role_on 3개(user 2 + SA 1)
    assert.equal(splitRels.filter((r: any) => r.relation_type === 'has_role_on').length, 3)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
