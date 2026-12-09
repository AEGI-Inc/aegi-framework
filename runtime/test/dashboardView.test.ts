/**
 * 대시보드 뼈대 로딩·상세 조회·수집 사유 분류 시험.
 * 실패하는 시험을 먼저 만들고 구현으로 통과시킨다.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { fakeD1, loadSnapshot, SNAPSHOT_ID, type Dataset } from '../dashboard/server/testSnapshot.ts'
import { AUTH_KEY, handleMeasured, issueSession, SESSION_COOKIE, type MeasuredEnv } from '../dashboard/server/measured.ts'
import { createDatasetSession } from '../dashboard/src/data/datasetSession.ts'
import { clearDetailCache, fetchObjectDetail, isSummaryBlast } from '../dashboard/src/data/detail.ts'
import { PART_SPEC } from '../dashboard/server/snapshotView.ts'
import { bundleFromD1Snapshot, clearSnapshotBundleCache } from '../dashboard/server/snapshotBundle.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { accessTableRows, snapshotRows } from '../engine/scripts/loader/snapshot.ts'
import { insertStatements } from '../engine/scripts/loader/sql.ts'
import { buildEvidenceStore, buildGraphStoreV2 } from '../dashboard/src/data/datasetStore.ts'
import { withoutUnusedPlatformDefaults } from '../dashboard/src/model/platformDefaults.ts'
import { blastRadii, seedBlastRadii } from '../dashboard/src/blast-radius/useBlastRadii.ts'
import { listCredentials } from '../dashboard/src/detection/v2/blastRadius.ts'
import { pickFindings } from '../dashboard/src/findings/threatV2.ts'
import { collectionState, summarizePartialCalls } from '../dashboard/src/model/collectionFreshness.ts'
import { projectSemanticGraph } from '../dashboard/src/semantic-graph/projectGraph.ts'
import { groupEvidence } from '../dashboard/src/findings/evidenceGroups.ts'
import { EvidenceBuilder } from '../dashboard/src/assistant/extendedQuery.ts'
import { executeKgTool } from '../dashboard/src/assistant/kgTools.ts'
import { runAssistantQuery } from '../dashboard/src/assistant/query.ts'
import type { FixtureObject } from '../dashboard/src/model/object.ts'
import type { FixtureRelation } from '../dashboard/src/model/relation.ts'
import type { EvidenceObservation } from '../dashboard/src/model/evidence.ts'

const NOW = Date.parse('2026-12-07T00:00:00Z')
const SECRET = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
const AUTH_RECORD = JSON.stringify({
  password: { alg: 'PBKDF2-SHA256', iterations: 100000, salt: Buffer.from('saltsaltsaltsalt').toString('base64'), hash: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
  session_secret: SECRET,
})

function makeEnv(d1: ReturnType<typeof fakeD1>['d1']): MeasuredEnv {
  return {
    MEASURED_KV: { get: async key => (key === AUTH_KEY ? AUTH_RECORD : null) },
    EXCEPTIONS_DB: d1,
  }
}

async function authedReq(path: string): Promise<Request> {
  const cookie = await issueSession(SECRET, NOW)
  return new Request(`https://aegi.example.test${path}`, {
    headers: { Cookie: `${SESSION_COOKIE}=${cookie}` },
  })
}

function makeLargeSyntheticDataset(objCount: number, relCount: number): Dataset {
  const objects: FixtureObject[] = []
  const relations: FixtureRelation[] = []
  objects.push({
    fixture_key: 'im:okta:OrgSetting:org-1',
    catalog_ref: { id: 'okta.org', provider_term: 'Org', interface: 'Tenant' },
    canonical: {
      provider: 'okta',
      object_type: 'OrgSetting',
      interfaces: ['Tenant'],
      identifiers: { primary: ['id'], id: { value: 'org-1', stability: 'catalog_reviewed' } },
      properties: { name: 'Example Org' },
      source: { schema_version: 1, api: '/api/v1/org', record: 'measured', collected_at: '2026-12-06T10:00:00Z' },
    },
    fixture_meta: { display_name: 'Example Org', im_profile: 'okta/org_setting@v1', normal: true },
  })
  objects.push({
    fixture_key: 'im:okta:ApiToken:tok-1',
    catalog_ref: { id: 'okta.token', provider_term: 'ApiToken', interface: 'Credential' },
    canonical: {
      provider: 'okta',
      object_type: 'ApiToken',
      interfaces: ['Credential'],
      identifiers: { primary: ['id'], id: { value: 'tok-1', stability: 'catalog_reviewed' } },
      properties: { name: 'Admin Token', expires_at: '2026-12-31T00:00:00Z' },
      judged: { credential_kind: 'api_token', operational_state: 'active' },
      references: {
        tenant: { kind: 'tenant', targets: [{ provider: 'okta', object_type: 'OrgSetting', identifier_type: 'primary', value: 'im:okta:OrgSetting:org-1' }] },
        user: { kind: 'direct_id', targets: [{ provider: 'okta', object_type: 'User', identifier_type: 'primary', value: 'im:okta:User:u-0' }] },
      },
      source: { schema_version: 1, api: '/api/v1/tokens', record: 'measured', collected_at: '2026-12-06T10:00:00Z' },
    },
    fixture_meta: { display_name: 'Admin Token', im_profile: 'okta/api_token@v1' },
  })
  for (let i = 0; i < objCount - 2; i++) {
    const isUnusedDefault = i === objCount - 3
    objects.push({
      fixture_key: `im:okta:User:u-${i}`,
      catalog_ref: { id: 'okta.user', provider_term: 'User', interface: 'Principal' },
      canonical: {
        provider: 'okta',
        object_type: 'User',
        interfaces: ['Principal'],
        identifiers: { primary: ['id'], id: { value: `u-${i}`, stability: 'catalog_reviewed' }, email: { value: `u${i}@example.test` } },
        properties: { name: `User ${i}`, email: `u${i}@example.test` },
        judged: isUnusedDefault ? { origin: 'platform_default', assignment_count: 0, principal_kind: 'human' } : { principal_kind: 'human' },
        references: {
          tenant: { kind: 'tenant', targets: [{ provider: 'okta', object_type: 'OrgSetting', identifier_type: 'primary', value: 'im:okta:OrgSetting:org-1' }] },
        },
        source: {
          schema_version: 1, collected_at: '2026-12-06T09:00:00Z',
          observations: [
            { api: '/api/v1/users', record: 'measured', collected_at: '2026-12-06T10:00:00Z' },
            { api: '/api/v1/users', record: 'measured', collected_at: '2026-12-06T11:00:00Z' },
          ],
        },
      },
      fixture_meta: { display_name: `User ${i}`, im_profile: 'okta/user@v1', stub: false },
    })
  }
  relations.push({
    fixture_key: 'rel:okta:auth:tok-1>u-0',
    canonical: {
      provider: 'okta',
      relation_type: 'authenticates_with',
      template: 'credential_user',
      references: {
        source: { provider: 'okta', object_type: 'ApiToken', identifier_type: 'primary', value: 'im:okta:ApiToken:tok-1', kind: 'direct_id' },
        target: { provider: 'okta', object_type: 'User', identifier_type: 'primary', value: 'im:okta:User:u-0', kind: 'direct_id' },
      },
      properties: { basis: 'stated' },
      source: { api: '/api/v1/tokens', params: { call_id: 'OK-04' }, record: 'measured', schema_version: 1, collected_at: '2026-12-06T10:30:00Z' },
    },
  })
  relations.push({
    fixture_key: 'rel:okta:role:u-0>org-1',
    canonical: {
      provider: 'okta',
      relation_type: 'has_role_on',
      template: 'user_org_role',
      references: {
        source: { provider: 'okta', object_type: 'User', identifier_type: 'primary', value: 'im:okta:User:u-0', kind: 'direct_id' },
        role: { provider: 'okta', object_type: null, kind: 'name_key', value: 'SUPER_ADMIN' },
        target: { provider: 'okta', object_type: 'OrgSetting', identifier_type: 'primary', value: 'im:okta:OrgSetting:org-1', kind: 'direct_id' },
      },
      properties: { basis: 'stated' },
      source: { api: '/api/v1/roles', params: { call_id: 'OK-05' }, record: 'measured', schema_version: 1, collected_at: '2026-12-06T10:30:00Z' },
    },
  })
  for (let i = 0; i < relCount - 2; i++) {
    const srcIdx = i % (objCount - 3)
    const tgtIdx = (i + 1) % (objCount - 3)
    relations.push({
      fixture_key: `rel:okta:member:${i}`,
      canonical: {
        provider: 'okta',
        relation_type: 'member_of',
        template: 'user_group',
        references: {
          source: { provider: 'okta', object_type: 'User', identifier_type: 'primary', value: `im:okta:User:u-${srcIdx}`, kind: 'direct_id' },
          target: { provider: 'okta', object_type: 'User', identifier_type: 'primary', value: `im:okta:User:u-${tgtIdx}`, kind: 'direct_id' },
        },
        properties: { basis: 'stated' },
        source: { api: '/api/v1/groups', params: { call_id: 'OK-03' }, record: 'measured', schema_version: 1, collected_at: '2026-12-06T10:00:00Z' },
      },
    })
  }
  return {
    manifest: { created_at: '2026-12-06T12:00:00Z', providers: ['okta'], name: 'Synthetic Scale Test' },
    objects,
    relations,
    links: [],
    observations: [
      { id: 'obs-1', kind: 'api_snapshot', title: 'Token snapshot', occurredAt: '2026-12-06T10:00:00Z', objectKeys: ['im:okta:ApiToken:tok-1'], provenance: { record: 'measured', sourceRef: 'OK-04' }, attributes: { raw_size: 42 } },
    ],
    evidenceLinks: [
      { id: 'evl-1', from: 'obs-1', to: 'im:okta:ApiToken:tok-1', evidenceType: 'observed_in', attributes: { note: 'detail-only' } },
    ],
  }
}

test('1. view/manifest·part: 쪽 경계를 넘는 합성 스냅샷을 끝까지 받으면 행 수와 키 순서가 같고 limit 상한이 적용된다', async () => {
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(5500, 7000)
  loadSnapshot(db, ds)
  const env = makeEnv(d1)

  const mRes = await handleMeasured(await authedReq('/api/measured/view/manifest'), env, { now: NOW })
  assert.equal(mRes.status, 200)
  const manifest = await mRes.json() as {
    format: string
    snapshot_id: string
    parts: Record<string, { count: number; page_size: number; max_limit: number }>
    small: Record<string, unknown>
  }
  assert.equal(manifest.format, 'aegi-view/v1')
  assert.equal(manifest.snapshot_id, SNAPSHOT_ID)
  assert.equal(manifest.parts.objects.count, 5500)
  assert.equal(manifest.parts.relations.count, 7000)

  // limit 상한 자르기 확인
  const overRes = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=objects&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=999999`),
    env,
    { now: NOW },
  )
  assert.equal(overRes.status, 200)
  const overBody = await overRes.json() as { items: FixtureObject[] }
  assert.equal(overBody.items.length, manifest.parts.objects.max_limit)
  assert.ok(overBody.items.length < 5500)

  // 모든 쪽 이어 받기 (page_size=1000 으로 쪽 경계 강제)
  const collectedObjects: FixtureObject[] = []
  for (let offset = 0; offset < manifest.parts.objects.count; offset += 1000) {
    const r = await handleMeasured(
      await authedReq(`/api/measured/view/part?name=objects&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=${offset}&limit=1000`),
      env,
      { now: NOW },
    )
    assert.equal(r.status, 200)
    const body = await r.json() as { items: FixtureObject[] }
    collectedObjects.push(...body.items)
  }
  assert.equal(collectedObjects.length, ds.objects.length)
  assert.deepEqual(collectedObjects.map(o => o.fixture_key), ds.objects.map(o => o.fixture_key))

  const collectedRelations: FixtureRelation[] = []
  for (let offset = 0; offset < manifest.parts.relations.count; offset += 2500) {
    const r = await handleMeasured(
      await authedReq(`/api/measured/view/part?name=relations&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=${offset}&limit=2500`),
      env,
      { now: NOW },
    )
    assert.equal(r.status, 200)
    const body = await r.json() as { items: FixtureRelation[] }
    collectedRelations.push(...body.items)
  }
  assert.equal(collectedRelations.length, ds.relations.length)
  assert.deepEqual(collectedRelations.map(r => r.fixture_key), ds.relations.map(r => r.fixture_key))
})

test('2. 뼈대: 받은 객체와 관계에 뺀 필드가 없고, 뼈대 필드는 원본과 같다', async () => {
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(20, 10)
  loadSnapshot(db, ds)
  const env = makeEnv(d1)

  const objRes = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=objects&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=50`),
    env,
    { now: NOW },
  )
  assert.equal(objRes.status, 200)
  const { items: skObjs } = await objRes.json() as { items: FixtureObject[] }
  assert.equal(skObjs.length, ds.objects.length)
  const firstPage = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=objects&snapshot=${SNAPSHOT_ID}&after=-1&limit=1`), env, { now: NOW },
  )
  const first = await firstPage.json() as { items: FixtureObject[]; next_after: number }
  const secondPage = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=objects&snapshot=${SNAPSHOT_ID}&after=${first.next_after}&limit=1`), env, { now: NOW },
  )
  const second = await secondPage.json() as { items: FixtureObject[] }
  assert.deepEqual([...first.items, ...second.items], skObjs.slice(0, 2))

  for (let i = 0; i < ds.objects.length; i++) {
    const orig = ds.objects[i]
    const sk = skObjs[i]
    assert.equal('source' in sk.canonical, false)
    assert.deepEqual(sk.catalog_ref, orig.catalog_ref)
    assert.equal(sk.fixture_meta?.im_profile, undefined)
    assert.equal(sk.fixture_key, orig.fixture_key)
    assert.equal(sk.canonical.provider, orig.canonical.provider)
    assert.equal(sk.canonical.object_type, orig.canonical.object_type)
    assert.deepEqual(sk.canonical.interfaces, orig.canonical.interfaces)
    assert.deepEqual(sk.canonical.properties, orig.canonical.properties)
    assert.deepEqual(sk.canonical.judged, orig.canonical.judged)
    assert.equal(sk.fixture_meta?.display_name, orig.fixture_meta?.display_name)
  }

  const relRes = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=relations&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=50`),
    env,
    { now: NOW },
  )
  assert.equal(relRes.status, 200)
  const { items: skRels } = await relRes.json() as { items: FixtureRelation[] }
  for (let i = 0; i < ds.relations.length; i++) {
    const orig = ds.relations[i]
    const sk = skRels[i]
    assert.equal('source' in sk.canonical, false)
    assert.equal('fixture_meta' in sk, false)
    assert.equal(sk.fixture_key, orig.fixture_key)
    assert.equal(sk.canonical.relation_type, orig.canonical.relation_type)
    assert.equal(sk.canonical.references.source.value, orig.canonical.references.source.value)
    assert.equal(sk.canonical.references.target.value, orig.canonical.references.target.value)
  }
})

test('3. snapshot_changed: 받는 중 current 가 바뀌면 409 를 내고, 브라우저 로더는 처음부터 다시 받아 새 스냅샷으로 끝난다', async () => {
  const { d1, db } = fakeD1()
  const ds1 = makeLargeSyntheticDataset(10, 5)
  loadSnapshot(db, ds1, 'snap-v1')
  const env = makeEnv(d1)

  // 직접 API 409 확인
  db.prepare("UPDATE graph_head SET snapshot_id = 'snap-v2' WHERE name = 'current'").run()
  const res409 = await handleMeasured(
    await authedReq('/api/measured/view/part?name=objects&snapshot=snap-v1&offset=0&limit=10'),
    env,
    { now: NOW },
  )
  assert.equal(res409.status, 409)
  const errBody = await res409.json() as { error: string; snapshot_id: string }
  assert.equal(errBody.error, 'snapshot_changed')
  assert.equal(errBody.snapshot_id, 'snap-v2')

  // 브라우저 로더(createDatasetSession) 재시도 확인 (가짜 fetch)
  let attempt = 0
  let registered: unknown = null
  const progressEvents: string[] = []
  const fakeFetch: typeof fetch = async input => {
    const url = String(input)
    if (url === '/api/measured/dataset-v2') return new Response(null, { status: 413 })
    if (url === '/api/measured/view/manifest') {
      attempt++
      const snap = attempt === 1 ? 'snap-v1' : 'snap-v2'
      return new Response(JSON.stringify({
        format: 'aegi-view/v1',
        snapshot_id: snap,
        parts: {
          objects: { count: 1, page_size: 10, max_limit: 10 },
          relations: { count: 0, page_size: 10, max_limit: 10 },
          links: { count: 0, page_size: 10, max_limit: 10 },
          observations: { count: 0, page_size: 10, max_limit: 10 },
          evidence_links: { count: 0, page_size: 10, max_limit: 10 },
          findings: { count: 0, page_size: 10, max_limit: 10 },
          blast_summary: { count: 0, page_size: 10, max_limit: 10 },
        },
        small: {
          manifest: { created_at: '2026-12-06T12:00:00Z', providers: ['okta'], name: snap },
          aggregates: {},
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/api/measured/view/part?') && url.includes('snapshot=snap-v1')) {
      return new Response(JSON.stringify({ error: 'snapshot_changed', snapshot_id: 'snap-v2' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({
      snapshot_id: 'snap-v2',
      name: 'objects',
      offset: 0,
      items: [ds1.objects[0]],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  const session = createDatasetSession(null, data => { registered = data }, fakeFetch, msg => progressEvents.push(msg))
  const outcome = await session.bootstrap()
  assert.equal(outcome, 'ready')
  assert.equal(attempt, 2)
  assert.ok(registered !== null)
  assert.equal((registered as { manifest: { name: string } }).manifest.name, 'snap-v2')
  assert.ok(progressEvents.length > 0)
})

test('4. 같은 결과: 전체 데이터와 뼈대 데이터로 만든 GraphStoreV2 의 집계 함수 5개 이상과 derived 요약이 같다', async () => {
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(30, 20)
  const { blast: fullBlast } = loadSnapshot(db, ds)
  const env = makeEnv(d1)

  const mRes = await handleMeasured(await authedReq('/api/measured/view/manifest'), env, { now: NOW })
  const manifest = await mRes.json() as { snapshot_id: string; small: { latest_collected_by_provider?: Record<string, string> } }

  const fetchAll = async <T>(part: string): Promise<T[]> => {
    const r = await handleMeasured(
      await authedReq(`/api/measured/view/part?name=${part}&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=100`),
      env,
      { now: NOW },
    )
    const body = await r.json() as { items: T[] }
    return body.items
  }

  const [skObjs, skRels, skLinks, skObs, skEvLinks, skBlast] = await Promise.all([
    fetchAll<FixtureObject>('objects'),
    fetchAll<FixtureRelation>('relations'),
    fetchAll<Dataset['links'][number]>('links'),
    fetchAll<Dataset['observations'][number]>('observations'),
    fetchAll<Dataset['evidenceLinks'][number]>('evidence_links'),
    fetchAll<typeof fullBlast[number]>('blast_summary'),
  ])

  // (가) 전체 데이터 그래프
  const shownFull = withoutUnusedPlatformDefaults(ds.objects, ds.relations, ds.links)
  const graphFull = buildGraphStoreV2(shownFull.objects, shownFull.relations, shownFull.links)
  const evFull = buildEvidenceStore(ds.observations, ds.evidenceLinks)
  seedBlastRadii(graphFull, fullBlast)

  // (나) 뼈대 데이터 그래프
  const shownSk = withoutUnusedPlatformDefaults(skObjs, skRels, skLinks)
  const graphSk = buildGraphStoreV2(shownSk.objects, shownSk.relations, shownSk.links)
  const evSk = buildEvidenceStore(skObs, skEvLinks)
  seedBlastRadii(graphSk, skBlast)

  // 1) 기본 객체 제외 수
  assert.equal(shownSk.hidden, shownFull.hidden)
  // 2) SaaS별 객체·관계 수
  assert.equal(graphSk.objectsByKey.size, graphFull.objectsByKey.size)
  assert.equal(graphSk.relationsByKey.size, graphFull.relationsByKey.size)
  assert.equal(graphSk.objectsByProvider.get('okta')?.length, graphFull.objectsByProvider.get('okta')?.length)
  assert.equal(graphSk.relationsByType.get('member_of')?.length, graphFull.relationsByType.get('member_of')?.length)
  // 3) 자격증명 목록 및 blastRadii 요약
  assert.equal(listCredentials(graphSk).length, listCredentials(graphFull).length)
  const brFull = blastRadii(graphFull)
  const brSk = blastRadii(graphSk)
  assert.equal(brSk.length, brFull.length)
  assert.deepEqual(brSk[0].token.highest, brFull[0].token.highest)
  assert.deepEqual(brSk[0].account.providers, brFull[0].account.providers)
  const riskPlan = { intent: 'credential_risk' } as const
  const fullRisk = runAssistantQuery(graphFull, evFull, [], riskPlan)
  const summaryRisk = runAssistantQuery(graphSk, evSk, [], riskPlan)
  assert.deepEqual(summaryRisk.credentials, fullRisk.credentials)
  // 4) 위협 pickFindings
  assert.deepEqual(pickFindings([], graphSk, evSk), pickFindings([], graphFull, evFull))
  // 5) 홈 Cross-SaaS 생태계 투영(projectSemanticGraph) — rawObject 를 뺀 노드·선·계층 구조가 같다
  const pgSk = projectSemanticGraph(graphSk, [])
  const pgFull = projectSemanticGraph(graphFull, [])
  assert.deepEqual(
    pgSk.nodes.map(n => ({ ...n, rawObject: undefined })),
    pgFull.nodes.map(n => ({ ...n, rawObject: undefined })),
  )
  assert.equal(pgSk.edges.length, pgFull.edges.length)
  assert.deepEqual([...pgSk.hierarchyByObject.entries()], [...pgFull.hierarchyByObject.entries()])
  // 6) 수집 최신 시각(latest_collected_by_provider)
  assert.equal(manifest.small.latest_collected_by_provider?.okta, '2026-12-06T11:00:00Z')
})

test('5. object/blast 상세: 키로 받은 객체가 원본과 같고, 50개 상한·없는 키 빈 결과를 지킨다', async () => {
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(60, 10)
  const { blast } = loadSnapshot(db, ds)
  const env = makeEnv(d1)

  const res1 = await handleMeasured(
    await authedReq('/api/measured/view/object?key=im:okta:ApiToken:tok-1&key=missing-key'),
    env,
    { now: NOW },
  )
  assert.equal(res1.status, 200)
  const body1 = await res1.json() as { objects: FixtureObject[]; observations: unknown[]; evidence_links: unknown[] }
  assert.equal(body1.objects.length, 1)
  assert.deepEqual(body1.objects[0], ds.objects[1])
  assert.equal(body1.observations.length, 1)
  assert.equal(body1.evidence_links.length, 1)

  // 50개 상한 확인 (55개 요청 → 최대 50개만 반환)
  const keys55 = ds.objects.slice(0, 55).map(o => `key=${encodeURIComponent(o.fixture_key)}`).join('&')
  const res55 = await handleMeasured(await authedReq(`/api/measured/view/object?${keys55}`), env, { now: NOW })
  assert.equal(res55.status, 200)
  const body55 = await res55.json() as { objects: FixtureObject[] }
  assert.equal(body55.objects.length, 50)

  // 없는 키만 요청 → 빈 결과
  const resEmpty = await handleMeasured(await authedReq('/api/measured/view/object?key=nonexistent'), env, { now: NOW })
  assert.equal(resEmpty.status, 200)
  const bodyEmpty = await resEmpty.json() as { objects: FixtureObject[]; observations: unknown[]; evidence_links: unknown[] }
  assert.deepEqual(bodyEmpty, { snapshot_id: SNAPSHOT_ID, objects: [], observations: [], evidence_links: [] })

  // blast 상세
  const blastRes = await handleMeasured(
    await authedReq('/api/measured/view/blast?key=im:okta:ApiToken:tok-1'),
    env,
    { now: NOW },
  )
  assert.equal(blastRes.status, 200)
  const blastBody = await blastRes.json() as { blast: typeof blast[number] | null }
  assert.deepEqual(blastBody.blast, blast[0])
  for (const route of ['object', 'blast']) {
    const stale = await handleMeasured(await authedReq(`/api/measured/view/${route}?snapshot=previous&key=im:okta:ApiToken:tok-1`), env, { now: NOW })
    assert.equal(stale.status, 409)
  }
})

test('6. dataset-v2: 크기 기준을 넘으면 413, 넘지 않으면 200 번들을 돌려준다', async () => {
  const { d1, db } = fakeD1()
  const dsSmall = makeLargeSyntheticDataset(10, 5)
  loadSnapshot(db, dsSmall, 'snap-small')
  const env = makeEnv(d1)

  const okRes = await handleMeasured(await authedReq('/api/measured/dataset-v2'), env, { now: NOW })
  assert.equal(okRes.status, 200)
  const session = createDatasetSession(null, data => assert.deepEqual(data.objects[0], dsSmall.objects[0]), async input => {
    assert.equal(input, '/api/measured/dataset-v2')
    return okRes
  })
  assert.equal(await session.bootstrap(), 'ready')

  // 임계값 초과 스냅샷 (객체+관계 60,000 > 50,000)
  const { d1: d1Big, db: dbBig } = fakeD1()
  const dsBig = makeLargeSyntheticDataset(20000, 40000)
  loadSnapshot(dbBig, dsBig, 'snap-big')
  const res413 = await handleMeasured(await authedReq('/api/measured/dataset-v2'), makeEnv(d1Big), { now: NOW })
  assert.equal(res413.status, 413)
  const err = await res413.json() as { error: string; detail: string }
  assert.equal(err.error, 'too_large')
  assert.ok(err.detail.includes('/api/measured/view/'))
})

test('조각으로 저장한 수집 범위 문서를 화면 manifest 에 복원한다', async () => {
  const { d1, db } = fakeD1()
  loadSnapshot(db, makeLargeSyntheticDataset(10, 5))
  const coverage = { calls: [{ call_id: 'OK-02' }], padding: 'x'.repeat(1_100_000) }
  const full = JSON.stringify(coverage)
  const insert = db.prepare('INSERT OR REPLACE INTO snap_documents (snapshot_id, id, ord, detail) VALUES (?, ?, ?, ?)')
  insert.run(SNAPSHOT_ID, 'coverage', 200, JSON.stringify({ $parts: 2, sha256: createHash('sha256').update(full).digest('hex') }))
  insert.run(SNAPSHOT_ID, 'coverage#0', 201, full.slice(0, 600_000))
  insert.run(SNAPSHOT_ID, 'coverage#1', 202, full.slice(600_000))
  const res = await handleMeasured(await authedReq('/api/measured/view/manifest'), makeEnv(d1), { now: NOW })
  assert.equal(res.status, 200)
  assert.deepEqual((await res.json()).small.coverage, coverage)
})

test('7. 수집 사유 분류: 새·옛 접두어를 모두 분류한다', () => {
  const map = new Map([
    ['okta', collectionState('2026-12-06T00:00:00Z', new Date(NOW), [
      { provider: 'okta', call_id: 'OK-01', completeness: 'partial', reasons: ['stopped'] },
      { provider: 'okta', call_id: 'OK-02', completeness: 'partial', reasons: ['time_limit:30'] },
      { provider: 'okta', call_id: 'OK-03', completeness: 'partial', reasons: ['limit:fanout=500', 'fanout_limit'] },
      { provider: 'okta', call_id: 'OK-04', completeness: 'partial', reasons: ['limit:max_pages=200', 'max_pages:100'] },
    ])],
    ['slack', collectionState('2026-12-06T00:00:00Z', new Date(NOW), [
      { provider: 'slack', call_id: 'SL-01', completeness: 'failed', reasons: ['network_interrupted'] },
      { provider: 'slack', call_id: 'SL-02', completeness: 'partial', reasons: ['audit_rate_limited:429'] },
      { provider: 'slack', call_id: 'SL-03', completeness: 'partial', reasons: ['interrupted_run'] },
    ])],
  ])
  const summary = summarizePartialCalls(map)
  assert.equal(summary.total, 7)
  assert.equal(summary.counts.stopped, 2)       // stopped + interrupted_run
  assert.equal(summary.counts.timeLimit, 1)     // time_limit:30
  assert.equal(summary.counts.limit, 2)         // limit:fanout=500/fanout_limit + limit:max_pages=200/max_pages:100 (호출당 1건 또는 사유 기준 확인)
  assert.equal(summary.counts.network, 1)       // network_interrupted
  assert.equal(summary.counts.rateLimit, 1)     // audit_rate_limited:429
  assert.equal(summary.calls.length, 7)
})

test('8. 리뷰 보완: 비기본 identifier 보존, string evidence_links 매칭, fanout_limit:200 및 무관 사유 제외, access_table 쪽 상한', async () => {
  // (a) access_table page_size / max_limit 는 2배 데이터에서도 50MB 경고를 넘지 않게 500 / 1000 이하
  assert.ok(PART_SPEC.access_table.page_size <= 500)
  assert.ok(PART_SPEC.access_table.max_limit <= 1000)

  // (b) 뼈대 객체가 비기본 identifier(email 등)의 value 도 보존 (hierarchy.ts 대상 조회용)
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(5, 3)
  loadSnapshot(db, ds)
  const env = makeEnv(d1)
  const objRes = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=objects&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=10`),
    env,
    { now: NOW },
  )
  const { items: skObjs } = await objRes.json() as { items: FixtureObject[] }
  const u0 = skObjs.find(o => o.fixture_key === 'im:okta:User:u-0')!
  assert.deepEqual(u0.canonical.identifiers.email, { value: 'u0@example.test' })

  // (c) fetchObjectDetail 이 문자열 형태의 evidence_links(from/to string) 도 매칭
  clearDetailCache()
  const detailMap = await fetchObjectDetail(['im:okta:ApiToken:tok-1'], async input => {
    return handleMeasured(await authedReq(String(input)), env, { now: NOW })
  })
  const tokDetail = detailMap.get('im:okta:ApiToken:tok-1')
  assert.ok(tokDetail)
  assert.equal(tokDetail.evidenceLinks.length, 1)

  // (d) isSummaryBlast 는 nodeCount === 0 인 요약에서도 상세(notes)를 받을 수 있게 true
  assert.equal(isSummaryBlast({
    key: 'k1',
    provider: 'okta',
    token: { credentialKey: 'k1', mode: 'token', providers: [], crossProvider: false, tenantAdmins: [], certainty: 'confirmed', incomplete: true, nodes: [], hops: [], notes: [], nodeCount: 0, hopCount: 0, reachedCount: 0 },
    account: { credentialKey: 'k1', mode: 'account', providers: [], crossProvider: false, tenantAdmins: [], certainty: 'confirmed', incomplete: false, nodes: [], hops: [], notes: [], nodeCount: 0, hopCount: 0, reachedCount: 0 },
  }), true)

  // (e) fanout_limit:200 · integration_logs:max_pages:100 분류 및 무관한 partial(feature_not_enabled) 제외
  const map2 = new Map([
    ['okta', collectionState('2026-12-06T00:00:00Z', new Date(NOW), [
      { provider: 'okta', call_id: 'OK-09', completeness: 'partial', reasons: ['feature_not_enabled'] },
      { provider: 'okta', call_id: 'OK-10', completeness: 'partial', reasons: ['fanout_limit:200'] },
      { provider: 'okta', call_id: 'SL-09', completeness: 'partial', reasons: ['integration_logs:max_pages:100'] },
    ])],
  ])
  const sum2 = summarizePartialCalls(map2)
  assert.equal(sum2.total, 2)
  assert.equal(sum2.counts.limit, 2)
  assert.deepEqual(sum2.calls.map(c => c.callId), ['OK-10', 'SL-09'])
})

test('9. 실측·브라우저 결함 보완: access_table 바이트 예산 분할, 관찰 attributes 보존, 뼈대 객체 source 누락 안전', async () => {
  const { d1, db } = fakeD1()
  const ds = makeLargeSyntheticDataset(5, 3)
  loadSnapshot(db, ds)
  // 각 대상이 ~4.5MB 인 access_table (5개 = ~22.5MB -> 16MB 예산 초과 시 2쪽 이상으로 분할)
  const bigRow = 'x'.repeat(4_500_000)
  const bigTargets: Record<string, unknown> = {}
  for (let i = 0; i < 5; i++) bigTargets[`im:okta:App:big-${i}`] = [{ p: bigRow }]
  db.prepare('INSERT INTO snap_documents (snapshot_id, id, ord, detail) VALUES (?, ?, ?, ?)')
    .run(SNAPSHOT_ID, 'access_table', 99, JSON.stringify({ version: 1, targets: bigTargets }))
  const sampleFinding = {
    id: 'finding-1',
    ruleId: 'R-TEST',
    title: 'Test Finding',
    summary: 'Summary',
    severity: 'high',
    confidence: 'confirmed',
    category: 'credential',
    involvedObjectKeys: ['im:okta:User:u-0', 'im:okta:ApiToken:tok-1'],
    involvedRelationKeys: ['rel:0'],
    involvedLinkIds: [],
    evidenceObservationIds: ['obs-1'],
    evidenceLinkIds: ['evl-1'],
  }
  db.prepare('INSERT INTO snap_findings (snapshot_id, id, ord, rule_id, category, status, target_keys, path_json, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(SNAPSHOT_ID, 'finding-1', 0, 'R-TEST', 'credential', 'open', '[]', '[]', JSON.stringify(sampleFinding))
  const env = makeEnv(d1)

  // (a) access_table 1쪽이 바이트 예산(16MB)에 맞춰 분할되고, createDatasetSession 이 빠짐없이 5개 모두 조립
  const mRes = await handleMeasured(await authedReq('/api/measured/view/manifest'), env, { now: NOW })
  assert.equal(mRes.status, 200)
  const p0Res = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=access_table&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=500`),
    env,
    { now: NOW },
  )
  assert.equal(p0Res.status, 200)
  const p0Text = await p0Res.text()
  assert.ok(p0Text.length <= 18 * 1024 * 1024, `expected <= 18MB, got ${p0Text.length}`)
  const p0Body = JSON.parse(p0Text) as { items: Array<{ target: string }> }
  assert.ok(p0Body.items.length >= 1 && p0Body.items.length < 5, `expected byte-budget split, got ${p0Body.items.length}`)

  let registered: Record<string, unknown> | null = null
  const session = createDatasetSession(
    null,
    raw => { registered = raw as Record<string, unknown> },
    async input => handleMeasured(await authedReq(String(input)), env, { now: NOW }),
  )
  assert.equal(await session.bootstrap(), 'ready')
  const assembledTargets = ((registered as { derived?: { access_table?: { targets?: Record<string, unknown> } } })?.derived?.access_table?.targets) ?? {}
  assert.equal(Object.keys(assembledTargets).length, 5)

  // (b) observations / evidence_links 는 attributes 를 유지하고, groupEvidence 는 attributes 누락에도 안전
  const obsRes = await handleMeasured(
    await authedReq(`/api/measured/view/part?name=observations&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=10`),
    env,
    { now: NOW },
  )
  const { items: partObs } = await obsRes.json() as { items: EvidenceObservation[] }
  assert.equal(partObs.length, 1)
  assert.deepEqual(partObs[0].attributes, ds.observations[0].attributes)
  assert.doesNotThrow(() => groupEvidence([{ ...partObs[0], attributes: undefined as unknown as Record<string, unknown> }]))

  // (c) 뼈대 객체(canonical.source 없음)로 assistant 도구(EvidenceBuilder, runAssistantQuery, executeKgTool)를 실행해도 죽지 않음
  const skRaw = registered as unknown as {
    objects: FixtureObject[]
    relations: FixtureRelation[]
    links: Dataset['links']
    observations: EvidenceObservation[]
    evidence_links: Dataset['evidenceLinks']
    derived: { findings: Array<typeof sampleFinding> }
  }
  const graph = buildGraphStoreV2(skRaw.objects, skRaw.relations, skRaw.links)
  const evidence = buildEvidenceStore(skRaw.observations, skRaw.evidence_links)
  const findings = [sampleFinding as never]

  const builder = new EvidenceBuilder(graph, evidence)
  assert.doesNotThrow(() => builder.object('im:okta:User:u-0'))
  assert.doesNotThrow(() => runAssistantQuery(graph, evidence, findings, { intent: 'finding_explain', findingId: 'finding-1' }))
  const kgOut = executeKgTool({ graph, evidence, findings }, { id: 'c1', function: { name: 'search_objects', arguments: JSON.stringify({ provider: 'okta' }) } } as never, 0)
  assert.ok(kgOut.result.evidence.length > 0)
})

/** 엔진이 만든 접근 표 행(머리 행 + 대상마다 한 행)을 그대로 넣는다. 쓰는 쪽과 읽는 쪽을 같이 본다 */
function loadAccessTable(db: ReturnType<typeof fakeD1>['db'], accessTable: unknown) {
  const computed = {
    findings: [], threatsV2: [], blast: [], aggregates: [], accessTable,
    files: { manifest: {}, objects: [], relations: [], links: [], observations: [], evidence_links: [] },
  } as unknown as ComputedSnapshot
  const { columns, rows } = snapshotRows(computed).snap_documents
  const docs: unknown[][] = [...rows.filter(r => String(r[0]).startsWith('access_table')), ...accessTableRows(computed)]
  // 한 행 한도(1MB)를 넘는 행이 있으면 여기서 던진다
  insertStatements('snap_documents', ['snapshot_id', ...columns], docs.map(r => [SNAPSHOT_ID, ...r]))
  const s = db.prepare('INSERT INTO snap_documents (snapshot_id, id, ord, detail) VALUES (?, ?, ?, ?)')
  for (const r of docs) s.run(SNAPSHOT_ID, ...(r as never[]))
  return docs.map(r => String(r[0]))
}

