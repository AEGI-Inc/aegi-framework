import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { IM_MODEL_DIR } from '../src/paths.ts'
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
