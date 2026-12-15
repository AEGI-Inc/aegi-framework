/**
 * #209 큰 스냅샷 JSON 열 압축(snap_blast_radius, snap_effective_access, snap_access_exceptions) 시험.
 * - 새 스냅샷은 BLOB(deflate-raw)으로 압축 저장되어 평문보다 작아야 한다.
 * - 압축 BLOB 행과 옛 평문 TEXT 행 모두 서버 조회 API(viewPart, viewBlastDetail, viewEaIndex, viewEaRows, accessSourceOf, bundle)가 같은 결과를 돌려줘야 한다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDb, migrate } from '../src/db.ts'
import { packJson, unpackJson, unpackJsonText } from '../engine/scripts/loader/jsonBlob.ts'
import { accessSourceOf } from '../dashboard/server/accessV2Source.ts'
import { viewBlastDetail, viewEaIndex, viewEaRows, viewPart } from '../dashboard/server/snapshotView.ts'
import { bundleTextForSnapshot, clearSnapshotBundleCache } from '../dashboard/server/snapshotBundle.ts'

test('packJson / unpackJson: 큰 JSON 은 평문보다 작게 압축되고, 평문 문자열도 그대로 읽는다', () => {
  const sample = {
    key: 'im:okta:ApiToken:tok-1',
    provider: 'okta',
    nodes: Array.from({ length: 80 }, (_, i) => ({
      key: `im:okta:Application:app-${i}`,
      provider: 'okta',
      controlled: i % 2 === 0,
      level: 'admin',
    })),
  }
  const plain = JSON.stringify(sample)
  const packed = packJson(sample)
  assert.ok(packed instanceof Uint8Array)
  assert.ok(packed.byteLength < Buffer.byteLength(plain) * 0.25, `압축 후 크기(${packed.byteLength})가 평문(${Buffer.byteLength(plain)})의 25% 미만이어야 한다`)
  assert.deepEqual(unpackJson(packed), sample)
  assert.equal(unpackJsonText(packed), plain)
  assert.deepEqual(unpackJson(plain), sample)
  assert.equal(unpackJsonText(plain), plain)
})

test('압축 BLOB 행과 옛 평문 TEXT 행 모두 view API · accessSourceOf · bundle 이 같은 결과를 낸다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const snapPacked = 'snap-packed'
    const snapPlain = 'snap-plain'

    const blast = {
      key: 'im:okta:ApiToken:t1',
      provider: 'okta',
      token: {
        credentialKey: 'im:okta:ApiToken:t1', mode: 'token', ownerKey: 'im:okta:User:u1',
        providers: ['okta'], crossProvider: false, highest: { key: 'im:okta:Application:a1', level: 'admin' },
        tenantAdmins: [], certainty: 'confirmed', incomplete: false,
        nodes: [{ key: 'im:okta:Application:a1', controlled: true, level: 'admin' }],
        hops: [], notes: [],
      },
      account: {
        credentialKey: 'im:okta:ApiToken:t1', mode: 'account', ownerKey: 'im:okta:User:u1',
        providers: ['okta'], crossProvider: false, highest: null,
        tenantAdmins: [], certainty: 'confirmed', incomplete: false,
        nodes: [], hops: [], notes: [],
      },
    }
    const eaVia = [{ kind: 'relation', source: 'im:okta:User:u1', target: 'im:okta:Group:g1' }]
    const eaRow = {
      id: 'ea-1',
      references: { source: 'im:okta:User:u1', target: 'im:okta:Application:a1' },
      level: 'admin',
      via: eaVia,
      source: { rule: 'r_group_admin' },
    }
    const exRow = { direct: [2, 1], sure: [2, 1], reasons: ['direct_grant'] }

    for (const [snapId, packed] of [[snapPacked, true], [snapPlain, false]] as const) {
      const enc = (v: unknown) => (packed ? packJson(v) : JSON.stringify(v))
      local.db.prepare(
        `INSERT INTO graph_snapshots (id, dataset_name, dataset_created_at, dataset_sha256, created_at, loaded_at, status, counts)
         VALUES (?, 'test', '2026-12-15T00:00:00Z', 'sha', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', 'ready', '{}')`,
      ).run(snapId)
      local.db.prepare(
        `INSERT INTO snap_documents (snapshot_id, id, ord, detail) VALUES (?, '_files', 0, ?), (?, 'manifest', 1, ?), (?, 'effective_access', 2, ?), (?, 'access_v2', 3, ?)`,
      ).run(
        snapId, JSON.stringify(['manifest', 'effective_access']),
        snapId, JSON.stringify({ format: 'aegi-dataset/v2' }),
        snapId, JSON.stringify({ version: 1, rows: { $rows_table: 'snap_effective_access' } }),
        snapId, JSON.stringify({ version: 2 }),
      )
      local.db.prepare(
        `INSERT INTO snap_blast_radius (snapshot_id, id, ord, provider, token_level, account_level, detail) VALUES (?, ?, 0, 'okta', 'admin', NULL, ?)`,
      ).run(snapId, blast.key, enc(blast))
      local.db.prepare(
        `INSERT INTO snap_effective_access (snapshot_id, id, ord, subject_key, target_key, level, paths_json, detail) VALUES (?, 'ea-1', 0, ?, ?, 'admin', ?, ?)`,
      ).run(snapId, eaRow.references.source, eaRow.references.target, enc(eaVia), enc(eaRow))
      local.db.prepare(
        `INSERT INTO snap_access_exceptions (snapshot_id, person, target, detail) VALUES (?, 'im:okta:User:u1', 'im:okta:Application:a1', ?)`,
      ).run(snapId, enc(exRow))
    }

    const collectFor = async (snapId: string) => {
      local.db.prepare("INSERT OR REPLACE INTO graph_head (name, snapshot_id, updated_at) VALUES ('current', ?, '2026-12-15T00:00:00Z')").run(snapId)
      clearSnapshotBundleCache()
      const blastSummary = JSON.parse((await viewPart(local.d1, new URL(`http://t/api/measured/view/part?snapshot=${snapId}&name=blast_summary`))).body).items
      const blastDetail = JSON.parse((await viewBlastDetail(local.d1, new URL(`http://t/api/measured/view/blast?snapshot=${snapId}&key=${encodeURIComponent(blast.key)}`))).body).blast
      const eaIndex = JSON.parse((await viewEaIndex(local.d1, new URL(`http://t/api/measured/view/ea-index?snapshot=${snapId}&after=-1`))).body)
      const eaRows = JSON.parse((await viewEaRows(local.d1, { snapshot: snapId, ords: [0] })).body).rows
      const src = accessSourceOf(local.d1, snapId)
      const personEx = await src.personExceptions('im:okta:User:u1')
      const targetEx = await src.targetExceptions('im:okta:Application:a1')
      const bundle = JSON.parse(await bundleTextForSnapshot(local.d1, snapId, '2026-12-15T00:00:00Z'))
      return {
        blastSummary,
        blastDetail,
        eaIndex: { keys: eaIndex.keys, levels: eaIndex.levels, rules: eaIndex.rules, ord: eaIndex.ord, mid: eaIndex.mid, mid_count: eaIndex.mid_count },
        eaRows,
        personEx,
        targetEx,
        bundleEa: bundle.effective_access.rows,
        bundleBlast: bundle.derived.blast_radius,
      }
    }

    const packedOut = await collectFor(snapPacked)
    const plainOut = await collectFor(snapPlain)
    assert.deepEqual(packedOut, plainOut)
    assert.deepEqual(packedOut.blastDetail, blast)
    assert.deepEqual(packedOut.eaRows, [{ ord: 0, row: eaRow }])
    assert.deepEqual(packedOut.eaIndex.rules, ['r_group_admin'])
    assert.deepEqual(packedOut.personEx[0].row, exRow)
  } finally {
    local.close()
  }
})
