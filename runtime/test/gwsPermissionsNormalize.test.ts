import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { IM_MODEL_DIR } from '../src/paths.ts'
import { Credentials, type CollectorConfig } from '../engine/scripts/collect/config.ts'
import { HttpLayer, type HttpResponse, type Transport } from '../engine/scripts/collect/lib/http.ts'
import { Runner } from '../engine/scripts/collect/lib/runner.ts'
import { CollectStore } from '../engine/scripts/collect/lib/store.ts'
import { gwsCalls } from '../engine/scripts/collect/providers/gws.ts'
// @ts-expect-error 엔진 정규화기는 JS(.mjs)라 타입이 없다
import { normalizeProfiles } from '../engine/scripts/collect/profile-binding/runner/normalize.mjs'
// @ts-expect-error 위와 같다
import { parseOptions } from '../engine/scripts/collect/profile-binding/runner/options.mjs'

interface RawPage {
  call_id: string
  endpoint: string
  request_params: Record<string, unknown>
  payload: unknown
}

function writeGwsRun(root: string, runId: string, pages: RawPage[]): void {
  fs.mkdirSync(path.join(root, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'raw', runId, 'gws'), { recursive: true })
  const byCall = new Map<string, number>()
  const counts = new Map<string, number>()
  for (const p of pages) {
    const n = (byCall.get(p.call_id) ?? 0) + 1
    byCall.set(p.call_id, n)
    counts.set(p.call_id, n)
    fs.writeFileSync(
      path.join(root, 'raw', runId, 'gws', `${p.call_id}-${String(n).padStart(4, '0')}.json`),
      JSON.stringify({
        provider: 'gws',
        call_id: p.call_id,
        page: n,
        method: 'GET',
        endpoint: p.endpoint,
        request_params: p.request_params,
        collected_at: '2026-12-10T00:00:05Z',
        http_status: 200,
        response_sha256: 'x',
        payload_sha256: 'x',
        collector_version: 'test',
        credential_ref: 'CRED-GW-01',
        sanitization: {},
        payload: p.payload,
      }),
    )
  }
  fs.writeFileSync(
    path.join(root, 'runs', `${runId}.json`),
    JSON.stringify({
      run_id: runId,
      started_at: '2026-12-10T00:00:00Z',
      finished_at: '2026-12-10T00:00:10Z',
      calls: [...counts.entries()].map(([call_id, page_count]) => ({
        provider: 'gws',
        call_id,
        completeness: 'full',
        page_count,
      })),
    }),
  )
}

function baseGwsPages(): RawPage[] {
  return [
    {
      call_id: 'GW-01',
      endpoint: 'https://admin.googleapis.com/admin/directory/v1/customers/my_customer',
      request_params: {},
      payload: { id: 'C00000001', customerDomain: 'example.test' },
    },
    {
      call_id: 'GW-03',
      endpoint: 'https://admin.googleapis.com/admin/directory/v1/users',
      request_params: {},
      payload: {
        users: [
          { id: 'u1', primaryEmail: 'alice@example.test', name: { fullName: 'Alice' } },
          { id: 'u2', primaryEmail: 'bob@example.test', name: { fullName: 'Bob' } },
        ],
      },
    },
    {
      call_id: 'GW-04',
      endpoint: 'https://admin.googleapis.com/admin/directory/v1/groups',
      request_params: {},
      payload: {
        groups: [{ id: 'g1', email: 'eng@example.test', name: 'Engineering' }],
      },
    },
  ]
}

const SAMPLE_PERMS = [
  { id: 'p-owner', type: 'user', role: 'owner', emailAddress: 'alice@example.test' },
  { id: 'p-user', type: 'user', role: 'writer', emailAddress: 'bob@example.test' },
  { id: 'p-group', type: 'group', role: 'reader', emailAddress: 'eng@example.test' },
  { id: 'p-anyone', type: 'anyone', role: 'reader', allowFileDiscovery: false },
  { id: 'p-ext', type: 'user', role: 'commenter', emailAddress: 'guest@partner.test' },
]

function projectPermissionObjects(objects: any[]) {
  return objects
    .filter(o => o.canonical.provider === 'gws' && o.canonical.object_type === 'Permission')
    .map(o => ({
      fixture_key: o.fixture_key,
      display_name: o.fixture_meta.display_name,
      runtime_id: o.fixture_meta.im_profile.runtime_id,
      legacy_keys: o.fixture_meta.im_profile.legacy_keys,
      identifiers: o.canonical.identifiers,
      properties: o.canonical.properties,
      references: o.canonical.references,
    }))
    .sort((a, b) => a.fixture_key.localeCompare(b.fixture_key))
}

