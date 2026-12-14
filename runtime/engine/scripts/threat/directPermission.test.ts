// 판정의 직접 권한(2026-11-16 결정, aegi-adapter-engine#435). 규칙은 directAccess.ts, 판정은 같은 규칙을 판정 그래프 위에서 부른다
import test from 'node:test'
import assert from 'node:assert/strict'
import { Index, judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { releaseSpreads, spreadFresh, spreadOf, spreadRoot } from '../../src/detection/v2/engine/directAccess'
import { addCuts } from '../../src/detection/threat/cuts'
import { assemble } from '../../src/detection/threat/assemble'

const rows = (g: JudgeGraph) => judge(g).threats.map(t => `${t.person}|${t.target}|${t.types.join('+')}|${t.certainty}`).sort()

/** 자동화를 고쳐 신원 권한으로 대상에 닿는 그래프. 사람 p 의 직접 권한만 바꿔 본다 */
const editGraph = (extraNodes: JudgeGraph['nodes'], extraEdges: JudgeGraph['edges'], doc: JudgeGraph['nodes'][string] = { kind: 'res', cls: 'content', provider: 's' }): JudgeGraph => ({
  nodes: { p: { kind: 'person', provider: 's' }, a: { kind: 'auto', provider: 's' }, id: { kind: 'identity', provider: 's' }, doc, ...extraNodes },
  edges: [
    { kind: '권한', from: 'p', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'doc', level: 'read' },
    ...extraEdges,
  ],
})

test('테넌트 권한은 종류 문턱(reach)으로 내려간다. 설정 관리 역할은 내용으로 안 내려가 파생 읽기가 새 접근', () => {
  const g = editGraph({ t: { kind: 'tenant', provider: 's' } }, [
    { kind: '범위', from: 'doc', to: 't' },
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
  ])
  // 관리자 신뢰를 끄려고 문턱을 설정 쓰기까지로 둔 사본
  const g2 = editGraph({ t: { kind: 'tenant', provider: 's' } }, [
    { kind: '범위', from: 'doc', to: 't' },
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: 3, account: 0 } },
  ])
  // 설정 관리 문턱이 있으면 관리자라 같은 SaaS 안 파생 접근은 위협이 아니다
  assert.deepEqual(rows(g), [])
  assert.deepEqual(rows(g2), ['p|doc|비인가 접근|확정'])
  // 문턱이 없으면(사례 그래프) 막지 않는다
  const g3 = editGraph({ t: { kind: 'tenant', provider: 's' } }, [{ kind: '범위', from: 'doc', to: 't' }, { kind: '권한', from: 'p', to: 't', level: 'read' }])
  assert.deepEqual(rows(g3), [])
})

