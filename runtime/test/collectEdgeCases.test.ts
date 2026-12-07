import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { loadCohort } from '../engine/scripts/collect/profile-binding/runner/input.mjs'

test('5. loadCohort 는 깨진 원본 쪽을 건너뛰고 나머지 쪽과 skippedPages 를 돌려주며, 깨진 runs/*.json 은 경로와 함께 실패한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-cohort-'))
  try {
    const runId = 'run-edge-5'
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'raw', runId, 'slack'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      finished_at: '2026-09-27T00:00:00Z',
      calls: [{ provider: 'slack', call_id: 'SL-01' }, { provider: 'slack', call_id: 'SL-02' }],
    }), 'utf8')
    fs.writeFileSync(path.join(dir, 'raw', runId, 'slack', 'SL-01-0001.json'), JSON.stringify({
      provider: 'slack',
      call_id: 'SL-01',
      http_status: 200,
      payload: { ok: true },
    }), 'utf8')
    // 깨진 JSON 원본 쪽
    fs.writeFileSync(path.join(dir, 'raw', runId, 'slack', 'SL-02-0001.json'), '{"provider":"slack","call_id":', 'utf8')

    const tsImport = (spec: string, base: string) => import(new URL(spec, base).href)
    const res = await loadCohort({ root: dir, run: runId }, tsImport)
    assert.equal(res.pages.length, 1)
    assert.equal(res.pages[0].call_id, 'SL-01')
    assert.deepEqual(res.skippedPages, ['slack/SL-02-0001.json'])

    // runs/*.json 이 깨졌을 때는 파일 경로가 오류에 포함된다
    const brokenRun = path.join(dir, 'runs', `${runId}.json`)
    fs.writeFileSync(brokenRun, '{"run_id":', 'utf8')
    await assert.rejects(() => loadCohort({ root: dir, run: runId }, tsImport), (err: Error) => err.message.includes(brokenRun))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('10. loadCohort 는 모든 원본 쪽이 깨졌을 때 건너뛴 개수와 파일 이름을 오류에 포함한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-cohort-allbroken-'))
  try {
    const runId = 'run-edge-10'
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'raw', runId, 'onepassword'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'runs', `${runId}.json`), JSON.stringify({
      run_id: runId,
      finished_at: '2026-09-27T00:00:00Z',
      calls: [{ provider: 'onepassword', call_id: 'OP-03' }],
    }), 'utf8')
    fs.writeFileSync(path.join(dir, 'raw', runId, 'onepassword', 'OP-03-0001.json'), '{"provider":"onepassword",', 'utf8')

    const tsImport = (spec: string, base: string) => import(new URL(spec, base).href)
    await assert.rejects(
      () => loadCohort({ root: dir, run: runId }, tsImport),
      (err: Error) =>
        err.message.includes('Collection run has no successful raw pages') &&
        err.message.includes('깨진 원본 1건 건너뜀') &&
        err.message.includes('onepassword/OP-03-0001.json'),
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('7. collectAndPublish 는 살아 있는 pid 잠금이 있으면 멈추고, 죽은 pid 잠금은 가져간 뒤 finally 에서 지운다', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-lock-'))
  const prevDataDir = process.env.AEGI_DATA_DIR
  const prevEnvFile = process.env.AEGI_ENV_FILE
  process.env.AEGI_DATA_DIR = dataDir
  process.env.AEGI_ENV_FILE = path.join(dataDir, '.env')
  try {
    const { collectAndPublish } = await import('../src/pipeline.ts')
    const lockFile = path.join(dataDir, 'collect.lock')
    const fakeLocal = {} as any

    // 살아 있는 pid (process.pid) -> 다른 수집이 실행 중입니다 오류
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: '2026-12-07T00:00:00Z' }), 'utf8')
    await assert.rejects(
      () => collectAndPublish(fakeLocal, {}, () => {}),
      /다른 수집이 실행 중입니다 \(pid \d+,/,
    )
    assert.ok(fs.existsSync(lockFile), '남의 살아 있는 잠금은 지우지 않는다')

    // 죽은 pid -> 잠금을 가져가서 다음 단계(.env 식별값 없음 등)로 진행하고 finally 에서 잠금을 지운다
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 99999999, startedAt: '2026-12-07T00:00:00Z' }), 'utf8')
    await assert.rejects(
      () => collectAndPublish(fakeLocal, {}, () => {}),
      (err: Error) => !err.message.includes('다른 수집이 실행 중입니다'),
    )
    assert.equal(fs.existsSync(lockFile), false, '실패해도 finally 에서 잠금을 지운다')
  } finally {
    if (prevDataDir === undefined) delete process.env.AEGI_DATA_DIR
    else process.env.AEGI_DATA_DIR = prevDataDir
    if (prevEnvFile === undefined) delete process.env.AEGI_ENV_FILE
    else process.env.AEGI_ENV_FILE = prevEnvFile
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('9. importCollection 은 --run 이 없으면 완료 실행들을 병합해 두 SaaS 의 호출과 원본을 함께 넘긴다', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-import-data-'))
  const rawDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-import-raw-'))
  const prevDataDir = process.env.AEGI_DATA_DIR
  process.env.AEGI_DATA_DIR = dataDir
  try {
    const run1 = 'run-20261207-01'
    const run2 = 'run-20261207-02'
    fs.mkdirSync(path.join(rawDir, 'runs'), { recursive: true })
    fs.mkdirSync(path.join(rawDir, 'raw', run1, 'slack'), { recursive: true })
    fs.mkdirSync(path.join(rawDir, 'raw', run2, 'github'), { recursive: true })

    fs.writeFileSync(path.join(rawDir, 'runs', `${run1}.json`), JSON.stringify({
      run_id: run1,
      started_at: '2026-12-07T01:00:00Z',
      finished_at: '2026-12-07T01:01:00Z',
      calls: [{ provider: 'slack', call_id: 'SL-01', completeness: 'full', page_count: 1 }],
    }), 'utf8')
    fs.writeFileSync(path.join(rawDir, 'raw', run1, 'slack', 'SL-01-0001.json'), JSON.stringify({
      provider: 'slack',
      call_id: 'SL-01',
      http_status: 200,
      payload: { ok: true, team_id: 'T1' },
    }), 'utf8')

    fs.writeFileSync(path.join(rawDir, 'runs', `${run2}.json`), JSON.stringify({
      run_id: run2,
      started_at: '2026-12-07T02:00:00Z',
      finished_at: '2026-12-07T02:01:00Z',
      calls: [{ provider: 'github', call_id: 'GH-01', completeness: 'full', page_count: 1 }],
    }), 'utf8')
    fs.writeFileSync(path.join(rawDir, 'raw', run2, 'github', 'GH-01-0001.json'), JSON.stringify({
      provider: 'github',
      call_id: 'GH-01',
      http_status: 200,
      payload: { login: 'org-example' },
    }), 'utf8')

    const { importCollection } = await import('../src/pipeline.ts')
    const { DATA_DIR } = await import('../src/paths.ts')
    const logs: string[] = []
    const fakeLocal = {} as any
    await importCollection(fakeLocal, rawDir, undefined, msg => logs.push(msg)).catch(() => {})

    assert.ok(logs.some(l => l.includes(`이전 수집 호출을 함께 가져옴: slack(${run1})`)), `로그에 병합 안내가 있어야 한다: ${logs.join('\n')}`)
    assert.ok(logs.some(l => l.includes(`정규화 (run ${run2}-merged)`)), `정규화가 병합 실행(${run2}-merged)을 받아야 한다: ${logs.join('\n')}`)

    const mergedRoot = path.join(DATA_DIR, 'merged-import')
    const mergedRun = JSON.parse(fs.readFileSync(path.join(mergedRoot, 'runs', `${run2}-merged.json`), 'utf8'))
    const callKeys = mergedRun.calls.map((c: any) => `${c.provider}:${c.call_id}`).sort()
    assert.deepEqual(callKeys, ['github:GH-01', 'slack:SL-01'])
    assert.ok(fs.existsSync(path.join(mergedRoot, 'raw', `${run2}-merged`, 'slack', 'SL-01-0001.json')))
    assert.ok(fs.existsSync(path.join(mergedRoot, 'raw', `${run2}-merged`, 'github', 'GH-01-0001.json')))
  } finally {
    const { DATA_DIR } = await import('../src/paths.ts')
    // 시험이 만든 임시 폴더만 지운다. paths.ts 가 먼저 기본 경로로 읽혔다면 실제 데이터 폴더이므로 건드리지 않는다
    if (path.resolve(DATA_DIR).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(DATA_DIR, { recursive: true, force: true })
    if (prevDataDir === undefined) delete process.env.AEGI_DATA_DIR
    else process.env.AEGI_DATA_DIR = prevDataDir
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(rawDir, { recursive: true, force: true })
  }
})
