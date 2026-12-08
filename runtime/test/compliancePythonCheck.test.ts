import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runPythonCheck } from '../engine/scripts/compliance/worker.ts'

// checks.py 대신 Node 로 같은 약속(stdin JSON → stdout {check_version, result})을 지키는 가짜 검사기를 쓴다
const fake = (body: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-check-'))
  const file = path.join(dir, 'check.cjs')
  fs.writeFileSync(file, `const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => { const req = JSON.parse(Buffer.concat(chunks).toString('utf8')); ${body} })`)
  return file
}

test('runPythonCheck: 객체를 이어 써서 넘기고, 20MB 넘는 결과도 받는다', async () => {
  const script = fake(`process.stdout.write(JSON.stringify({ check_version: '1', result: { check: req.check, policy: req.policy, count: req.objects.length, last: req.objects.at(-1).k, pad: 'y'.repeat(25 * 1024 * 1024) } }))`)
  const objects = Array.from({ length: 50_000 }, (_, i) => ({ k: `o${i}`, v: 'x'.repeat(200) }))
  const out = await runPythonCheck(process.execPath, script, 'admin_auth', objects, { require_mfa: true }) as Record<string, unknown>
  assert.equal(out.check, 'admin_auth')
  assert.deepEqual(out.policy, { require_mfa: true })
  assert.equal(out.count, 50_000)
  assert.equal(out.last, 'o49999')
  assert.equal((out.pad as string).length, 25 * 1024 * 1024)
  assert.equal(out.check_version, '1')
})

test('runPythonCheck: 빈 객체 목록도 올바른 JSON 으로 넘긴다', async () => {
  const script = fake(`process.stdout.write(JSON.stringify({ check_version: '1', result: { count: req.objects.length } }))`)
  assert.deepEqual(await runPythonCheck(process.execPath, script, 'admin_auth', [], {}), { count: 0, check_version: '1' })
})

test('runPythonCheck: 검사기가 0 이 아닌 코드로 끝나거나 입력을 다 읽기 전에 죽으면 evaluation_failed 만 낸다', async () => {
  const failing = fake(`process.stderr.write('secret-like detail'); process.exit(2)`)
  await assert.rejects(runPythonCheck(process.execPath, failing, 'admin_auth', [{ a: 1 }], {}), { message: 'evaluation_failed' })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-check-'))
  const early = path.join(dir, 'early.cjs')
  fs.writeFileSync(early, 'process.exit(3)')
  const many = Array.from({ length: 20_000 }, (_, i) => ({ k: i, v: 'z'.repeat(500) }))
  await assert.rejects(runPythonCheck(process.execPath, early, 'admin_auth', many, {}), { message: 'evaluation_failed' })
})

test('runPythonCheck: 제한 시간을 넘기면 검사기를 끝내고 evaluation_failed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-check-'))
  const slow = path.join(dir, 'slow.cjs')
  fs.writeFileSync(slow, 'process.stdin.resume(); setTimeout(() => {}, 60_000)')
  const t = Date.now()
  await assert.rejects(runPythonCheck(process.execPath, slow, 'admin_auth', [], {}, { timeoutMs: 300 }), { message: 'evaluation_failed' })
  assert.ok(Date.now() - t < 10_000)
})

test('runPythonCheck: 없는 실행 파일이면 evaluation_failed', async () => {
  await assert.rejects(runPythonCheck(path.join(os.tmpdir(), 'no-such-python-aegi'), 'x.py', 'admin_auth', [], {}), { message: 'evaluation_failed' })
})

test('runPythonCheck: 입력 전체를 한 번에 JSON.stringify 하지 않는다(큰 테넌트 문자열 한도 회귀 방지)', async () => {
  const script = fake(`process.stdout.write(JSON.stringify({ check_version: '1', result: { count: req.objects.length } }))`)
  const objects = Array.from({ length: 4_000 }, (_, i) => ({ k: i, v: 'w'.repeat(1_000) }))
  const original = JSON.stringify
  let biggest = 0
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    const s = original(...args)
    if (typeof s === 'string') biggest = Math.max(biggest, s.length)
    return s
  }) as typeof JSON.stringify
  try {
    assert.deepEqual(await runPythonCheck(process.execPath, script, 'admin_auth', objects, {}), { count: 4_000, check_version: '1' })
  } finally {
    JSON.stringify = original
  }
  // 입력 전체는 약 4MB 다. 한 번에 만든 문자열은 객체 하나 크기여야 한다
  assert.ok(biggest < 10_000, `가장 긴 JSON.stringify 결과 ${biggest}자`)
})
