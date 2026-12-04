/**
 * SaaS 하나만 수집했을 때 다른 SaaS 의 최근 실행을 붙여 한 실행으로 합치는지(mergeLatestRuns) 시험한다.
 * 임시 폴더에 실행 기록과 원본 쪽을 만들어 쓴다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.AEGI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-'))
const { mergeLatestRuns } = await import('../src/pipeline.ts')

const root = process.env.AEGI_DATA_DIR
const collected = path.join(root, 'collected')
type Call = { provider: string; call_id: string; completeness: string; run_id: string }

function run(id: string, startedAt: string, calls: Array<[string, string, string]>) {
  const record = { run_id: id, started_at: startedAt, finished_at: startedAt, calls: calls.map(([provider, call_id, completeness]): Call => ({ provider, call_id, completeness, run_id: id })) }
  fs.mkdirSync(path.join(collected, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(collected, 'runs', `${id}.json`), JSON.stringify(record))
  for (const [provider, call_id, completeness] of calls) {
    if (completeness === 'skipped' || completeness === 'failed') continue
    const dir = path.join(collected, 'raw', id, provider)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${call_id}-0001.json`), JSON.stringify({ provider, call_id, http_status: 200 }))
  }
  return record as any
}

test('SaaS 하나 수집: 다른 SaaS 는 각자 가장 최근에 받은 실행을 붙이고, 받은 것 없는 실행은 건너뛴다', () => {
  run('r1', '2026-11-04T10:00:00Z', [['slack', 'SL-01', 'full'], ['okta', 'OK-01', 'full']])
  run('r2', '2026-11-04T11:00:00Z', [['okta', 'OK-01', 'partial']])
  run('r3', '2026-11-04T11:30:00Z', [['slack', 'SL-01', 'failed']])
  const latest = run('r4', '2026-11-04T12:00:00Z', [['github', 'GH-01', 'full']])

  const merged = mergeLatestRuns(collected, latest, path.join(root, 'merged'))
  assert.ok(merged)
  assert.equal(merged.runId, 'r4-merged')
  assert.deepEqual(merged.added.sort((a, b) => a.provider.localeCompare(b.provider)), [{ provider: 'okta', runId: 'r2' }, { provider: 'slack', runId: 'r1' }])

  const record = JSON.parse(fs.readFileSync(path.join(merged.root, 'runs', 'r4-merged.json'), 'utf8'))
  assert.equal(record.run_id, 'r4-merged')
  assert.deepEqual(record.calls.map((c: Call) => `${c.provider}/${c.run_id}`).sort(), ['github/r4', 'okta/r2', 'slack/r1'])
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', 'r4-merged')).sort(), ['github', 'okta', 'slack'])
  // 수집 폴더는 그대로다
  assert.deepEqual(fs.readdirSync(path.join(collected, 'runs')).sort(), ['r1.json', 'r2.json', 'r3.json', 'r4.json'])
})

test('붙일 다른 SaaS 가 없으면 null', () => {
  const only = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-only-'))
  const record = { run_id: 'x1', started_at: '2026-11-04T12:00:00Z', finished_at: '2026-11-04T12:00:00Z', calls: [{ provider: 'github', call_id: 'GH-01', completeness: 'full', run_id: 'x1' }] }
  fs.mkdirSync(path.join(only, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(only, 'runs', 'x1.json'), JSON.stringify(record))
  assert.equal(mergeLatestRuns(only, record as any, path.join(only, 'merged')), null)
})

// Slack 감사 로그(SL-11)를 받다 수집기가 메모리 초과로 죽은 실행이 남아 있으면, 다음 수집의 병합이
// 그 실행을 붙이고 기록에 없는 SL-11 원본까지 복사해 정규화가 "Raw page does not match run record" 로 멈췄다.
// 수집기는 호출이 끝날 때마다 실행 기록을 쓰므로 죽은 실행은 finished_at 이 없고, 받던 호출은 원본 쪽만 남는다.
function crashedRun(dir: string, id: string, startedAt: string, recorded: string[], pagesOnly: string[]) {
  const record = { run_id: id, started_at: startedAt, calls: recorded.map(call_id => ({ provider: 'slack', call_id, completeness: 'full', run_id: id })) }
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'runs', `${id}.json`), JSON.stringify(record))
  const raw = path.join(dir, 'raw', id, 'slack')
  fs.mkdirSync(raw, { recursive: true })
  for (const call_id of [...recorded, ...pagesOnly]) fs.writeFileSync(path.join(raw, `${call_id}-0001.json`), JSON.stringify({ provider: 'slack', call_id, http_status: 200 }))
  return record as any
}
function finishedRun(dir: string, id: string, startedAt: string, calls: Array<[string, string]>) {
  const record = { run_id: id, started_at: startedAt, finished_at: startedAt, calls: calls.map(([provider, call_id]) => ({ provider, call_id, completeness: 'full', run_id: id })) }
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'runs', `${id}.json`), JSON.stringify(record))
  for (const [provider, call_id] of calls) {
    fs.mkdirSync(path.join(dir, 'raw', id, provider), { recursive: true })
    fs.writeFileSync(path.join(dir, 'raw', id, provider, `${call_id}-0001.json`), JSON.stringify({ provider, call_id, http_status: 200 }))
  }
  return record as any
}
/** 정규화기 입력 검사(engine profile-binding/runner/input.mjs)와 같은 규칙: 원본 쪽마다 그 호출이 실행 기록에 있어야 한다 */
function unrecordedPages(root: string, runId: string): string[] {
  const record = JSON.parse(fs.readFileSync(path.join(root, 'runs', `${runId}.json`), 'utf8'))
  const calls = new Set(record.calls.map((c: Call) => `${c.provider}\0${c.call_id}`))
  const out: string[] = []
  for (const provider of fs.readdirSync(path.join(root, 'raw', runId))) {
    for (const file of fs.readdirSync(path.join(root, 'raw', runId, provider))) {
      const env = JSON.parse(fs.readFileSync(path.join(root, 'raw', runId, provider, file), 'utf8'))
      if (!calls.has(`${provider}\0${env.call_id}`)) out.push(`${provider}/${file}`)
    }
  }
  return out
}

