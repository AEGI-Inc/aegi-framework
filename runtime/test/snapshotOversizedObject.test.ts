/**
 * 한 행 한도(1MB)를 넘는 객체가 하나 있어도 게시가 끝까지 간다. 그 객체만 빠지고 로그에 남는다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { dropOversizedObjects, loadSnapshot, snapshotRows } from '../engine/scripts/loader/snapshot.ts'
import { insertStatements, MAX_ROW_BYTES } from '../engine/scripts/loader/sql.ts'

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

test('한도를 넘는 객체 행은 빼지 않으면 문장을 만들다 멈춘다', () => {
  const { columns, rows } = snapshotRows(computed()).snap_objects
  assert.throws(() => insertStatements('snap_objects', ['snapshot_id', ...columns], rows.map(r => ['s', ...r])), /행 한도/)
})

test('한도를 넘는 객체 행만 빠진다', () => {
  const rows = snapshotRows(computed())
  const dropped = dropOversizedObjects(rows, 's')
  assert.deepEqual(dropped.map(d => d.id), ['microsoft:ServicePrincipal:big'])
  assert.ok(dropped[0].bytes > MAX_ROW_BYTES)
  assert.deepEqual(rows.snap_objects.rows.map(r => r[0]), ['microsoft:ServicePrincipal:small'])
})

test('게시는 끝까지 가고 뺀 객체를 로그와 결과로 알린다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const lines: string[] = []
    const loaded = await loadSnapshot(local.exec, computed(), { log: line => lines.push(line) })
    assert.deepEqual(loaded.droppedObjects.map(d => d.id), ['microsoft:ServicePrincipal:big'])
    assert.ok(lines.some(l => l.includes('microsoft:ServicePrincipal:big') && l.includes('행 한도')))
    const stored = await local.exec.query<{ id: string }>('SELECT id FROM snap_objects WHERE snapshot_id = ?', [loaded.id])
    assert.deepEqual(stored.map(r => r.id), ['microsoft:ServicePrincipal:small'])
    const [snap] = await local.exec.query<{ status: string }>('SELECT status FROM graph_snapshots WHERE id = ?', [loaded.id])
    assert.equal(snap.status, 'ready')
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
  } finally {
    local.close()
  }
})
