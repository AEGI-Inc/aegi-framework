import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
// @ts-expect-error untyped .mjs module
import { verifyDataset } from './verify-output.mjs'

// 00 으로 시작하는 43자 합성 base64url (16진수가 아닌 글자 G 포함) — WebAuthn credentialId, x5t#S256, kid 등
const COORD = '00' + 'G'.repeat(41)
// 00 으로 시작하는 42자 합성 Okta API 토큰 모양 (00 + 40자, 16진수 아님)
const OKTA_TOKEN_FAKE = '00' + 'G'.repeat(40)

function runVerify(objects: unknown[]) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-verify-'))
  try {
    fs.writeFileSync(path.join(tmpDir, 'FREEZE.json'), JSON.stringify({ version: '3.2' }))
    const res = verifyDataset({
      objects,
      relations: [],
      report: {
        counts: { rejected_identity: 0 },
        relation_rules: { unsupported: [] },
        per_profile: [],
      },
      links: [],
      observations: [],
      evidence_links: [],
      manifest: {
        source_runs: ['test-run'],
        object_model: { version: '3.2', input: tmpDir },
      },
      modelDir: tmpDir,
      declarations: new Map(),
    })
    return res.checks.find((c: { name: string }) => c.name === 'no_secret_values')!
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function makeObj(fixtureKey: string, objectType: string, properties: Record<string, unknown>) {
  return {
    fixture_key: fixtureKey,
    canonical: {
      provider: 'okta',
      object_type: objectType,
      interfaces: ['Credential'],
      identifiers: { primary: ['id'], id: { value: fixtureKey } },
      source: { observations: ['obs-1'] },
      properties,
    },
  }
}

test('UserFactor EC public key coordinates (x, y) starting with 00 pass no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ kty: 'EC', crv: 'P-256', x: COORD, y: COORD }],
      },
    }),
  ])
  assert.equal(chk.ok, true)
})

test('JWK object with secret component d fails no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ kty: 'EC', crv: 'P-256', x: COORD, y: COORD, d: COORD }],
      },
    }),
  ])
  assert.equal(chk.ok, false)
  assert.ok(chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].d'))
})

test('JWK object with non-00 private key component d still fails no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ kty: 'EC', crv: 'P-256', x: COORD, y: COORD, d: 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg' }],
      },
    }),
  ])
  assert.equal(chk.ok, false)
  assert.ok(chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].d'))
})

test('Object without kty having x with 42-char Okta token shape fails no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ crv: 'P-256', x: OKTA_TOKEN_FAKE }],
      },
    }),
  ])
  assert.equal(chk.ok, false)
  assert.ok(chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].x'))
})

test('Existing jwks.keys and WebKey public key cases continue to pass', () => {
  const chk = runVerify([
    makeObj('okta:Application:app1', 'Application', {
      jwks: { keys: [{ kty: 'RSA', n: COORD, e: 'AQAB' }] },
    }),
    makeObj('okta:WebKey:wk1', 'WebKey', {
      kty: 'EC',
      x: COORD,
      y: COORD,
    }),
  ])
  assert.equal(chk.ok, true)
})

test('JWK public fields still reject non-Okta token patterns like Slack or GitHub tokens', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ kty: 'EC', crv: 'P-256', x: 'xoxb-1234567890-fake-token', y: 'ghp_1234567890abcdefghij12345' }],
      },
    }),
  ])
  assert.equal(chk.ok, false)
  assert.ok(chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].x'))
  assert.ok(chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].y'))
})

test('43-char base64url values starting with 00 in credentialId, x5t#S256, kid pass no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      credentialId: COORD,
      x5t_S256: COORD,
      'x5t#S256': COORD,
      kid: COORD,
    }),
  ])
  assert.equal(chk.ok, true)
})

test('42-char synthetic Okta token shape fails no_secret_values anywhere', () => {
  const chk = runVerify([
    makeObj('okta:User:u1', 'User', {
      note: OKTA_TOKEN_FAKE,
    }),
  ])
  assert.equal(chk.ok, false)
  assert.ok(chk.detail.includes('okta:User:u1.note'))
})

test('Existing hex git SHA and digest exceptions still pass, and private key fails', () => {
  const hex42 = '00' + 'a1b2c3d4e5'.repeat(4) // 42자 16진수
  const sha256Hex = 'a'.repeat(64)
  const passChk = runVerify([
    makeObj('github:Repo:r1', 'Repo', {
      commit: hex42,
      sha256: sha256Hex,
    }),
  ])
  assert.equal(passChk.ok, true)

  const failChk = runVerify([
    makeObj('okta:Application:app1', 'Application', {
      cert: '-----BEGIN RSA PRIVATE KEY-----',
    }),
  ])
  assert.equal(failChk.ok, false)
})

test('no_secret_values summarizes 25 same-shape + 3 other-shape leaks as total 28, 4 shapes, 1 example each', () => {
  const objs = []
  for (let i = 0; i < 25; i++) {
    objs.push(
      makeObj(`okta:UserFactor:uf${i}`, 'UserFactor', {
        profile: { keys: [{ crv: 'P-256', d: OKTA_TOKEN_FAKE }] },
      })
    )
  }
  objs.push(makeObj('okta:User:u1', 'User', { tokenA: OKTA_TOKEN_FAKE }))
  objs.push(makeObj('okta:Application:app1', 'Application', { tokenB: 'xoxb-1234567890-fake-token' }))
  objs.push(makeObj('okta:Group:g1', 'Group', { tokenC: 'ghp_1234567890abcdefghij12345' }))

  const chk = runVerify(objs)
  assert.equal(chk.ok, false)
  assert.equal(typeof chk.detail, 'string')
  assert.ok(chk.detail.includes('28건'))
  assert.ok(chk.detail.includes('모양 4개'))
  assert.ok(chk.detail.includes('okta:UserFactor:<id>.profile.keys[n].d (25건, 예: okta:UserFactor:uf0.profile.keys[0].d)'))
  assert.ok(chk.detail.includes('okta:User:<id>.tokenA (1건, 예: okta:User:u1.tokenA)'))
  assert.ok(chk.detail.includes('okta:Application:<id>.tokenB (1건, 예: okta:Application:app1.tokenB)'))
  assert.ok(chk.detail.includes('okta:Group:<id>.tokenC (1건, 예: okta:Group:g1.tokenC)'))
  // 25개 중 나머지 24개 예시는 중복 출력하지 않는다
  assert.ok(!chk.detail.includes('okta:UserFactor:uf1.profile.keys[0].d'))
})
