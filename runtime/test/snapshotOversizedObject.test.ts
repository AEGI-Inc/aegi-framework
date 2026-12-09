/**
 * 로컬 SQLite 게시는 한 행 한도(1MB)를 넘는 속성 객체와 출처 기록이 6,000건 쌓인 객체 모두 줄이거나 빼지 않고 전부 게시한다.
 * D1 문장 생성기(insertStatements)는 D1 한도 검사를 유지한다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { accessTableRows, accessTargetsOf, bundleFromSnapshot, loadSnapshot, snapshotRows, verifySnapshotRows } from '../engine/scripts/loader/snapshot.ts'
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

test('접근 표는 머리 행과 대상 행으로 적재되고 검증을 지난다 (대상 행은 묶음마다 넣는다)', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const targets = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t-${String(i).padStart(2, '0')}`, [{ person: 'p', pad: 'x'.repeat(i === 7 ? 1_200_000 : 700_000) }]]))
    const c = { ...computed(), files: { ...computed().files, objects: [small] }, accessTable: { version: 1, targets } } as unknown as ComputedSnapshot
    const loaded = await loadSnapshot(local.exec, c)
    const ids = (await local.exec.query<{ id: string }>("SELECT id FROM snap_documents WHERE snapshot_id = ? AND id LIKE 'access_table%' ORDER BY ord", [loaded.id])).map(r => r.id)
    assert.equal(ids[0], 'access_table@head')
    assert.equal(ids.filter(id => /^access_table@\d{8}$/.test(id)).length, 30)
    assert.ok(ids.includes('access_table@00000007#0'), '한 행 한도를 넘는 대상은 조각으로 나뉜다')
    const [snap] = await local.exec.query<{ status: string; counts: string }>('SELECT status, counts FROM graph_snapshots WHERE id = ?', [loaded.id])
    assert.equal(snap.status, 'ready')
    const [{ n }] = await local.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_documents WHERE snapshot_id = ?', [loaded.id])
    assert.equal(JSON.parse(snap.counts).snap_documents, n)

    // 조각 행 하나가 빠지면 대상 행 수는 그대로여도 검증이 잡는다
    const rows = snapshotRows(c)
    const accessRows = [...accessTableRows(c)].length
    assert.deepEqual(await verifySnapshotRows(local.exec, loaded.id, rows, accessTargetsOf(c), accessRows), [])
    await local.exec.batch([{ sql: "DELETE FROM snap_documents WHERE snapshot_id = ? AND id = 'access_table@00000007#0'", params: [loaded.id] }])
    const problems = await verifySnapshotRows(local.exec, loaded.id, rows, accessTargetsOf(c), accessRows)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /조각 포함 기대/)
  } finally {
    local.close()
  }
})

test('접근 표 대상 행 번호는 로캘과 무관하게 코드 단위 순서로 매긴다', () => {
  const targets = Object.fromEntries(['b', 'a', 'B', 'ä', '가', '_x'].map(k => [k, []]))
  const c = { ...computed(), accessTable: { version: 1, targets } } as unknown as ComputedSnapshot
  const order = [...accessTableRows(c)].map(([, , detail]) => JSON.parse(detail).target)
  assert.deepEqual(order, ['B', '_x', 'a', 'b', 'ä', '가'])
})