test('관리자 신뢰는 그 테넌트 SaaS 안만. 다른 SaaS 대상은 그대로 위협(2026-12-07 결정, GCP 관리자가 GitHub 저장소에 닿는 길)', () => {
  const g = editGraph({ t: { kind: 'tenant', provider: 's' }, out: { kind: 'res', cls: 'content', provider: 'x' } }, [
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
    { kind: '권한', from: 'id', to: 'out', level: 'read' },
  ], { kind: 'res', cls: 'content', provider: 'x' })
  assert.deepEqual(rows(g), ['p|doc|비인가 접근|확정', 'p|out|비인가 접근|확정'])
  assert.equal(judge(g).excluded.filter(t => t.excluded === '관리자').length, 0)
  // 조치의 관리자 신뢰도 간선 단위: 관리하는 테넌트 안 대상만. 다른 SaaS 대상, 같은 SaaS 다른 테넌트(다른 GCP 프로젝트) 대상은 조치 대상
  const two = editGraph({ t: { kind: 'tenant', provider: 's' }, t2: { kind: 'tenant', provider: 's' }, r1: { kind: 'res', cls: 'content', provider: 's' },
    r2: { kind: 'res', cls: 'content', provider: 's' }, px: { kind: 'person', provider: 'x', same: 'p' } }, [
    { kind: '범위', from: 'r1', to: 't' }, { kind: '범위', from: 'r2', to: 't2' },
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
  ], { kind: 'res', cls: 'content', provider: 'x' })
  two.nodes.p = { ...two.nodes.p, same: 'px' }
  const tj = judge(two)
  assert.ok(tj.trusted('p', 't') && tj.trusted('p', 'r1'))
  assert.ok(!tj.trusted('p', 'r2'), '같은 SaaS 다른 테넌트')
  assert.ok(!tj.trusted('px', 'doc') && !tj.trusted('p', 'doc'), '다른 SaaS')
  // 같은 SaaS 라도 그 테넌트 밖 대상은 그대로 위협
  const other = editGraph({ t: { kind: 'tenant', provider: 's' } }, [
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
  ])
  assert.deepEqual(rows(other), ['p|doc|비인가 접근|확정'])
  // 같은 SaaS 테넌트 안 대상은 관리자 신뢰로 뺀다
  const inside = editGraph({ t: { kind: 'tenant', provider: 's' } }, [
    { kind: '범위', from: 'doc', to: 't' },
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
  ])
  assert.deepEqual(rows(inside), [])
  // 조직 밖 관리자(퇴사 뒤 남은 계정 포함)는 신뢰하지 않는다
  const out = editGraph({ t: { kind: 'tenant', provider: 's' }, out: { kind: 'res', cls: 'content', provider: 'x' } }, [
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
    { kind: '권한', from: 'id', to: 'out', level: 'read' },
  ], { kind: 'res', cls: 'content', provider: 'x' })
  out.nodes.p = { ...out.nodes.p, org: 'out' }
  assert.ok(rows(out).length > 0)
  assert.ok(!judge(out).trusted('p', 't'))
  // 퇴사 표시 계정이 있는 사람은 이미 꺼진 다른 계정이 조직 안으로 남아도 신뢰하지 않는다(2026-12-03 결정)
  const left = editGraph({ t: { kind: 'tenant', provider: 's' }, out: { kind: 'res', cls: 'content', provider: 'x' }, idp: { kind: 'person', provider: 'okta', org: 'out', left: true, same: 'p' } }, [
    { kind: '권한', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
    { kind: '권한', from: 'id', to: 'out', level: 'read' },
  ], { kind: 'res', cls: 'content', provider: 'x' })
  left.nodes.p = { ...left.nodes.p, same: 'idp' }
  assert.ok(!judge(left).trusted('p', 't'))
  assert.ok(rows(left).length > 0)
  // 같은 그래프에서 퇴사 표시만 빼면 조직 안 관리자로 신뢰한다
  const kept = { ...left, nodes: { ...left.nodes, idp: { ...left.nodes.idp, left: undefined } } }
  assert.ok(judge(kept).trusted('p', 't'))
})

// 2026-11-20: GWS 사용자로 도는 Apps Script 가 GWS 그룹 → Google Cloud 그룹 소속으로 받은 앱 역할에 「확정」으로 닿았다.
// 자동화는 신원의 SaaS 토큰으로 동작하고, 그 토큰이 다른 SaaS 의 소속 권한을 쓰는지는 범위 표에 없다(principles.unknown_without_table)
test('실행 신원이 다른 SaaS 주체에 소속돼 받은 권한으로만 닿는 대상은 능력 범위 모름. 직접 받은 권한은 그대로', () => {
  const g = editGraph({ grp: { kind: 'group', provider: 'x' }, app: { kind: 'res', cls: 'content', provider: 'x' } }, [
    { kind: '소속', from: 'id', to: 'grp' },
    { kind: '권한', from: 'grp', to: 'app', level: 'read' },
  ])
  assert.deepEqual(rows(g), ['p|app|비인가 접근|미확정', 'p|doc|비인가 접근|확정'])
  const t = judge(g).threats.find(x => x.target === 'app')!
  assert.ok(t.flags.includes('능력 범위 모름'), t.flags.join(','))
  // 같은 대상을 신원이 직접 받았으면 확정
  const g2 = editGraph({ grp: { kind: 'group', provider: 'x' }, app: { kind: 'res', cls: 'content', provider: 'x' } }, [
    { kind: '소속', from: 'id', to: 'grp' },
    { kind: '권한', from: 'grp', to: 'app', level: 'read' },
    { kind: '권한', from: 'id', to: 'app', level: 'read' },
  ])
  assert.deepEqual(rows(g2), ['p|app|비인가 접근|확정', 'p|doc|비인가 접근|확정'])
})

test('하위 테넌트와 다른 SaaS 로는 테넌트 권한이 안 내려간다', () => {
  const g = editGraph({ t: { kind: 'tenant', provider: 's' }, sub: { kind: 'tenant', provider: 's' } }, [
    { kind: '범위', from: 'sub', to: 't' }, { kind: '범위', from: 'doc', to: 'sub' },
    { kind: '권한', from: 'p', to: 't', level: 'read', reach: { content: Infinity, config: 0, account: 0 } },
  ])
  assert.deepEqual(rows(g), ['p|doc|비인가 접근|확정'])
  const g2 = editGraph({ t: { kind: 'tenant', provider: 'x' } }, [
    { kind: '범위', from: 'doc', to: 't' },
    { kind: '권한', from: 'p', to: 't', level: 'read', reach: { content: Infinity, config: 0, account: 0 } },
  ])
  assert.deepEqual(rows(g2), ['p|doc|비인가 접근|확정'])
})

test('불확실 권한 간선은 「모름」. 직접 권한에 넣지 않고 그 대상의 판정은 미확정', () => {
  const g = editGraph({}, [{ kind: '권한', from: 'p', to: 'doc', level: 'read', grantUnsure: ['channel_visibility_unknown'] }])
  assert.deepEqual(rows(g), ['p|doc|비인가 접근|미확정'])
})

test('누구나 공유는 모든 사람의 직접 읽기. 조직 안 사람의 파생 읽기는 새 접근이 아니고, 조직 밖 수신자 판정은 누구나 노드가 낸다', () => {
  const g = editGraph({ '@everyone': { kind: 'person', org: 'out', multi: 2 }, guest: { kind: 'person', org: 'out' } }, [
    { kind: '권한', from: '@everyone', to: 'doc', level: 'read' },
  ])
  assert.deepEqual(rows(g), ['@everyone|doc|데이터 반출+비인가 접근|확정'])
})

test('테넌트에 걸린 수준 모르는 역할은 실행 신원으로 빌릴 때 그 테넌트 소속 계정을 읽는다고 보지 않는다', () => {
  const g = editGraph({ t: { kind: 'tenant', provider: 's' }, q: { kind: 'person', provider: 's' } }, [
    { kind: '소속', from: 'q', to: 't' },
    { kind: '권한', from: 'id', to: 't' },
  ])
  assert.ok(!rows(g).some(r => r.startsWith('p|q|')))
  // 수준을 알면 소속 계정에 닿는다(문턱이 없는 사례 그래프)
  const g2 = editGraph({ t: { kind: 'tenant', provider: 's' }, q: { kind: 'person', provider: 's' } }, [
    { kind: '소속', from: 'q', to: 't' },
    { kind: '권한', from: 'id', to: 't', level: 'read' },
  ])
  assert.ok(rows(g2).includes('p|q|비인가 접근|확정'))
})

test('조치 지점 재판정도 실데이터 규칙(direct)을 그대로 쓴다', () => {
  let calls = 0
  const g = editGraph({}, [])
  g.edges.forEach((e, i) => { e.id = `e${i}` })
  g.direct = { grantAt: () => { calls++; return null }, tenantAccount: () => false, roleExcluded: () => false }
  const threats = assemble(g, judge(g).threats, [])
  const before = calls
  addCuts(g, threats, { verify: true })
  assert.ok(calls > before)
})

test('누구나 공유에서 시작하는 파생 접근은 누구나 노드 한 건. 사람마다 다시 내지 않는다', () => {
  const g: JudgeGraph = {
    nodes: {
      '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' },
      z: { kind: 'res', cls: 'content' },
    },
    // z 는 p 와 누구나를 한 연결 묶음으로 잇는다(판정은 묶음마다 따로)
    edges: [{ kind: '권한', from: '@everyone', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'doc', level: 'read' },
      { kind: '권한', from: 'p', to: 'z', level: 'read' }, { kind: '권한', from: '@everyone', to: 'z', level: 'read' }],
  }
  assert.deepEqual(rows(g).filter(r => r.startsWith('p|')), [])
  assert.ok(rows(g).some(r => r.startsWith('@everyone|doc|')))
})

