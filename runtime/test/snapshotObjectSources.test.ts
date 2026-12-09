/**
 * 출처 기록(canonical.source.observations) 분리, 요약, 되살리기, 옛 스냅샷 호환, 로컬 일괄 적재기 시험.
 * 실패하는 시험을 먼저 만들고 구현으로 통과시킨다.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { migrate, openDb } from '../src/db.ts'
import { publishDataset } from '../src/publish.ts'
import { viewManifest, viewObjectDetail } from '../dashboard/server/snapshotView.ts'
import { runServerTool } from '../dashboard/server/graphTools.ts'
import { bundleTextForSnapshot, clearSnapshotBundleCache } from '../dashboard/server/snapshotBundle.ts'
import { handleGraphRequest } from '../dashboard/server/graph.ts'
import { runPythonCheck, snapshotObjectLines } from '../engine/scripts/compliance/worker.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { bundleFromSnapshot, loadSnapshot, pruneSnapshots, setHead, snapshotRows, SNAPSHOT_TABLES } from '../engine/scripts/loader/snapshot.ts'
import { insertStatements, type SqlExecutor } from '../engine/scripts/loader/sql.ts'
import { bundleFromFiles, sameBundle } from '../engine/scripts/loader/kv.ts'

const CHECKS_PY = path.join(path.dirname(fileURLToPath(import.meta.url)), '../engine/scripts/compliance/checks.py')
const python = ['python', 'python3'].find(p => spawnSync(p, ['-c', 'import sys; assert sys.version_info >= (3, 9)'], { windowsHide: true }).status === 0)

function writeDatasetDir(dir: string, objects: unknown[], createdAt = '2026-12-09T00:00:00Z') {
  fs.mkdirSync(dir, { recursive: true })
  const write = (name: string, val: unknown) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(val, null, 1) + '\n')
  write('manifest', { format: 'aegi-dataset/v2', created_at: createdAt, providers: ['atlassian', 'gws', 'microsoft'] })
  write('objects', objects)
  write('relations', [])
  write('links', [])
  write('observations', [])
  write('evidence_links', [])
}

function makeCrowdedGroup(count = 6000) {
  const base = Date.parse('2026-12-08T00:00:00Z')
  const observations = Array.from({ length: count }, (_, i) => ({
    api: `https://api.atlassian.com/scim/accounts/acct-${String(i).padStart(6, '0')}/groups?pad=${'p'.repeat(200)}`,
    params: { call_id: 'ATL-02', account_id: `acct-${i}` },
    record: i % 5 === 0 ? 'inferred' : 'measured',
    collected_at: new Date(base + ((i * 7919) % count) * 1000 + (i % 1000)).toISOString(),
    ...(i === 1 ? { extra_note: 'preserve-me' } : {}),
  }))
  return {
    fixture_key: 'atlassian:Group:everyone',
    canonical: {
      provider: 'atlassian',
      object_type: 'Group',
      interfaces: ['Principal'],
      displayName: 'everyone',
      properties: { name: 'everyone' },
      source: { observations },
    },
  }
}

function makeBigPropertyObject() {
  return {
    fixture_key: 'microsoft:ServicePrincipal:big',
    canonical: {
      provider: 'microsoft',
      object_type: 'ServicePrincipal',
      interfaces: ['Principal'],
      displayName: 'big-sp',
      properties: {
        displayName: 'big-sp',
        bigBlob: 'x'.repeat(2_600_000),
      },
      source: {
        observations: [
          {
            api: 'https://graph.microsoft.com/v1.0/servicePrincipals',
            params: { call_id: 'M365-05' },
            record: 'measured',
            collected_at: '2026-12-09T01:00:00Z',
          },
        ],
      },
    },
  }
}

function makeGwsAdmin(key: string, times: string[], enforced = true) {
  return {
    fixture_key: key,
    canonical: {
      provider: 'gws',
      object_type: 'User',
      interfaces: ['Principal'],
      displayName: key,
      properties: { isAdmin: true, suspended: false, isEnforcedIn2Sv: enforced, primaryEmail: `${key}@example.test` },
      source: {
        observations: times.map((t, i) => ({
          api: `https://admin.googleapis.com/admin/directory/v1/users?p=${i}`,
          params: { call_id: 'GWS-01', page: i },
          record: 'measured',
          collected_at: t,
        })),
      },
    },
  }
}

function makeObjectWithoutObs(key: string) {
  return {
    fixture_key: key,
    canonical: {
      provider: 'okta',
      object_type: 'User',
      interfaces: ['Principal'],
      displayName: key,
      properties: { login: `${key}@example.test` },
      source: { collected_at: '2026-12-07T12:00:00Z', record: 'measured' },
    },
  }
}

test('1~3. 손실 없는 게시(G1), 출처 기록 분리·되살리기(G2), observation_summary 정확성', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-i133-1-'))
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const group = makeCrowdedGroup(6000)
    const big = makeBigPropertyObject()
    const gws = makeGwsAdmin('gws:User:admin1', ['2026-12-09T02:00:00Z', '2026-12-09T02:00:00Z'])
    const noObs = makeObjectWithoutObs('okta:User:noobs')
    const objects = [group, big, gws, noObs]
    writeDatasetDir(tmp, objects)

    const res = await publishDataset(local.exec, tmp)
    // G1: 둘 다 빠지지 않고 게시되고 번들 비교를 지난다
    const storedObjs = await local.exec.query<{ id: string; detail: string }>(
      'SELECT id, detail FROM snap_objects WHERE snapshot_id = ? ORDER BY ord',
      [res.snapshotId],
    )
    assert.equal(storedObjs.length, 4)
    assert.deepEqual(storedObjs.map(r => r.id), objects.map(o => o.fixture_key))

    // 객체 행에 observations 배열이 없고, observations 가 있던 객체만 observation_summary 가 있다
    const parsedGroup = JSON.parse(storedObjs[0]!.detail)
    assert.equal(parsedGroup.canonical.source.observations, undefined)
    const summary = parsedGroup.canonical.source.observation_summary
    assert.ok(summary)
    const origObs = group.canonical.source.observations
    const origTimes = origObs.map(o => o.collected_at)
    assert.equal(summary.count, 6000)
    assert.equal(summary.first_collected_at, origTimes.reduce((a, b) => (a < b ? a : b)))
    assert.equal(summary.last_collected_at, origTimes.reduce((a, b) => (a > b ? a : b)))
    assert.equal(summary.distinct_collected_at, new Set(origTimes).size)
    assert.deepEqual(summary.records, ['inferred', 'measured'])
    assert.deepEqual(summary.first, origObs[0])

    const parsedNoObs = JSON.parse(storedObjs[3]!.detail)
    assert.equal(parsedNoObs.canonical.source.observations, undefined)
    assert.equal(parsedNoObs.canonical.source.observation_summary, undefined)

    // G2: 새 표 행 수 = 모든 객체의 출처 기록 수 합
    const [{ n: sourceCount }] = await local.exec.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ?',
      [res.snapshotId],
    )
    assert.equal(sourceCount, 6000 + 1 + 2)

    // bundleFromSnapshot 의 객체가 원래 객체와 JSON 으로 같다(원소의 다른 필드 포함)
    const now = '2026-12-09T03:00:00Z'
    const fromSnap = await bundleFromSnapshot(local.exec, res.snapshotId, now)
    const fromFiles = bundleFromFiles(tmp, now)
    assert.equal(sameBundle(fromSnap, fromFiles), true)
  } finally {
    local.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('8. 화면 번들(dataset-v2)과 그래프 API 가 내보내는 객체에도 출처 기록이 원래대로 있다', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-i133-8-'))
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const group = makeCrowdedGroup(300)
    const gws = makeGwsAdmin('gws:User:admin1', ['2026-12-09T01:00:00Z', '2026-12-09T02:00:00Z'])
    const noObs = makeObjectWithoutObs('okta:User:noobs')
    // 900개를 넘겨 출처 기록을 스냅샷 전체로 한 번에 읽는 분기도 거친다
    const many = Array.from({ length: 950 }, (_, i) => makeGwsAdmin(`gws:User:u${i}`, [`2026-12-09T0${i % 3}:00:00Z`]))
    const objects = [group, gws, noObs, ...many]
    writeDatasetDir(tmp, objects)
    const res = await publishDataset(local.exec, tmp)
    const byKey = new Map(objects.map(o => [o.fixture_key, o]))
    const same = (got: any[]) => {
      assert.equal(got.length > 0, true)
      for (const o of got) assert.deepEqual(o, byKey.get(o.fixture_key), o.fixture_key)
    }

    clearSnapshotBundleCache()
    const text = await bundleTextForSnapshot(local.d1, res.snapshotId)
    assert.ok(text)
    same((JSON.parse(text!) as { objects: any[] }).objects)

    const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status })
    const call = async (sub: string, query = '') =>
      (await (await handleGraphRequest(new Request(`http://local/api/measured/graph/${sub}${query}`), local.d1, sub, json)).json()) as any
    same((await call('bundle')).objects)
    same((await call('objects')).items)
    const expanded = await call(`objects/${encodeURIComponent(gws.fixture_key)}/expand`)
    same([expanded.center])
    same((await call('search', '?q=')).items)
  } finally {
    local.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('4~5. 읽는 곳(최신 수집 시각, viewObjectDetail, graphTools, compliance worker) 및 옛 스냅샷 호환', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-i133-4-'))
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const gwsSingle = makeGwsAdmin('gws:User:single', ['2026-12-08T10:00:00Z', '2026-12-08T10:00:00Z'], true)
    const gwsMulti = makeGwsAdmin('gws:User:multi', ['2026-12-08T09:00:00Z', '2026-12-09T05:00:00Z'], false)
    const atl = makeCrowdedGroup(12)
    const noObs = makeObjectWithoutObs('okta:User:plain')
    const objects = [gwsSingle, gwsMulti, atl, noObs]
    writeDatasetDir(tmp, objects)

    // 새 방식 게시
    const res = await publishDataset(local.exec, tmp)

    // 최신 수집 시각: 옛 SQL 방식으로 직접 계산한 값과 viewManifest 비교
    const legacyLatestRows = await local.exec.query<{ provider: string; m: string | null }>(`
      SELECT provider, MAX(collected_at) AS m FROM (
        SELECT provider, json_extract(detail, '$.canonical.source.collected_at') AS collected_at
        FROM snap_objects WHERE snapshot_id = ?
        UNION ALL
        SELECT o.provider, collected_at FROM (
          SELECT 'gws' AS provider, '2026-12-08T10:00:00Z' AS collected_at
          UNION ALL SELECT 'gws', '2026-12-09T05:00:00Z'
          UNION ALL SELECT 'atlassian', '${atl.canonical.source.observations.map(o => o.collected_at).reduce((a, b) => (a > b ? a : b))}'
        ) AS o
      ) GROUP BY provider
    `, [res.snapshotId])
    const expectedLatest = Object.fromEntries(legacyLatestRows.filter(r => r.m).map(r => [r.provider, r.m!]))

    const manifestRes = await viewManifest(local.d1)
    assert.equal(manifestRes.status, 200)
    const manifestBody = JSON.parse(manifestRes.body)
    assert.deepEqual(manifestBody.small.latest_collected_by_provider, expectedLatest)

    // viewObjectDetail: observations 복원 확인
    const detailRes = await viewObjectDetail(local.d1, new URL(`https://aegi.example.test/?key=${encodeURIComponent(atl.fixture_key)}&key=${encodeURIComponent(noObs.fixture_key)}`))
    assert.equal(detailRes.status, 200)
    const detailBody = JSON.parse(detailRes.body)
    assert.deepEqual(detailBody.objects, [atl, noObs])

    // graphTools: search_objects 가 observations 기반 collectedAt 을 동일하게 반환
    const kgRes = await runServerTool(local.d1, { call: { id: 'call-1', function: { name: 'search_objects', arguments: JSON.stringify({ text: 'multi' }) } }, index: 0, hideDefaults: false })
    assert.equal(kgRes.status, 200)
    const kgFact = kgRes.execution.output.facts.find(f => f.ref === gwsMulti.fixture_key)
    assert.ok(kgFact)
    assert.deepEqual((kgFact.data as any).collectedAt, ['2026-12-08T09:00:00Z', '2026-12-09T05:00:00Z'])

    // compliance worker: snapshotObjectLines + checks.py
    if (python) {
      const streamRes = await runPythonCheck(python, CHECKS_PY, 'admin_auth', { jsonLines: snapshotObjectLines(local.exec, res.snapshotId) }, { require_mfa: true }) as any
      const directRes = await runPythonCheck(python, CHECKS_PY, 'admin_auth', objects, { require_mfa: true }) as any
      assert.deepEqual(streamRes, directRes)
    }

    // 5. 옛 스냅샷 호환: counts 에 snap_object_sources 가 없고 snap_objects.detail 에 observations 가 그대로 있는 스냅샷
    const legacyId = 'legacy-snap-001'
    await local.exec.query(
      `INSERT INTO graph_snapshots (id, dataset_sha256, dataset_name, status, counts, created_at, loaded_at)
       VALUES (?, 'sha-legacy', 'legacy', 'ready', ?, '2026-12-01T00:00:00Z', '2026-12-01T00:01:00Z')`,
      [legacyId, JSON.stringify({ snap_objects: objects.length })],
    )
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i] as any
      await local.exec.query(
        `INSERT INTO snap_objects (snapshot_id, id, ord, provider, display_name, interfaces, context, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [legacyId, o.fixture_key, i, o.canonical.provider, o.canonical.displayName, 'Principal', null, JSON.stringify(o)],
      )
    }
    await local.exec.query(
      `INSERT INTO snap_documents (snapshot_id, id, ord, detail) VALUES (?, 'manifest', 0, ?), (?, '_files', 1, ?)`,
      [legacyId, JSON.stringify({ format: 'aegi-dataset/v2', created_at: '2026-12-01T00:00:00Z' }), legacyId, JSON.stringify(['manifest', 'objects', 'relations', 'links', 'observations', 'evidence_links'])],
    )
    await setHead(local.exec, legacyId, 'test-legacy')

    const legacyManifest = JSON.parse((await viewManifest(local.d1)).body)
    assert.deepEqual(legacyManifest.small.latest_collected_by_provider, expectedLatest)

    const legacyDetail = JSON.parse((await viewObjectDetail(local.d1, new URL(`https://aegi.example.test/?key=${encodeURIComponent(atl.fixture_key)}`))).body)
    assert.deepEqual(legacyDetail.objects, [atl])

    const legacyBundle = await bundleFromSnapshot(local.exec, legacyId, '2026-12-09T03:00:00Z')
    assert.deepEqual(legacyBundle.objects, objects)

    if (python) {
      const legacyComp = await runPythonCheck(python, CHECKS_PY, 'admin_auth', { jsonLines: snapshotObjectLines(local.exec, legacyId) }, { require_mfa: true }) as any
      const directComp = await runPythonCheck(python, CHECKS_PY, 'admin_auth', objects, { require_mfa: true }) as any
      assert.deepEqual(legacyComp, directComp)
    }
  } finally {
    local.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('6. 지우기: pruneSnapshots 와 실패 스냅샷 재적재 뒤 snap_object_sources 에 지운 스냅샷 행이 남지 않는다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const makeComputed = (tag: string, createdAt: string) => ({
      datasetSha256: tag.repeat(64).slice(0, 64),
      engineSha256: 'e'.repeat(64),
      inputsSha256: 'i'.repeat(64),
      threatsV2: [],
      blast: [],
      aggregates: [],
      files: {
        manifest: { created_at: createdAt },
        objects: [makeGwsAdmin(`gws:User:${tag}`, ['2026-12-09T00:00:00Z'])],
        relations: [],
        links: [],
        observations: [],
        evidence_links: [],
      },
    }) as unknown as ComputedSnapshot

    const s1 = await loadSnapshot(local.exec, makeComputed('1', '2026-12-01T00:00:00Z'))
    await setHead(local.exec, s1.id, 'r1')
    const s2 = await loadSnapshot(local.exec, makeComputed('2', '2026-12-02T00:00:00Z'))
    await setHead(local.exec, s2.id, 'r2')
    const s3 = await loadSnapshot(local.exec, makeComputed('3', '2026-12-03T00:00:00Z'))
    await setHead(local.exec, s3.id, 'r3')
    const s4 = await loadSnapshot(local.exec, makeComputed('4', '2026-12-04T00:00:00Z'))
    await setHead(local.exec, s4.id, 'r4')

    const dropped = await pruneSnapshots(local.exec, 2)
    assert.ok(dropped.includes(s1.id))
    const left = await local.exec.query<{ n: number }>('SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ?', [s1.id])
    assert.equal(left[0]!.n, 0)

    // 실패 스냅샷 재적재: failed 상태 스냅샷을 지우고 다시 넣을 때 새 표도 정리되고 다시 채워진다
    await local.exec.query(`UPDATE graph_snapshots SET status = 'failed' WHERE id = ?`, [s4.id])
    await local.exec.query(`DELETE FROM snap_object_sources WHERE snapshot_id = ?`, [s4.id])
    await local.exec.query(
      `INSERT INTO snap_object_sources (snapshot_id, object_key, ord, provider, api, call_id, params_json, record, collected_at, detail)
       VALUES (?, 'stale-key', 0, 'gws', 'x', 'c', '{}', 'measured', '2026-12-01T00:00:00Z', NULL)`,
      [s4.id],
    )
    const reloaded = await loadSnapshot(local.exec, makeComputed('4', '2026-12-04T00:00:00Z'))
    const staleRows = await local.exec.query<{ n: number }>(`SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ? AND object_key = 'stale-key'`, [reloaded.id])
    assert.equal(staleRows[0]!.n, 0)
    const freshRows = await local.exec.query<{ n: number }>(`SELECT COUNT(*) AS n FROM snap_object_sources WHERE snapshot_id = ?`, [reloaded.id])
    assert.equal(freshRows[0]!.n, 1)
  } finally {
    local.close()
  }
})

test('7. 적재기(G4): 같은 행을 옛 경로(insertStatements+batch)와 새 경로(insertRows)로 넣은 두 DB 의 모든 스냅샷 표 내용이 같다', async () => {
  const dbOld = openDb(':memory:')
  const dbNew = openDb(':memory:')
  try {
    await migrate(dbOld)
    await migrate(dbNew)
    const c = {
      datasetSha256: 'a'.repeat(64),
      engineSha256: 'b'.repeat(64),
      inputsSha256: 'c'.repeat(64),
      threatsV2: [],
      blast: [],
      aggregates: [{ id: 'summary', kind: 'summary', detail: { ok: true } }],
      files: {
        manifest: { created_at: '2026-12-09T00:00:00Z' },
        objects: [
          makeGwsAdmin('gws:User:u1', ['2026-12-09T00:00:00Z', '2026-12-09T01:00:00Z']),
          makeObjectWithoutObs('okta:User:u2'),
        ],
        relations: [],
        links: [],
        observations: [],
        evidence_links: [],
      },
    } as unknown as ComputedSnapshot

    // insertRows 가 없는 SqlExecutor (D1 경로)
    const execOld: SqlExecutor = {
      query: (sql, params) => dbOld.exec.query(sql, params),
      batch: stmts => dbOld.exec.batch(stmts),
    }

    const resOld = await loadSnapshot(execOld, c)
    const resNew = await loadSnapshot(dbNew.exec, c)
    assert.equal(resOld.id, resNew.id)

    for (const table of SNAPSHOT_TABLES) {
      const orderCol = table === 'snap_object_sources' ? 'object_key, ord' : 'ord'
      const rowsOld = await dbOld.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${orderCol}`, [resOld.id])
      const rowsNew = await dbNew.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${orderCol}`, [resNew.id])
      assert.deepEqual(rowsNew, rowsOld, `표 ${table} 내용이 같다`)
    }
  } finally {
    dbOld.close()
    dbNew.close()
  }
})
