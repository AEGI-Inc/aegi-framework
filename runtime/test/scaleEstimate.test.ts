import assert from 'node:assert/strict'
import test from 'node:test'
import type { RunRecord } from '../engine/scripts/collect/lib/store.ts'
import {
  estimateFromOktaUserCount,
  formatEstimateWarnings,
  summarizeCollectedScale,
} from '../src/scaleEstimate.ts'

function makeRun(
  runId: string,
  startedAt: string,
  finishedAt: string | undefined,
  calls: Array<{
    provider: RunRecord['calls'][number]['provider']
    call_id: string
    record_count: number
    started_at: string
    finished_at: string
  }>,
): RunRecord {
  return {
    run_id: runId,
    collector_version: 'test',
    started_at: startedAt,
    finished_at: finishedAt,
    args: {},
    period: { since: '2026-11-01T00:00:00Z', until: '2026-12-01T00:00:00Z' },
    calls: calls.map(c => ({
      run_id: runId,
      call_id: c.call_id,
      provider: c.provider,
      title: c.call_id,
      started_at: c.started_at,
      finished_at: c.finished_at,
      pages: 1,
      record_count: c.record_count,
      completeness: 'full',
      reasons: [],
      notes: [],
    })),
  }
}

test('합성 실행 기록으로 SaaS별 건수·시간·Okta 메모리 예측을 계산한다', () => {
  const runs: RunRecord[] = [
    makeRun('run-old', '2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z', [
      { provider: 'okta', call_id: 'OK-02', record_count: 100, started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:01:00Z' },
      { provider: 'slack', call_id: 'SL-01', record_count: 50, started_at: '2026-12-01T00:01:00Z', finished_at: '2026-12-01T00:01:30Z' },
    ]),
    makeRun('run-latest', '2026-12-02T00:00:00Z', '2026-12-02T03:00:00Z', [
      { provider: 'okta', call_id: 'OK-02', record_count: 4700, started_at: '2026-12-02T00:00:00Z', finished_at: '2026-12-02T00:02:00Z' },
      { provider: 'okta', call_id: 'OK-03', record_count: 350000, started_at: '2026-12-02T00:02:00Z', finished_at: '2026-12-02T02:02:00Z' },
      { provider: 'okta', call_id: 'OK-07', record_count: 110000, started_at: '2026-12-02T02:02:00Z', finished_at: '2026-12-02T03:00:00Z' },
    ]),
    makeRun('run-latest-logs', '2026-12-02T03:00:00Z', '2026-12-02T03:01:00Z', [
      { provider: 'okta', call_id: 'OK-12', record_count: 90_000, started_at: '2026-12-02T03:00:00Z', finished_at: '2026-12-02T03:01:00Z' },
    ]),
    // 완료되지 않은 실행은 무시한다
    makeRun('run-incomplete', '2026-12-03T00:00:00Z', undefined, [
      { provider: 'okta', call_id: 'OK-02', record_count: 99999, started_at: '2026-12-03T00:00:00Z', finished_at: '2026-12-03T00:01:00Z' },
    ]),
  ]

  const summary = summarizeCollectedScale(runs)
  const okta = summary.providers.find(p => p.provider === 'okta')!
  const slack = summary.providers.find(p => p.provider === 'slack')!

  assert.equal(okta.runId, 'run-latest-logs')
  assert.equal(okta.recordCount, 554700)
  assert.equal(okta.durationMs, 181 * 60 * 1000)
  assert.deepEqual(summary.okta, {
    users: 4700,
    groupMembers: 350000,
    appAssignments: 110000,
  })
  // 460,000건 * 8KB = 3,593.75MB (~3.51GB)
  assert.equal(Math.round(summary.estimatedMemoryMb), 3594)

  assert.equal(slack.runId, 'run-old')
  assert.equal(slack.recordCount, 50)
  assert.equal(slack.durationMs, 30 * 1000)
})

test('끝까지 받지 못한 Okta 사용자 조회를 사용자 0명으로 표시하지 않는다', () => {
  const partial = makeRun('run-partial', '2026-12-02T00:00:00Z', '2026-12-02T00:01:00Z', [
    { provider: 'okta', call_id: 'OK-02', record_count: 120, started_at: '2026-12-02T00:00:00Z', finished_at: '2026-12-02T00:01:00Z' },
  ])
  partial.calls[0]!.completeness = 'partial'
  assert.equal(summarizeCollectedScale([partial]).okta, null)
})

test('예상 분석 메모리가 힙 한도를 넘으면 경고 줄을 만든다', () => {
  const est = estimateFromOktaUserCount(4700)
  // 4700 * 0.8MB = 3760MB (~3.7GB)
  assert.equal(Math.round(est.estimatedMemoryMb), 3760)

  const warnLines = formatEstimateWarnings({
    estimatedMemoryMb: est.estimatedMemoryMb,
    heapLimitMb: 2048,
    collectMinHours: est.collectMinHours,
    collectMidHours: est.collectMidHours,
    collectMaxHours: est.collectMaxHours,
  })
  assert.ok(warnLines.some(l => l.startsWith('  ✗ 예상 분석 메모리 ') && l.includes('가 한도 2.0GB 보다 큽니다. AEGI_MAX_HEAP_MB 를 늘리거나 메모리가 큰 PC 에서 실행하세요')))
  assert.ok(warnLines.some(l => l.startsWith('  · Okta 설정 수집만 약 ') && l.includes('시간 걸릴 수 있습니다(동시 호출 적용 전 실측 기준). 수집 중 화면을 닫지 마세요')))
})

test('예상 메모리와 수집 시간이 기준 이하이면 경고를 내지 않는다', () => {
  const est = estimateFromOktaUserCount(500)
  // 500 * 0.8MB = 400MB, 500 * 2.3s = 1150s (< 1시간)
  const warnLines = formatEstimateWarnings({
    estimatedMemoryMb: est.estimatedMemoryMb,
    heapLimitMb: 4096,
    collectMinHours: est.collectMinHours,
    collectMidHours: est.collectMidHours,
    collectMaxHours: est.collectMaxHours,
  })
  assert.deepEqual(warnLines, [])
})
