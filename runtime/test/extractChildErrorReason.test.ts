import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractChildErrorReason } from '../src/pipeline.ts'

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
