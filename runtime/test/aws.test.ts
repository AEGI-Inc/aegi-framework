import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-aws-test-'))
process.env.AEGI_DATA_DIR = tmpDir
process.env.AEGI_ENV_FILE = path.join(tmpDir, '.env')

const { collectorConfig } = await import('../src/collectorConfig.ts')
const { ALLOWED_ENV_KEYS, NON_SECRET_HINT_KEYS, localTokenStatus } = await import('../src/env.ts')
const { testCredentialConnection } = await import('../src/oauth.ts')
const { openDb, migrate } = await import('../src/db.ts')
const { startServer } = await import('../src/server.ts')
const { awsPolicyFor, awsTrustPolicyFor, defaultAwsServices } = await import('../engine/scripts/collect/providers/awsScope.ts')
const { collectorStatus } = await import('../src/status.ts')

const SYNTH_AK = 'AKIAIOSFODNN7EXAMPLE'
const SYNTH_SK = 'synthetic-secret-key-example-value'
const SYNTH_ST = 'synthetic-session-token-example'
const SYNTH_EXT = 'synthetic-external-id-example'

test('collectorConfig: AWS 자격증명이 없으면 aws 설정을 만들지 않는다', () => {
  const cfg = collectorConfig({})
  assert.equal(cfg.aws, undefined)
})

test('collectorConfig: AWS 기본 리전(ap-northeast-2), 쉼표 목록, 모르는 묶음 버림 및 경고', () => {
  const warnings: string[] = []
  const origWarn = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }
  try {
    const cfgDefault = collectorConfig({
      AWS_ACCESS_KEY_ID: SYNTH_AK,
      AWS_SECRET_ACCESS_KEY: SYNTH_SK,
    })
    assert.deepEqual(cfgDefault.aws, { region: 'ap-northeast-2' })

    const cfgCustom = collectorConfig({
      AWS_ACCESS_KEY_ID: SYNTH_AK,
      AWS_SECRET_ACCESS_KEY: SYNTH_SK,
      AWS_REGION: 'us-east-1',
      AWS_REGIONS: 'ap-northeast-2, us-east-1',
      AWS_SERVICES: 'identity, unknown_bundle, storage, identity',
      AWS_ACCOUNT_ID: '111122223333',
      AWS_IDENTITY_CENTER_REGION: 'us-west-2',
      AWS_CHATBOT_REGION: 'us-east-1',
    })
    assert.deepEqual(cfgCustom.aws, {
      region: 'us-east-1',
      regions: ['ap-northeast-2', 'us-east-1'],
      services: ['identity', 'storage'],
      accountId: '111122223333',
      identityCenterRegion: 'us-west-2',
      chatbotRegion: 'us-east-1',
    })
    assert.ok(warnings.some(w => w.includes('unknown_bundle')))

    const cfgUnknownOnly = collectorConfig({
      AWS_ACCESS_KEY_ID: SYNTH_AK,
      AWS_SECRET_ACCESS_KEY: SYNTH_SK,
      AWS_SERVICES: 'unknown_only, another_bogus',
    })
    assert.equal(cfgUnknownOnly.aws?.services, undefined)
    assert.equal('services' in (cfgUnknownOnly.aws ?? {}), false)
    assert.ok(warnings.some(w => w.includes('unknown_only')))
  } finally {
    console.warn = origWarn
  }
})

