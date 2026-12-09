import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceStore, buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { outsideAccounts } from '../engine/src/detection/threat/boundary.ts'
import { judgeGraphFromIndex } from '../engine/src/detection/threat/fromIndex.ts'
import { judge } from '../engine/src/detection/threat/judge.ts'
import { AccessEngine } from '../engine/src/detection/v2/engine/index.ts'
import type { FixtureObject, InterfaceType } from '../engine/src/model/object.ts'
import type { FixtureRelation, RelationType } from '../engine/src/model/relation.ts'

function slackObject(key: string, type: string, iface: InterfaceType, properties: Record<string, unknown> = {}): FixtureObject {
  return {
    fixture_key: key,
    canonical: {
      provider: 'slack', object_type: type, interfaces: [iface], properties,
      identifiers: { primary: ['id'], id: { value: key } },
      source: { schema_version: 1, record: 'synthetic' },
    },
  }
}

function relation(type: RelationType, source: FixtureObject, target: FixtureObject, api: string): FixtureRelation {
  const ref = (o: FixtureObject) => ({
    provider: 'slack', object_type: o.canonical.object_type,
    identifier_type: 'id', kind: 'object', value: o.fixture_key,
  })
  return {
    fixture_key: ['R', type, source.fixture_key, target.fixture_key].join('|'),
    canonical: {
      provider: 'slack', relation_type: type, template: '',
      references: { source: ref(source), target: ref(target) },
      properties: { basis: 'stated' },
      source: { api, params: {}, record: 'synthetic', schema_version: 1, collected_at: '2026-12-09T00:00:00Z' },
    },
  }
}

test('Slack 게스트는 가입한 공개 채널에만 데이터 반출 주체로 나온다', () => {
  const workspace = slackObject('workspace', '200.team', 'Tenant')
  const regular = slackObject('regular', '200.members[*]', 'Principal', { is_restricted: false, is_ultra_restricted: false })
  const multi = slackObject('multi-guest', '200.members[*]', 'Principal', { is_restricted: true })
  const single = slackObject('single-guest', '200.members[*]', 'Principal', { is_ultra_restricted: true })
  const joined = slackObject('joined', 'conversation', 'Resource', { is_private: false })
  const other = slackObject('other', 'conversation', 'Resource', { is_private: false })
  const unknown = slackObject('unknown', 'conversation', 'Resource')
  const privateChannel = slackObject('private', 'conversation', 'Resource', { is_private: true })
  const channels = [joined, other, unknown, privateChannel]
  const accounts = [regular, multi, single]
  const graph = buildGraphStoreV2([workspace, ...accounts, ...channels], [
    ...accounts.map(account => relation('member_of', account, workspace, 'SL-01')),
    ...channels.map(channel => relation('contained_in', channel, workspace, 'SL-03')),
    ...channels.map(channel => relation('shared_with', channel, workspace, 'SL-03')),
    relation('member_of', multi, joined, 'SL-04'),
    relation('member_of', single, joined, 'SL-04'),
  ], [])
  const engine = new AccessEngine({ graph, evidence: buildEvidenceStore([], []) })
  const result = judge(judgeGraphFromIndex(engine.ix, { outside: new Set(outsideAccounts(graph).keys()) }))

  for (const guest of [multi.fixture_key, single.fixture_key]) {
    const targets = result.threats.filter(t => t.person === guest && t.types.includes('데이터 반출')).map(t => t.target)
    assert.deepEqual([...new Set(targets)].sort(), [joined.fixture_key], guest)
    assert.equal(engine.askCan(guest, 'read', joined.fixture_key).verdict, 'yes')
    assert.equal(engine.askCan(guest, 'read', other.fixture_key).verdict, 'no')
    assert.equal(engine.askCan(guest, 'read', unknown.fixture_key).verdict, 'no')
    assert.equal(engine.askCan(guest, 'read', privateChannel.fixture_key).verdict, 'no')
  }
  assert.equal(engine.askCan(regular.fixture_key, 'read', joined.fixture_key).verdict, 'yes')
  assert.equal(engine.askCan(regular.fixture_key, 'read', other.fixture_key).verdict, 'yes')
  assert.equal(engine.askCan(regular.fixture_key, 'read', unknown.fixture_key).verdict, 'unknown')
  assert.equal(engine.askCan(regular.fixture_key, 'read', privateChannel.fixture_key).verdict, 'no')
})