test('누구나 게시(폼 제출)는 모든 사람의 쓰기가 아니다. 파생으로 얻은 편집은 비인가 접근', () => {
  const g: JudgeGraph = {
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, form: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: '@everyone', to: 'form', level: 'post' }, { kind: '권한', from: 'p', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'form', level: 'write' }],
  }
  assert.ok(rows(g).includes('p|form|비인가 접근|확정'))
})

test('관리자 신뢰는 조직 안 사람만. 조직 밖 관리자의 직접 공유 비인가 접근과 데이터 반출은 그대로', () => {
  const g: JudgeGraph = {
    nodes: { guest: { kind: 'person', org: 'out', provider: 's' }, t: { kind: 'tenant', provider: 's' }, doc: { kind: 'res', cls: 'content', provider: 's' } },
    edges: [{ kind: '권한', from: 'guest', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
      { kind: '권한', from: 'guest', to: 'doc', level: 'read' }, { kind: '범위', from: 'doc', to: 't' }],
  }
  assert.deepEqual(rows(g), ['guest|doc|데이터 반출+비인가 접근|확정'])
})

test('추적성 상실의 읽기 단계는 누구나 공유를 호출자 직접 읽기로 치지 않는다', () => {
  const g: JudgeGraph = {
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, q: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: '@everyone', to: 'doc', level: 'read' }, { kind: '호출', from: 'p', to: 'a' }, { kind: '호출', from: 'q', to: 'a' },
      { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'doc', level: 'read' }],
  }
  assert.deepEqual(judge(g).trace.map(t => ({ identity: t.identity, gain: t.gain })), [{ identity: 'a', gain: 'read' }])
})