test('env: AWS 키 분류 및 비밀값이 localTokenStatus hints 에 노출되지 않는다', () => {
  for (const key of [
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
    'AWS_ROLE_ARN',
    'AWS_EXTERNAL_ID',
    'AWS_REGION',
    'AWS_REGIONS',
    'AWS_ACCOUNT_ID',
    'AWS_SERVICES',
    'AWS_IDENTITY_CENTER_REGION',
    'AWS_CHATBOT_REGION',
  ]) {
    assert.ok(ALLOWED_ENV_KEYS.has(key), `ALLOWED_ENV_KEYS missing ${key}`)
  }
  assert.ok(!NON_SECRET_HINT_KEYS.has('AWS_SECRET_ACCESS_KEY'))
  assert.ok(!NON_SECRET_HINT_KEYS.has('AWS_SESSION_TOKEN'))
  assert.ok(!NON_SECRET_HINT_KEYS.has('AWS_EXTERNAL_ID'))

  const status = localTokenStatus({
    AWS_ACCESS_KEY_ID: SYNTH_AK,
    AWS_SECRET_ACCESS_KEY: SYNTH_SK,
    AWS_SESSION_TOKEN: SYNTH_ST,
    AWS_ROLE_ARN: 'arn:aws:iam::111122223333:role/aegi-readonly',
    AWS_EXTERNAL_ID: SYNTH_EXT,
    AWS_REGION: 'ap-northeast-2',
    AWS_SERVICES: 'identity,storage',
  })
  assert.equal(status.configured.AWS_SECRET_ACCESS_KEY, true)
  assert.equal(status.configured.AWS_SESSION_TOKEN, true)
  assert.equal(status.configured.AWS_EXTERNAL_ID, true)
  assert.equal(status.hints.AWS_SECRET_ACCESS_KEY, undefined)
  assert.equal(status.hints.AWS_SESSION_TOKEN, undefined)
  assert.equal(status.hints.AWS_EXTERNAL_ID, undefined)
  assert.equal(status.hints.AWS_ACCESS_KEY_ID, SYNTH_AK)
  assert.equal(status.hints.AWS_ROLE_ARN, 'arn:aws:iam::111122223333:role/aegi-readonly')
  const serialized = JSON.stringify(status)
  assert.ok(!serialized.includes(SYNTH_SK))
  assert.ok(!serialized.includes(SYNTH_ST))
  assert.ok(!serialized.includes(SYNTH_EXT))
})

