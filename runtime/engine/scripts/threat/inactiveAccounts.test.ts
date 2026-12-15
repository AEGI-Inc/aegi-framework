// 꺼진 계정(퇴사, 정지, 삭제)은 접근의 출발점이 아니고, 남은 퇴사자 여럿이 같은 대상을 받아도 계정마다 한 건으로 묶는다
import assert from 'node:assert/strict'
import test from 'node:test'
import { assemble, mergeLeftover } from '../../src/detection/threat/assemble'
import { inactiveAccounts } from '../../src/detection/threat/boundary'
import { addCuts } from '../../src/detection/threat/cuts'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import type { GraphStoreV2 } from '../../src/model/graph'

const account = (key: string, properties: Record<string, unknown>) => ({ fixture_key: key, canonical: { provider: 's', object_type: 'User', interfaces: ['Principal'], properties } })

test('꺼진 계정: 계정 상태와 벤더 속성으로 정하고, 잠깐 잠긴 Okta 계정과 상태를 모르는 계정은 넣지 않는다', () => {
  const objects = [
    account('active', { account_state: 'active' }), account('deprovisioned', { account_state: 'deprovisioned', deleted: true }),
    account('suspended', { account_state: 'suspended', suspended: true }), account('disabled', { accountEnabled: false }),
    account('locked', { account_state: 'suspended', status: 'LOCKED_OUT' }), account('unknown', { account_state: 'unknown' }), account('none', {}),
  ]
  const graph = { objectsByKey: new Map(objects.map(o => [o.fixture_key, o])) } as unknown as GraphStoreV2
  assert.deepEqual([...inactiveAccounts(graph)].sort(), ['deprovisioned', 'disabled', 'suspended'])
})

/** 퇴사자: IdP 와 채팅 계정은 꺼졌고 위키 계정만 남았다. 채팅은 구성원이면 공개 채널을 읽는다 */
const leaver = (n: number): JudgeGraph => ({
  nodes: {
    [`idp${n}`]: { kind: 'person', org: 'out', left: true, provider: 'idp', hub: true, inactive: true, same: [`chat${n}`, `wiki${n}`] },
    [`chat${n}`]: { kind: 'person', provider: 'chat', inactive: true, same: [`idp${n}`, `wiki${n}`] },
    [`wiki${n}`]: { kind: 'person', org: 'out', left: true, provider: 'wiki', same: [`idp${n}`, `chat${n}`] },
  },
  edges: [
    { kind: '소속', from: `chat${n}`, to: 'chatOrg' }, { kind: '권한', from: `chat${n}`, to: 'channel', level: 'read', revocable: true },
    { kind: '소속', from: `wiki${n}`, to: 'wikiOrg', revocable: true },
    { kind: '권한', from: `wiki${n}`, to: 'space1', level: 'write', revocable: true }, { kind: '권한', from: `wiki${n}`, to: 'space2', level: 'read', revocable: true },
  ],
})
const shared: JudgeGraph = {
  nodes: {
    emp: { kind: 'person', provider: 'wiki' }, guest: { kind: 'person', org: 'out', provider: 'wiki' },
    chatOrg: { kind: 'tenant', provider: 'chat' }, wikiOrg: { kind: 'tenant', provider: 'wiki' },
    channel: { kind: 'res', cls: 'content', provider: 'chat' },
    space1: { kind: 'res', cls: 'content', provider: 'wiki' }, space2: { kind: 'res', cls: 'content', provider: 'wiki' },
  },
  edges: [{ kind: '권한', from: 'emp', to: 'space1', level: 'read', revocable: true }],
}
const join = (...gs: JudgeGraph[]): JudgeGraph => ({ nodes: Object.assign({}, ...gs.map(g => g.nodes)), edges: gs.flatMap(g => g.edges) })

test('꺼진 계정이 받은 권한으로는 위협을 내지 않고, 같은 사람의 켜진 계정이 받은 권한은 그대로 판정한다', () => {
  const j = judge(join(shared, leaver(1)))
  assert.deepEqual([...new Set(j.threats.map(t => t.target))].sort(), ['space1', 'space2'])
  assert.deepEqual([...new Set(j.threats.map(t => t.hops[0].from))], ['wiki1'])
  // 꺼진 계정은 직접 권한 보유자로도 세지 않는다
  assert.equal(j.holders('channel')?.has('idp1') ?? false, false)
  // 같은 사람 묶음에는 남는다
  assert.deepEqual([...j.accountsOf('idp1')].sort(), ['chat1', 'idp1', 'wiki1'])
})

test('꺼진 계정만 있는 사람은 판정에 나오지 않는다', () => {
  const g = join(shared, leaver(1))
  g.nodes.wiki1 = { ...g.nodes.wiki1, inactive: true }
  assert.deepEqual(judge(g).threats, [])
})

test('남은 퇴사자가 둘이어도 계정마다 한 건으로 묶고 계정 비활성화로 닫는다', () => {
  const g = join(shared, leaver(1), leaver(2))
  const leftover = new Set(['wiki1', 'wiki2'])
  const j = judge(g)
  const threats = mergeLeftover(g, assemble(g, j.threats, j.trace, undefined, j, undefined, leftover), leftover, j)
  assert.deepEqual(threats.map(t => `${t.point}|${t.targets.join(',')}|${t.subjects.map(s => s.person).join(',')}`).sort(), ['wiki1|space1,space2|idp1', 'wiki2|space1,space2|idp2'])
  assert.equal(new Set(threats.map(t => t.id)).size, threats.length)
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted, leftover })
  for (const t of threats) assert.deepEqual(t.cuts!.map(c => `${c.action}:${c.verified}`), ['disable-account:true'])
})

test('게스트와 퇴사자가 같이 받은 대상은 나누지 않는다(2026-12-02 결정 그대로)', () => {
  const g = join(shared, leaver(1), leaver(2))
  g.edges.push({ kind: '권한', from: 'guest', to: 'space2', level: 'read', revocable: true })
  const leftover = new Set(['wiki1', 'wiki2'])
  const j = judge(g)
  const threats = mergeLeftover(g, assemble(g, j.threats, j.trace, undefined, j, undefined, leftover), leftover, j)
  assert.deepEqual(threats.find(t => t.target === 'space2')!.subjects.map(s => s.person).sort(), ['guest', 'idp1', 'idp2'])
  assert.deepEqual(threats.filter(t => leftover.has(t.point)).map(t => t.targets.join(',')), ['space1', 'space1'])
})