// 메모리 줄이기(뿌리 칸만 세기, 펼침 놓기, 판정 뒤 행 놓기): 값은 그대로
const tenantGraph = (): JudgeGraph => ({
  nodes: {
    p: { kind: 'person', provider: 's' }, q: { kind: 'person', provider: 's' }, t: { kind: 'tenant', provider: 's' },
    site: { kind: 'res', cls: 'control', provider: 's', type: 'site' }, doc: { kind: 'res', cls: 'content', provider: 's' }, doc2: { kind: 'res', cls: 'content', provider: 's' },
  },
  edges: [
    { kind: '범위', from: 'site', to: 't' }, { kind: '범위', from: 'doc', to: 'site' }, { kind: '범위', from: 'doc2', to: 'site' },
    { kind: '권한', id: 'g1', from: 'p', to: 't', level: 'admin', reach: { content: 0, config: Infinity, account: Infinity } },
    { kind: '권한', id: 'g2', from: 'q', to: 't', level: 'read', reach: { content: 1, config: 0, account: 0 } },
    { kind: '권한', id: 'g3', from: 'q', to: 'site', level: 'write' },
  ],
})

test('spreadRoot 는 펴서 뿌리 칸을 읽은 것과 같다(펴 둔 것이 없을 때, 있을 때)', () => {
  const ix = new Index(tenantGraph())
  const grants = ['p', 'q'].flatMap(k => ix.src.grantsOf(k))
  assert.ok(grants.length >= 3)
  for (const gv of grants) {
    releaseSpreads(ix.src)
    const fresh = spreadFresh(ix.src, gv).get(gv.to)
    assert.deepEqual(spreadRoot(ix.src, gv), fresh)
    // 뿌리 칸만 세는 쪽은 펼침을 붙잡지 않는다
    assert.equal(spreadRoot(ix.src, gv) === undefined, fresh === undefined)
    assert.deepEqual(spreadOf(ix.src, gv).get(gv.to), fresh)
    assert.deepEqual(spreadRoot(ix.src, gv), fresh)
  }
})

test('판정 뒤 펼침과 신원 권한 표를 놓은 뒤 다시 물어도 같은 값', () => {
  const ix = new Index(tenantGraph())
  const gv = ix.src.grantsOf('p')[0]
  const before = [...spreadOf(ix.src, gv)].map(([k, v]) => [k, v.bits, [...v.reasons]])
  ix.releaseGrants()
  const after = [...spreadOf(ix.src, gv)].map(([k, v]) => [k, v.bits, [...v.reasons]])
  assert.deepEqual(after, before)
  assert.ok(before.length > 1, '아래 대상까지 편다')
})

test('releaseGapRows 는 제외 행을 비우고 역색인을 놓지만 보유 주체 질문은 같은 답', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'q', to: 'doc', level: 'read' }, { kind: '권한', from: 'p', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'doc', level: 'read' }],
  }
  const r = judge(g)
  const holders = [...(r.holders('doc') ?? [])]
  const threats = r.threats.map(t => `${t.person}|${t.target}`)
  r.releaseGapRows()
  assert.equal(r.excluded.length, 0)
  assert.deepEqual([...(r.holders('doc') ?? [])], holders)
  assert.deepEqual(r.threats.map(t => `${t.person}|${t.target}`), threats)
  assert.ok(holders.length > 0)
})
