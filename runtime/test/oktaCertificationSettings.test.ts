import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
// @ts-expect-error untyped verifier module
import { verifyDataset } from '../engine/scripts/collect/profile-binding/runner/verify-output.mjs'

function verifyEmptyType(type: string, quarantinedFields: string[] = []) {
  return verifyDataset({
    objects: [{
      fixture_key: `im:okta:${type}:example`,
      canonical: {
        provider: 'okta', object_type: type, interfaces: ['Policy'],
        identifiers: { primary: ['id'], id: { value: 'example' } },
        source: { observations: [{ record: 'measured' }] },
        properties: {},
      },
      fixture_meta: { im_profile: { quarantined_fields: quarantinedFields } },
    }],
    relations: [],
    links: [],
    observations: [],
    evidence_links: [],
    report: { counts: { rejected_identity: 0 }, relation_rules: { unsupported: [] }, per_profile: [] },
    manifest: { source_runs: ['test'], object_model: { version: 'V3.2' } },
    modelDir: fileURLToPath(new URL('../../framework/schema/im-model/model/v3.2/', import.meta.url)),
    declarations: new Map(),
  })
}

test('empty Okta certification settings produce a warning and keep the dataset publishable', () => {
  const result = verifyEmptyType('org-certification-settings')
  assert.equal(result.status, 'passed', JSON.stringify(result.checks.filter((check: { ok: boolean }) => !check.ok)))
  assert.deepEqual(result.warnings.find((warning: { name: string }) => warning.name === 'empty_okta_certification_settings')?.detail,
    ['okta:org-certification-settings (1)'])
})

test('a property-less type or quarantined Okta settings still fail validation', () => {
  for (const result of [verifyEmptyType('User'), verifyEmptyType('org-certification-settings', ['unexpected'])]) {
    assert.equal(result.status, 'failed')
    assert.equal(result.checks.find((check: { name: string }) => check.name === 'no_property_less_types')?.ok, false)
  }
})
