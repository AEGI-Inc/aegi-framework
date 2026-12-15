import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { buildNormalizeChildArgv, effectiveMaxHeapMb, formatHeapLimitLog, nodeOptionsWithHeap, resolveMaxHeapMb } from '../src/heap.ts'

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

test('규칙 3: PC 메모리의 60%를 쓰고 최소 2048MB 로 올린다. 고정 상한은 없다', () => {
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 2 * GB }), 2048)
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 16 * GB }), 9830)
  // 31.5GB PC 는 16GB 로 막히지 않고 60%(19354MB)를 쓴다
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 31.5 * GB }), 19354)
  assert.equal(resolveMaxHeapMb({ env: {}, nodeOptions: '', totalMemBytes: 64 * GB }), 39322)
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

test('NODE_OPTIONS 로 넘기는 힙 한도: 자동값·명시값은 덧붙이고, 기존 옵션과 사용자가 준 힙 한도는 그대로 둔다', () => {
  assert.equal(nodeOptionsWithHeap({ env: {}, nodeOptions: '', totalMemBytes: 16 * GB }), '--max-old-space-size=9830')
  assert.equal(nodeOptionsWithHeap({ env: { AEGI_MAX_HEAP_MB: '6144' }, nodeOptions: '', totalMemBytes: 16 * GB }), '--max-old-space-size=6144')
  assert.equal(nodeOptionsWithHeap({ env: {}, nodeOptions: '--trace-warnings', totalMemBytes: 16 * GB }), '--trace-warnings --max-old-space-size=9830')
  assert.equal(nodeOptionsWithHeap({ env: { AEGI_MAX_HEAP_MB: '6144' }, nodeOptions: '--trace-warnings --max-old-space-size=4096', totalMemBytes: 16 * GB }), '--trace-warnings --max-old-space-size=4096')
})

test('NODE_OPTIONS 로 넘긴 힙 한도가 손자 Node 프로세스에 실제로 적용된다', () => {
  // Python 판정기가 Node 를 다시 띄우는 것과 같은 모양: 부모는 환경만 넘기고, 자식이 다시 Node 를 띄운다
  const limitOf = (nodeOptions: string | undefined) => {
    const env = { ...process.env }
    delete env.NODE_OPTIONS
    if (nodeOptions) env.NODE_OPTIONS = nodeOptions
    const grandchild = `require('node:child_process').spawnSync(process.execPath, ['-e', "console.log(Math.round(require('node:v8').getHeapStatistics().heap_size_limit / 1048576))"], { stdio: 'inherit' })`
    const r = spawnSync(process.execPath, ['-e', grandchild], { encoding: 'utf8', env })
    return Number(r.stdout.trim())
  }
  const near = (got: number, want: number) => assert.ok(Math.abs(got - want) <= want * 0.1, `힙 한도 ${got}MB (기대 약 ${want}MB)`)
  near(limitOf(nodeOptionsWithHeap({ env: {}, nodeOptions: '', totalMemBytes: 8 * GB })), 4915)
  near(limitOf(nodeOptionsWithHeap({ env: { AEGI_MAX_HEAP_MB: '3000' }, nodeOptions: '', totalMemBytes: 8 * GB })), 3000)
  near(limitOf(nodeOptionsWithHeap({ env: { AEGI_MAX_HEAP_MB: '3000' }, nodeOptions: '--no-warnings --max-old-space-size=2500', totalMemBytes: 8 * GB })), 2500)
})
