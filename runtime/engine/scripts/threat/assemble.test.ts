// 위협 묶기 시험 (규칙 10, 11)
import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../../src/detection/threat/assemble'
import { judge, type JudgeGraph, type JudgedThreat } from '../../src/detection/threat/judge'

// 채널 멤버 둘이 슬래시 명령으로 봇 신원의 저장소 쓰기와 문서 읽기를 얻는다
const g: JudgeGraph = {
  nodes: {
    a: { kind: 'person' }, b: { kind: 'person' }, owner: { kind: 'person' }, ws: { kind: 'tenant' },
    cmd: { kind: 'auto' }, bot: { kind: 'identity' },
    repo: { kind: 'res', cls: 'content' }, doc: { kind: 'res', cls: 'content' },
  },
  edges: [
    { kind: '소속', from: 'a', to: 'ws' }, { kind: '소속', from: 'b', to: 'ws' }, { kind: '소속', from: 'owner', to: 'bot' },
    { kind: '호출', from: 'ws', to: 'cmd' }, { kind: '실행 신원', from: 'cmd', to: 'bot', cap: { repo: 'write', doc: 'read' } },
    { kind: '권한', from: 'bot', to: 'repo', level: 'write' }, { kind: '권한', from: 'bot', to: 'doc', level: 'read' },
  ],
}

test('연동 지점과 대상 한 쌍에 한 건, 사람은 묶음 안에', () => {
  const r = judge(g)
  const threats = assemble(g, r.threats, r.trace)
  const repo = threats.filter(t => t.target === 'repo')
  assert.equal(repo.length, 1)
  assert.equal(repo[0].point, 'cmd')
  assert.deepEqual(repo[0].subjects.map(s => s.person).sort(), ['a', 'b'])
  assert.equal(repo[0].primaryType, '비인가 접근')
  assert.equal(repo[0].headcount?.people, 2)
  assert.equal(repo[0].id, assemble(g, r.threats, r.trace).find(t => t.target === 'repo')!.id)
})

test('추적성 상실은 실행 신원마다 한 건, 감사 로그 확인 시 확정', () => {
  const r = judge(g)
  const trace = assemble(g, r.threats, r.trace).filter(t => t.primaryType === '추적성 상실')
  assert.equal(trace.length, 1)
  assert.equal(trace[0].point, 'cmd')
  assert.equal(trace[0].certainty, '확정')
})

test('경로는 호출, 실행 신원, 권한 간선 종류로', () => {
  const r = judge(g)
  const repo = assemble(g, r.threats, r.trace).find(t => t.target === 'repo')!
  assert.deepEqual(repo.path.hops, [
    { kind: '실행 신원', from: 'cmd', to: 'bot' },
    { kind: '권한', from: 'bot', to: 'repo' },
  ])
  assert.deepEqual(repo.subjects.map(s => s.entry), ['호출', '호출'])
})

// 메일함 -> 자동 전달(누구나 메일을 보내 일으킴) -> 채널 이메일 -> 채널
const fwd: JudgeGraph = {
  nodes: {
    owner: { kind: 'person' }, member: { kind: 'person' }, anyone: { kind: 'person', org: 'out', multi: 2 },
    box: { kind: 'res', cls: 'content' }, addr: { kind: 'identity' }, forward: { kind: 'auto' },
    chmail: { kind: 'identity' }, channel: { kind: 'res', cls: 'content' },
  },
  edges: [
    { kind: '권한', from: 'owner', to: 'box', level: 'admin' }, { kind: '권한', from: 'anyone', to: 'addr', level: 'write' },
    { kind: '권한', from: 'addr', to: 'box', level: 'post' }, { kind: '데이터 흐름', from: 'addr', to: 'box' },
    { kind: '호출', from: 'box', to: 'forward' }, { kind: '데이터 흐름', from: 'box', to: 'forward' },
    { kind: '실행 신원', from: 'forward', to: 'chmail' }, { kind: '데이터 흐름', from: 'forward', to: 'chmail' },
    { kind: '권한', from: 'chmail', to: 'channel', level: 'post' }, { kind: '데이터 흐름', from: 'chmail', to: 'channel' },
    { kind: '권한', from: 'member', to: 'channel', level: 'read' },
  ],
}

