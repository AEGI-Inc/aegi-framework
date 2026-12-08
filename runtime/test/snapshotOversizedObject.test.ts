/**
 * 한 행 한도(1MB)를 넘는 객체가 하나 있어도 게시가 끝까지 간다. 그 객체만 빠지고 로그에 남는다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { accessTableRows, accessTargetsOf, bundleWithoutObjects, dropOversizedObjects, fitOversizedObjects, loadSnapshot, snapshotRows, verifySnapshotRows } from '../engine/scripts/loader/snapshot.ts'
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

/** 관찰 기록이 쌓여 한도를 넘는 객체 (모든 계정이 속한 그룹 모양). 계정마다 기록 한 건, 수집 시각은 두 번 */
const crowded = (n: number) => ({
  fixture_key: 'atlassian:Group:everyone',
  canonical: {
    provider: 'atlassian', object_type: 'Group', interfaces: ['Group'], properties: { name: 'everyone' },
    source: { observations: Array.from({ length: n }, (_, i) => ({ api: `https://api.atlassian.com/scim/accounts/acct-${String(i).padStart(6, '0')}/groups?pad=${'p'.repeat(200)}`, record: `acct-${i}`, collected_at: i === 0 ? '2026-12-01T00:00:00Z' : '2026-12-08T00:00:00Z' })) },
  },
})

test('관찰 기록이 쌓여 넘친 객체는 빼지 않고 기록을 줄여 남긴다', () => {
  const obj = crowded(6000)
  const c = { ...computed(), files: { ...computed().files, objects: [small, obj, big] } } as unknown as ComputedSnapshot
  const rows = snapshotRows(c)
  const { dropped, trimmed } = fitOversizedObjects(rows, 's')
  // 속성이 큰 객체는 줄일 기록이 없어 그대로 빠진다
  assert.deepEqual(dropped.map(d => d.id), ['microsoft:ServicePrincipal:big'])
  assert.deepEqual(trimmed.map(t => t.id), ['atlassian:Group:everyone'])
  const t = trimmed[0]!
  assert.equal(t.kept + t.omitted, 6000)
  assert.ok(t.kept > 100 && t.omitted > 0)
  const row = rows.snap_objects.rows.find(r => r[0] === 'atlassian:Group:everyone')!
  // 줄인 행은 한도 안이고 문장을 만들 수 있다
  assert.doesNotThrow(() => insertStatements('snap_objects', ['snapshot_id', ...snapshotRows(c).snap_objects.columns], [['s', ...row]]))
  const stored = JSON.parse(String(row.at(-1)))
  const obs = stored.canonical.source.observations as Array<{ collected_at: string; record: string }>
  assert.equal(stored.canonical.source.observations_omitted, t.omitted)
  // 수집 시각마다 하나는 남는다(시각이 하나뿐인지 보는 판정이 바뀌지 않게). 오래된 시각의 기록은 하나뿐이었다
  assert.deepEqual([...new Set(obs.map(o => o.collected_at))].sort(), ['2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z'])
  // 원래 순서를 지킨다
  const idx = obs.map(o => Number(o.record.slice(5)))
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b))
  // 나머지 속성은 그대로다
  assert.deepEqual(stored.canonical.properties, obj.canonical.properties)
  // 데이터셋 번들에도 같은 줄임과 빼기를 적용한다
  const bundle = bundleWithoutObjects({ objects: [small, obj, big] }, dropped, trimmed) as { objects: any[] }
  assert.deepEqual(bundle.objects.map(o => o.fixture_key), ['microsoft:ServicePrincipal:small', 'atlassian:Group:everyone'])
  assert.deepEqual(bundle.objects[1], stored)
})

test('관찰 기록을 줄인 객체도 게시가 끝까지 가고 번들 비교를 지난다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const lines: string[] = []
    const c = { ...computed(), files: { ...computed().files, objects: [small, crowded(6000)] } } as unknown as ComputedSnapshot
    const loaded = await loadSnapshot(local.exec, c, { log: line => lines.push(line) })
    assert.deepEqual(loaded.droppedObjects, [])
    assert.deepEqual(loaded.trimmedObjects.map(t => t.id), ['atlassian:Group:everyone'])
    assert.ok(lines.some(l => l.includes('atlassian:Group:everyone') && l.includes('관찰 기록을 줄여')))
    const stored = await local.exec.query<{ id: string }>('SELECT id FROM snap_objects WHERE snapshot_id = ? ORDER BY ord', [loaded.id])
    assert.deepEqual(stored.map(r => r.id), ['microsoft:ServicePrincipal:small', 'atlassian:Group:everyone'])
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
