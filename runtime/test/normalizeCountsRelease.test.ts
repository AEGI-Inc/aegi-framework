import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import v8 from 'node:v8'
import vm from 'node:vm'
import { normalizeCounts } from '../src/pipeline.ts'

v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc') as () => void

test('normalizeCounts: 정규화 결과는 돌려준 뒤 수거되고 건수만 남는다', async () => {
  const counts = { objects: 3, relations: 2, links: 1, observations: 5, records: 7 }
  let ref: WeakRef<object> | undefined
  const fake = async () => {
    const big = { rows: Array.from({ length: 200_000 }, (_, i) => ({ i, s: `row-${i}` })) }
    ref = new WeakRef(big)
    return { report: { counts }, files: big }
  }
  const got = await normalizeCounts({} as never, fake as never)
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))
  gc()
  assert.deepEqual(got, counts)
  assert.ok(ref, 'fake 가 불리지 않음')
  assert.equal(ref.deref(), undefined, '정규화 결과가 수거되지 않고 남아 있음')
})

test('pipeline.ts 는 normalizeProfiles 결과를 인라인 await 로 받지 않는다', () => {
  const src = fs.readFileSync(new URL('../src/pipeline.ts', import.meta.url), 'utf8')
  assert.ok(!src.includes('(await normalizeProfiles('), '인라인 await 는 멈춘 함수의 레지스터에 결과를 남긴다. normalizeCounts 를 쓴다')
})

test('normalizeAndPublishInProcess 는 EA 편차 검사(computeEa)를 켜지 않는다', () => {
  const src = fs.readFileSync(new URL('../src/pipeline.ts', import.meta.url), 'utf8')
  const lines = src.split('\n')
  const start = lines.findIndex(l => l.startsWith('export async function normalizeAndPublishInProcess'))
  assert.ok(start >= 0, 'normalizeAndPublishInProcess 를 찾지 못함')
  let end = lines.findIndex((l, i) => i > start && (l.startsWith('export ') || l.startsWith('const RESULT_PREFIX')))
  if (end < 0) end = lines.length
  const body = lines.slice(start, end).join('\n')
  assert.ok(body.includes('publishDataset('), 'publishDataset 호출을 찾지 못함')
  assert.ok(!body.includes('computeEa'), '정규화 직후 게시에서 computeEa 를 켜면 1배에서 힙이 바닥난다')
})