test('자동화로 들어간 데이터는 내보내는 곳을 보는 사람이 얻고, 일으키기만 하는 사람은 못 얻음', () => {
  const r = judge(fwd)
  const onBox = r.threats.filter(t => t.target === 'box')
  assert.deepEqual(onBox.filter(t => t.types.includes('비인가 접근')).map(t => t.person), ['member'])
  assert.ok(!onBox.some(t => t.person === 'anyone'))
})

// 맞춤 심각도 재료 (명세 「맞춤 심각도 재료」, 2026-12-04 결정). AEGI 는 등급을 매기지 않고 길마다 사실값(entries)과 손실 범위(extent)를 싣는다
const hook = (level: 'post' | 'write' | 'admin', target: { cls: 'content' | 'control' } = { cls: 'content' }, extra: Partial<JudgeGraph['nodes'][string]> = {}, auto: Partial<JudgeGraph['nodes'][string]> = {}): JudgeGraph => ({
  nodes: { p: { kind: 'person', ...extra }, hook: { kind: 'auto', ...auto }, id: { kind: 'identity' }, t: { kind: 'res', ...target } },
  edges: [{ kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id', cap: { t: level } }, { kind: '권한', from: 'id', to: 't', level }],
})
const factOf = (g: JudgeGraph, credentialExtent?: Map<string, 'some' | 'wide' | 'all'>) => {
  const j = judge(g)
  return assemble(g, j.threats, j.trace, undefined, undefined, credentialExtent).find(x => x.target === 't' && x.primaryType !== '추적성 상실')!
}
/** 자기 계정으로 봇을 부르는 사람: 특정 사람, 호출(읽기), 평소대로, 고정 신원만 남음 */
const CALL = { spot: 'member', need: 'read', effort: 'usual', recorded: false, outside: false }

test('사실값: 봇으로 얻은 쓰기는 호출 길 하나, 대상 하나면 범위 조금, 등급 값은 싣지 않음', () => {
  const t = factOf(hook('write'))
  assert.deepEqual(t.entries, [CALL])
  assert.equal(t.extent, 'some')
  assert.ok(!('severity' in t) && !('severityFactors' in t))
})

test('사실값: 호출자가 감사 로그에 남으면 recorded', () => {
  assert.deepEqual(factOf(hook('write', { cls: 'content' }, {}, { audit: 'caller_recorded' })).entries, [{ ...CALL, recorded: true }])
})

test('사실값: 들어가는 자리나 대상의 SaaS 감사 로그를 AEGI 가 수집하면 logged', () => {
  const g = hook('write', { cls: 'content' })
  g.nodes.t = { ...g.nodes.t, provider: 's' }
  assert.deepEqual(factOf(g).entries, [CALL])
  assert.deepEqual(factOf({ ...g, logged: new Set(['s']) }).entries, [{ ...CALL, logged: true }])
  // 수집하지 않는 SaaS 면 그대로
  assert.deepEqual(factOf({ ...g, logged: new Set(['other']) }).entries, [CALL])
})

test('사실값: 조직 밖 사람과 조직 경계를 모르는 사람은 outside, 확실성은 따로', () => {
  const out = factOf(hook('write', { cls: 'content' }, { org: 'out' }))
  assert.deepEqual(out.entries, [{ ...CALL, outside: true }])
  const unknown = factOf(hook('write', { cls: 'content' }, { org: 'unknown' }))
  assert.equal(unknown.certainty, '미확정')
  assert.deepEqual(unknown.entries, out.entries)
})

test('사실값: 범위는 대상 하나 조금, 같은 SaaS 여럿 넓게, SaaS 둘 이상 전부, 그릇 하나 중간', () => {
  // 부르면 봇이 대상을 읽어 돌려준다(데이터 흐름)
  const read = (targets: Record<string, string | undefined>): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, ...Object.fromEntries(Object.entries(targets).map(([k, provider]) => [k, { kind: 'res' as const, cls: 'content' as const, provider }])) },
    edges: [{ kind: '호출', from: 'p', to: 'hook' }, ...Object.keys(targets).map(k => ({ kind: '데이터 흐름' as const, from: k, to: 'hook' }))],
  })
  const ext = (g: JudgeGraph) => { const j = judge(g); return assemble(g, j.threats, j.trace).filter(x => x.primaryType === '비인가 접근').map(x => x.extent) }
  assert.deepEqual(ext(read({ t: 'a' })), ['some'])
  assert.deepEqual(ext(read({ t: 'a', u: 'a' })), ['wide', 'wide'])
  assert.deepEqual(ext(read({ t: 'a', u: 'b' })), ['all', 'all'])
  // 그릇(범위 아래 객체가 있는 대상) 하나는 중간
  const box = read({ t: 'a' })
  box.nodes.c = { kind: 'res', cls: 'content', provider: 'a', owner: 'p' }
  box.edges.push({ kind: '범위', from: 'c', to: 't' })
  assert.deepEqual(ext(box), ['mid'])
  // 아래 객체가 따로 없어도 그릇으로 보는 대상(메일 외부 전달의 메일함)도 중간
  const held = hook('write', { cls: 'content' })
  held.nodes.t = { ...held.nodes.t, holds: true }
  assert.equal(factOf(held).extent, 'mid')
})

