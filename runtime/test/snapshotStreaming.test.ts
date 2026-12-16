/**
 * 게시를 흘려 넣고 흘려 비교하는 경로(#164)를 지키는 시험.
 * 넣는 묶음 크기, 흘려 넣은 DB 와 batch 경로 DB 의 일치, 흘린 비교 함수, EA 흘려 읽기를 본다. 데이터는 합성이다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { migrate, openDb } from '../src/db.ts'
import { publishDataset } from '../src/publish.ts'
import { SAMPLE_DIR } from '../src/paths.ts'
import { computeSnapshot, iterEffectiveAccess, readJsonFile, streamEffectiveAccess, type ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { bundleFromFiles, sameBundle } from '../engine/scripts/loader/kv.ts'
import { ACCESS_V2_TABLES, bundleFromSnapshot, loadSnapshot, ordPages, SNAPSHOT_TABLES } from '../engine/scripts/loader/snapshot.ts'
import { snapshotDiffersFromFiles } from '../engine/scripts/loader/snapshotCompare.ts'
import { packJson, unpackJson, type PackedJson } from '../engine/scripts/loader/jsonBlob.ts'
import { rowBytes, type SqlExecutor } from '../engine/scripts/loader/sql.ts'

const GROUP_ROWS = 5_000
const GROUP_BYTES = 16 * 1024 * 1024

const object = (key: string, pad = '') => ({
  fixture_key: key,
  canonical: { provider: 'okta', object_type: 'User', interfaces: ['Principal'], displayName: key, properties: { pad }, source: { observations: [] } },
})

const computedOf = (objects: unknown[]) => ({
  findings: [], threatsV2: [], blast: [], aggregates: [],
  datasetSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64), inputsSha256: 'c'.repeat(64),
  files: { manifest: { created_at: '2026-12-10T00:00:00Z' }, objects, relations: [], links: [], observations: [], evidence_links: [] },
}) as unknown as ComputedSnapshot

/** insertRows 호출마다 (표, 행 수, 문자열 합)을 적는다 */
function recording(exec: SqlExecutor) {
  const calls: Array<{ table: string; rows: number; bytes: number }> = []
  const wrapped: SqlExecutor = {
    query: (sql, params) => exec.query(sql, params),
    batch: s => exec.batch(s),
    insertRows: async (table, columns, rows) => {
      calls.push({ table, rows: rows.length, bytes: rows.reduce((n, r) => n + rowBytes(r), 0) })
      await exec.insertRows!(table, columns, rows)
    },
  }
  return { wrapped, calls }
}

test('흘려 넣기: insertRows 한 번의 행 수와 문자열 합이 한도(5,000행, 16MB)를 넘지 않는다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const rec = recording(local.exec)
    // 행 수 한도: 작은 객체 12,000개. 바이트 한도: 객체 하나가 약 1MB 인 객체 40개
    const small = Array.from({ length: 12_000 }, (_, i) => object(`okta:User:s${i}`))
    const fat = Array.from({ length: 40 }, (_, i) => object(`okta:User:f${i}`, 'x'.repeat(1_000_000)))
    await loadSnapshot(rec.wrapped, computedOf([...small, ...fat]))
    const objectCalls = rec.calls.filter(c => c.table === 'snap_objects')
    assert.ok(objectCalls.length >= 4, `묶음이 나뉘어야 한다 (실제 ${objectCalls.length}번)`)
    for (const c of rec.calls) {
      assert.ok(c.rows <= GROUP_ROWS, `${c.table} 한 묶음 ${c.rows}행`)
      assert.ok(c.rows === 1 || c.bytes <= GROUP_BYTES, `${c.table} 한 묶음 ${c.bytes}바이트`)
    }
    const [{ n }] = await local.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_objects')
    assert.equal(n, 12_040)
  } finally {
    local.close()
  }
})

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

