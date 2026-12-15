import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { IM_MODEL_DIR } from '../src/paths.ts'
// @ts-expect-error 엔진 정규화기는 JS(.mjs)라 타입이 없다
import { normalizeProfiles } from '../engine/scripts/collect/profile-binding/runner/normalize.mjs'
// @ts-expect-error 위와 같다
import { parseOptions } from '../engine/scripts/collect/profile-binding/runner/options.mjs'

/** RG-AT-getOrgs 응답(`/v1/orgs`)의 원소는 `{id, type, attributes:{name}, links}` 모양이다. 합성값으로 수집 폴더 하나를 만든다 */
function writeOrgsCollection(root: string, runId: string, orgs: unknown[]): void {
  fs.mkdirSync(path.join(root, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'raw', runId, 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(root, 'runs', `${runId}.json`), JSON.stringify({
    run_id: runId,
    started_at: '2026-12-10T00:00:00Z',
    finished_at: '2026-12-10T00:00:10Z',
    calls: [{ provider: 'atlassian', call_id: 'RG-AT-getOrgs', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(root, 'raw', runId, 'atlassian', 'RG-AT-getOrgs-0001.json'), JSON.stringify({
    provider: 'atlassian',
    call_id: 'RG-AT-getOrgs',
    page: 1,
    method: 'GET',
    endpoint: 'https://api.atlassian.com/admin/v1/orgs',
    request_params: {},
    collected_at: '2026-12-10T00:00:05Z',
    http_status: 200,
    response_sha256: 'x',
    payload_sha256: 'x',
    collector_version: 'test',
    credential_ref: 'CRED-AT-ORG-01',
    sanitization: {},
    operation: { id: 'op:atlassian_admin_organization:getOrgs', path_template: '/v1/orgs', registry_id: 'RG-AT-getOrgs' },
    payload: { data: orgs },
  }))
}

test('Atlassian getOrgs 응답에 조직이 있으면 Org 객체는 이름 속성을 갖고 검증을 통과한다', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-atlassian-org-'))
  try {
    const raw = path.join(tmp, 'collected')
    writeOrgsCollection(raw, 'run-org-1', [
      { id: 'org-synthetic-0001', type: 'orgs', attributes: { name: 'Synthetic Org A' }, links: { self: 'https://example.test/orgs/org-synthetic-0001' } },
    ])
    const options = parseOptions(['--raw', raw, '--run', 'run-org-1', '--out', path.join(tmp, 'out'), '--model', IM_MODEL_DIR])
    const { files, verification } = await normalizeProfiles(options)
    const orgs = files.objects.filter((o: { canonical: { provider: string; object_type: string } }) => o.canonical.provider === 'atlassian' && o.canonical.object_type === 'Org')
    assert.equal(orgs.length, 1)
    assert.equal(orgs[0].canonical.properties.name, 'Synthetic Org A')
    assert.equal(verification.status, 'passed', JSON.stringify(verification.checks.filter((c: { ok: boolean }) => !c.ok)))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