test('GET /__aegi/aws/policy: 묶음별 정책, roleArn/principal 기반 신뢰·호출 주체 정책, 400 응답', async () => {
  const local = openDb(path.join(tmpDir, 'policy.sqlite'))
  await migrate(local)
  const server = await startServer({ host: '127.0.0.1', port: 0, env: {}, local, logs: null })
  try {
    const port = (server.address() as { port: number }).port
    const base = `http://127.0.0.1:${port}/__aegi/aws/policy`

    const defRes = await fetch(base)
    assert.equal(defRes.status, 200)
    const defBody = (await defRes.json()) as {
      services: string[]
      permissionPolicy: unknown
      trustPolicy: unknown
      callerPolicy: unknown
    }
    assert.deepEqual(defBody.services, defaultAwsServices())
    assert.deepEqual(defBody.permissionPolicy, awsPolicyFor(defaultAwsServices()))
    assert.equal(defBody.trustPolicy, null)
    assert.equal(defBody.callerPolicy, null)

    const roleArn = 'arn:aws:iam::111122223333:role/aegi-collector-readonly'
    const roleOnlyRes = await fetch(
      `${base}?services=identity,sns&roleArn=${encodeURIComponent(roleArn)}&externalId=example`,
    )
    assert.equal(roleOnlyRes.status, 200)
    const roleOnlyBody = (await roleOnlyRes.json()) as {
      services: string[]
      permissionPolicy: unknown
      trustPolicy: { Statement: Array<{ Principal: { AWS: string }; Condition?: { StringEquals?: Record<string, string> } }> }
      callerPolicy: { Version: string; Statement: Array<{ Effect: string; Action: string; Resource: string }> }
    }
    assert.deepEqual(roleOnlyBody.services, ['identity', 'sns'])
    assert.deepEqual(roleOnlyBody.permissionPolicy, awsPolicyFor(['identity', 'sns']))
    assert.deepEqual(roleOnlyBody.trustPolicy, awsTrustPolicyFor('arn:aws:iam::111122223333:root', 'example'))
    assert.equal(roleOnlyBody.trustPolicy.Statement[0]?.Principal.AWS, 'arn:aws:iam::111122223333:root')
    assert.equal(roleOnlyBody.trustPolicy.Statement[0]?.Condition?.StringEquals?.['sts:ExternalId'], 'example')
    assert.deepEqual(roleOnlyBody.callerPolicy, {
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'AegiAssumeCollectorRole',
          Effect: 'Allow',
          Action: 'sts:AssumeRole',
          Resource: roleArn,
        },
      ],
    })

    const callerPrincipal = 'arn:aws:iam::444455556666:user/aegi-caller'
    const withPrincipalRes = await fetch(
      `${base}?services=identity&roleArn=${encodeURIComponent(roleArn)}&principal=${encodeURIComponent(callerPrincipal)}`,
    )
    assert.equal(withPrincipalRes.status, 200)
    const withPrincipalBody = (await withPrincipalRes.json()) as {
      trustPolicy: { Statement: Array<{ Principal: { AWS: string } }> }
      callerPolicy: { Statement: Array<{ Action: string; Resource: string }> }
    }
    assert.deepEqual(withPrincipalBody.trustPolicy, awsTrustPolicyFor(callerPrincipal, undefined))
    assert.equal(withPrincipalBody.trustPolicy.Statement[0]?.Principal.AWS, callerPrincipal)
    assert.equal(withPrincipalBody.callerPolicy.Statement[0]?.Action, 'sts:AssumeRole')
    assert.equal(withPrincipalBody.callerPolicy.Statement[0]?.Resource, roleArn)

    const badServicesRes = await fetch(`${base}?services=identity,bogus_bundle`)
    assert.equal(badServicesRes.status, 400)
    const badServicesBody = (await badServicesRes.json()) as { error: string; invalid: string[] }
    assert.equal(badServicesBody.error, 'unknown_aws_services')
    assert.deepEqual(badServicesBody.invalid, ['bogus_bundle'])

    const badRoleRes = await fetch(`${base}?roleArn=${encodeURIComponent('arn:aws:iam::111122223333:user/not-a-role')}`)
    assert.equal(badRoleRes.status, 400)
    const badRoleBody = (await badRoleRes.json()) as { error: string }
    assert.equal(badRoleBody.error, 'invalid_role_arn')

    const badPrincipalRes = await fetch(
      `${base}?roleArn=${encodeURIComponent(roleArn)}&principal=${encodeURIComponent('arn:aws:iam::111122223333:group/admins')}`,
    )
    assert.equal(badPrincipalRes.status, 400)
    const badPrincipalBody = (await badPrincipalRes.json()) as { error: string }
    assert.equal(badPrincipalBody.error, 'invalid_principal')
  } finally {
    server.close()
  }
})

