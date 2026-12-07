import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
// @ts-expect-error untyped .mjs module
import { verifyDataset } from './verify-output.mjs'

// 00 으로 시작하는 43자 합성 base64url (16진수가 아닌 글자 G 포함)
const COORD = '00' + 'G'.repeat(41)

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

test('Object without kty having x starting with 00 fails no_secret_values', () => {
  const chk = runVerify([
    makeObj('okta:UserFactor:uf1', 'UserFactor', {
      profile: {
        keys: [{ crv: 'P-256', x: COORD }],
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