test('사실값: 연동 지점 신원이 테넌트에 걸린 권한으로 닿으면 범위 전부', () => {
  const g = (to: 'ws' | 't'): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, ws: { kind: 'tenant' }, t: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '범위', from: 't', to: 'ws' }, { kind: '권한', from: 'id', to, level: 'write' }],
  })
  assert.equal(factOf(g('ws')).extent, 'all')
  assert.equal(factOf(g('t')).extent, 'some')
})

test('사실값: 대상이 자격증명이면 범위를 피해 범위와 견줘 넓은 쪽', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, t: { kind: 'identity', credential: true } },
    edges: [{ kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 't', level: 'write' }],
  }
  assert.equal(factOf(g).extent, 'some')
  assert.equal(factOf(g, new Map([['t', 'all']])).extent, 'all')
})

test('사실값: 부르는 자리가 특정 채널이면 member, 조직 전원이 그 채널에서 부를 수 있어야 org', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, ch: { kind: 'res', cls: 'content' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, t: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '권한', from: 'p', to: 'ch', level: 'write' }, { kind: '호출', from: 'ch', to: 'hook' },
      { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 't', level: 'write' },
    ],
  }
  assert.deepEqual(factOf(g).entries, [CALL])
  // 조직 전원이 채널을 읽기만 하면 부를 수 없어 특정 구성원(2026-11-19 결정)
  const seen: JudgeGraph = { nodes: { ...g.nodes, org: { kind: 'tenant' } }, edges: [...g.edges, { kind: '권한', from: 'org', to: 'ch', level: 'read' }] }
  assert.equal(factOf(seen).entries[0].spot, 'member')
  // 조직 전원이 채널에 쓸 수 있으면(부르는 데 필요한 수준) 조직 전원
  const open: JudgeGraph = { nodes: { ...g.nodes, org: { kind: 'tenant' } }, edges: [...g.edges, { kind: '권한', from: 'org', to: 'ch', level: 'write' }] }
  assert.equal(factOf(open).entries[0].spot, 'org')
  // 허용 호출자가 정해진 호출은 조직 전원이 있어도 특정 구성원
  const gated: JudgeGraph = { ...open, edges: open.edges.map(e => (e.kind === '호출' ? { ...e, gate: ['p'] } : e)) }
  assert.equal(factOf(gated).entries[0].spot, 'member')
})

test('사실값: 그룹이 부르는 자리는 조직 전원이 그 그룹을 읽을 수 있어도 그 구성원(member)', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, grp: { kind: 'group' }, org: { kind: 'tenant' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, t: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '소속', from: 'p', to: 'grp' }, { kind: '호출', from: 'grp', to: 'hook' }, { kind: '권한', from: 'org', to: 'grp', level: 'read' },
      { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 't', level: 'write' },
    ],
  }
  assert.deepEqual(factOf(g).entries, [CALL])
})

