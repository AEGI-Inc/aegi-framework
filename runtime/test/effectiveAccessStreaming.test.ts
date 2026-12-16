import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createShardedStringSet, streamAccessRules, runAccessRules } from '../engine/scripts/accessRules/executor.ts'
import { datasetEffectiveAccess, streamDatasetEffectiveAccess } from '../engine/scripts/accessRules/production.ts'
import {
  buildProducts,
  buildProductsStreaming,
  cutActionsShadow,
  writeProducts,
} from '../engine/scripts/collect/profile-binding/runner/products.ts'
// @ts-expect-error json-stream.mjs 는 JS 모듈
import { createEffectiveAccessWriter, writeJson } from '../engine/scripts/collect/profile-binding/runner/json-stream.mjs'
import { RawSet } from '../engine/scripts/collect/shared/raw.ts'
import { readDatasetFiles } from '../engine/scripts/loader/engine.ts'
import { buildEvidenceStore, buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { SAMPLE_DIR } from '../src/paths.ts'

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

test('createEffectiveAccessWriter: 0행과 다수 행에서 writeJson 과 바이트 단위로 같다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-ea-writer-'))
  try {
    const header = {
      format: 'aegi-effective-access/v1',
      schema: 'Effective_Access_Schema_v1',
      view_version: 4,
      inputs_view_version: 2,
      computed_at: '2026-12-16T00:00:00Z',
      x_rule_inputs: { runs_as_inherits: 1, x_member_grant: 2 },
      rows: [],
    }
    const emptyExpected = path.join(tmp, 'empty-expected.json')
    const emptyActual = path.join(tmp, 'empty-actual.json')
    writeJson(emptyExpected, { ...header, rows: [] })
    const wEmpty = createEffectiveAccessWriter(emptyActual, header, 16)
    wEmpty.close()
    wEmpty.close() // idempotent
    assert.equal(fs.readFileSync(emptyActual, 'utf8'), fs.readFileSync(emptyExpected, 'utf8'))

    const rows = [
      { id: 'EA-1', effect: null, effect_query: '한글 "인용"\n줄바꿈', via: [{ kind: 'relation', ref: 'r1' }], nested: { arr: [1, 2] } },
      { id: 'EA-2', effect: null, effect_query: 'q2', via: [], cut: [{ via: 0, x_scope: { affects: 'group', count: 3, note: '그룹 (3명)' } }] },
    ]
    const fullExpected = path.join(tmp, 'full-expected.json')
    const fullActual = path.join(tmp, 'full-actual.json')
    writeJson(fullExpected, { ...header, rows })
    const wFull = createEffectiveAccessWriter(fullActual, header, 16)
    for (const r of rows) wFull.push(r)
    wFull.close()
    assert.equal(fs.readFileSync(fullActual, 'utf8'), fs.readFileSync(fullExpected, 'utf8'))
    assert.throws(() => wFull.push({ id: 'EA-3' }))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('streamAccessRules / streamDatasetEffectiveAccess: 기존 runAccessRules / datasetEffectiveAccess 와 결과가 같다', () => {
  const files = readDatasetFiles(SAMPLE_DATASET)
  const graph = buildGraphStoreV2(files.objects, files.relations, files.links)
  const evidenceStore = buildEvidenceStore(files.observations, files.evidence_links)

  const batchRun = runAccessRules(graph)
  const streamedRunRows: unknown[] = []
  const streamRun = streamAccessRules(graph, {}, row => streamedRunRows.push(row))
  assert.equal(streamRun.rowCount, batchRun.rows.length)
  assert.deepEqual(streamedRunRows, batchRun.rows)
  assert.deepEqual(streamRun.skipped, batchRun.skipped)
  assert.deepEqual(streamRun.unasked, batchRun.unasked)
  assert.deepEqual(streamRun.unknowns, batchRun.unknowns)

  const expectedEa = datasetEffectiveAccess(files, { graph, evidenceStore })
  const streamedEaRows: unknown[] = []
  const { header, rowCount } = streamDatasetEffectiveAccess(files, row => streamedEaRows.push(row), { graph, evidenceStore })
  assert.equal(rowCount, expectedEa.rows.length)
  assert.deepEqual({ ...header, rows: streamedEaRows }, expectedEa)
})

test('buildProductsStreaming: buildProducts + cutActionsShadow 와 산출물·바이트가 같다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-products-stream-'))
  try {
    const files = readDatasetFiles(SAMPLE_DATASET)
    const raw = new RawSet([])

    const batchDir = path.join(tmp, 'batch')
    const streamDir = path.join(tmp, 'stream')
    fs.mkdirSync(batchDir, { recursive: true })
    fs.mkdirSync(streamDir, { recursive: true })

    const batchProducts = buildProducts(files, raw)
    const batchShadow = cutActionsShadow(files, batchProducts)
    writeProducts(batchDir, batchProducts)

    const eaOutFile = path.join(streamDir, 'effective_access.json')
    const streamed = buildProductsStreaming(files, raw, { eaOutFile })
    writeProducts(streamDir, streamed.products)

    assert.equal(streamed.effective_access_count, batchProducts.effective_access.rows.length)
    assert.deepEqual(streamed.cut_actions_shadow, batchShadow)
    assert.deepEqual(streamed.products.coverage, batchProducts.coverage)
    assert.deepEqual(streamed.products.lineage_events, batchProducts.lineage_events)
    assert.equal(
      fs.readFileSync(eaOutFile, 'utf8'),
      fs.readFileSync(path.join(batchDir, 'effective_access.json'), 'utf8'),
    )
    assert.equal(
      fs.readFileSync(path.join(streamDir, 'coverage.json'), 'utf8'),
      fs.readFileSync(path.join(batchDir, 'coverage.json'), 'utf8'),
    )
    assert.equal(
      fs.readFileSync(path.join(streamDir, 'lineage_events.json'), 'utf8'),
      fs.readFileSync(path.join(batchDir, 'lineage_events.json'), 'utf8'),
    )

    // eaOutFile: null 일 때는 파일을 쓰지 않고 count/shadow 만 돌려준다
    const noWrite = buildProductsStreaming(files, raw, { eaOutFile: null })
    assert.equal(noWrite.effective_access_count, batchProducts.effective_access.rows.length)
    assert.deepEqual(noWrite.cut_actions_shadow, batchShadow)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('createShardedStringSet: 64개 버킷으로 분산 저장하고 중복을 정확히 거른다', () => {
  const set = createShardedStringSet(64)
  assert.equal(set.add('EA-abc12345678'), true)
  assert.equal(set.add('EA-abc12345678'), false)
  assert.equal(set.has('EA-abc12345678'), true)
  assert.equal(set.has('EA-zzz99999999'), false)
  assert.equal(set.add('x'), true)
  assert.equal(set.add('x'), false)

  const total = 2000
  for (let i = 0; i < total; i++) {
    const id = `EA-${i.toString(36).padStart(11, '0')}`
    assert.equal(set.add(id), true)
    assert.equal(set.add(id), false)
  }
  assert.equal(set.size, total + 2)
  const sizes = set.bucketSizes()
  assert.equal(sizes.length, 64)
  assert.ok(sizes.every(n => n > 0), `모든 버킷에 고르게 분산되어야 한다: ${JSON.stringify(sizes)}`)
})
