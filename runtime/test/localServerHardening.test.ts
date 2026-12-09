/**
 * A1(로그인 시도 제한), A2(1MB 초과 JSON 응답 br/gzip 압축), A3(화면 문구 D1 제거) 검증.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import zlib from 'node:zlib'

process.env.AEGI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-hardening-test-'))
process.env.AEGI_ENV_FILE = path.join(process.env.AEGI_DATA_DIR, '.env')

const { openDb, migrate } = await import('../src/db.ts')
const { publishDataset } = await import('../src/publish.ts')
const { startServer } = await import('../src/server.ts')

function rawRequest(opts: {
  port: number
  method: string
  path: string
  headers?: Record<string, string>
  body?: string
  localAddress?: string
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: opts.port,
        method: opts.method,
        path: opts.path,
        headers: opts.headers,
        localAddress: opts.localAddress,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    if (opts.body !== undefined) req.write(opts.body)
    req.end()
  })
}

test('A1: /api/measured/login 은 원격 주소별로 15분 내 10회 실패 시 429, 성공 시 초기화, 다른 주소는 독립적이다', async () => {
  const dbPath = path.join(process.env.AEGI_DATA_DIR!, 'a1.sqlite')
  const local = openDb(dbPath)
  await migrate(local)
  const srv = await startServer({ host: '127.0.0.1', port: 0, env: { AEGI_PASSWORD: 'correct-password' }, local, logs: null })
  const port = (srv.address() as { port: number }).port
  const login = (password: string, localAddress?: string) =>
    rawRequest({
      port,
      method: 'POST',
      path: '/api/measured/login',
      localAddress,
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({ password }),
    })

  try {
    for (let i = 0; i < 10; i++) {
      const r = await login('wrong-password')
      assert.equal(r.status, 401, `${i + 1}번째 실패는 401이어야 한다`)
    }
    const blocked = await login('wrong-password')
    assert.equal(blocked.status, 429, '11번째 요청은 429여야 한다')
    assert.deepEqual(JSON.parse(blocked.body.toString('utf8')), { error: 'too_many_attempts' })
    const retryAfter = Number(blocked.headers['retry-after'])
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 900, `Retry-After=${blocked.headers['retry-after']}`)

    // 다른 원격 주소(127.0.0.2)는 차단되지 않는다
    for (let i = 0; i < 3; i++) {
      const r = await login('wrong-password', '127.0.0.2')
      assert.equal(r.status, 401)
    }
    const ok = await login('correct-password', '127.0.0.2')
    assert.equal(ok.status, 200, '다른 주소에서 올바른 비밀번호는 200이어야 한다')

    // 성공했으므로 127.0.0.2 의 실패 횟수는 초기화되어 다시 10번까지 401이 난다
    for (let i = 0; i < 10; i++) {
      const r = await login('wrong-password', '127.0.0.2')
      assert.equal(r.status, 401, `초기화 후 ${i + 1}번째 실패는 401이어야 한다`)
    }
    const blocked2 = await login('wrong-password', '127.0.0.2')
    assert.equal(blocked2.status, 429)
  } finally {
    srv.close()
    local.close()
  }
})

test('A2: 1MB 넘는 dataset-v2 는 Accept-Encoding 에 따라 br/gzip 압축되고 풀면 원문과 같다', async () => {
  const dsDir = path.join(process.env.AEGI_DATA_DIR!, 'large-ds')
  fs.mkdirSync(dsDir, { recursive: true })
  fs.writeFileSync(path.join(dsDir, 'manifest.json'), JSON.stringify({ dataset_name: 'large-test', created_at: '2026-12-09T00:00:00Z' }))
  const objects = Array.from({ length: 400 }, (_, i) => ({
    fixture_key: `github:User:u-${i}`,
    canonical: {
      provider: 'github',
      object_type: 'User',
      interfaces: ['Principal'],
      identifiers: { id: { value: `u-${i}` }, login: { value: `user-${i}` } },
      properties: { bio: `member-${i}-` + 'x'.repeat(3000) },
    },
  }))
  fs.writeFileSync(path.join(dsDir, 'objects.json'), JSON.stringify(objects))
  for (const f of ['relations', 'links', 'observations', 'evidence_links']) {
    fs.writeFileSync(path.join(dsDir, `${f}.json`), '[]')
  }

  const dbPath = path.join(process.env.AEGI_DATA_DIR!, 'a2.sqlite')
  const local = openDb(dbPath)
  await migrate(local)
  await publishDataset(local.exec, dsDir, { name: 'large-test' })
  const srv = await startServer({ host: '127.0.0.1', port: 0, env: {}, local, logs: null })
  const port = (srv.address() as { port: number }).port

  try {
    const plain = await rawRequest({ port, method: 'GET', path: '/api/measured/dataset-v2' })
    assert.equal(plain.status, 200)
    assert.equal(plain.headers['content-encoding'], undefined)
    assert.ok(plain.body.length > 1024 * 1024, `원문 크기가 1MB 를 넘어야 한다: ${plain.body.length}`)

    const br = await rawRequest({ port, method: 'GET', path: '/api/measured/dataset-v2', headers: { 'Accept-Encoding': 'gzip, deflate, br' } })
    assert.equal(br.status, 200)
    assert.equal(br.headers['content-encoding'], 'br')
    assert.ok(br.body.length < plain.body.length)
    assert.deepEqual(zlib.brotliDecompressSync(br.body), plain.body)

    const gz = await rawRequest({ port, method: 'GET', path: '/api/measured/dataset-v2', headers: { 'Accept-Encoding': 'gzip, deflate' } })
    assert.equal(gz.status, 200)
    assert.equal(gz.headers['content-encoding'], 'gzip')
    assert.ok(gz.body.length < plain.body.length)
    assert.deepEqual(zlib.gunzipSync(gz.body), plain.body)
  } finally {
    srv.close()
    local.close()
  }
})

test('A3: 대시보드 화면 문구에서 팀 공용 저장소 D1 표현이 제거되었다', () => {
  const cred = fs.readFileSync(path.join(import.meta.dirname, '..', 'dashboard/src/credentials/CredentialsPage.tsx'), 'utf8')
  const exc = fs.readFileSync(path.join(import.meta.dirname, '..', 'dashboard/src/exceptions/ExceptionsPage.tsx'), 'utf8')
  assert.doesNotMatch(cred, /팀 공용 저장소 D1/)
  assert.doesNotMatch(exc, /팀 공용 저장소 D1/)
})