test('사실값: 호출자를 남기는 자동화라도 부르는 자리에 파생으로 섰으면 그 사람이 남지 않음', () => {
  // p 가 봇 b 를 부르고, b 신원이 채널 ch 에 쓰고, ch 의 글이 w 를 부른다. w 가 남기는 호출자는 b 신원
  const g: JudgeGraph = {
    nodes: {
      p: { kind: 'person' }, b: { kind: 'auto' }, bid: { kind: 'identity' }, ch: { kind: 'res', cls: 'content' },
      w: { kind: 'auto', audit: 'caller_recorded' }, wid: { kind: 'identity' }, t: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '호출', from: 'p', to: 'b' }, { kind: '실행 신원', from: 'b', to: 'bid' }, { kind: '권한', from: 'bid', to: 'ch', level: 'write' },
      { kind: '호출', from: 'ch', to: 'w' }, { kind: '실행 신원', from: 'w', to: 'wid' }, { kind: '권한', from: 'wid', to: 't', level: 'write' },
    ],
  }
  assert.ok(factOf(g).entries.every(e => !e.recorded))
  // 같은 사람이 ch 에 직접 쓰면 w 가 그 사람을 남긴다
  const self: JudgeGraph = { ...g, edges: [...g.edges, { kind: '권한', from: 'p', to: 'ch', level: 'write' }] }
  assert.ok(factOf(self).entries.some(e => e.recorded))
})

test('사실값: 읽기와 쓰기가 다른 단계에서 와 합친 행은 두 길을 모두 실음', () => {
  // 읽기는 조직 전원이 부르는 데이터 흐름, 쓰기는 자동화 편집. 경로는 자동화 편집(단계 차례가 앞섬)
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, ws: { kind: 'tenant' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, t: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '소속', from: 'p', to: 'ws' }, { kind: '호출', from: 'ws', to: 'hook' }, { kind: '데이터 흐름', from: 't', to: 'hook' },
      { kind: '권한', from: 'p', to: 'hook', level: 'write' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 't', level: 'write' },
    ],
  }
  const j = judge(g)
  const row = j.threats.find(x => x.person === 'p' && x.target === 't')!
  assert.deepEqual(row.entries.map(l => [l.spot, l.need, l.effort]).sort(), [['member', 'write', 'edit'], ['org', 'read', 'usual']])
  assert.deepEqual(factOf(g).entries.map(l => [l.spot, l.need, l.effort]).sort(), [['member', 'write', 'edit'], ['org', 'read', 'usual']])
})

test('사실값: 추적성 상실도 길과 범위를 싣고, 사유는 얻는 일(쓰기 이상, 읽기)', () => {
  // 조직 전원이 부르는 명령
  const r = judge(g)
  const tr = assemble(g, r.threats, r.trace).find(t => t.primaryType === '추적성 상실')!
  assert.deepEqual(tr.entries, [{ ...CALL, spot: 'org' }])
  // 봇 신원이 저장소와 문서 두 대상에 닿아 넓게
  assert.equal(tr.extent, 'wide')
  assert.deepEqual(tr.reasons, ['쓰기 이상'])
  // 감사 로그 값이 없어도 확정(2026-11-30 결정). 약한 사슬로만 닿으면 미확정
  assert.equal(tr.certainty, '확정')
  const g2: JudgeGraph = { ...g, edges: g.edges.map(e => (e.kind === '실행 신원' ? { ...e, chainUnsure: ['identity_link_weak'] } : e)) }
  const r2 = judge(g2)
  assert.equal(assemble(g2, r2.threats, r2.trace).find(t => t.primaryType === '추적성 상실')!.certainty, '미확정')
})

test('사실값: 자원 안 자격증명을 꺼내 쓰는 길은 extract', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, box: { kind: 'res', cls: 'content' }, c: { kind: 'identity', credential: true }, t: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'box', level: 'read' }, { kind: '범위', from: 'c', to: 'box' }, { kind: '권한', from: 'c', to: 't', level: 'write' }],
  }
  assert.deepEqual(factOf(g).entries, [{ ...CALL, effort: 'extract' }])
})