test('흘려 넣은 DB 와 batch 경로(insertRows 없음)로 넣은 DB 의 모든 스냅샷 표 행과 counts 가 같다', async () => {
  const flow = openDb(':memory:')
  const batch = openDb(':memory:')
  try {
    await migrate(flow)
    await migrate(batch)
    const c = computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration' })
    const batchExec: SqlExecutor = { query: (sql, params) => batch.exec.query(sql, params), batch: s => batch.exec.batch(s) }
    const a = await loadSnapshot(flow.exec, c)
    const b = await loadSnapshot(batchExec, c)
    assert.equal(a.id, b.id)
    for (const table of [...SNAPSHOT_TABLES, ...ACCESS_V2_TABLES]) {
      const order = table === 'snap_object_sources' ? 'object_key, ord' : table === 'snap_access_exceptions' ? 'person, target' : table === 'snap_access_members' ? 'person, ord' : table === 'snap_access_holders' ? 'holder, target' : 'ord'
      const rowsFlow = await flow.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${order}`, [a.id])
      const rowsBatch = await batch.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${order}`, [b.id])
      assert.deepEqual(rowsFlow, rowsBatch, `표 ${table} 내용이 같다`)
    }
    const eaRows = await flow.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_effective_access WHERE snapshot_id = ?', [a.id])
    assert.ok(eaRows[0].n > 0, '시험 자료에 EA 행이 있어야 한다')
    const [{ n: holders }] = await flow.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_access_holders WHERE snapshot_id = ?', [a.id])
    assert.ok(holders > 0, '시험 자료에 접근 표 v2 줄이 있어야 한다')
    const [sa] = await flow.exec.query<{ counts: string; status: string }>('SELECT counts, status FROM graph_snapshots WHERE id = ?', [a.id])
    const [sb] = await batch.exec.query<{ counts: string; status: string }>('SELECT counts, status FROM graph_snapshots WHERE id = ?', [b.id])
    assert.equal(sa.counts, sb.counts)
    assert.equal(sa.status, 'ready')
    assert.equal(sb.status, 'ready')
    // 이미 ready 인 같은 스냅샷은 행을 만들지 않고 바로 돌려준다
    const rec = recording(flow.exec)
    const again = await loadSnapshot(rec.wrapped, c)
    assert.equal(again.reused, true)
    assert.equal(rec.calls.length, 0)
  } finally {
    flow.close()
    batch.close()
  }
})

/** 표본 데이터셋 복사본. 출처 기록이 있는 객체를 더해 snap_object_sources 도 채운다 */
function sampleCopy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-stream-pub-'))
  for (const name of fs.readdirSync(SAMPLE_DATASET)) fs.copyFileSync(path.join(SAMPLE_DATASET, name), path.join(dir, name))
  const objects = JSON.parse(fs.readFileSync(path.join(dir, 'objects.json'), 'utf8'))
  for (let i = 0; i < 3; i++) {
    objects.push({
      fixture_key: `gws:User:stream-${i}`,
      canonical: {
        provider: 'gws', object_type: 'User', interfaces: ['Principal'], displayName: `stream-${i}`, properties: { primaryEmail: `s${i}@example.test` },
        source: { observations: [
          { api: 'https://admin.googleapis.com/x', params: { call_id: 'GW-01' }, record: 'measured', collected_at: '2026-12-09T00:00:00Z' },
          { api: 'https://admin.googleapis.com/y', record: 'measured', collected_at: '2026-12-09T01:00:00Z', extra: `비표준 ${i}` },
        ] },
      },
    })
  }
  fs.writeFileSync(path.join(dir, 'objects.json'), JSON.stringify(objects, null, 1) + '\n')
  return dir
}