function projectPermissionRelations(relations: any[]) {
  return relations
    .filter(
      r =>
        r.canonical.provider === 'gws' &&
        (r.canonical.properties?.via_assignment || r.canonical.relation_type === 'shared_with'),
    )
    .map(r => ({
      relation_type: r.canonical.relation_type,
      references: r.canonical.references,
      properties: r.canonical.properties,
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}

test('GW-07 정규화: files.list inline permissions 와 별도 permissions.list 가 동일한 Permission 객체와 관계를 만든다 (#202)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-gw07-norm-'))
  try {
    const rawSeparate = path.join(tmp, 'raw-separate')
    const rawInline = path.join(tmp, 'raw-inline')
    const rawMixed = path.join(tmp, 'raw-mixed')

    writeGwsRun(rawSeparate, 'run-sep', [
      ...baseGwsPages(),
      {
        call_id: 'GW-07',
        endpoint: 'https://www.googleapis.com/drive/v3/files?corpora=user',
        request_params: { user: 'alice@example.test' },
        payload: {
          files: [
            {
              id: 'file-1',
              name: 'Quarterly Plan',
              mimeType: 'application/vnd.google-apps.document',
              owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-owner' }],
              shared: true,
            },
          ],
        },
      },
      {
        call_id: 'GW-07',
        endpoint: 'https://www.googleapis.com/drive/v3/files/file-1/permissions?supportsAllDrives=true',
        request_params: { user: 'alice@example.test', file: 'file-1' },
        payload: { permissions: SAMPLE_PERMS },
      },
    ])

    writeGwsRun(rawInline, 'run-inl', [
      ...baseGwsPages(),
      {
        call_id: 'GW-07',
        endpoint: 'https://www.googleapis.com/drive/v3/files?corpora=user',
        request_params: { user: 'alice@example.test' },
        payload: {
          files: [
            {
              id: 'file-1',
              name: 'Quarterly Plan',
              mimeType: 'application/vnd.google-apps.document',
              owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-owner' }],
              shared: true,
              permissions: SAMPLE_PERMS,
            },
          ],
        },
      },
    ])

    // 혼합: My Drive 파일은 inline, Shared Drive 파일은 별도 permissions.list 폴백
    writeGwsRun(rawMixed, 'run-mix', [
      ...baseGwsPages(),
      {
        call_id: 'GW-07',
        endpoint: 'https://www.googleapis.com/drive/v3/files?corpora=user',
        request_params: { user: 'alice@example.test' },
        payload: {
          files: [
            {
              id: 'file-1',
              name: 'Quarterly Plan',
              mimeType: 'application/vnd.google-apps.document',
              owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-owner' }],
              shared: true,
              permissions: SAMPLE_PERMS,
            },
            {
              id: 'sd-file-1',
              name: 'Shared Budget',
              mimeType: 'application/vnd.google-apps.spreadsheet',
              driveId: '0ADrive1',
              shared: true,
            },
          ],
        },
      },
      {
        call_id: 'GW-07',
        endpoint: 'https://www.googleapis.com/drive/v3/files/sd-file-1/permissions?supportsAllDrives=true',
        request_params: { user: 'alice@example.test', file: 'sd-file-1' },
        payload: {
          permissions: [{ id: 'p-sd-1', type: 'user', role: 'writer', emailAddress: 'bob@example.test' }],
        },
      },
    ])

    const sep = await normalizeProfiles(
      parseOptions(['--raw', rawSeparate, '--run', 'run-sep', '--out', path.join(tmp, 'out-sep'), '--model', IM_MODEL_DIR]),
    )
    const inl = await normalizeProfiles(
      parseOptions(['--raw', rawInline, '--run', 'run-inl', '--out', path.join(tmp, 'out-inl'), '--model', IM_MODEL_DIR]),
    )
    const mix = await normalizeProfiles(
      parseOptions(['--raw', rawMixed, '--run', 'run-mix', '--out', path.join(tmp, 'out-mix'), '--model', IM_MODEL_DIR]),
    )

    assert.equal(sep.verification.status, 'passed', JSON.stringify(sep.verification.checks.filter((c: any) => !c.ok)))
    assert.equal(inl.verification.status, 'passed', JSON.stringify(inl.verification.checks.filter((c: any) => !c.ok)))
    assert.equal(mix.verification.status, 'passed', JSON.stringify(mix.verification.checks.filter((c: any) => !c.ok)))

    const sepPerms = projectPermissionObjects(sep.files.objects)
    const inlPerms = projectPermissionObjects(inl.files.objects)
    assert.equal(sepPerms.length, SAMPLE_PERMS.length)
    assert.deepEqual(inlPerms, sepPerms)

    const sepRels = projectPermissionRelations(sep.files.relations)
    const inlRels = projectPermissionRelations(inl.files.relations)
    assert.ok(sepRels.length >= 4)
    assert.deepEqual(inlRels, sepRels)

    const mixPerms = projectPermissionObjects(mix.files.objects)
    assert.equal(mixPerms.length, SAMPLE_PERMS.length + 1)
    assert.ok(mixPerms.some(p => p.runtime_id === 'sd-file-1:p-sd-1'))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('GW-07 수집→정규화: 20명에게 같은 파일(권한 5개)이 보여도 inline permissions 는 1회만 저장되고 Permission observations 가 20배로 부풀지 않는다 (#218)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-gw07-dedup-norm-'))
  try {
    const rawDir = path.join(tmp, 'raw')
    const runId = 'run-dedup-20'
    const driveUsers = Array.from({ length: 20 }, (_, i) => `user${String(i + 1).padStart(2, '0')}@example.test`)
    const saKey = JSON.stringify({
      client_email: 'sa@example.test',
      private_key: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    })
    const jsonRes = (status: number, body: unknown): HttpResponse => ({ status, headers: {}, body })
    const transport: Transport = async req => {
      const u = new URL(req.url)
      if (req.method === 'POST' && u.pathname === '/token') {
        return jsonRes(200, { access_token: 'tok', expires_in: 3600 })
      }
      if (u.pathname === '/admin/directory/v1/customers/my_customer') {
        return jsonRes(200, { id: 'C00000001', customerDomain: 'example.test' })
      }
      if (u.pathname === '/admin/directory/v1/users') {
        return jsonRes(200, {
          users: [
            { id: 'u1', primaryEmail: 'alice@example.test', name: { fullName: 'Alice' } },
            { id: 'u2', primaryEmail: 'bob@example.test', name: { fullName: 'Bob' } },
          ],
        })
      }
      if (u.pathname === '/admin/directory/v1/groups') {
        return jsonRes(200, {
          groups: [{ id: 'g1', email: 'eng@example.test', name: 'Engineering' }],
        })
      }
      if (u.pathname === '/admin/directory/v1/groups/g1/members') {
        return jsonRes(200, { members: [] })
      }
      if (u.pathname === '/drive/v3/files') {
        return jsonRes(200, {
          files: [
            {
              id: 'file-1',
              name: 'Quarterly Plan',
              mimeType: 'application/vnd.google-apps.document',
              owners: [{ emailAddress: 'alice@example.test', permissionId: 'p-owner' }],
              shared: true,
              permissionIds: SAMPLE_PERMS.map(p => p.id),
              permissions: SAMPLE_PERMS,
            },
          ],
        })
      }
      return jsonRes(404, {})
    }
    const config: CollectorConfig = {
      since: '2026-12-01T00:00:00Z',
      github: { org: '', enterprise: '', repos: [] },
      okta: { scopes: [], policyTypes: [] },
      slack: { teamId: '', enterpriseId: '', extraChannels: [], appIds: [] },
      gws: { adminSubject: 'admin@example.test', driveUsers, forms: [], scripts: [], reportApplications: [] },
      worker: { baseUrl: '', tables: [] },
    }
    const store = new CollectStore(rawDir, runId)
    const runner = new Runner({
      store,
      http: new HttpLayer({ transport, retryDelayMs: 0 }),
      period: { since: config.since, until: '2026-12-10T00:00:00.000Z' },
      now: () => new Date('2026-12-10T00:00:00Z'),
    })
    const calls = gwsCalls({ config, creds: new Credentials({ GWS_COLLECTOR_SA_KEY: saKey }, '/'), transport })
      .filter(c => ['GW-01', 'GW-03', 'GW-04', 'GW-07'].includes(c.id))
    const run = await runner.runAll(calls, {})
    assert.equal(run.calls.find(c => c.call_id === 'GW-07')?.completeness, 'full')

    const gwsRawDir = path.join(rawDir, 'raw', runId, 'gws')
    const gw07Files = fs.readdirSync(gwsRawDir).filter(f => f.startsWith('GW-07-')).sort()
    assert.equal(gw07Files.length, 20)
    const withInlinePerms = gw07Files.filter(f => {
      const env = JSON.parse(fs.readFileSync(path.join(gwsRawDir, f), 'utf8'))
      return Array.isArray(env.payload?.files?.[0]?.permissions)
    })
    assert.equal(withInlinePerms.length, 1, '20쪽 중 1쪽에만 inline permissions 가 저장되어야 한다')

    const norm = await normalizeProfiles(
      parseOptions(['--raw', rawDir, '--run', runId, '--out', path.join(tmp, 'out'), '--model', IM_MODEL_DIR]),
    )
    assert.equal(norm.verification.status, 'passed', JSON.stringify(norm.verification.checks.filter((c: any) => !c.ok)))
    const permObjects = norm.files.objects.filter(
      (o: any) => o.canonical.provider === 'gws' && o.canonical.object_type === 'Permission',
    )
    assert.equal(permObjects.length, SAMPLE_PERMS.length)
    for (const p of permObjects) {
      assert.equal(
        p.canonical.source.observations.length,
        1,
        `${p.fixture_key}: observations 가 1개여야 함 (실제 ${p.canonical.source.observations.length}개)`,
      )
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
