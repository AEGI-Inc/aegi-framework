import test from 'node:test'
import assert from 'node:assert/strict'
import { githubAppAuth, googleDwdAuthFactory } from '../engine/scripts/collect/lib/auth'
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
