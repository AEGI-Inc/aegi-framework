import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { normalizeIm } from '../collect/shared/imTestDataset'
// @ts-expect-error json-stream.mjs has no .d.ts
import { jsonChunks, writeJson } from '../collect/profile-binding/runner/json-stream.mjs'
import { datasetSha256, readDatasetFiles, readJsonArrayItems } from './engine'
import { effectiveAccessFileDrift, refreshEffectiveAccess } from './fromCurrent'
import { bundleFromFiles } from './kv'

function makeSyntheticDatasetDir(ds: Awaited<ReturnType<typeof normalizeIm>>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-stream-ds-'))
  const manifest = {
    format: 'aegi-measured-dataset/v1',
    created_at: '2026-12-07T00:00:00Z',
    providers: ['okta'],
    source_runs: ['20261207T000000Z-0001'],
  }
  // 한글, 이스케이프 문자(\", \\, \n), 중첩 배열/객체를 포함한 레코드를 더한다
  const objects = [
    ...ds.objects,
    {
      fixture_key: 'okta:User:korean-escape-1',
      canonical: {
        provider: 'okta',
        object_type: 'User',
        interfaces: ['Principal'],
        identifiers: { primary: ['id'], id: { value: 'korean-escape-1', stability: 'stable' } },
        references: {},
        properties: {
          name: '홍길동 "테스트" \\경로\n줄바꿈',
          nested: { arr: [1, 2, { label: '가나다라,마바사[0]{1}' }] },
        },
        judged: {},
        source: { observations: [] },
      },
      context: {},
      fixture_meta: {},
    },
  ]
  writeJson(path.join(dir, 'manifest.json'), manifest)
  writeJson(path.join(dir, 'objects.json'), objects)
  writeJson(path.join(dir, 'relations.json'), ds.relations)
  writeJson(path.join(dir, 'links.json'), ds.links)
  writeJson(path.join(dir, 'observations.json'), ds.observations)
  writeJson(path.join(dir, 'evidence_links.json'), ds.evidenceLinks)
  return dir
}

test('jsonChunks: 큰 배열을 가진 객체(effective_access 모양)도 조각으로 나누며 JSON.stringify(v, null, 1)+\\n 과 바이트가 같다', () => {
  const ea = {
    version: 1,
    generated_at: '2026-12-07T00:00:00Z',
    empty: [],
    undef_prop: undefined,
    rows: [
      { id: 'ea-1', level: 'admin', label: '한글 "인용" \\슬래시\n줄바꿈', via: [{ edge: 'a' }] },
      { id: 'ea-2', level: 'read', label: '두번째 [배열] {중괄호}', via: [] },
      { id: 'ea-3', level: 'write', label: '세번째,쉼표', via: [{ edge: 'b' }, { edge: 'c' }] },
    ],
    tail: { count: 3 },
  }
  const chunks = [...jsonChunks(ea, 13)] as string[]
  assert.ok(chunks.length > 1, `조각 크기 13으로 나눴을 때 여러 조각이어야 한다 (실제 ${chunks.length})`)
  assert.equal(chunks.join(''), JSON.stringify(ea, null, 1) + '\n')
})

test('readJsonArrayItems: 작은 조각 크기(chunkBytes=7)로 한글·이스케이프·중첩 구조가 조각 경계를 넘어도 동일하다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-stream-arr-'))
  try {
    const items = [
      { id: 1, text: '안녕하세요 "세계" \\역슬래시\n개행' },
      { id: 2, nested: [{ a: [1, 2, 3] }, { b: '쉼표,괄호][}{' }] },
      { id: 3, empty: {}, arr: [] },
    ]
    const file = path.join(dir, 'items.json')
    writeJson(file, items)
    const parsed = [...readJsonArrayItems(file, 7)]
    assert.deepEqual(parsed, items)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readDatasetFiles · datasetSha256 · refreshEffectiveAccess · bundleFromFiles: 작은 조각 크기로 읽어도 기존 결과와 같다', async () => {
  const ds = await normalizeIm()
  const dir = makeSyntheticDatasetDir(ds)
  try {
    // 1) effective_access 생성 (writeJson 기반, 바이트 동일 확인)
    const r1 = refreshEffectiveAccess(dir)
    assert.equal(r1.before, null)
    assert.equal(r1.changed, true)
    const eaFile = path.join(dir, 'effective_access.json')
    const eaRaw = fs.readFileSync(eaFile, 'utf8')
    const eaParsed = JSON.parse(eaRaw)
    assert.equal(eaRaw, JSON.stringify(eaParsed, null, 1) + '\n')

    // 2) 변경 없을 때 changed === false, drift === null
    const r2 = refreshEffectiveAccess(dir)
    assert.equal(r2.changed, false)
    assert.equal(effectiveAccessFileDrift(eaParsed, eaParsed), null)

    // 3) readDatasetFiles(dir, 11) 로 작은 조각 경계에서 읽어도 JSON.parse(readFileSync) 와 같다
    const streamed = (readDatasetFiles as (d: string, chunkBytes?: number) => ReturnType<typeof readDatasetFiles>)(dir, 11)
    for (const name of ['manifest', 'objects', 'relations', 'links', 'observations', 'evidence_links', 'effective_access'] as const) {
      const expected = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'))
      assert.deepEqual(streamed[name], expected, `${name}.json 결과가 달라졌다`)
    }

    // 4) datasetSha256(dir, 7) 이 전체 readFileSync 해시와 같다
    const refHash = crypto.createHash('sha256')
    for (const name of ['manifest', 'objects', 'relations', 'links', 'observations', 'evidence_links', 'effective_access']) {
      const f = path.join(dir, `${name}.json`)
      if (fs.existsSync(f)) {
        refHash.update(`${name}\n`)
        refHash.update(fs.readFileSync(f))
      }
    }
    const streamedHash = (datasetSha256 as (d: string, chunkBytes?: number) => string)(dir, 7)
    assert.equal(streamedHash, refHash.digest('hex'))

    // 5) bundleFromFiles 가 같은 번들을 돌려준다
    const publishedAt = '2026-12-07T00:00:00.000Z'
    const bundle = bundleFromFiles(dir, publishedAt)
    assert.deepEqual(bundle.objects, streamed.objects)
    assert.deepEqual(bundle.effective_access, streamed.effective_access)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
