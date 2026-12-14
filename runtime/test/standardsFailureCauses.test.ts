import test from 'node:test'
import assert from 'node:assert/strict'
import { failureCauses } from '../src/standards.ts'

// run_all.py 출력 꼴: `<판정기 28칸> ok|FAIL|해당 없음 (...)`, FAIL 다음 줄부터 그 판정기 stderr 끝부분
test('failureCauses: 실패한 판정기 바로 뒤가 「해당 없음」이어도 그 줄을 원인으로 붙이지 않는다 (#198 리뷰)', () => {
  const out = [
    'atlassian_support            FAIL',
    'Traceback (most recent call last):',
    'MemoryError',
    '',
    'cis_aws                      해당 없음 (aws 원본 없음)',
    'slack_help                   FAIL',
    'Traceback (most recent call last):',
    'KeyError: \'members\'',
    'relation_checks              ok',
  ].join('\n')
  assert.deepEqual(failureCauses(out, ['atlassian_support', 'slack_help']), { atlassian_support: 'MemoryError', slack_help: "KeyError: 'members'" })
})

test('failureCauses: 출력 끝의 「해당 없음」 줄과 CRLF 도 결과 줄로 본다', () => {
  const out = 'slack_help                   FAIL\r\nMemoryError\r\nsnowflake_cis                해당 없음\r\n'
  assert.deepEqual(failureCauses(out, ['slack_help']), { slack_help: 'MemoryError' })
})
