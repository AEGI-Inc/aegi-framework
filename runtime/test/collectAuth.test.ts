import test from 'node:test'
import assert from 'node:assert/strict'
import { createAwsRoleSession, githubAppAuth, googleDwdAuthFactory, TokenError } from '../engine/scripts/collect/lib/auth'
import type { Transport } from '../engine/scripts/collect/lib/http'

const noNetwork: Transport = async () => { throw new Error('네트워크를 부르면 안 된다') }

async function headerError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run()
  } catch (e) {
    return e as Error
  }
  throw new Error('오류가 나야 한다')
}

test('형식이 틀린 Google 서비스 계정 키는 OpenSSL 원문 대신 고칠 방법을 알린다', async () => {
  const auth = googleDwdAuthFactory({ ref: 'CRED-GCP-01', key: { client_email: 'reader@example.iam.gserviceaccount.com', private_key: 'not-a-key' } as never, transport: noNetwork })('reader@example.iam.gserviceaccount.com', ['https://www.googleapis.com/auth/cloud-platform'])
  const err = await headerError(() => auth.headers())
  assert.match(err.message, /CRED-GCP-01/)
  assert.match(err.message, /개인 키/)
  assert.doesNotMatch(err.message, /DECODER|error:1E08010C/)
})

test('형식이 틀린 GitHub App 키도 같은 안내를 낸다', async () => {
  const auth = githubAppAuth({ ref: 'CRED-GH-01', appId: '1', installationId: '2', privateKeyPem: '-----BEGIN PRIVATE KEY-----\\nbroken\\n-----END PRIVATE KEY-----', transport: noNetwork })
  const err = await headerError(() => auth.headers())
  assert.match(err.message, /CRED-GH-01/)
  assert.match(err.message, /개인 키/)
  assert.doesNotMatch(err.message, /DECODER|error:1E08010C/)
})

// AWS 역할 위임: 1시간짜리 임시 자격증명을 만료 5분 전에 다시 받는지 고정한다 (PR #114 안내의 근거)
function awsStsFake(startMs: number) {
  let nowMs = startMs
  let calls = 0
  let fail = false
  const transport: Transport = async () => {
    calls += 1
    if (fail) return { status: 403, headers: {}, body: '<ErrorResponse><Error><Code>AccessDenied</Code></Error></ErrorResponse>' } as never
    const exp = new Date(nowMs + 3600_000).toISOString()
    const body = `<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>synthetic-role-key-${calls}</AccessKeyId><SecretAccessKey>synthetic-secret-${calls}</SecretAccessKey><SessionToken>synthetic-token-${calls}</SessionToken><Expiration>${exp}</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>`
    return { status: 200, headers: {}, body } as never
  }
  return {
    transport,
    now: () => nowMs,
    advance(ms: number) { nowMs += ms },
    calls: () => calls,
    failNext() { fail = true },
  }
}

function roleSession(fake: ReturnType<typeof awsStsFake>) {
  return createAwsRoleSession({
    ref: 'CRED-AWS-01',
    accessKeyId: 'synthetic-access-key-id',
    secretAccessKey: 'synthetic-long-term-secret',
    roleArn: 'arn:aws:iam::111122223333:role/aegi-collector-readonly',
    externalId: 'example',
    transport: fake.transport,
    now: fake.now,
  })
}

const iamUrl = 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08'

test('AWS 역할 위임은 만료 5분 전까지 받은 자격증명을 다시 쓰고, 그 뒤에는 다시 위임받아 1시간을 넘겨도 이어진다', async () => {
  const fake = awsStsFake(Date.parse('2026-12-09T00:00:00Z'))
  const auth = roleSession(fake).forService('us-east-1', 'iam')

  const first = await auth.headers('GET', iamUrl)
  assert.equal(fake.calls(), 1)
  assert.equal(first['X-Amz-Security-Token'], 'synthetic-token-1')

  fake.advance(54 * 60_000) // 만료까지 6분
  const cachedHeaders = await auth.headers('GET', iamUrl)
  assert.equal(fake.calls(), 1)
  assert.equal(cachedHeaders['X-Amz-Security-Token'], 'synthetic-token-1')

  fake.advance(2 * 60_000) // 만료까지 4분
  const renewed = await auth.headers('GET', iamUrl)
  assert.equal(fake.calls(), 2)
  assert.equal(renewed['X-Amz-Security-Token'], 'synthetic-token-2')

  fake.advance(90 * 60_000) // 처음 위임부터 2시간 넘게 지남
  const later = await auth.headers('GET', iamUrl)
  assert.equal(fake.calls(), 3)
  assert.equal(later['X-Amz-Security-Token'], 'synthetic-token-3')
})

test('AWS 응답이 만료 토큰이면 캐시를 비워 다음 서명 때 다시 위임받는다', async () => {
  const fake = awsStsFake(Date.parse('2026-12-09T00:00:00Z'))
  const auth = roleSession(fake).forService('us-east-1', 'iam')
  await auth.headers('GET', iamUrl)
  const retry = auth.retryAfterResponse?.({ status: 403, headers: {}, body: '<Error><Code>ExpiredToken</Code></Error>' } as never)
  assert.equal(retry, true)
  const after = await auth.headers('GET', iamUrl)
  assert.equal(fake.calls(), 2)
  assert.equal(after['X-Amz-Security-Token'], 'synthetic-token-2')
})

test('AWS 재위임이 거부되면 TokenError 를 낸다 (수집기는 token_error 로 남기고 같은 자격증명의 나머지 호출을 멈춘다)', async () => {
  const fake = awsStsFake(Date.parse('2026-12-09T00:00:00Z'))
  const auth = roleSession(fake).forService('us-east-1', 'iam')
  await auth.headers('GET', iamUrl)
  fake.advance(56 * 60_000)
  fake.failNext()
  const err = await headerError(() => auth.headers('GET', iamUrl))
  assert.ok(err instanceof TokenError)
  assert.match(err.message, /AssumeRole 실패 \(403\)/)
})
