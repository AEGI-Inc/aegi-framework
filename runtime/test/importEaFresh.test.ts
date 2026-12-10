/**
 * import(normalizeAndPublishInProcess)가 정규화 직후 게시 전 EA 견주기(publishDataset 의 computeEa)를 건너뛰는 근거를 지키는 시험(#164, #177).
 * 정규화가 쓰는 effective_access.json(products.ts buildProducts, writeProducts)은 게시 전 견주기(effectiveAccessDrift)가
 * 다시 계산한 결과와 같아야 한다. 정규화가 EA 를 쓰는 방식이 바뀌어 이것이 깨지면 건너뛰기도 다시 봐야 한다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { buildProducts, writeProducts } from '../engine/scripts/collect/profile-binding/runner/products.ts'
import { RawSet } from '../engine/scripts/collect/shared/raw.ts'
import { readDatasetFiles } from '../engine/scripts/loader/engine.ts'
import { effectiveAccessDrift } from '../engine/scripts/loader/fromCurrent.ts'

const SAMPLE = new URL('../sample/dataset/', import.meta.url)
// 정규화가 쓰는 파일(products 가 쓰는 것은 빼고 다시 만든다)
const PRODUCTS = new Set(['effective_access.json', 'coverage.json', 'lineage_events.json'])

function normalizedCopy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-ea-fresh-'))
  for (const name of fs.readdirSync(SAMPLE)) {
    if (!PRODUCTS.has(name)) fs.copyFileSync(new URL(name, SAMPLE), path.join(dir, name))
  }
  // 정규화와 같은 순서: 데이터셋 파일로 products 를 만들어 같은 함수로 쓴다
  writeProducts(dir, buildProducts(readDatasetFiles(dir), new RawSet([])))
  return dir
}

test('정규화가 쓴 effective_access.json 은 게시 전 견주기에서 차이가 없다', () => {
  const dir = normalizedCopy()
  try {
    const ea = JSON.parse(fs.readFileSync(path.join(dir, 'effective_access.json'), 'utf8'))
    assert.ok(ea.rows.length > 0, '시험 데이터셋에 EA 행이 있어야 견주기가 뜻이 있다')
    assert.equal(effectiveAccessDrift(dir), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('게시 전 견주기는 EA 파일이 다르거나 없으면 차이를 알린다', () => {
  const dir = normalizedCopy()
  try {
    const file = path.join(dir, 'effective_access.json')
    const ea = JSON.parse(fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(file, JSON.stringify({ ...ea, rows: ea.rows.slice(1) }, null, 1) + '\n')
    assert.match(effectiveAccessDrift(dir) ?? '', /다르다/)
    fs.rmSync(file)
    assert.match(effectiveAccessDrift(dir) ?? '', /없다/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