test('10. access_table 은 대상마다 한 행으로 실리고, 쪽 조회와 번들이 원래 표를 그대로 돌려준다', async () => {
  // 대상 7개: 한 행 한도에 가까운 것(999KB), 넘는 것(1.5MB)을 섞는다. 키는 넣은 순서와 정렬 순서가 다르다
  const targets: Record<string, unknown> = {}
  const keys = ['im:okta:App:g', 'im:okta:App:b', 'im:okta:App:가', 'im:okta:App:a', 'im:okta:App:f', 'im:okta:App:c', 'im:okta:App:e']
  keys.forEach((k, i) => { targets[k] = [{ person: `p-${i}`, direct: [1, 0], pad: i === 1 ? 'x'.repeat(999_000) : i === 4 ? '한'.repeat(600_000) : '' }] })
  const table = { version: 1, targets, accounts: { 'p-0': ['im:okta:User:u-0'] } }
  const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const { d1, db } = fakeD1()
  loadSnapshot(db, makeLargeSyntheticDataset(5, 3))
  const ids = loadAccessTable(db, table)
  assert.equal(ids.filter(id => /^access_table@\d{8}$/.test(id)).length, 7)
  assert.ok(ids.some(id => id.includes('#')), '한도에 가깝거나 넘는 대상은 조각으로 나뉜다')
  const env = makeEnv(d1)

  // 뼈대: 대상 수와 머리 값만. 대상 행을 읽지 않는다
  const manifest = await (await handleMeasured(await authedReq('/api/measured/view/manifest'), env, { now: NOW })).json() as { parts: { access_table: { count: number } }; small: { access_table_meta: unknown } }
  assert.equal(manifest.parts.access_table.count, 7)
  assert.deepEqual(manifest.small.access_table_meta, { version: 1, accounts: table.accounts })

  // 쪽: 가운데부터 끊어 읽어도 정렬 순서 그대로
  const page = await (await handleMeasured(await authedReq(`/api/measured/view/part?name=access_table&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=2&limit=3`), env, { now: NOW })).json() as { items: Array<{ target: string; rows: unknown }> }
  assert.deepEqual(page.items.map(i => i.target), sorted.slice(2, 5))
  assert.deepEqual(page.items[0].rows, targets[sorted[2]])

  // 쪽으로 다 받아 조립한 표가 원래 표와 같다
  let registered: Record<string, unknown> | null = null
  const session = createDatasetSession(null, raw => { registered = raw as Record<string, unknown> }, async input => {
    if (String(input) === '/api/measured/dataset-v2') return new Response(null, { status: 413 })
    return handleMeasured(await authedReq(String(input)), env, { now: NOW })
  })
  assert.equal(await session.bootstrap(), 'ready')
  assert.deepEqual((registered as { derived?: { access_table?: unknown } } | null)?.derived?.access_table, table)

  // 작은 스냅샷이 쓰는 번들 경로도 같은 표를 준다
  clearSnapshotBundleCache()
  const bundle = await bundleFromD1Snapshot(d1) as { derived?: { access_table?: unknown } }
  assert.deepEqual(bundle.derived?.access_table, table)
})

