import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { atomicUpdateEnvFile, parseEnvFile } from '../engine/scripts/collect/config'
import { normalizeOktaOrgUrl } from '../engine/scripts/collect/lib/auth'
import { collectorConfig } from '../src/collectorConfig'
import { PROVIDERS_WITH_LOGO, SUPPORTED_PROVIDERS } from '../dashboard/src/findings/providers'
import { PROVIDERS as ASSISTANT_PROVIDERS } from '../dashboard/src/assistant/plan'

test('parseEnvFile과 atomicUpdateEnvFile은 Windows UTF-8 BOM이 붙은 첫 줄 키를 누락하거나 중복하지 않는다', () => {
  const bomText = '\uFEFFOKTA_ORG_URL=https://example.okta.com\r\nSLACK_TEAM_ID=T12345\r\n'
  const parsed = parseEnvFile(bomText)
  assert.equal(parsed.OKTA_ORG_URL, 'https://example.okta.com')
  assert.equal(parsed.SLACK_TEAM_ID, 'T12345')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-bom-'))
  const file = path.join(dir, '.env')
  try {
    fs.writeFileSync(file, bomText, 'utf8')
    atomicUpdateEnvFile(file, { OKTA_ORG_URL: 'https://updated.okta.com' })
    const after = fs.readFileSync(file, 'utf8')
    assert.equal(after.startsWith('\uFEFF'), false, '저장 후 UTF-8 BOM이 남지 않아야 한다')
    const matches = after.match(/^OKTA_ORG_URL=/gm) ?? []
    assert.equal(matches.length, 1, '첫 줄 키가 중복 생성되면 안 된다')
    assert.equal(parseEnvFile(after).OKTA_ORG_URL, 'https://updated.okta.com')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeOktaOrgUrl은 앞뒤 공백과 여러 개의 끝 슬래시를 정리하고 -admin 호스트를 정규화한다', () => {
  assert.equal(normalizeOktaOrgUrl('  https://acme-admin.okta.com///  '), 'https://acme.okta.com')
  assert.equal(normalizeOktaOrgUrl('https://acme.okta.com//'), 'https://acme.okta.com')
})

test('collectorConfig는 잘못된 AEGI_COLLECT_SINCE나 느슨한 입력(숫자·연도·영문 날짜)을 안전한 기본 ISO 시각으로 폴백한다', () => {
  const now = new Date('2026-12-07T00:00:00Z')
  for (const bad of ['not-a-date', '   ', '1', '2026', 'Dec 1']) {
    const cfg = collectorConfig({ AEGI_COLLECT_SINCE: bad }, now)
    assert.equal(cfg.since, '2026-11-07T00:00:00Z', `잘못된 값(${bad})은 기본 30일 전으로 폴백해야 한다`)
  }

  const cfgDateOnly = collectorConfig({ AEGI_COLLECT_SINCE: ' 2026-11-01 ' }, now)
  assert.equal(cfgDateOnly.since, '2026-11-01T00:00:00Z')

  const cfgIso = collectorConfig({ AEGI_COLLECT_SINCE: '2026-11-01T09:30:00Z' }, now)
  assert.equal(cfgIso.since, '2026-11-01T09:30:00Z')
})

test('AWS가 대시보드 SUPPORTED_PROVIDERS, PROVIDERS_WITH_LOGO, AI Assistant PROVIDERS에 모두 등록되어 있다', () => {
  assert.equal(SUPPORTED_PROVIDERS.includes('aws'), true, 'SUPPORTED_PROVIDERS에 aws 누락')
  assert.equal(PROVIDERS_WITH_LOGO.has('aws'), true, 'PROVIDERS_WITH_LOGO에 aws 누락')
  assert.equal((ASSISTANT_PROVIDERS as readonly string[]).includes('aws'), true, 'assistant/plan PROVIDERS에 aws 누락')
})
