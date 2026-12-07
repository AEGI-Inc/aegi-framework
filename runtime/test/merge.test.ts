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
const { mergeLatestRuns, planTwoPhaseCalls, mergePhaseRuns, mergeSessionRuns, AUDIT_LOG_CALL_IDS } = await import('../src/pipeline.ts')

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

test('중단된 설정 호출의 쪽과 기록을 이전의 완료된 설정으로 함께 교체한다', () => {
  const oldRun = run('preserve-full-1', '2026-12-01T10:00:00Z', [
    ['okta', 'OK-03', 'full'], ['okta', 'OK-04', 'full'],
  ])
  run('preserve-full-2', '2026-12-01T10:30:00Z', [['okta', 'OK-04', 'partial']])
  const latest = run('preserve-full-3', '2026-12-01T11:00:00Z', [
    ['okta', 'OK-03', 'partial'], ['okta', 'OK-04', 'skipped'],
  ])
  for (const c of latest.calls) c.reasons = ['stopped']
  const oldRaw = path.join(collected, 'raw', oldRun.run_id, 'okta')
  const latestRaw = path.join(collected, 'raw', latest.run_id, 'okta')
  fs.writeFileSync(path.join(oldRaw, 'OK-03-0001.json'), 'previous full result')
  fs.writeFileSync(path.join(latestRaw, 'OK-03-0002.json'), 'discarded partial page')

  const merged = mergeLatestRuns(collected, latest, path.join(root, 'merged-preserve-full'))
  assert.ok(merged)
  const record = JSON.parse(fs.readFileSync(path.join(merged.root, 'runs', `${merged.runId}.json`), 'utf8'))
  assert.deepEqual(record.calls.filter((c: Call) => ['OK-03', 'OK-04'].includes(c.call_id)), oldRun.calls)
  const raw = path.join(merged.root, 'raw', merged.runId, 'okta')
  assert.equal(fs.readFileSync(path.join(raw, 'OK-03-0001.json'), 'utf8'), 'previous full result')
  assert.equal(fs.existsSync(path.join(raw, 'OK-03-0002.json')), false)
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

test('죽은/중지된 수집 실행(finished_at 없음): 기록된 끝난 호출은 interrupted_run 으로 살리고 미기록 호출은 쓰지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-solution-merge-crash-'))
  crashedRun(dir, 'c1', '2026-12-02T09:00:00Z', ['SL-00', 'SL-01'], ['SL-11'])
  const latest = finishedRun(dir, 'c2', '2026-12-03T09:00:00Z', [['atlassian', 'AT-01']])
  const merged = mergeLatestRuns(dir, latest, path.join(dir, 'merged'))!
  assert.ok(merged)
  const record = JSON.parse(fs.readFileSync(path.join(merged.root, 'runs', `${merged.runId}.json`), 'utf8'))
  const sl = record.calls.filter((c: any) => c.provider === 'slack')
  assert.deepEqual(sl.map((c: any) => c.call_id).sort(), ['SL-00', 'SL-01'])
  assert.ok(sl.every((c: any) => c.reasons.includes('interrupted_run')))
  assert.deepEqual(unrecordedPages(merged.root, merged.runId), [])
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

test('planTwoPhaseCalls: 감사 로그 12개(Atlassian 3개 포함) + SL-13·SL-15 는 2단계로 분리되고 나머지(RG-* 포함)는 1단계에 들어간다', () => {
  const env = {
    GITHUB_ORG: 'demo-org',
    GITHUB_APP_ID: '12345',
    GITHUB_APP_INSTALLATION_ID: '67890',
    GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----',
    OKTA_ORG_URL: 'https://demo.okta.com',
    OKTA_API_TOKEN: 'tok-1',
    SLACK_TEAM_ID: 'T12345',
    SLACK_COLLECTOR_USER_TOKEN: 'xoxp-demo',
  }
  const plan = planTwoPhaseCalls(env)
  assert.ok(plan.providers.includes('github'))
  assert.ok(plan.providers.includes('okta'))
  assert.ok(plan.providers.includes('slack'))
  assert.ok(plan.configCalls.includes('OK-01'))
  assert.ok(plan.configCalls.some(id => id.startsWith('RG-OK-')), 'RG-OK-* must be in phase 1 configCalls')
  assert.ok(plan.logCalls.includes('OK-12'))
  assert.ok(plan.logCalls.includes('SL-11'))
  assert.ok(plan.logCalls.includes('SL-13'))
  assert.ok(plan.logCalls.includes('SL-15'))
  assert.ok(plan.logCalls.includes('GH-17'))
  assert.ok(plan.logCalls.includes('GH-19'))
  assert.ok(plan.logCalls.includes('AT-90'))
  assert.ok(plan.logCalls.includes('JI-90'))
  assert.ok(plan.logCalls.includes('CF-90'))
  const atPlan = planTwoPhaseCalls(env, 'atlassian')
  assert.deepEqual(atPlan.logCalls.sort(), ['AT-90', 'CF-90', 'JI-90'])
  for (const id of plan.configCalls) {
    assert.ok(!AUDIT_LOG_CALL_IDS.has(id), `${id} must not be in configCalls`)
  }
  for (const id of plan.logCalls) {
    assert.ok(AUDIT_LOG_CALL_IDS.has(id), `${id} must be in AUDIT_LOG_CALL_IDS`)
  }
})

test('mergePhaseRuns: 같은 SaaS 의 1단계(설정)와 2단계(로그) run 을 한 run 으로 합친다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-phase-merge-'))
  const col = path.join(dir, 'collected')
  const writeSingle = (id: string, startedAt: string, calls: Array<[string, string, string]>) => {
    const rec = {
      run_id: id,
      started_at: startedAt,
      finished_at: startedAt,
      calls: calls.map(([provider, call_id, completeness]) => ({ provider, call_id, completeness, run_id: id })),
    } as any
    fs.mkdirSync(path.join(col, 'runs'), { recursive: true })
    fs.writeFileSync(path.join(col, 'runs', `${id}.json`), JSON.stringify(rec))
    for (const [provider, call_id, completeness] of calls) {
      if (completeness === 'skipped' || completeness === 'failed') continue
      const pdir = path.join(col, 'raw', id, provider)
      fs.mkdirSync(pdir, { recursive: true })
      fs.writeFileSync(path.join(pdir, `${call_id}-0001.json`), JSON.stringify({ provider, call_id, http_status: 200 }))
    }
    return rec
  }

  const p1 = writeSingle('phase1-run', '2026-12-06T01:00:00Z', [['okta', 'OK-01', 'full'], ['slack', 'SL-01', 'full']])
  const p2 = writeSingle('phase2-run', '2026-12-06T01:05:00Z', [['okta', 'OK-12', 'full'], ['slack', 'SL-11', 'full'], ['slack', 'SL-13', 'full']])

  const merged = mergePhaseRuns(col, p1, p2, path.join(dir, 'merged-phase'))
  const mergedRec = JSON.parse(fs.readFileSync(path.join(merged.root, 'runs', `${merged.runId}.json`), 'utf8'))
  assert.equal(mergedRec.started_at, '2026-12-06T01:00:00Z')
  assert.equal(mergedRec.calls.length, 5)
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', merged.runId, 'okta')).sort(), ['OK-01-0001.json', 'OK-12-0001.json'])
  assert.deepEqual(fs.readdirSync(path.join(merged.root, 'raw', merged.runId, 'slack')).sort(), ['SL-01-0001.json', 'SL-11-0001.json', 'SL-13-0001.json'])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('mergeSessionRuns + mergeLatestRuns: SaaS별 1단계 완료분은 세션에 누적하고 미완료 SaaS는 이전 실행을 붙인다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-session-merge-'))
  const col = path.join(dir, 'collected')
  const writeRun = (id: string, startedAt: string, calls: Array<[string, string, string]>) => {
    const rec = {
      run_id: id,
      started_at: startedAt,
      finished_at: startedAt,
      args: { only: [...new Set(calls.map(c => c[0]))] },
      calls: calls.map(([provider, call_id, completeness]) => ({ provider, call_id, completeness, run_id: id })),
    } as any
    fs.mkdirSync(path.join(col, 'runs'), { recursive: true })
    fs.writeFileSync(path.join(col, 'runs', `${id}.json`), JSON.stringify(rec))
    for (const [provider, call_id, completeness] of calls) {
      if (completeness === 'skipped' || completeness === 'failed') continue
      const pdir = path.join(col, 'raw', id, provider)
      fs.mkdirSync(pdir, { recursive: true })
      fs.writeFileSync(path.join(pdir, `${call_id}-0001.json`), JSON.stringify({ provider, call_id, http_status: 200 }))
    }
    return rec
  }

  // 이전 수집분(github 포함)
  writeRun('prev-full', '2026-12-05T01:00:00Z', [['github', 'GH-01', 'full'], ['okta', 'OK-01', 'full']])
  // 이번 세션 1단계: okta 완료, slack 완료 (github 은 아직 안 돌음)
  const p1Okta = writeRun('p1-okta', '2026-12-06T01:00:00Z', [['okta', 'OK-01', 'full']])
  const p1Slack = writeRun('p1-slack', '2026-12-06T01:01:00Z', [['slack', 'SL-01', 'full']])

  const session = mergeSessionRuns(col, [p1Okta, p1Slack], path.join(dir, 'merged-session'), { only: ['okta', 'slack'] })
  assert.deepEqual(session.run.args?.only, ['okta', 'slack'])
  const combined = mergeLatestRuns(col, session.run, path.join(dir, 'merged'), session.root)
  assert.ok(combined)
  assert.deepEqual(combined.added, [{ provider: 'github', runId: 'prev-full' }])
  assert.deepEqual(fs.readdirSync(path.join(combined.root, 'raw', combined.runId)).sort(), ['github', 'okta', 'slack'])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('호출 단위 병합 (가·나·다·라·바): 새 로그 전 지난 로그 유지, SL-11·13·15 같은 실행 결합, 중지 반복 후 재수집 동일성', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-call-level-merge-'))
  const col = path.join(dir, 'collected')

  // 0. 직전 전체 수집 완료 (okta 설정+로그, slack 설정+SL-11/13/15, github 설정+로그)
  finishedRun(col, 'r0-full', '2026-12-05T00:00:00Z', [
    ['okta', 'OK-01'], ['okta', 'OK-12'],
    ['slack', 'SL-01'], ['slack', 'SL-11'], ['slack', 'SL-13'], ['slack', 'SL-15'],
    ['github', 'GH-01'], ['github', 'GH-17'],
  ])

  // (가) 1단계에서 okta·slack 설정만 끝내고 github 중지(!finished_at)
  const p1Okta = finishedRun(col, 'r1-p1-okta', '2026-12-06T01:00:00Z', [['okta', 'OK-01']])
  const p1Slack = finishedRun(col, 'r1-p1-slack', '2026-12-06T01:01:00Z', [['slack', 'SL-01']])
  crashedRun(col, 'r1-p1-abort', '2026-12-06T01:02:00Z', ['SL-00'], ['SL-11'])

  // 1단계 게시 시점: okta·slack 은 새 설정 + 직전 r0-full 의 OK-12·SL-11/13/15 유지, github 은 r0-full 전체 유지
  const s1 = mergeSessionRuns(col, [p1Okta, p1Slack], path.join(dir, 'ms1'), { only: ['okta', 'slack'] })
  const m1 = mergeLatestRuns(col, s1.run, path.join(dir, 'm1'), s1.root)!
  assert.ok(m1)
  assert.deepEqual(unrecordedPages(m1.root, m1.runId), [])
  assert.deepEqual(fs.readdirSync(path.join(m1.root, 'raw', m1.runId, 'okta')).sort(), ['OK-01-0001.json', 'OK-12-0001.json'])
  assert.deepEqual(fs.readdirSync(path.join(m1.root, 'raw', m1.runId, 'slack')).sort(), ['SL-00-0001.json', 'SL-01-0001.json', 'SL-11-0001.json', 'SL-13-0001.json', 'SL-15-0001.json'])
  assert.deepEqual(fs.readdirSync(path.join(m1.root, 'raw', m1.runId, 'github')).sort(), ['GH-01-0001.json', 'GH-17-0001.json'])
  const m1Rec = JSON.parse(fs.readFileSync(path.join(m1.root, 'runs', `${m1.runId}.json`), 'utf8'))
  const m1Sl00 = m1Rec.calls.find((c: Call) => c.call_id === 'SL-00')
  assert.equal(m1Sl00.run_id, 'r1-p1-abort')
  assert.ok(m1Sl00.reasons.includes('interrupted_run'))
  const m1Sl11 = m1Rec.calls.find((c: Call) => c.call_id === 'SL-11')
  const m1Sl13 = m1Rec.calls.find((c: Call) => c.call_id === 'SL-13')
  const m1Sl15 = m1Rec.calls.find((c: Call) => c.call_id === 'SL-15')
  assert.equal(m1Sl11.run_id, 'r0-full')
  assert.equal(m1Sl13.run_id, m1Sl11.run_id)
  assert.equal(m1Sl15.run_id, m1Sl11.run_id)

  // (다) 1단계 중지 뒤 github 만 단독 수집 -> okta/slack 은 r1 설정 + r0-full 로그 모두 보존!
  const onlyGh = finishedRun(col, 'r2-only-gh', '2026-12-06T02:00:00Z', [['github', 'GH-01'], ['github', 'GH-17']])
  const mOnlyGh = mergeLatestRuns(col, onlyGh, path.join(dir, 'm-gh'))!
  assert.ok(mOnlyGh)
  assert.deepEqual(unrecordedPages(mOnlyGh.root, mOnlyGh.runId), [])
  assert.deepEqual(fs.readdirSync(path.join(mOnlyGh.root, 'raw', mOnlyGh.runId, 'okta')).sort(), ['OK-01-0001.json', 'OK-12-0001.json'])
  assert.deepEqual(fs.readdirSync(path.join(mOnlyGh.root, 'raw', mOnlyGh.runId, 'slack')).sort(), ['SL-00-0001.json', 'SL-01-0001.json', 'SL-11-0001.json', 'SL-13-0001.json', 'SL-15-0001.json'])

  // (나·바) 2단계 도중 중지 반복 후 다시 전체 수집 끝까지 -> 중지 없이 돈 전체 수집과 호출/파일 100% 동일
  crashedRun(col, 'r3-p2-abort1', '2026-12-06T03:00:00Z', ['SL-11'], ['SL-13'])
  crashedRun(col, 'r3-p2-abort2', '2026-12-06T03:05:00Z', ['SL-11'], ['SL-15'])

  const fOk1 = finishedRun(col, 'r4-p1-okta', '2026-12-06T04:00:00Z', [['okta', 'OK-01']])
  const fSl1 = finishedRun(col, 'r4-p1-slack', '2026-12-06T04:01:00Z', [['slack', 'SL-01']])
  const fGh1 = finishedRun(col, 'r4-p1-gh', '2026-12-06T04:02:00Z', [['github', 'GH-01']])
  const fOk2 = finishedRun(col, 'r4-p2-okta', '2026-12-06T04:03:00Z', [['okta', 'OK-12']])
  const fSl2 = finishedRun(col, 'r4-p2-slack', '2026-12-06T04:04:00Z', [['slack', 'SL-11'], ['slack', 'SL-13'], ['slack', 'SL-15']])
  const fGh2 = finishedRun(col, 'r4-p2-gh', '2026-12-06T04:05:00Z', [['github', 'GH-17']])

  const sFinal = mergeSessionRuns(col, [fOk1, fSl1, fGh1, fOk2, fSl2, fGh2], path.join(dir, 'ms-final'))
  const mFinal = mergeLatestRuns(col, sFinal.run, path.join(dir, 'm-final'), sFinal.root)!
  assert.ok(mFinal)
  const mFinalRec = JSON.parse(fs.readFileSync(path.join(mFinal.root, 'runs', `${mFinal.runId}.json`), 'utf8'))
  const mFinalSl00 = mFinalRec.calls.find((c: Call) => c.call_id === 'SL-00')
  assert.equal(mFinalSl00.run_id, 'r1-p1-abort')
  assert.ok(mFinalSl00.reasons.includes('interrupted_run'))
  assert.equal(sFinal.run.args?.only, undefined)
  assert.deepEqual(unrecordedPages(sFinal.root, sFinal.runId), [])
  assert.deepEqual(sFinal.run.calls.map(c => `${c.provider}/${c.call_id}`).sort(), [
    'github/GH-01', 'github/GH-17',
    'okta/OK-01', 'okta/OK-12',
    'slack/SL-01', 'slack/SL-11', 'slack/SL-13', 'slack/SL-15',
  ])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('보관 개수(마): skipPrune + 중간 스냅샷 정리 후 pruneSnapshots 호출 시 수집 전 스냅샷 2개가 조기 삭제되지 않는다', async () => {
  const { openDb, migrate } = await import('../src/db.ts')
  const { getHead, listSnapshots, pruneSnapshots, setHead, SNAPSHOT_TABLES } = await import('../engine/scripts/loader/snapshot.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-prune-guard-'))
  const local = openDb(path.join(dir, 'test.sqlite'))
  await migrate(local)

  const insertReady = async (id: string, createdAt: string) => {
    await local.exec.query(
      `INSERT INTO graph_snapshots (id, status, created_at, dataset_name, dataset_sha256, counts) VALUES (?, 'ready', ?, ?, 'sha', '{}')`,
      [id, createdAt, `collected/${id}`],
    )
  }
  await insertReady('snap-old1', '2026-12-01T00:00:00Z')
  await insertReady('snap-old2', '2026-12-02T00:00:00Z')
  await insertReady('snap-prev', '2026-12-03T00:00:00Z')
  await setHead(local.exec, 'snap-old2', 'publish', undefined, null)
  await setHead(local.exec, 'snap-prev', 'publish', undefined, 'snap-old2')

  const preHead = await getHead(local.exec)
  let lastIntermediate: string | null = null

  // 한 수집 세션에서 SaaS 3개가 차례로 게시됨 (skipPrune -> 이전 중간 스냅샷 삭제 -> pruneSnapshots)
  for (const [idx, id] of ['snap-c1-s1', 'snap-c1-s2', 'snap-c1-s3'].entries()) {
    await insertReady(id, `2026-12-06T00:0${idx}:00Z`)
    await setHead(local.exec, id, 'publish', undefined, lastIntermediate ?? preHead?.snapshot_id ?? null)
    if (lastIntermediate) {
      await local.exec.query(`UPDATE graph_head SET previous_snapshot_id = ? WHERE name = 'current'`, [preHead?.snapshot_id ?? null])
      const stmts = SNAPSHOT_TABLES.map(t => ({ sql: `DELETE FROM ${t} WHERE snapshot_id = ?`, params: [lastIntermediate] }))
      stmts.push({ sql: `DELETE FROM graph_snapshots WHERE id = ?`, params: [lastIntermediate] })
      await local.exec.batch(stmts)
    }
    await pruneSnapshots(local.exec)
    lastIntermediate = id
  }

  const readyIds = (await listSnapshots(local.exec)).filter(s => s.status === 'ready').map(s => s.id)
  assert.deepEqual(readyIds, ['snap-c1-s3', 'snap-prev', 'snap-old2'])
  const head = await getHead(local.exec)
  assert.equal(head?.snapshot_id, 'snap-c1-s3')
  assert.equal(head?.previous_snapshot_id, 'snap-prev')

  local.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
