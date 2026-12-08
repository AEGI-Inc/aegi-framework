import assert from 'node:assert/strict'
import test from 'node:test'
import { buildNormalizeChildArgv, effectiveMaxHeapMb, formatHeapLimitLog, resolveMaxHeapMb } from '../src/heap.ts'

const GB = 1024 * 1024 * 1024

test('규칙 1: NODE_OPTIONS 에 --max-old-space-size 가 있으면 null 반환 및 argv 미추가', () => {
  const mb = resolveMaxHeapMb({
    env: { AEGI_MAX_HEAP_MB: '6144' },
    nodeOptions: '--max-old-space-size=4096',
    totalMemBytes: 16 * GB,
  })
  assert.equal(mb, null)

  const built = buildNormalizeChildArgv(['--import', 'tsx', 'bin/aegi.ts', 'normalize-publish'], {
    env: { AEGI_MAX_HEAP_MB: '6144' },
    nodeOptions: '--trace-warnings --max-old-space-size=4096',
    totalMemBytes: 16 * GB,
  })
  assert.equal(built.heapLimitMb, null)
  assert.deepEqual(built.argv, ['--import', 'tsx', 'bin/aegi.ts', 'normalize-publish'])
  const alias = { nodeOptions: '--max_old_space_size=3072', totalMemBytes: 16 * GB }
  assert.equal(resolveMaxHeapMb(alias), null)
  assert.equal(effectiveMaxHeapMb(alias), 3072)
})

test('규칙 2: AEGI_MAX_HEAP_MB 가 양의 정수면 그 값을 쓰고, 잘못된 값이면 규칙 3으로 폴백', () => {
  assert.equal(
    resolveMaxHeapMb({ env: { AEGI_MAX_HEAP_MB: '6144' }, nodeOptions: '', totalMemBytes: 16 * GB }),
    6144,
  )
  for (const invalid of ['0', '-512', '12.5', 'abc', '']) {
    assert.equal(
      resolveMaxHeapMb({ env: { AEGI_MAX_HEAP_MB: invalid }, nodeOptions: '', totalMemBytes: 16 * GB }),
      9830,
      `invalid=${invalid}`,
    )
  }

  const built = buildNormalizeChildArgv(['dist/aegi.mjs', 'normalize-publish'], {
    env: { AEGI_MAX_HEAP_MB: '8192' },
    nodeOptions: '',
    totalMemBytes: 16 * GB,
  })
  assert.equal(built.heapLimitMb, 8192)
  assert.deepEqual(built.argv, ['--max-old-space-size=8192', 'dist/aegi.mjs', 'normalize-publish'])
})

test('규칙 3: PC 메모리의 60%를 최소 2048MB, 최대 16384MB 로 자른다', () => {
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 2 * GB }), 2048)
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 16 * GB }), 9830)
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 64 * GB }), 16384)
})

test('메모리 한도 로그: 8GB 이상은 일반 문구, 8GB 미만은 경고를 덧붙인다', () => {
  const high = buildNormalizeChildArgv(['dist/aegi.mjs'], { env: {}, nodeOptions: '', totalMemBytes: 16 * GB })
  assert.equal(formatHeapLimitLog(high), '분석 프로세스 메모리 한도 9830MB (PC 메모리 16GB)')

  const low = buildNormalizeChildArgv(['dist/aegi.mjs'], { env: {}, nodeOptions: '', totalMemBytes: 4 * GB })
  assert.equal(
    formatHeapLimitLog(low),
    '분석 프로세스 메모리 한도 2458MB (PC 메모리 4GB) — PC 메모리가 작아 큰 테넌트는 분석 중 멈출 수 있습니다',
  )
})