test('사실값: 자동화를 고쳐 얻은 쓰기는 쓰기가 필요하고 edit', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, t: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'hook', level: 'write' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 't', level: 'write' }],
  }
  assert.deepEqual(factOf(g).entries, [{ ...CALL, need: 'write', effort: 'edit' }])
})

test('사실값: 누구나 노드는 anyone, 계정 없이', () => {
  const g = hook('write')
  g.nodes['@everyone'] = { kind: 'person', org: 'out', multi: 2 }
  g.edges.push({ kind: '호출', from: '@everyone', to: 'hook' })
  assert.ok(factOf(g).entries.some(e => e.spot === 'anyone' && e.need === 'none'))
})

test('위 범위의 쓰기 판정이 아래 대상의 관리 판정을 가리지 않음', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, s: { kind: 'res', cls: 'content' }, t: { kind: 'res', cls: 'control' } },
    edges: [
      { kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id', cap: { s: 'write', t: 'admin' } },
      { kind: '범위', from: 't', to: 's' }, { kind: '권한', from: 'id', to: 's', level: 'write' }, { kind: '권한', from: 'id', to: 't', level: 'admin' },
    ],
  }
  const j = judge(g)
  assert.ok(j.threats.some(x => x.target === 't' && x.level === 'admin'), JSON.stringify(j.threats.map(x => [x.target, x.level])))
})

const usual = { spot: 'member' as const, need: 'read' as const, effort: 'usual' as const, recorded: false, outside: false }
const judged = (certainty: '확정' | '미확정', flags: string[], types = ['권한 상승']): JudgedThreat => {
  const level = flags.includes('관리') ? 'admin' : flags.includes('게시 전용') ? 'post' : 'write'
  return { person: 'p', target: 't', types, certainty, flags, point: 'hook', hops: [], entries: [usual], extent: 'some', level, dim: 'w',
    access: { base: [0, 0], direct: [0, 0], derived: [0, level === 'admin' ? 3 : 2] } }
}
const one: JudgeGraph = { nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, t: { kind: 'res', cls: 'content' } }, edges: [] }

test('사실값: 여러 판정의 같은 길은 한 번, 범위는 넓은 쪽, 미확정 판정의 관리도 사유에 넣음', () => {
  const edit = { spot: 'admin' as const, need: 'admin' as const, effort: 'edit' as const, recorded: true, outside: false }
  const t = assemble(one, [
    { ...judged('확정', ['실행 신원']), entries: [usual, edit] },
    { ...judged('미확정', ['관리', '실행 신원', '호출자 모름']), entries: [usual], extent: 'all' },
  ], [])[0]
  assert.equal(t.certainty, '확정')
  assert.deepEqual(t.entries, [usual, edit])
  assert.equal(t.extent, 'all')
  assert.ok(t.reasons.includes('관리'))
})

test('대표 유형은 데이터 반출, 권한 상승, 비인가 접근, 추적성 상실 순(2026-11-19 결정)', () => {
  const t = (types: string[]) => assemble(one, [{ ...judged('확정', []), types }], [])[0].primaryType
  assert.equal(t(['비인가 접근', '권한 상승']), '권한 상승')
  assert.equal(t(['비인가 접근', '데이터 반출', '권한 상승']), '데이터 반출')
  assert.equal(t(['비인가 접근']), '비인가 접근')
})

// Access Gap 벤 (2026-11-17 결정): 위협 하나에 벤 하나, 판정 값을 그대로 쓴다
test('Access Gap: 권한 없는 접근자와 권한 초과 접근자, 직접 권한만 있는 사람', () => {
  const g2: JudgeGraph = { ...g, edges: [...g.edges, { kind: '권한', from: 'b', to: 'repo', level: 'read' }] }
  const j = judge(g2)
  const repo = assemble(g2, j.threats, j.trace, undefined, j).find(t => t.target === 'repo')!
  assert.deepEqual(repo.accessGap, {
    directCount: 2, derivedCount: 2, unauthorized: 1, excess: 1,
    people: [
      { person: 'a', direct: null, derived: '쓰기', gained: ['쓰기'], certainty: '확정', derivedAccounts: ['a'] },
      { person: 'b', direct: '읽기', derived: '쓰기', gained: ['쓰기'], certainty: '확정', directAccounts: ['b'], derivedAccounts: ['b'] },
      { person: 'owner', direct: '쓰기', derived: null, gained: [], directAccounts: ['owner'] },
    ],
  })
  // 추적성 상실은 벤이 없다
  assert.ok(!assemble(g2, j.threats, j.trace, undefined, j).find(t => t.primaryType === '추적성 상실')!.accessGap)
})