test('죽은 수집 실행: 기록에 없는 원본(받다 죽은 SL-11)은 붙이지 않아 정규화 입력 검사를 통과한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-crash-'))
  crashedRun(dir, 'c1', '2026-12-02T09:00:00Z', ['SL-00', 'SL-01'], ['SL-11'])
  const latest = finishedRun(dir, 'c2', '2026-12-03T09:00:00Z', [['atlassian', 'AT-01']])
  const merged = mergeLatestRuns(dir, latest, path.join(dir, 'merged'))!
  assert.ok(merged)
  assert.deepEqual(unrecordedPages(merged.root, merged.runId), [])
  // 죽기 전에 끝난 Slack 호출은 살린다(받은 다른 Slack 실행이 없으므로)
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', merged.runId, 'slack')).sort(), ['SL-00-0001.json', 'SL-01-0001.json'])
  assert.deepEqual(merged.added, [{ provider: 'slack', runId: 'c1', unfinished: true }])
})

test('죽은 수집 실행: 같은 SaaS 를 끝까지 받은 실행이 있으면 그보다 새로운 죽은 실행보다 그것을 붙인다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-prefer-'))
  finishedRun(dir, 'f1', '2026-12-01T09:00:00Z', [['slack', 'SL-00'], ['slack', 'SL-11']])
  crashedRun(dir, 'c1', '2026-12-02T09:00:00Z', ['SL-00'], ['SL-11'])
  const latest = finishedRun(dir, 'c2', '2026-12-03T09:00:00Z', [['atlassian', 'AT-01']])
  const merged = mergeLatestRuns(dir, latest, path.join(dir, 'merged'))!
  assert.deepEqual(merged.added, [{ provider: 'slack', runId: 'f1' }])
  assert.deepEqual(unrecordedPages(merged.root, merged.runId), [])
})

test('끝난 실행이라도 기록에 없는 원본 파일은 복사하지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-stray-'))
  finishedRun(dir, 'f1', '2026-12-01T09:00:00Z', [['okta', 'OK-01']])
  fs.writeFileSync(path.join(dir, 'raw', 'f1', 'okta', 'OK-09-0001.json'), JSON.stringify({ provider: 'okta', call_id: 'OK-09', http_status: 200 }))
  const latest = finishedRun(dir, 'f2', '2026-12-03T09:00:00Z', [['github', 'GH-01']])
  const merged = mergeLatestRuns(dir, latest, path.join(dir, 'merged'))!
  assert.deepEqual(unrecordedPages(merged.root, merged.runId), [])
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', merged.runId, 'okta')), ['OK-01-0001.json'])
})
