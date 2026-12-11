/**
 * 로컬 SQLite 게시는 한 행 한도(1MB)를 넘는 속성 객체와 출처 기록이 6,000건 쌓인 객체 모두 줄이거나 빼지 않고 전부 게시한다.
 * D1 문장 생성기(insertStatements)는 D1 한도 검사를 유지한다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { bundleFromSnapshot, loadSnapshot, snapshotRows, verifySnapshotRows } from '../engine/scripts/loader/snapshot.ts'
import { insertStatements, MAX_ROW_BYTES, rowBytes } from '../engine/scripts/loader/sql.ts'

const object = (key: string, properties: Record<string, unknown>) => ({
  fixture_key: key,
  canonical: { provider: 'microsoft', object_type: 'ServicePrincipal', interfaces: ['Principal'], properties, source: { observations: [] } },
})
/** 속성 하나가 한도보다 큰 객체 (권한 범위 목록이 큰 서비스 주체 모양) */
const big = object('microsoft:ServicePrincipal:big', { oauth2PermissionScopes: Array.from({ length: 2200 }, (_, i) => ({ id: `scope-${i}`, value: 'x'.repeat(500) })) })
const small = object('microsoft:ServicePrincipal:small', { displayName: 'small' })
const computed = () => ({
  findings: [], threatsV2: [], blast: [], aggregates: [],
  datasetSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64), inputsSha256: 'c'.repeat(64),
  files: { manifest: { created_at: '2026-12-08T00:00:00Z' }, objects: [small, big], relations: [], links: [], observations: [], evidence_links: [] },
}) as unknown as ComputedSnapshot

test('D1 문장 생성기(insertStatements)는 한도를 넘는 행에서 멈춘다', () => {
  const { columns, rows } = snapshotRows(computed()).snap_objects
  assert.throws(() => insertStatements('snap_objects', ['snapshot_id', ...columns], rows.map(r => ['s', ...r])), /행 한도/)
})

test('로컬 SQLite 게시는 1MB 를 넘는 속성 객체도 빼지 않고 전부 게시한다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const loaded = await loadSnapshot(local.exec, computed())
    const stored = await local.exec.query<{ id: string }>('SELECT id FROM snap_objects WHERE snapshot_id = ? ORDER BY ord', [loaded.id])
    assert.deepEqual(stored.map(r => r.id), ['microsoft:ServicePrincipal:small', 'microsoft:ServicePrincipal:big'])
    const [snap] = await local.exec.query<{ status: string }>('SELECT status FROM graph_snapshots WHERE id = ?', [loaded.id])
    assert.equal(snap.status, 'ready')
  } finally {
    local.close()
  }
})

/** 관찰 기록이 쌓인 객체 (모든 계정이 속한 그룹 모양). 계정마다 기록 한 건, 수집 시각은 두 번 */
const crowded = (n: number) => ({
  fixture_key: 'atlassian:Group:everyone',
  canonical: {
    provider: 'atlassian', object_type: 'Group', interfaces: ['Group'], properties: { name: 'everyone' },
    source: { observations: Array.from({ length: n }, (_, i) => ({ api: `https://api.atlassian.com/scim/accounts/acct-${String(i).padStart(6, '0')}/groups?pad=${'p'.repeat(200)}`, record: `acct-${i}`, collected_at: i === 0 ? '2026-12-01T00:00:00Z' : '2026-12-08T00:00:00Z' })) },
  },
})

test('출처 기록이 6,000건 쌓인 객체도 객체 행은 한도 아래로 유지되고 기록은 줄이지 않고 전부 게시된다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const base = Date.parse('2026-12-08T00:00:00Z')
    const obj = crowded(6000)
    obj.canonical.source.observations.forEach((o, i) => { o.collected_at = new Date(base + ((i * 7919) % 6000) * 1000 + i % 1000).toISOString() })
    const c = { ...computed(), files: { ...computed().files, objects: [small, obj, big] } } as unknown as ComputedSnapshot
    const rows = snapshotRows(c)
    const groupRow = rows.snap_objects.rows.find(r => r[0] === 'atlassian:Group:everyone')!
    assert.ok(rowBytes(['s', ...groupRow]) < MAX_ROW_BYTES)

    const loaded = await loadSnapshot(local.exec, c)
    const stored = await local.exec.query<{ id: string }>('SELECT id FROM snap_objects WHERE snapshot_id = ? ORDER BY ord', [loaded.id])
    assert.deepEqual(stored.map(r => r.id), ['microsoft:ServicePrincipal:small', 'atlassian:Group:everyone', 'microsoft:ServicePrincipal:big'])
    const [{ n }] = await local.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ? AND object_key = ?', [loaded.id, 'atlassian:Group:everyone'])
    assert.equal(n, 6000)

    const bundle = await bundleFromSnapshot(local.exec, loaded.id, '2026-12-08T00:00:00Z') as { objects: any[] }
    assert.deepEqual(bundle.objects, [small, obj, big])
  } finally {
    local.close()
  }
})

test('접근 표 v2 는 snap_access_* 표에 묶음마다 적재되고 검증을 지난다 (줄 수가 어긋나면 잡는다)', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    // 보유 주체 줄은 한 묶음(20,000)을 넘게 만든다
    const holders = Array.from({ length: 45_000 }, (_, i) => ({ holder: `h-${i % 9}`, target: `t-${i}`, direct: [1, 0] as [number, number], directSure: [1, 0] as [number, number] }))
    const accessV2 = {
      holders: () => holders,
      members: () => [{ person: 'p', ord: 0, account: 'p', holder: 'h-0' }, { person: 'p', ord: 1, account: 'p2', holder: 'h-1' }],
      exceptions: () => [{ person: 'p', target: 't-0', row: { derived: [1, 2] as [number, number] } }],
      accounts: () => ({ p: ['p', 'p2'] }),
    }
    const c = { ...computed(), files: { ...computed().files, objects: [small] }, accessV2 } as unknown as ComputedSnapshot
    const loaded = await loadSnapshot(local.exec, c)
    const count = async (t: string) => (await local.exec.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE snapshot_id = ?`, [loaded.id]))[0].n
    assert.equal(await count('snap_access_holders'), 45_000)
    assert.equal(await count('snap_access_members'), 2)
    assert.equal(await count('snap_access_exceptions'), 1)
    const [snap] = await local.exec.query<{ status: string; counts: string }>('SELECT status, counts FROM graph_snapshots WHERE id = ?', [loaded.id])
    assert.equal(snap.status, 'ready')
    assert.equal(JSON.parse(snap.counts).snap_access_holders, 45_000)

    // 줄이 빠지면 검증이 잡는다
    const rows = snapshotRows(c)
    const counts = { snap_access_holders: 45_000, snap_access_members: 2, snap_access_exceptions: 1 }
    assert.deepEqual(await verifySnapshotRows(local.exec, loaded.id, rows, counts), [])
    await local.exec.batch([{ sql: "DELETE FROM snap_access_holders WHERE snapshot_id = ? AND target = 't-7'", params: [loaded.id] }])
    const problems = await verifySnapshotRows(local.exec, loaded.id, rows, counts)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /snap_access_holders 건수/)
  } finally {
    local.close()
  }
})