test('Access Gap: 승인된 조직 밖 사람은 파생 접근 원에 승인됨으로 두고 수에서 뺌', () => {
  const g3: JudgeGraph = {
    nodes: { a: { kind: 'person' }, ext: { kind: 'person', org: 'out', approved: 'customer' }, ws: { kind: 'tenant' }, flow: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '소속', from: 'a', to: 'ws' }, { kind: '소속', from: 'ext', to: 'ws' }, { kind: '호출', from: 'ws', to: 'flow' }, { kind: '데이터 흐름', from: 'doc', to: 'flow' }],
  }
  const j = judge(g3)
  assert.ok(!j.threats.some(t => t.person === 'ext'))
  const doc = assemble(g3, j.threats, j.trace, undefined, j).find(t => t.target === 'doc')!
  assert.equal(doc.accessGap?.unauthorized, 1)
  assert.equal(doc.accessGap?.derivedCount, 2)
  assert.deepEqual(doc.accessGap?.people.find(p => p.person === 'ext'), { person: 'ext', direct: null, derived: '읽기', gained: ['읽기'], certainty: '확정', excluded: '승인됨', derivedAccounts: ['ext'] })
})

test('Access Gap: 신규 권한 없이 닿는 사람은 파생 접근 원에만 두고 수에 넣지 않음', () => {
  const g4: JudgeGraph = { nodes: { ...g.nodes, c: { kind: 'person' } }, edges: [...g.edges, { kind: '소속', from: 'c', to: 'ws' }, { kind: '권한', from: 'c', to: 'repo', level: 'admin' }] }
  const j = judge(g4)
  const repo = assemble(g4, j.threats, j.trace, undefined, j).find(t => t.target === 'repo')!
  assert.deepEqual(repo.accessGap?.people.find(p => p.person === 'c'), { person: 'c', direct: '관리', derived: '쓰기', gained: [], certainty: '확정', directAccounts: ['c'], derivedAccounts: ['c'] })
  assert.equal(repo.accessGap?.derivedCount, 3)
  assert.equal(repo.accessGap?.unauthorized, 2)
  assert.equal(repo.accessGap?.excess, 0)
})

// 2026-11-17 적대적 검증이 찾은 Access Gap 결함 재현
test('Access Gap: 벤마다 그 연동 지점, 그 차원의 파생 수준만', () => {
  // 데이터 흐름으로 proj 를 읽고(flow), 실행 신원으로 proj 를 쓴다(wf). 두 벤은 자기 지점의 수준만 본다
  const gx: JudgeGraph = {
    nodes: { p: { kind: 'person' }, flow: { kind: 'auto' }, wf: { kind: 'auto' }, id: { kind: 'identity' }, proj: { kind: 'res', cls: 'content' }, out: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'p', to: 'flow' }, { kind: '데이터 흐름', from: 'proj', to: 'flow' }, { kind: '데이터 흐름', from: 'flow', to: 'out' },
      { kind: '호출', from: 'p', to: 'wf' }, { kind: '실행 신원', from: 'wf', to: 'id', cap: { proj: 'write' } }, { kind: '권한', from: 'id', to: 'proj', level: 'write' },
    ],
  }
  const j = judge(gx)
  const ts = assemble(gx, j.threats, j.trace, undefined, j)
  const at = (point: string) => ts.find(t => t.point === point && t.target === 'proj')!.accessGap!.people.find(x => x.person === 'p')
  assert.deepEqual(at('flow'), { person: 'p', direct: null, derived: '읽기', gained: ['읽기'], certainty: '미확정', derivedAccounts: ['p'] })
  assert.deepEqual(at('wf'), { person: 'p', direct: null, derived: '쓰기', gained: ['쓰기'], certainty: '확정', derivedAccounts: ['p'] })
})