test('11. access_table 쪽은 글자 예산만큼만 읽는다 (대상 하나가 커도 한 쪽에 하나는 준다)', async () => {
  const targets: Record<string, unknown> = {}
  for (let i = 0; i < 5; i++) targets[`im:okta:App:big-${i}`] = [{ p: 'x'.repeat(4_500_000) }]
  const { d1, db } = fakeD1()
  loadSnapshot(db, makeLargeSyntheticDataset(5, 3))
  loadAccessTable(db, { version: 1, targets })
  const env = makeEnv(d1)
  const text = await (await handleMeasured(await authedReq(`/api/measured/view/part?name=access_table&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=500`), env, { now: NOW })).text()
  assert.ok(text.length <= 18 * 1024 * 1024, `expected <= 18MB, got ${text.length}`)
  const items = (JSON.parse(text) as { items: Array<{ target: string }> }).items
  assert.deepEqual(items.map(i => i.target), ['im:okta:App:big-0', 'im:okta:App:big-1', 'im:okta:App:big-2'])
})

test('12. access_table 머리 행이 조각으로 나뉘어도(accounts 가 큰 표) 뼈대·쪽·번들이 그대로 읽는다', async () => {
  const accounts = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`person-${i}`, [`im:okta:User:${'u'.repeat(400)}-${i}`]]))
  const table = { version: 1, targets: { 'im:okta:App:a': [{ person: 'person-0', direct: [1, 0] }], 'im:okta:App:b': [{ person: 'person-1', direct: [0, 2] }] }, accounts }
  const { d1, db } = fakeD1()
  loadSnapshot(db, makeLargeSyntheticDataset(5, 3))
  const ids = loadAccessTable(db, table)
  assert.ok(ids.includes('access_table@head#0'), '머리 행이 조각으로 나뉘었다')
  const env = makeEnv(d1)
  const manifest = await (await handleMeasured(await authedReq('/api/measured/view/manifest'), env, { now: NOW })).json() as { parts: { access_table: { count: number } }; small: { access_table_meta: unknown } }
  assert.equal(manifest.parts.access_table.count, 2)
  assert.deepEqual(manifest.small.access_table_meta, { version: 1, accounts })
  const page = await (await handleMeasured(await authedReq(`/api/measured/view/part?name=access_table&snapshot=${encodeURIComponent(SNAPSHOT_ID)}&offset=0&limit=500`), env, { now: NOW })).json() as { items: Array<{ target: string }> }
  assert.deepEqual(page.items.map(i => i.target), ['im:okta:App:a', 'im:okta:App:b'])
  clearSnapshotBundleCache()
  const bundle = await bundleFromD1Snapshot(d1) as { derived?: { access_table?: unknown } }
  assert.deepEqual(bundle.derived?.access_table, table)
})