test('snapshotDiffersFromFiles: 정상이면 null, 관계·출처 기록·EA 행·문서 하나를 바꾸거나 지우면 다른 곳을 돌려주고 sameBundle 과 판정이 같다', async () => {
  const dir = sampleCopy()
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const res = await publishDataset(local.exec, dir)
    const id = res.snapshotId
    const viaSameBundle = async () => sameBundle(await bundleFromSnapshot(local.exec, id, 't'), bundleFromFiles(dir, 't'))
    const check = async (label: string, expectDiffers: boolean) => {
      const differs = await snapshotDiffersFromFiles(local.exec, id, dir)
      assert.equal(differs !== null, expectDiffers, `${label}: ${differs}`)
      assert.equal(await viaSameBundle(), !expectDiffers, `${label}: sameBundle 과 판정이 같다`)
      return differs
    }
    await check('정상', false)

    /** 칸 하나를 바꾸고 판정을 본 뒤 되돌린다 */
    const change = async (label: string, table: string, column: string, where: string, next: (orig: PackedJson) => PackedJson) => {
      const [{ v }] = await local.exec.query<{ v: PackedJson }>(`SELECT ${column} AS v FROM ${table} WHERE snapshot_id = ? AND ${where}`, [id])
      await local.exec.query(`UPDATE ${table} SET ${column} = ? WHERE snapshot_id = ? AND ${where}`, [next(v), id])
      const differs = await check(label, true)
      await local.exec.query(`UPDATE ${table} SET ${column} = ? WHERE snapshot_id = ? AND ${where}`, [v, id])
      await check(`${label}(되돌림)`, false)
      return differs!
    }
    /** 행 하나를 지우고 판정을 본 뒤 되돌린다 */
    const remove = async (label: string, table: string, where: string) => {
      const [row] = await local.exec.query<Record<string, unknown>>(`SELECT * FROM ${table} WHERE snapshot_id = ? AND ${where}`, [id])
      await local.exec.query(`DELETE FROM ${table} WHERE snapshot_id = ? AND ${where}`, [id])
      const differs = await check(label, true)
      const columns = Object.keys(row)
      await local.exec.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map(k => row[k]))
      await check(`${label}(되돌림)`, false)
      return differs!
    }
    const tamper = (detail: PackedJson): PackedJson => {
      const next = { ...unpackJson<Record<string, unknown>>(detail), x_tamper: 1 }
      return detail instanceof Uint8Array ? packJson(next) : JSON.stringify(next)
    }

    assert.match(await change('관계 detail', 'snap_relations', 'detail', 'ord = 5', tamper), /^relations: 5번째/)
    assert.match(await change('객체 detail', 'snap_objects', 'detail', 'ord = 2', tamper), /^objects: 2번째/)
    assert.match(await change('객체 출처 기록', 'snap_object_sources', 'api', "object_key = 'gws:User:stream-1' AND ord = 0", () => 'x-tamper'), /^objects: /)
    assert.match(await change('비표준 출처 기록', 'snap_object_sources', 'detail', "object_key = 'gws:User:stream-2' AND ord = 1", tamper), /^objects: /)
    assert.match(await remove('객체 출처 기록 삭제', 'snap_object_sources', "object_key = 'gws:User:stream-0' AND ord = 1"), /^objects: /)
    assert.match(await change('EA 행', 'snap_effective_access', 'detail', 'ord = 3', tamper), /^effective_access 행: 3번째/)
    assert.match(await remove('EA 행 삭제(마지막)', 'snap_effective_access', 'ord = (SELECT MAX(ord) FROM snap_effective_access WHERE snapshot_id = ?)'.replace('?', `'${id}'`)), /^effective_access 행: /)
    assert.match(await change('문서 manifest', 'snap_documents', 'detail', "id = 'manifest'", tamper), /^manifest: /)
    assert.match(await change('EA 머리', 'snap_documents', 'detail', "id = 'effective_access'", tamper), /effective_access: 행을 뺀 머리/)
    assert.match(await change('파일 목록 문서', 'snap_documents', 'detail', "id = '_files'", orig => JSON.stringify(unpackJson<string[]>(orig).filter((n: string) => n !== 'links'))), /^파일 목록이 다르다/)
    assert.match(await remove('원소 삭제(마지막 증거 연결)', 'snap_evidence_links', 'ord = (SELECT MAX(ord) FROM snap_evidence_links)'), /^evidence_links: /)

    // 파일 쪽이 바뀌어도 잡는다: 관찰 파일에 원소 하나 더하기
    const obsFile = path.join(dir, 'observations.json')
    const obsText = fs.readFileSync(obsFile, 'utf8')
    fs.writeFileSync(obsFile, JSON.stringify([...JSON.parse(obsText), { id: 'extra-obs', kind: 'x' }], null, 1) + '\n')
    assert.match((await check('파일에 원소 추가', true))!, /^observations: 파일 원소가 .*많다/)
    fs.writeFileSync(obsFile, obsText)
    await check('파일 복구', false)

    // 필수 파일이 없으면 bundleFromFiles 와 같은 오류를 던진다
    fs.rmSync(path.join(dir, 'links.json'))
    await assert.rejects(snapshotDiffersFromFiles(local.exec, id, dir), /데이터셋 파일이 없다: links/)
    assert.throws(() => bundleFromFiles(dir, 't'), /데이터셋 파일이 없다: links/)
  } finally {
    local.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('iterEffectiveAccess: 아주 작은 조각 크기(7바이트)와 한글·이스케이프 문자열에서도 readJsonFile 과 같은 행·머리를 낸다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-stream-ea-'))
  try {
    const ea = {
      version: 1,
      note: '한글 "머리" \\역슬래시\n줄바꿈',
      rows: [
        { id: 'ea-1', level: 'admin', label: '한글 "인용" \\슬래시\n줄바꿈, [배열] {중괄호}', via: [{ edge: 'a' }] },
        { id: 'ea-2', level: 'read', label: '쉼표,괄호][}{', via: [] },
        { id: 'ea-3', level: 'write', via: [{ n: { deep: [1, 2, { k: '가나다' }] } }] },
      ],
      tail: { count: 3, list: [1, 2] },
    }
    const file = path.join(dir, 'effective_access.json')
    fs.writeFileSync(file, JSON.stringify(ea, null, 1) + '\n')
    const whole = readJsonFile(file) as typeof ea
    for (const chunk of [1, 7, 64, undefined]) {
      const it = iterEffectiveAccess(file, chunk)
      const rows: unknown[] = []
      let step = it.next()
      while (!step.done) { rows.push(step.value); step = it.next() }
      assert.deepEqual(rows, whole.rows, `조각 ${chunk} 행`)
      assert.deepEqual(step.value, { ...whole, rows: [] }, `조각 ${chunk} 머리`)
      assert.deepEqual(Object.keys(step.value), Object.keys(whole), `조각 ${chunk} 머리 키 순서`)
    }
    // 콜백 형태(streamEffectiveAccess)도 같다
    const viaCallback: unknown[] = []
    const head = streamEffectiveAccess(file, row => { viaCallback.push(row) }, 7)
    assert.deepEqual(viaCallback, whole.rows)
    assert.deepEqual(head, { ...whole, rows: [] })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('적재 검증: 건수가 같아도 두 행의 id 가 바뀌어 있으면 표 이름과 함께 실패하고 ready 가 되지 않는다', async () => {
  const c = computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration' })
  // 파일과 견주지 않는 표는 이 검증만 본다. snap_documents 는 id 로 찾는 문서라 함께 본다
  for (const table of ['snap_findings', 'snap_blast_radius', 'snap_observation_keys', 'snap_objects', 'snap_documents']) {
    const local = openDb(':memory:')
    try {
      await migrate(local)
      let swapped = false
      // 적재가 끝나고 검증을 시작하는 때(status 를 verifying 으로 바꾸는 문장)에 앞 두 행의 id 를 맞바꾼다
      const exec: SqlExecutor = {
        ...local.exec,
        query: async (sql, params) => {
          if (sql.includes("status = 'verifying'")) {
            const [a, b] = await local.exec.query<{ id: string; ord: number }>(`SELECT id, ord FROM ${table} ORDER BY ord LIMIT 2`)
            assert.ok(a && b, `${table}: 표본에 행이 둘 이상 있어야 한다`)
            for (const [id, ord] of [['x-tmp', a.ord], [a.id, b.ord], [b.id, a.ord]]) await local.exec.query(`UPDATE ${table} SET id = ? WHERE ord = ?`, [id, ord])
            swapped = true
          }
          return local.exec.query(sql, params)
        },
      }
      await assert.rejects(loadSnapshot(exec, c), new RegExp(`${table} id 차례가 다르다`), table)
      assert.ok(swapped)
      const [{ status }] = await local.exec.query<{ status: string }>('SELECT status FROM graph_snapshots')
      assert.equal(status, 'failed', table)
    } finally {
      local.close()
    }
  }
})

test('ord 쪽 읽기는 모든 표에서 색인을 타고 쪽마다 정렬하지 않는다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    // snap_object_sources 는 ord 가 객체마다 다시 시작해 ord 쪽으로 읽지 않는다
    for (const table of SNAPSHOT_TABLES.filter(t => t !== 'snap_object_sources')) {
      let sql = ''
      const exec: SqlExecutor = { ...local.exec, query: async (text, params) => { sql = text; return local.exec.query(text, params) } }
      for await (const _ of ordPages(exec, table, 'x', 'id', 10)) { /* 빈 표라 쪽이 없다. 실제로 보낸 문장만 본다 */ }
      const plan = (await local.exec.query<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ['x', 0, 10])).map(r => r.detail).join(' / ')
      assert.match(plan, /USING (COVERING )?INDEX/, `${table}: ${plan}`)
      // 문서(조각 포함), 집계, 기대 결과(합성 정답) 표는 1배에서도 한 쪽에 다 들어가 정렬이 한 번뿐이다
      if (!['snap_documents', 'snap_aggregates', 'snap_expected_findings'].includes(table)) assert.doesNotMatch(plan, /TEMP B-TREE/, `${table}: ${plan}`)
    }
  } finally {
    local.close()
  }
})