test('Access Gap: 누구나 공유 읽기가 있는 대상의 조직 밖 사람 파생 읽기도 셈, 누구나 공유는 직접 권한 원 밖', () => {
  const gx: JudgeGraph = {
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, ext: { kind: 'person', org: 'out' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '권한', from: '@everyone', to: 'doc', level: 'read' }, { kind: '호출', from: 'ext', to: 'bot' },
      { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'read' } }, { kind: '권한', from: 'id', to: 'doc', level: 'read' }, { kind: '데이터 흐름', from: 'doc', to: 'bot' },
    ],
  }
  const j = judge(gx)
  assert.ok(j.threats.some(t => t.person === 'ext' && t.types.includes('비인가 접근') && t.certainty === '확정' && t.external))
  const gap = assemble(gx, j.threats, j.trace, undefined, j).find(t => t.point === 'bot' && t.target === 'doc')!.accessGap!
  assert.equal(gap.unauthorized, 1)
  assert.equal(gap.directCount, 0)
  assert.deepEqual(gap.people, [{ person: 'ext', direct: null, derived: '읽기', gained: ['읽기'], certainty: '확정', derivedAccounts: ['ext'] }])
})

test('Access Gap: 누구나 공유로만 직접 읽는 사람은 권한 초과 접근자, 직접 권한 원 밖(publicOnly)', () => {
  const gx: JudgeGraph = {
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '권한', from: '@everyone', to: 'doc', level: 'read' }, { kind: '호출', from: 'p', to: 'bot' },
      { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' } }, { kind: '권한', from: 'id', to: 'doc', level: 'write' },
    ],
  }
  const j = judge(gx)
  const gap = assemble(gx, j.threats, j.trace, undefined, j).find(t => t.point === 'bot' && t.target === 'doc')!.accessGap!
  assert.equal(gap.excess, 1)
  assert.equal(gap.directCount, 0)
  assert.deepEqual(gap.people, [{ person: 'p', direct: '읽기', derived: '쓰기', gained: ['쓰기'], certainty: '확정', publicOnly: true, derivedAccounts: ['p'] }])
})

// 2026-11-20: 벤 사람마다 실제로 닿는 계정(대시보드가 그 계정의 SaaS 로고를 단다). 대표 계정이 아니라 권한을 받은 계정, 경로를 시작한 계정
test('Access Gap: 사람마다 직접 권한 계정과 파생 접근 계정, 같은 사람의 다른 계정이면 그 계정', () => {
  const gx: JudgeGraph = {
    nodes: {
      a1: { kind: 'person', same: ['a2'] }, a2: { kind: 'person', same: ['a1'] }, x: { kind: 'person' },
      ws: { kind: 'tenant' }, flow: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '소속', from: 'a2', to: 'ws' }, { kind: '소속', from: 'x', to: 'ws' }, { kind: '호출', from: 'ws', to: 'flow' }, { kind: '데이터 흐름', from: 'doc', to: 'flow' },
      { kind: '권한', from: 'a1', to: 'doc', level: 'read' },
    ],
  }
  const j = judge(gx)
  const gap = assemble(gx, j.threats, j.trace, undefined, j).find(t => t.target === 'doc')!.accessGap!
  // 사람 키는 대표 계정 a1. 직접 권한은 a1 이 받았고 파생 접근은 ws 에 소속된 a2 로 시작한다
  assert.deepEqual(gap.people.find(p => p.person === 'a1'), { person: 'a1', direct: '읽기', derived: '읽기', gained: [], certainty: '확정', directAccounts: ['a1'], derivedAccounts: ['a2'] })
  assert.deepEqual(gap.people.find(p => p.person === 'x')?.derivedAccounts, ['x'])
})

