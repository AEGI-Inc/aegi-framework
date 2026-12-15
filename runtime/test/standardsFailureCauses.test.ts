import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

// src 를 읽기 전에 데이터 폴더를 임시로 돌린다(paths.ts 가 읽을 때 정한다)
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-standards-causes-'))
const prevDataDir = process.env.AEGI_DATA_DIR
const prevEnvFile = process.env.AEGI_ENV_FILE
process.env.AEGI_DATA_DIR = tmpRoot
process.env.AEGI_ENV_FILE = path.join(tmpRoot, '.env')

test.after(() => {
  if (prevDataDir === undefined) delete process.env.AEGI_DATA_DIR
  else process.env.AEGI_DATA_DIR = prevDataDir
  if (prevEnvFile === undefined) delete process.env.AEGI_ENV_FILE
  else process.env.AEGI_ENV_FILE = prevEnvFile
  if (path.resolve(tmpRoot).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(tmpRoot, { recursive: true, force: true })
})

// run_all.py 출력 꼴: `<판정기 28칸> ok|FAIL|해당 없음 (...)`, FAIL 다음 줄부터 그 판정기 stderr 끝부분
test('failureCauses: 실패한 판정기 바로 뒤가 「해당 없음」이어도 그 줄을 원인으로 붙이지 않는다 (#198 리뷰)', async () => {
  const { failureCauses } = await import('../src/standards.ts')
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

test('failureCauses: 출력 끝의 「해당 없음」 줄과 CRLF 도 결과 줄로 본다', async () => {
  const { failureCauses } = await import('../src/standards.ts')
  const out = 'slack_help                   FAIL\r\nMemoryError\r\nsnowflake_cis                해당 없음\r\n'
  assert.deepEqual(failureCauses(out, ['slack_help']), { slack_help: 'MemoryError' })
})

test('수집 게시 로그는 실패한 판정기 이름 옆에 그 판정기의 마지막 오류 줄을 적는다 (고객 PoC #192 slack_help)', async () => {
  const { openDb, migrate } = await import('../src/db.ts')
  const { publishCollectionDataset } = await import('../src/publish.ts')
  const { SAMPLE_DIR } = await import('../src/paths.ts')
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const dir = path.join(tmpRoot, 'publication-failed-detector')
    const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLE_DIR, 'empty-dataset', 'manifest.json'), 'utf8'))
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'objects.json'), '[]')
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, name: 'publication-failed-detector' }))
    const document = { generated_at: '2026-12-14T00:00:00Z', note: 'fixture', standards: [], findings: [], failed_detectors: ['slack_help', 'other_detector'] }
    const logs: string[] = []
    await publishCollectionDataset(local, dir, () => ({
      state: 'prepared' as const, value: document, failed: ['slack_help', 'other_detector'], causes: { slack_help: 'MemoryError' },
    }), { log: line => logs.push(line) })
    assert.ok(logs.includes('기준별 판정 일부 실패: slack_help (MemoryError), other_detector'), logs.join('\n'))
  } finally {
    local.close()
  }
})
