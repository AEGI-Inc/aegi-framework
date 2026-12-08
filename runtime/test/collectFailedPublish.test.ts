/**
 * 수집이 「완료」로 끝나도 일부 SaaS 의 게시가 실패했으면(failedProviders) 화면이 그것을 알려야 한다.
 * 서버는 결과를 그대로 넘기되 사유의 비밀값을 가리고, 화면 도우미는 SaaS 마다 한 줄을 만든다.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.AEGI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-failed-publish-'))
process.env.AEGI_ENV_FILE = path.join(process.env.AEGI_DATA_DIR, '.env')
fs.writeFileSync(process.env.AEGI_ENV_FILE, '', 'utf8')

const { openDb, migrate } = await import('../src/db.ts')
const { startServer, maskCollectResult } = await import('../src/server.ts')
const { failedPublishLines } = await import('../dashboard/src/credentials/collectProgress.ts')

test('failedPublishLines: SaaS 이름, 단계, 한 줄로 접고 자른 사유', () => {
  const lines = failedPublishLines([
    { provider: 'okta', stage: 'config', reason: 'RangeError: Invalid string length\n    at JSON.stringify' },
    { provider: 'slack', stage: 'log', reason: 'x'.repeat(500) },
    { provider: 'github', stage: 'config', reason: '' },
  ], p => ({ okta: 'Okta', slack: 'Slack' } as Record<string, string>)[p] || p)
  assert.equal(lines[0], 'Okta 설정: RangeError: Invalid string length at JSON.stringify')
  assert.ok(lines[1]!.startsWith('Slack 로그: xxx'))
  assert.ok(lines[1]!.length < 200)
  assert.ok(lines[1]!.endsWith('…'))
  assert.equal(lines[2], 'github 설정: 사유 없음')
  assert.deepEqual(failedPublishLines(undefined), [])
  assert.deepEqual(failedPublishLines(null), [])
})

test('maskCollectResult: 실패 사유의 토큰을 가리고 나머지는 그대로', () => {
  const r = maskCollectResult({ findings: 2, failedProviders: [{ provider: 'slack', stage: 'config' as const, reason: 'auth xoxb-REAL-1 failed' }] })
  assert.equal(r.findings, 2)
  assert.equal(r.failedProviders[0]!.reason, 'auth xoxb-*** failed')
  assert.equal(maskCollectResult(null), null)
  assert.deepEqual(maskCollectResult({ findings: 1 }), { findings: 1 })
})

async function runCollect(runner: Parameters<typeof startServer>[0]['collectRunner']) {
  const local = openDb(path.join(process.env.AEGI_DATA_DIR!, `c-${Math.random().toString(36).slice(2)}.sqlite`))
  await migrate(local)
  const server = await startServer({ host: '127.0.0.1', port: 0, env: {}, local, logs: null, collectRunner: runner })
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const start = await fetch(`${base}/__aegi/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'okta' }) })
    assert.equal(start.status, 202)
    for (let i = 0; i < 100; i++) {
      const st = await (await fetch(`${base}/__aegi/collect-status`)).json() as { state: string; result?: { findings?: number; failedProviders?: { provider: string; stage: string; reason: string }[] }; error?: string | null }
      if (st.state !== 'running' && st.state !== 'idle') return st
      await new Promise(r => setTimeout(r, 20))
    }
    throw new Error('수집 상태가 끝나지 않음')
  } finally {
    server.close()
    local.close()
  }
}

test('collect-status: 완료 결과에 failedProviders 가 실리고 사유의 비밀값은 가려진다', async () => {
  const st = await runCollect(async () => ({
    findings: 4,
    failedProviders: [{ provider: 'slack', stage: 'config', reason: 'normalize failed for token xoxb-SECRET-999' }],
  }) as never)
  assert.equal(st.state, 'done')
  assert.equal(st.result?.findings, 4)
  assert.equal(st.result?.failedProviders?.length, 1)
  assert.equal(st.result?.failedProviders?.[0]?.provider, 'slack')
  assert.ok(!JSON.stringify(st).includes('xoxb-SECRET-999'))
  assert.ok(st.result?.failedProviders?.[0]?.reason.includes('xoxb-***'))
})

test('collect-status: 실패 오류 문구의 비밀값도 가려진다', async () => {
  const st = await runCollect(async () => { throw new Error('모든 SaaS 실패: Bearer abc.def.ghi') })
  assert.equal(st.state, 'failed')
  assert.ok(!String(st.error).includes('abc.def.ghi'))
  assert.match(String(st.error), /Bearer \*\*\*/)
})
