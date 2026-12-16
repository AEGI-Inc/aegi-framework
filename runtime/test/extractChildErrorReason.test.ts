import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CollectionCancelledError, createStderrCollector, extractChildErrorReason, normalizeAndPublish } from '../src/pipeline.ts'

test('extractChildErrorReason: V8 OOM stderr 에서 네이티브 스택 대신 FATAL ERROR 를 뽑는다', () => {
  const oomLines = [
    '<--- Last few GCs --->',
    '[12345:0000023D1E100000]  4500123 ms: Mark-Compact 1018.2 (1042.1) -> 1017.5 (1042.1) MB, 812.34 / 0.00 ms',
    '<--- JS stacktrace --->',
    'FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory',
    '----- Native stack trace -----',
    ' 1: 00007FF7A1B2C3D4 node::SetCppgcReference+12345',
    '10: 0000023D1FE81F3A ',
  ]
  assert.equal(
    extractChildErrorReason(oomLines, 134),
    'FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory',
  )
})

test('extractChildErrorReason: [오류] 와 JS Error 줄을 스택 트레이스보다 우선한다', () => {
  assert.equal(
    extractChildErrorReason([
      '2/3 정규화 (run r1)',
      '[오류] IM Profile validation failed: no_property_less_types',
      '    at normalizeProfiles (file:///a/b.mjs:10:5)',
    ], 1),
    '[오류] IM Profile validation failed: no_property_less_types',
  )
  assert.equal(
    extractChildErrorReason([
      'RangeError: Invalid string length',
      '    at JSON.stringify (<anonymous>)',
      '    at writeJson (file:///a/b.mjs:59:1)',
    ], 1),
    'RangeError: Invalid string length',
  )
})

test('extractChildErrorReason: 일반 메시지·빈 stderr·시그널을 처리한다', () => {
  assert.equal(
    extractChildErrorReason([
      'custom failure line',
      '----- Native stack trace -----',
      '10: 0000023D1FE81F3A',
    ], 1),
    'custom failure line',
  )
  assert.equal(
    extractChildErrorReason(['', '   ', '10: 0000023D1FE81F3A'], 137, 'SIGKILL'),
    '정규화·게시가 실패했습니다 (종료 코드 137, 시그널 SIGKILL)',
  )
  assert.equal(
    extractChildErrorReason([], 1),
    '정규화·게시가 실패했습니다 (종료 코드 1)',
  )
})

test('extractChildErrorReason: 경고 줄 오탐을 막고 signal 이 있으면 시그널 폴백을 우선한다', () => {
  // 1) verify warning 만 있고 signal 이 있으면 시그널 폴백 문구
  assert.equal(
    extractChildErrorReason([
      'verify warning: membership_enforced_consistent "okta:User"',
    ], null, 'SIGKILL'),
    '정규화·게시가 실패했습니다 (종료 코드 null, 시그널 SIGKILL)',
  )

  // 2) verify warning, [경고], 경고:, [mem], (node:123), Warning: 만 있고 signal 이 없으면 종료 코드 폴백
  assert.equal(
    extractChildErrorReason([
      'verify warning: some check',
      '[경고] 깨진 원본 쪽 1건',
      '경고: 디스크 여유가 부족합니다',
      '[mem] runtime heap 0.50GB at 10s, payload reads 10 (0.01GB)',
      '(node:12345) MaxListenersExceededWarning: Possible EventEmitter memory leak detected.',
      'Warning: Deprecated API usage',
    ], 1, null),
    '정규화·게시가 실패했습니다 (종료 코드 1)',
  )

  // 3) verify warning 뒤에 FATAL ERROR 가 있고 signal 이 있으면 1순위 FATAL ERROR 반환
  assert.equal(
    extractChildErrorReason([
      'verify warning: some check',
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
      '----- Native stack trace -----',
      '10: 0000023D1FE81F3A',
    ], null, 'SIGABRT'),
    'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
  )
})

test('extractChildErrorReason: Node.js 에러 코드([ERR_*])를 2순위로 뽑고 Node.js v* 줄은 건너뛴다', () => {
  assert.equal(
    extractChildErrorReason([
      "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'react' imported from /app/a.ts",
      '    at Object.<anonymous> (file:///app/a.ts:1:1)',
      'Node.js v24.19.0',
    ], 1, null),
    "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'react' imported from /app/a.ts",
  )
  assert.equal(
    extractChildErrorReason([
      'Node.js v24.19.0',
    ], 1, null),
    '정규화·게시가 실패했습니다 (종료 코드 1)',
  )
})

test('normalizeAndPublish: 실행 중 AbortSignal 로 취소하면 서버 예외 없이 CollectionCancelledError 로 종료한다', async () => {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 150)
  try {
    await assert.rejects(
      () => normalizeAndPublish({} as never, '.', 'nonexistent-cancel-run', () => {}, 1, ac.signal),
      err => err instanceof CollectionCancelledError,
    )
  } finally {
    clearTimeout(timer)
  }
})

test('createStderrCollector: FATAL ERROR 뒤에 80줄 넘게 스택이 붙어도 FATAL ERROR 를 잃지 않는다', () => {
  const collector = createStderrCollector(80)
  collector.push('FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory')
  collector.push('----- Native stack trace -----')
  for (let i = 1; i <= 100; i++) {
    collector.push(` ${i}: 00007FF6C7669416 frame_${i}`)
  }
  assert.equal(
    collector.reason(134, null),
    'FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory',
  )
})
