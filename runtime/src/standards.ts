/**
 * 기준별 설정 판정(Config Findings). 엔진 scripts/standards 의 Python 판정기를 수집 원본에 돌리고,
 * 결과를 운영과 같은 standard_runs 이력에 넣어 standard_head 를 옮긴다(엔진 history.ts 그대로).
 * Python 3 표준 라이브러리만 쓴다. Python 이 없거나 결과 파일을 만들지 못하면 그래프 게시는 그대로 두고 이 단계만 건너뛴다.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { LocalDb } from './db.ts'
import { DATA_DIR, ENGINE_DIR } from './paths.ts'
import { nodeOptionsWithHeap } from './heap.ts'
import { publishAssessment } from '../engine/scripts/standards/history.ts'

const RUN_ALL = path.join(ENGINE_DIR, 'scripts', 'standards', 'run_all.py')

/** 쓸 수 있는 Python 3. AEGI_PYTHON 이 있으면 그것만 본다 */
export function findPython(env: Record<string, string | undefined> = process.env): string | null {
  const candidates = env.AEGI_PYTHON ? [env.AEGI_PYTHON] : process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']
  for (const c of candidates) {
    const r = spawnSync(c, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' })
    if (r.status === 0 && r.stdout.trim() === '3') return c
  }
  return null
}

export type StandardsResult = { state: 'published'; id: string; standards: number; findings: number } | { state: 'skipped'; reason: string }
type RunAll = (python: string, args: string[], options: { encoding: 'utf8'; maxBuffer?: number; env: NodeJS.ProcessEnv }) => { status: number | null; stdout?: string | null }
export type JudgeStandardsOptions = { /** 테스트에서 Python 실행을 대체한다. */ python?: string | null; run?: RunAll }

/** 엔진이 standard_results.json 에 남긴 실패 판정기 이름. 옛 vendor 결과에는 이 칸이 없다 */
export function failedDetectors(value: unknown): string[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { failed_detectors?: unknown }).failed_detectors)) return []
  return (value as { failed_detectors: unknown[] }).failed_detectors.filter((d): d is string => typeof d === 'string' && d.length > 0)
}

/** causes 는 실패한 판정기마다 run_all 이 찍은 마지막 오류 줄(예: MemoryError). 로그에 원인을 같이 적으려고 둔다 */
export type PreparedStandards = { state: 'prepared'; value: unknown; failed: string[]; causes?: Record<string, string> } | Extract<StandardsResult, { state: 'skipped' }>

/**
 * run_all.py 출력에서 실패한 판정기마다 마지막 오류 줄(예: MemoryError)을 찾는다.
 * run_all 은 `<판정기> FAIL` 다음 줄부터 그 판정기 stderr 끝부분을 찍는다. 다음 판정기 상태 줄 앞까지가 그 판정기 몫이다
 */
export function failureCauses(stdout: string, failed: string[]): Record<string, string> {
  const lines = stdout.split(/\r?\n/)
  // `\b` 는 u 플래그를 줘도 한글 뒤에서 맞지 않는다(낱말 글자가 ASCII 뿐). 「해당 없음」 줄도 결과 줄로 알아보게 공백이나 줄 끝으로 끊는다
  const status = /^(\S+)\s+(ok|FAIL|해당 없음)(?=\s|$)/
  const causes: Record<string, string> = {}
  for (let i = 0; i < lines.length; i++) {
    const m = status.exec(lines[i]!.trim())
    if (!m || m[2] !== 'FAIL' || !failed.includes(m[1]!)) continue
    let last = ''
    for (let j = i + 1; j < lines.length && !status.test(lines[j]!.trim()); j++) if (lines[j]!.trim()) last = lines[j]!.trim()
    if (last) causes[m[1]!] = last.length > 160 ? `${last.slice(0, 160)}…` : last
  }
  return causes
}

/** 「기준별 판정 일부 실패」 로그 줄. 원인 줄이 없으면 어느 판정기가 왜 실패했는지 로그만으로는 알 수 없다(#192 slack_help) */
export function describeFailedDetectors(failed: string[], causes?: Record<string, string>): string {
  return `기준별 판정 일부 실패: ${failed.map(d => (causes?.[d] ? `${d} (${causes[d]})` : d)).join(', ')}`
}

/** 판정 파일을 준비하고 이력과 current 는 건드리지 않는다. */
export function prepareStandards(rawDir: string, runId: string, datasetDir: string, options?: JudgeStandardsOptions): PreparedStandards {
  const python = options?.python === undefined ? findPython() : options.python
  if (!python) return { state: 'skipped', reason: 'Python 3 이 없다 (설치하거나 AEGI_PYTHON 으로 경로를 준다)' }
  const out = path.join(DATA_DIR, 'standards', runId)
  fs.rmSync(out, { recursive: true, force: true })
  const nodeOptions = nodeOptionsWithHeap()
  const r = (options?.run ?? spawnSync)(python, [RUN_ALL, '--raw', path.join(rawDir, 'raw', runId), '--dataset', datasetDir, '--out', out], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    // run_all.py 가 relation_checks.ts 를 Node 로 다시 띄운다. 그 Node 도 분석 프로세스와 같은 힙 한도를 쓰게 환경으로 넘긴다
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}) },
  })
  const file = path.join(out, 'standard_results.json')
  // run_all 은 판정기 일부가 실패하면 0 이 아닌 코드로 끝나지만 성공분은 묶어 둔다. 묶음이 없을 때만 건너뛴다
  if (!fs.existsSync(file)) {
    const stdout = typeof r.stdout === 'string' ? r.stdout : ''
    const failed = stdout.split('\n').filter(l => /\bFAIL\b/.test(l)).map(l => l.trim().split(/\s+/)[0])
    return { state: 'skipped', reason: `판정기 실패${failed.length ? ` (${failed.join(', ')})` : ''}` }
  }
  const value = JSON.parse(fs.readFileSync(file, 'utf8'))
  const failed = failedDetectors(value)
  return { state: 'prepared', value, failed, causes: failureCauses(typeof r.stdout === 'string' ? r.stdout : '', failed) }
}

/** 독립 실행으로 기준별 판정 이력만 게시한다. */
export async function judgeStandards(local: LocalDb, rawDir: string, runId: string, datasetDir: string, snapshotId: string | null, log: (line: string) => void, options?: JudgeStandardsOptions): Promise<StandardsResult> {
  const prepared = prepareStandards(rawDir, runId, datasetDir, options)
  if (prepared.state === 'skipped') return prepared
  const { value, failed, causes } = prepared
  const published = await publishAssessment(local.exec, value, snapshotId)
  if (failed.length) log(describeFailedDetectors(failed, causes))
  log(`기준별 판정: 기준 ${published.standards}, finding ${published.findings}`)
  return { state: 'published', id: published.id, standards: published.standards, findings: published.findings }
}
