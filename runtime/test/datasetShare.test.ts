import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { computeSnapshot, createValueSharer, readDatasetFiles, readJsonFile } from '../engine/scripts/loader/engine.ts'
import { SAMPLE_DIR } from '../src/paths.ts'

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

function withEnv<T>(name: string, value: string | undefined, fn: () => T): T {
  const before = process.env[name]
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
  try {
    return fn()
  } finally {
    if (before === undefined) delete process.env[name]
    else process.env[name] = before
  }
}

test('createValueSharer: 안에 객체가 없는 같은 작은 묶음은 처음 것을 쓰고 얼린다', () => {
  const share = createValueSharer()
  const a = share({ source: { kind: 'source', value: 'im:okta:User:1' }, target: { kind: 'target', value: 'im:okta:Group:9' } }) as any
  const b = share({ source: { kind: 'source', value: 'im:okta:User:2' }, target: { kind: 'target', value: 'im:okta:Group:9' } }) as any
  assert.equal(a.target, b.target)
  assert.ok(Object.isFrozen(a.target))
  assert.notEqual(a.source, b.source)
  // 안에 객체가 있는 묶음은 나누지 않고 얼리지도 않는다
  assert.notEqual(a, b)
  assert.equal(Object.isFrozen(a), false)
  // 키 순서가 다르면 다른 묶음이다(JSON 이 다르다)
  const c = share({ t: { value: 'im:okta:Group:9', kind: 'target' } }) as any
  assert.notEqual(c.t, a.target)
  // 배열도 같다
  const d = share({ i: ['Principal', 'Account'] }) as any
  const e = share({ i: ['Principal', 'Account'] }) as any
  assert.equal(d.i, e.i)
  assert.ok(Object.isFrozen(d.i))
})

test('createValueSharer: 긴 묶음은 나누지 않는다', () => {
  const share = createValueSharer()
  const long = 'x'.repeat(500)
  const a = share({ p: { note: long } }) as any
  const b = share({ p: { note: long } }) as any
  assert.notEqual(a.p, b.p)
  assert.equal(Object.isFrozen(a.p), false)
  assert.deepEqual(a, b)
})

test('readDatasetFiles: share 를 켜면 관계 사이와 파일 사이에서 같은 묶음을 나누고, 값은 그대로다', () => {
  const plain = readDatasetFiles(SAMPLE_DATASET)
  const shared = readDatasetFiles(SAMPLE_DATASET, undefined, { share: true })
  assert.deepEqual(shared, plain)
  // 같은 객체를 가리키는 두 관계의 대상 참조가 한 벌이다
  const byTarget = new Map<string, any>()
  let sharedTargets = 0
  for (const r of shared.relations as any[]) {
    const t = r.canonical.references.target
    const key = JSON.stringify(t)
    const seen = byTarget.get(key)
    if (seen) { assert.equal(t, seen); assert.ok(Object.isFrozen(t)); sharedTargets++ } else byTarget.set(key, t)
  }
  assert.ok(sharedTargets > 0, '시료 데이터셋에 같은 대상을 가리키는 관계가 있어야 시험이 뜻이 있다')
  // 끄면 나누지 않는다
  const off = withEnv('AEGI_DATASET_SHARE', '0', () => readDatasetFiles(SAMPLE_DATASET, undefined, { share: true }))
  const t0 = (off.relations as any[])[0].canonical.references.target
  assert.equal(Object.isFrozen(t0), false)
})

test('computeSnapshot: 같은 값을 나눠 읽어도 판정 결과가 같다(나눈 묶음을 고치는 곳이 없다)', () => {
  const pick = (c: ReturnType<typeof computeSnapshot>) => ({
    threats: c.threatsV2,
    aggregates: c.aggregates,
    displayText: c.displayText,
    holders: [...c.accessV2!.holders()],
    members: [...c.accessV2!.members()],
    exceptions: [...c.accessV2!.exceptions()],
    accounts: c.accessV2!.accounts(),
    logUsage: c.logUsage,
    files: c.files,
  })
  const computed = computeSnapshot(SAMPLE_DATASET, { verifyCuts: true })
  // 판정은 나눠 읽는다: 관계의 대상 참조가 얼려 있다
  assert.ok((computed.files.relations as any[]).some(r => Object.isFrozen(r.canonical.references.target)))
  const shared = pick(computed)
  const plain = withEnv('AEGI_DATASET_SHARE', '0', () => pick(computeSnapshot(SAMPLE_DATASET, { verifyCuts: true })))
  assert.ok(shared.threats.length > 0, '시료 데이터셋에 위협이 있어야 시험이 뜻이 있다')
  assert.deepEqual(shared, plain)
})

test('readJsonFile 의 map 은 배열 파일을 작은 조각으로 읽어도 행마다 받는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-dataset-share-'))
  try {
    const file = path.join(dir, 'rows.json')
    fs.writeFileSync(file, JSON.stringify([{ a: { k: 'v' } }, { a: { k: 'v' } }]))
    const rows = readJsonFile(file, 7, createValueSharer()) as any[]
    assert.equal(rows[0].a, rows[1].a)
    assert.deepEqual(rows, [{ a: { k: 'v' } }, { a: { k: 'v' } }])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