test('Access Gap: 제외 행 사람도 파생 접근 계정, 직접 권한만 있는 사람은 직접 권한 계정만', () => {
  const g3: JudgeGraph = {
    nodes: { a: { kind: 'person' }, ext: { kind: 'person', org: 'out', approved: 'customer' }, own: { kind: 'person' }, ws: { kind: 'tenant' }, flow: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '소속', from: 'a', to: 'ws' }, { kind: '소속', from: 'ext', to: 'ws' }, { kind: '호출', from: 'ws', to: 'flow' }, { kind: '데이터 흐름', from: 'doc', to: 'flow' }, { kind: '권한', from: 'own', to: 'doc', level: 'write' }],
  }
  const j = judge(g3)
  const gap = assemble(g3, j.threats, j.trace, undefined, j).find(t => t.target === 'doc')!.accessGap!
  assert.deepEqual(gap.people.find(p => p.person === 'ext')?.derivedAccounts, ['ext'])
  const own = gap.people.find(p => p.person === 'own')!
  assert.deepEqual(own.directAccounts, ['own'])
  assert.equal(own.derivedAccounts, undefined)
})

test('Access Gap 집계: 신규 권한이 있고 제외되지 않은 사람을 위협을 건너 한 번, 한 곳이라도 확정이면 확정', async () => {
  const { gapSummary } = await import('../../src/detection/threat/threatGap')
  const p = (person: string, gained: ('읽기' | '쓰기' | '관리')[], certainty: '확정' | '미확정', excluded?: '관리자' | '승인됨') =>
    ({ person, direct: null, derived: '쓰기' as const, gained, certainty, ...(excluded ? { excluded } : {}) })
  const gap = (people: ReturnType<typeof p>[]) => ({ accessGap: { directCount: 0, derivedCount: people.length, unauthorized: 0, excess: 0, people } })
  assert.deepEqual(gapSummary([
    gap([p('a', ['쓰기'], '미확정'), p('b', ['읽기'], '미확정')]),
    gap([p('a', ['쓰기'], '확정'), p('c', ['쓰기'], '확정', '관리자')]),
    gap([p('d', [], '확정'), p('c', ['읽기'], '확정', '승인됨')]),
    {},
  ]), { people: 2, peopleConfirmed: 1, peopleUnconfirmed: 1, threats: 2 })
})

// 공통 상위 범위가 없는 대상들은 그 SaaS 의 테넌트가 하나뿐일 때 테넌트 하나로 묶는다(#145)
test('범위 부모 없는 대상은 한 SaaS 테넌트로 묶고, 테넌트가 둘이면 묶지 않는다', () => {
  const build = (tenants: string[]): JudgeGraph => ({
    nodes: {
      a: { kind: 'person' }, ws: { kind: 'tenant', provider: 'gws' }, cmd: { kind: 'auto', provider: 'gws' }, bot: { kind: 'identity', provider: 'salesforce' },
      ps1: { kind: 'res', cls: 'control', provider: 'salesforce' }, ps2: { kind: 'res', cls: 'control', provider: 'salesforce' },
      ...Object.fromEntries(tenants.map(t => [t, { kind: 'tenant' as const, provider: 'salesforce' }])),
    },
    edges: [
      { kind: '소속', from: 'a', to: 'ws' }, { kind: '호출', from: 'ws', to: 'cmd' }, { kind: '실행 신원', from: 'cmd', to: 'bot' },
      { kind: '권한', from: 'bot', to: 'ps1', level: 'admin' }, { kind: '권한', from: 'bot', to: 'ps2', level: 'admin' },
    ],
  })
  const one = build(['sf'])
  const r1 = judge(one)
  const t1 = assemble(one, r1.threats, r1.trace).filter(t => t.point === 'cmd' && t.primaryType !== '추적성 상실')
  assert.equal(t1.length, 1)
  assert.equal(t1[0].target, 'sf')
  assert.deepEqual(t1[0].targets, ['ps1', 'ps2'])
  const two = build(['sf', 'sf2'])
  const r2 = judge(two)
  const t2 = assemble(two, r2.threats, r2.trace).filter(t => t.point === 'cmd' && t.primaryType !== '추적성 상실')
  assert.deepEqual(t2.map(t => t.target).sort(), ['ps1', 'ps2'])
})