test('testCredentialConnection(CRED-AWS-01): 성공, AccessDenied, 위임 실패, 비 aws 파티션', async () => {
  const baseEnv = {
    AWS_ACCESS_KEY_ID: SYNTH_AK,
    AWS_SECRET_ACCESS_KEY: SYNTH_SK,
    AWS_REGION: 'ap-northeast-2',
  }

  // 1) 직접 키 성공
  const okRes = await testCredentialConnection(
    'CRED-AWS-01',
    baseEnv,
    {},
    path.join(tmpDir, '.env'),
    async () => ({
      status: 200,
      headers: {},
      body: {
        GetCallerIdentityResponse: {
          GetCallerIdentityResult: {
            Account: '111122223333',
            Arn: 'arn:aws:iam::111122223333:user/aegi-collector',
          },
        },
      },
    }),
  )
  assert.equal(okRes.ok, true)
  assert.ok(okRes.detail.includes('111122223333'))

  // 2) 역할 위임(AssumeRole) 성공
  const seenUrls: string[] = []
  const roleOkRes = await testCredentialConnection(
    'CRED-AWS-01',
    {
      ...baseEnv,
      AWS_ROLE_ARN: 'arn:aws:iam::111122223333:role/aegi-readonly',
      AWS_EXTERNAL_ID: 'example',
    },
    {},
    path.join(tmpDir, '.env'),
    async req => {
      seenUrls.push(req.url)
      if (req.url.includes('Action=AssumeRole')) {
        assert.ok(req.url.includes('ExternalId=example'))
        return {
          status: 200,
          headers: {},
          body: {
            AssumeRoleResponse: {
              AssumeRoleResult: {
                Credentials: {
                  AccessKeyId: 'ASIAIOSFODNN7EXAMPLE',
                  SecretAccessKey: 'temp-secret',
                  SessionToken: 'temp-token',
                  Expiration: '2099-01-01T00:00:00Z',
                },
              },
            },
          },
        }
      }
      return {
        status: 200,
        headers: {},
        body: {
          GetCallerIdentityResponse: {
            GetCallerIdentityResult: {
              Account: '111122223333',
              Arn: 'arn:aws:sts::111122223333:assumed-role/aegi-readonly/aegi-collector',
            },
          },
        },
      }
    },
  )
  assert.equal(roleOkRes.ok, true)
  assert.equal(seenUrls.length, 2)
  assert.ok(roleOkRes.detail.includes('assumed-role/aegi-readonly'))

  // 3) AccessDenied (403)
  const deniedRes = await testCredentialConnection(
    'CRED-AWS-01',
    baseEnv,
    {},
    path.join(tmpDir, '.env'),
    async () => ({
      status: 403,
      headers: {},
      body: { ErrorResponse: { Error: { Code: 'AccessDenied', Message: 'User is not authorized' } } },
    }),
  )
  assert.equal(deniedRes.ok, false)
  assert.ok(deniedRes.detail.includes('User is not authorized'))

  // 4) 위임 실패 (AssumeRole 403)
  const roleFailRes = await testCredentialConnection(
    'CRED-AWS-01',
    {
      ...baseEnv,
      AWS_ROLE_ARN: 'arn:aws:iam::111122223333:role/aegi-readonly',
    },
    {},
    path.join(tmpDir, '.env'),
    async () => ({
      status: 403,
      headers: {},
      body: { ErrorResponse: { Error: { Code: 'AccessDenied', Message: 'Not authorized to perform sts:AssumeRole' } } },
    }),
  )
  assert.equal(roleFailRes.ok, false)
  assert.ok(roleFailRes.detail.includes('AssumeRole'))

  // 5) 비 aws 파티션 (aws-cn)
  const cnRes = await testCredentialConnection(
    'CRED-AWS-01',
    baseEnv,
    {},
    path.join(tmpDir, '.env'),
    async () => ({
      status: 200,
      headers: {},
      body: {
        GetCallerIdentityResponse: {
          GetCallerIdentityResult: {
            Account: '111122223333',
            Arn: 'arn:aws-cn:iam::111122223333:user/aegi-collector',
          },
        },
      },
    }),
  )
  assert.equal(cnRes.ok, false)
  assert.ok(cnRes.detail.includes('aws-cn'))
})

test('collectorStatus: AWS 자격증명과 호출이 상태 화면에 나온다', () => {
  const status = collectorStatus({
    AWS_ACCESS_KEY_ID: SYNTH_AK,
    AWS_SECRET_ACCESS_KEY: SYNTH_SK,
    AWS_ROLE_ARN: 'arn:aws:iam::111122223333:role/aegi-readonly',
    AWS_EXTERNAL_ID: SYNTH_EXT,
  })
  const aws = status.credentials.find(c => c.id === 'CRED-AWS-01')
  assert.ok(aws, 'CRED-AWS-01 이 상태 화면 자격증명 목록에 있어야 한다')
  assert.equal(aws.ready, true)
  assert.ok(aws.calls.length > 0, 'AWS 호출이 상태 화면에 있어야 한다')
  assert.ok(aws.calls.every(c => c.provider === 'aws'))
  assert.equal(JSON.stringify(status).includes(SYNTH_SK), false)
})
