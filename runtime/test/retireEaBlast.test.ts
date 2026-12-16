import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
// @ts-expect-error json-stream.mjs 는 JS 모듈
import { writeJson } from '../engine/scripts/collect/profile-binding/runner/json-stream.mjs'
import {
  buildProducts,
  buildProductsStreaming,
  identityLinkPairs,
  writeProducts,
} from '../engine/scripts/collect/profile-binding/runner/products.ts'
import { RawSet } from '../engine/scripts/collect/shared/raw.ts'
import { computeSnapshot, readDatasetFiles } from '../engine/scripts/loader/engine.ts'
import { assertLineageFresh } from '../engine/scripts/loader/kv.ts'
import { loadSnapshot, pruneSnapshots } from '../engine/scripts/loader/snapshot.ts'
import { migrate, openDb } from '../src/db.ts'
import { SAMPLE_DIR } from '../src/paths.ts'

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

test('buildProducts / buildProductsStreaming: effective_access.json 없이 coverage 와 lineage_events 만 생성하고 identityLinkPairs 가 동작한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-retire-ea-products-'))
  try {
    for (const name of ['manifest.json', 'objects.json', 'relations.json', 'links.json', 'observations.json', 'evidence_links.json']) {
      writeJson(path.join(dir, name), JSON.parse(fs.readFileSync(path.join(SAMPLE_DATASET, name), 'utf8')))
    }
    const files = readDatasetFiles(dir)
    const raw = new RawSet([])

    const batch = buildProducts(files, raw)
    const streamed = buildProductsStreaming(files, raw)
    assert.deepEqual(Object.keys(batch).sort(), ['coverage', 'lineage_events'])
    assert.deepEqual(streamed.products, batch)
    assert.equal('effective_access' in batch, false)

    writeProducts(dir, streamed.products)
    assert.equal(fs.existsSync(path.join(dir, 'effective_access.json')), false)
    assert.equal(fs.existsSync(path.join(dir, 'coverage.json')), true)
    assert.equal(fs.existsSync(path.join(dir, 'lineage_events.json')), true)
    assertLineageFresh(dir, streamed.products.lineage_events)

    const linkPairs = identityLinkPairs(files)
    assert.equal(linkPairs.status, 'ok')
    assert.equal(typeof linkPairs.links, 'number')
    assert.equal(typeof linkPairs.blocked, 'number')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('computeSnapshot: effective_access.json 없이 blast: [] 로 위협 판정을 완료하고 옛 EA/blast 표는 정리만 유지한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-retire-ea-snap-'))
  const local = openDb(':memory:')
  try {
    for (const name of ['manifest.json', 'objects.json', 'relations.json', 'links.json', 'observations.json', 'evidence_links.json']) {
      fs.copyFileSync(path.join(SAMPLE_DATASET, name), path.join(dir, name))
    }
    const snap = computeSnapshot(dir, { verdicts: 'integration' })
    assert.deepEqual(snap.blast, [])
    assert.ok(snap.threatsV2.length > 0, '위협 판정 결과는 그대로 생성되어야 한다')
    assert.equal('effective_access' in snap.files, false)

    await migrate(local)
    // 옛 스냅샷의 snap_effective_access, snap_blast_radius 행도 pruneSnapshots 로 깨끗이 지워진다
    await local.exec.query(
      "INSERT INTO graph_snapshots (id, dataset_sha256, status, counts, created_at) VALUES ('old-legacy-snap', 'deadbeef', 'ready', '{}', '2026-01-01T00:00:00Z')",
    )
    await local.exec.query(
      "INSERT INTO snap_effective_access (snapshot_id, id, ord, subject_key, target_key, level, paths_json, detail) VALUES ('old-legacy-snap', 'ea-1', 0, 's', 't', 'computed', '[]', '{}')",
    )
    await local.exec.query(
      "INSERT INTO snap_blast_radius (snapshot_id, id, ord, provider, token_level, account_level, detail) VALUES ('old-legacy-snap', 'b-1', 0, 'okta', 'read', 'read', '{}')",
    )

    const loaded = await loadSnapshot(local.exec, snap)
    const [{ eaCount }] = await local.exec.query<{ eaCount: number }>(
      'SELECT COUNT(*) AS eaCount FROM snap_effective_access WHERE snapshot_id = ?',
      [loaded.id],
    )
    const [{ blastCount }] = await local.exec.query<{ blastCount: number }>(
      'SELECT COUNT(*) AS blastCount FROM snap_blast_radius WHERE snapshot_id = ?',
      [loaded.id],
    )
    assert.equal(eaCount, 0)
    assert.equal(blastCount, 0)

    const dropped = await pruneSnapshots(local.exec, 1)
    assert.ok(dropped.includes('old-legacy-snap'))
    const [{ oldEa }] = await local.exec.query<{ oldEa: number }>(
      "SELECT COUNT(*) AS oldEa FROM snap_effective_access WHERE snapshot_id = 'old-legacy-snap'",
    )
    const [{ oldBlast }] = await local.exec.query<{ oldBlast: number }>(
      "SELECT COUNT(*) AS oldBlast FROM snap_blast_radius WHERE snapshot_id = 'old-legacy-snap'",
    )
    assert.equal(oldEa, 0)
    assert.equal(oldBlast, 0)
  } finally {
    local.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
