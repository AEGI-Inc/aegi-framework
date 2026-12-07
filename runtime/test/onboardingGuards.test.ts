import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { guardTenants, oktaTenantMismatch } from '../engine/scripts/collect/tenant'
import type { CollectorConfig, Credentials } from '../engine/scripts/collect/config'
import type { CallDef } from '../engine/scripts/collect/lib/runner'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')

test('oktaTenantMismatch / guardTenants는 config.okta가 없는 최소 설정에서도 예외를 던지지 않는다', () => {
  const minimalConfig = { since: '2026-11-01T00:00:00Z' } as unknown as CollectorConfig
  const creds: Credentials = new Map()
  assert.equal(oktaTenantMismatch(minimalConfig, creds), null)

  const dummyCall: CallDef = {
    id: 'TEST-01',
    provider: 'aws',
    title: 'Dummy call',
    credential: 'CRED-TEST-01',
    unavailable: () => null,
    run: async () => {},
  }
  const guarded = guardTenants([dummyCall], minimalConfig, creds)
  assert.equal(guarded.length, 1)
  assert.equal(guarded[0].unavailable(), null)
})

test('check-public-safety.mjs는 .gitignore된 ir2/out2 산출물을 스캔에서 제외한다', () => {
  const out2Dir = path.join(REPO_ROOT, 'framework', 'schema', 'im-model', 'extraction', 'ir2', 'out2')
  const probeDir = path.join(out2Dir, '_safety_test_tmp')
  const probeFile = path.join(probeDir, 'instance.jsonl')
  const out2Existed = fs.existsSync(out2Dir)

  fs.mkdirSync(probeDir, { recursive: true })
  try {
    // 테스트 파일 자체는 안전성 규칙에 걸리지 않도록 런타임에 예시 메일 문자열을 조합한다.
    const syntheticEmail = ['example.user', 'gmail.com'].join('@')
    fs.writeFileSync(probeFile, JSON.stringify({ example: syntheticEmail }) + '\n', 'utf8')

    const res = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'check-public-safety.mjs')],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    )
    const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
    assert.doesNotMatch(
      combined,
      /framework\/schema\/im-model\/extraction\/ir2\/out2\/_safety_test_tmp\/instance\.jsonl/,
    )
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true })
    if (!out2Existed && fs.existsSync(out2Dir) && fs.readdirSync(out2Dir).length === 0) {
      fs.rmdirSync(out2Dir)
    }
  }
})

test('SaasConnect.tsx 화면에 노출되는 모든 env 키가 runtime/.env.example에 정의되어 있다', () => {
  const saasConnect = fs.readFileSync(
    path.join(REPO_ROOT, 'runtime', 'dashboard', 'src', 'credentials', 'SaasConnect.tsx'),
    'utf8',
  )
  const envExample = fs.readFileSync(path.join(REPO_ROOT, 'runtime', '.env.example'), 'utf8')
  const uiKeys = [...new Set([...saasConnect.matchAll(/env:\s*'([A-Z0-9_]+)'/g)].map(m => m[1]))]
  const exampleKeys = new Set([...envExample.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map(m => m[1]))
  const missing = uiKeys.filter(k => !exampleKeys.has(k))
  assert.deepEqual(missing, [], `.env.example 누락 키: ${missing.join(', ')}`)
})
