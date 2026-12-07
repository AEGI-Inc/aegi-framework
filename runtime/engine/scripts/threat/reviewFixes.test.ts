// 적대적 검증(2026-11-12)이 찾은 결함 재현 시험
import test from 'node:test'
import assert from 'node:assert/strict'
import { HIDDEN, judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { addCuts } from '../../src/detection/threat/cuts'
import { assemble } from '../../src/detection/threat/assemble'
import { runAsTargets } from '../../src/detection/threat/fromIndex'
import type { VocabEdge } from '../../src/detection/threat/vocabulary'

const rows = (g: JudgeGraph) => judge(g).threats.map(t => `${t.person}|${t.target}|${t.types.join('+')}|${t.certainty}`).sort()

test('같은 사람 계정 셋은 한 사람으로 한 번만, 진입 간선은 실제 계정에서', () => {
  const g: JudgeGraph = {
    nodes: {
      p: { kind: 'person', same: ['p2'] }, p2: { kind: 'person', same: ['p3'] }, p3: { kind: 'person' },
      a: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' },
    },
    edges: [{ kind: '권한', from: 'p3', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'write' }],
  }
  const r = judge(g).threats.filter(t => t.target === 'repo')
  assert.equal(r.length, 1)
  assert.equal(r[0].person, 'p')
  assert.deepEqual(r[0].entry, { kind: '권한', from: 'p3', to: 'a', need: 'w' })
})

// 2026-11-20: gcp 계정(im:gcp:…)이 Link 에 붙자 키가 앞서 대표가 바뀌어 다른 SaaS 접근 표 행의 사람 키가 바뀌었다
test('같은 사람의 대표는 허브 계정이 먼저, 허브가 없으면 가장 작은 키. 판정은 대표와 상관없이 같다', () => {
  const graph = (hub?: string): JudgeGraph => ({
    nodes: {
      p: { kind: 'person', same: ['p2'] }, p2: { kind: 'person', same: ['p3'] }, p3: { kind: 'person', ...(hub === 'p3' ? { hub: true as const } : {}) },
      a: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' },
    },
    edges: [{ kind: '권한', from: 'p3', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'write' }],
  })
  const plain = judge(graph()), hub = judge(graph('p3'))
  assert.deepEqual(plain.threats.map(t => t.person), ['p'])
  assert.deepEqual(hub.threats.map(t => t.person), ['p3'])
  assert.deepEqual(hub.accountsOf('p3'), ['p', 'p2', 'p3'])
  const strip = (j: typeof plain) => j.threats.map(t => ({ ...t, person: undefined }))
  assert.deepEqual(strip(hub), strip(plain))
})

test('같은 사람 연결이 이행적이고 한쪽에만 적혀도 서로 다른 사람 계정으로 보지 않음', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, p2: { kind: 'person', same: 'p' }, p3: { kind: 'person', same: 'p2' }, bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'p3', level: 'admin' }],
  }
  assert.deepEqual(rows(g), [])
})

test('수준 모르는 직접 권한 뒤의 파생 읽기는 미확정 비인가 접근', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, doc: { kind: 'res', cls: 'content' }, s: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'doc' }, { kind: '데이터 흐름', from: 'doc', to: 's' }, { kind: '권한', from: 'p', to: 's', level: 'read' }],
  }
  assert.deepEqual(rows(g), ['p|doc|비인가 접근|미확정'])
})

test('자동화 설정을 파생으로 읽는 것만으로는 자동화로 들어간 데이터를 못 봄', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, b: { kind: 'auto' }, id: { kind: 'identity' }, y: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' }, sink: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'b', level: 'write' }, { kind: '실행 신원', from: 'b', to: 'id' }, { kind: '권한', from: 'id', to: 'y', level: 'read' },
      { kind: '데이터 흐름', from: 'doc', to: 'y' }, { kind: '데이터 흐름', from: 'y', to: 'sink' }],
  }
  assert.ok(!rows(g).some(r => r.startsWith('p|doc|')))
})

test('내보내는 흐름이 있는 자동화의 호출자 읽기는 결과 반환 모름으로 미확정', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, bot: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' }, log: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '호출', from: 'q', to: 'bot' }, { kind: '데이터 흐름', from: 'doc', to: 'bot' }, { kind: '데이터 흐름', from: 'bot', to: 'log' }],
  }
  assert.deepEqual(rows(g), ['p|doc|비인가 접근|미확정', 'q|doc|비인가 접근|미확정'])
  const t = judge(g).threats.find(x => x.person === 'p')!
  assert.ok(t.flags.includes('결과 반환 모름'))
})

test('조치 지점 확인은 위 객체 묶기에 가려지지 않음', () => {
  const g: JudgeGraph = {
    nodes: {
      p: { kind: 'person' }, a1: { kind: 'auto' }, a2: { kind: 'auto' }, id1: { kind: 'identity' }, id2: { kind: 'identity' },
      R: { kind: 'res', cls: 'content' }, c1: { kind: 'res', cls: 'content' },
    },
    edges: ([{ kind: '범위', from: 'c1', to: 'R' }, { kind: '데이터 흐름', from: 'R', to: 'a1' },
      { kind: '호출', from: 'p', to: 'a1' }, { kind: '실행 신원', from: 'a1', to: 'id1' }, { kind: '권한', from: 'id1', to: 'c1', level: 'write' },
      { kind: '호출', from: 'p', to: 'a2' }, { kind: '실행 신원', from: 'a2', to: 'id2' }, { kind: '권한', from: 'id2', to: 'R', level: 'write' }] as JudgeGraph['edges']).map(e => ({ ...e, revocable: true })),
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true })
  // a1 로 c1 에 쓰는 위협은 다른 경로(a2 로 R 아래 c1)가 남아 a1 쪽 간선 하나로는 안 닫힘
  const t = threats.find(x => x.point === 'a1' && x.targets.includes('c1'))
  assert.ok(t, 'a1 경유 c1 위협이 a2 경유 R 위협에 가려지지 않음')
  for (const c of (t.cuts ?? []).filter(c => !c.with)) assert.equal(c.verified, false, `${c.at.kind} ${c.at.from} ${c.at.to}`)
})

test('여러 신원 중 대상에 닿는 신원으로 경로를 그림', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, bot: { kind: 'auto' }, botid: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' }, cfg: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'botid' }, { kind: '권한', from: 'botid', to: 'repo', level: 'write' },
      { kind: '실행 신원', from: 'bot', to: 'bot' }, { kind: '권한', from: 'bot', to: 'cfg', level: 'admin' }],
  }
  const t = judge(g).threats.find(x => x.target === 'cfg')!
  assert.deepEqual(t.hops, [{ kind: '실행 신원', from: 'bot', to: 'bot' }, { kind: '권한', from: 'bot', to: 'cfg' }])
})

test('담는 객체 관리: 손자 내용도 보면 사유 「아래 내용 읽기」, 공개 의도 내용은 뺌. 쓰기가 있던 사람은 권한 상승과 비인가 접근', () => {
  const g = (pub: boolean, wrote = false): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, ch: { kind: 'res', cls: 'control' }, sub: { kind: 'res', cls: 'control' },
      msg: { kind: 'res', cls: 'content', ...(pub ? { public_by_design: true } : {}) } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { ch: 'admin' } }, { kind: '권한', from: 'id', to: 'ch', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 'sub', to: 'ch' }, { kind: '범위', from: 'msg', to: 'sub' },
      ...(wrote ? [{ kind: '권한' as const, from: 'p', to: 'ch', level: 'write' as const, appliesTo: ['none'] }] : [])],
  })
  const ch = (x: JudgeGraph) => judge(x).threats.filter(t => t.person === 'p' && t.target === 'ch').map(t => `${t.types.join('+')}|${t.certainty}|${t.flags.includes(HIDDEN)}`)
  assert.deepEqual(ch(g(false)), ['비인가 접근|확정|true'])
  assert.deepEqual(ch(g(true)), ['비인가 접근|확정|false'])
  assert.deepEqual(ch(g(false, true)), ['권한 상승+비인가 접근|확정|true'])
  assert.deepEqual(ch(g(true, true)), ['권한 상승|확정|false'])
})

test('읽기와 쓰기가 다른 경로에서 오면 연동 지점마다 따로, 확실성도 따로', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, flow: { kind: 'auto' }, wf: { kind: 'auto' }, id: { kind: 'identity' }, proj: { kind: 'res', cls: 'content' }, out: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'flow' }, { kind: '데이터 흐름', from: 'proj', to: 'flow' }, { kind: '데이터 흐름', from: 'flow', to: 'out' },
      { kind: '호출', from: 'p', to: 'wf' }, { kind: '실행 신원', from: 'wf', to: 'id', cap: { proj: 'write' } }, { kind: '권한', from: 'id', to: 'proj', level: 'write' }],
  }
  const r = judge(g).threats.filter(t => t.target === 'proj').map(t => `${t.point}|${t.types.join('+')}|${t.certainty}`).sort()
  assert.deepEqual(r, ['flow|비인가 접근|미확정', 'wf|비인가 접근|확정'])
})

test('승인 행이 바뀌면 스냅샷 id 가 바뀜, 행 순서와는 상관없음', async () => {
  const { approvalsSha256 } = await import('../loader/engine')
  const { snapshotIdOf } = await import('../loader/snapshot')
  const a = { list: 'destination' as const, kind: 'domain' as const, target: 'partner.test', source: 'customer' as const }
  const b = { list: 'public' as const, kind: 'object' as const, target: 'doc', source: 'graph' as const }
  assert.equal(approvalsSha256([a, b]), approvalsSha256([b, a]))
  const base = snapshotIdOf('2026-11-12T00:00:00Z', 'd'.repeat(64), 'e'.repeat(64))
  assert.notEqual(snapshotIdOf('2026-11-12T00:00:00Z', 'd'.repeat(64), 'e'.repeat(64), approvalsSha256([a])), base)
  assert.equal(snapshotIdOf('2026-11-12T00:00:00Z', 'd'.repeat(64), 'e'.repeat(64), undefined), base)
})

test('주소로 등록한 공개 의도는 그 주소 계정의 메일함에 붙음', async () => {
  const { applyApprovals } = await import('../../src/detection/threat/approvals')
  const g: JudgeGraph = { nodes: { acct: { kind: 'person' }, 'mail:acct': { kind: 'res', cls: 'content' } }, edges: [] }
  const graph = { objectsByKey: new Map([['acct', { canonical: { properties: { primaryEmail: 'Team@Corp.test' } } }]]) } as never
  applyApprovals(g, [{ list: 'public', kind: 'address', target: 'team@corp.test', source: 'customer' }], graph)
  assert.ok(g.nodes['mail:acct'].public_by_design)
})

test('같은 연동 지점에서 확정 읽기와 미확정 쓰기의 유형이 다르면 쓰기 유형은 미확정으로 따로 남음', () => {
  // r 은 조직 밖 받는 사람. bot 이 doc 을 조직 밖 box 로 옮기고(확정 데이터 반출), r 은 호출자를 확인 못 한 호출로 bot 을 불러 doc 을 고친다(미확정 비인가 접근과 데이터 반출)
  const g: JudgeGraph = {
    nodes: { r: { kind: 'person', org: 'out' }, own: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' },
      box: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [{ kind: '권한', from: 'own', to: 'doc', level: 'admin' }, { kind: '권한', from: 'r', to: 'box', level: 'admin' },
      { kind: '데이터 흐름', from: 'doc', to: 'box', via: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' } }, { kind: '권한', from: 'id', to: 'doc', level: 'write' },
      { kind: '호출', from: 'r', to: 'bot', uncertain: ['호출자 모름'] }],
  }
  const j = judge(g)
  assert.deepEqual(j.threats.filter(x => x.target === 'doc').map(x => `${x.point}|${x.types.join('+')}|${x.certainty}`).sort(), ['bot|데이터 반출+비인가 접근|미확정', 'bot|데이터 반출|확정'])
  const [t] = assemble(g, j.threats, j.trace).filter(x => x.target === 'doc')
  assert.equal(t.certainty, '확정')
  assert.equal(t.primaryType, '데이터 반출')
  assert.deepEqual(t.unconfirmedTypes, ['비인가 접근'])
  assert.deepEqual(t.subjects[0].unconfirmedTypes, ['비인가 접근'])
  assert.equal(t.subjects[0].outside, true)
})

test('한 사람에게 두 길이 있으면 간선 하나는 조치 지점이 아니고, 두 길을 함께 끊는 조합이 닫음', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, a1: { kind: 'auto' }, a2: { kind: 'auto' }, id1: { kind: 'identity' }, id2: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: ([{ kind: '호출', from: 'p', to: 'a1' }, { kind: '실행 신원', from: 'a1', to: 'id1' }, { kind: '권한', from: 'id1', to: 'repo', level: 'write' },
      { kind: '호출', from: 'p', to: 'a2' }, { kind: '실행 신원', from: 'a2', to: 'id2' }, { kind: '권한', from: 'id2', to: 'repo', level: 'write' }] as JudgeGraph['edges']).map(e => ({ ...e, revocable: true })),
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  addCuts(g, threats, { verify: true })
  const t = threats.find(x => x.point === 'a1')!
  assert.equal(t.cuts!.filter(c => !c.with).length, 0, '간선 하나로 닫히는 사람이 없다')
  const combo = t.cuts!.find(c => c.with)!
  assert.ok(combo.verified, '조합은 함께 지운 판정으로 닫힘')
  assert.equal(combo.with!.length, 1)
})

test('일부만 닫는 간선은 닫힌 사람 수와 남은 사람이 닿는 다른 연동 지점을 적음', () => {
  // p 는 a1 만, q 는 a1 과 a2 로 repo 에 쓴다. a1 의 간선은 p 만 닫고 q 는 a2 로 남는다
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, a1: { kind: 'auto' }, a2: { kind: 'auto' }, id1: { kind: 'identity' }, id2: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: ([{ kind: '호출', from: 'p', to: 'a1' }, { kind: '호출', from: 'q', to: 'a1' }, { kind: '실행 신원', from: 'a1', to: 'id1' }, { kind: '권한', from: 'id1', to: 'repo', level: 'write' },
      { kind: '호출', from: 'q', to: 'a2' }, { kind: '실행 신원', from: 'a2', to: 'id2' }, { kind: '권한', from: 'id2', to: 'repo', level: 'write' }] as JudgeGraph['edges']).map(e => ({ ...e, revocable: true })),
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  addCuts(g, threats, { verify: true })
  const t = threats.find(x => x.point === 'a1' && x.subjects.length === 2)!
  const runAs = t.cuts!.find(c => !c.with && c.at.kind === '실행 신원')!
  assert.equal(runAs.closes, 1)
  assert.equal(runAs.of, 2)
  assert.equal(runAs.verified, false)
  assert.deepEqual(runAs.remainVia, ['a2'])
})

test('게시만 하는 실행 신원으로 얻은 쓰기는 사유 「게시 전용」', () => {
  const g = (level: 'post' | 'write'): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 'ch', level }],
  })
  for (const [level, want] of [['post', true], ['write', false]] as const) {
    const j = judge(g(level))
    const t = assemble(g(level), j.threats, j.trace).find(x => x.target === 'ch' && x.primaryType !== '추적성 상실')!
    assert.equal(t.reasons.includes('게시 전용'), want, level)
  }
})

test('경로 간선에 근거 관계 키가 붙고, 상위 범위에 준 권한이면 그 범위 간선의 키', () => {
  const g: JudgeGraph = {
    // 폴더는 본인 객체라 대상이 아니고, 그 아래 문서만 대상. 권한 간선은 폴더에 있음
    nodes: { p: { kind: 'person' }, app: { kind: 'auto' }, id: { kind: 'identity' }, folder: { kind: 'res', cls: 'content', owner: 'p' }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'p', to: 'app', refs: [{ type: 'relation', id: 'rel:call' }] },
      { kind: '실행 신원', from: 'app', to: 'id', refs: [{ type: 'relation', id: 'rel:runas' }] },
      { kind: '권한', from: 'id', to: 'folder', level: 'write', refs: [{ type: 'observation', id: 'obs:grant' }] },
      { kind: '범위', from: 'doc', to: 'folder' },
    ],
  }
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.targets.includes('doc'))!
  const refs = Object.fromEntries(t.path.hops.map(h => [h.kind, h.refs]))
  assert.deepEqual(refs['실행 신원'], [{ type: 'relation', id: 'rel:runas' }])
  assert.deepEqual(refs['권한'], [{ type: 'observation', id: 'obs:grant' }])
})

test('그룹을 거친 권한 간선은 소속 간선과 그룹 권한 간선의 근거를 붙인다', () => {
  // 조직 밖 계정이 그룹 구성원으로 문서를 읽음(직접 공유). 경로 간선 권한 ext>doc 은 그래프에 직접 없음
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, grp: { kind: 'group' }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '소속', from: 'ext', to: 'grp', refs: [{ type: 'relation', id: 'rel:member' }] },
      { kind: '권한', from: 'grp', to: 'doc', level: 'read', refs: [{ type: 'relation', id: 'rel:read' }] },
    ],
  }
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.target === 'doc')!
  assert.deepEqual(t.path.hops[0].refs?.map(r => r.id), ['rel:member', 'rel:read'])
})

// 적대적 검증 11-12 재현
const hookGraph = (grants: { to: string; level: 'post' | 'write' }[], scopes: [string, string][] = [], extra: JudgeGraph['edges'] = []): JudgeGraph => {
  const nodes: JudgeGraph['nodes'] = { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' } }
  for (const k of new Set([...grants.map(x => x.to), ...scopes.flat()])) nodes[k] = { kind: 'res', cls: 'content' }
  return {
    nodes,
    edges: [
      { kind: '호출', from: 'p', to: 'hook' }, { kind: '실행 신원', from: 'hook', to: 'id' },
      ...grants.map(x => ({ kind: '권한' as const, from: 'id', to: x.to, level: x.level })),
      ...scopes.map(([c, par]) => ({ kind: '범위' as const, from: c, to: par })),
      ...extra,
    ],
  }
}
/** 판정 행마다 대상과 수준 */
const levelsOf = (g: JudgeGraph) => judge(g).threats.map(t => [t.target, t.level] as const)

test('같은 범위로 묶인 게시 대상과 쓰기 대상이면 쓰기 행이 남고 한 위협으로 묶여 범위 넓게', () => {
  const g = hookGraph([{ to: 'ch1', level: 'post' }, { to: 'ch2', level: 'write' }], [['ch1', 'ws'], ['ch2', 'ws']])
  const r = levelsOf(g)
  assert.ok(r.some(([t, l]) => t === 'ch2' && l === 'write'), JSON.stringify(r))
  const j = judge(g)
  const ts = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  assert.ok(ts.length && ts.every(t => t.extent === 'wide'), JSON.stringify(ts.map(t => [t.target, t.extent])))
})

test('위 범위 게시가 아래 대상 쓰기를 가리지 않음', () => {
  const r = levelsOf(hookGraph([{ to: 'ws', level: 'post' }, { to: 'ch', level: 'write' }], [['ch', 'ws']]))
  assert.ok(r.some(([t, l]) => t === 'ch' && l === 'write'), JSON.stringify(r))
})

test('같은 대상에 게시 경로와 쓰기 경로가 있으면 쓰기 경로가 이유', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, a: { kind: 'auto' }, b: { kind: 'auto' }, ia: { kind: 'identity' }, ib: { kind: 'identity' }, ch: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'p', to: 'a' }, { kind: '호출', from: 'p', to: 'b' },
      { kind: '실행 신원', from: 'a', to: 'ia' }, { kind: '실행 신원', from: 'b', to: 'ib' },
      { kind: '권한', from: 'ia', to: 'ch', level: 'post' }, { kind: '권한', from: 'ib', to: 'ch', level: 'write' },
    ],
  }
  const j = judge(g)
  const w = assemble(g, j.threats, j.trace).filter(t => t.target === 'ch')
  assert.ok(w.some(t => t.point === 'b'), JSON.stringify(w.map(t => t.point)))
  assert.ok(w.filter(t => t.point === 'b' && t.primaryType !== '추적성 상실').every(t => !t.reasons.includes('게시 전용')), JSON.stringify(w.map(t => [t.point, t.reasons])))
})

test('자동화 편집으로 얻은 게시 전용 권한도 사유 「게시 전용」', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, hook: { kind: 'auto' }, id: { kind: 'identity' }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'hook', level: 'write' }, { kind: '실행 신원', from: 'hook', to: 'id' }, { kind: '권한', from: 'id', to: 'ch', level: 'post' }],
  }
  const j = judge(g)
  const r = assemble(g, j.threats, j.trace).filter(t => t.target === 'ch' && t.primaryType !== '추적성 상실').map(t => t.reasons.includes('게시 전용'))
  assert.deepEqual(r, [true])
})

test('근거는 가장 가까운 범위의 수준 있는 간선만, 묶인 대상은 대상마다', () => {
  const g = hookGraph([{ to: 'ch1', level: 'write' }, { to: 'ch2', level: 'write' }], [['ch1', 'ws'], ['ch2', 'ws']], [
    { kind: '권한', from: 'id', to: 'ws', level: 'read', refs: [{ type: 'relation', id: 'ws-read' }] },
    { kind: '권한', from: 'id', to: 'ws', refs: [{ type: 'relation', id: 'ws-unknown' }] },
  ])
  g.edges = g.edges.map(e => (e.kind === '권한' && e.from === 'id' && e.to.startsWith('ch') ? { ...e, refs: [{ type: 'relation', id: `${e.to}-write` }] } : e))
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.targets.includes('ch1') && x.targets.includes('ch2'))!
  const ids = t.path.hops.find(h => h.kind === '권한')!.refs!.map(r => r.id)
  assert.deepEqual(ids, ['ch1-write', 'ch2-write'])
})

test('직접 읽기가 있어도 쓰기를 준 그룹 간선을 근거로', () => {
  const g = hookGraph([], [], [
    { kind: '권한', from: 'id', to: 'ch', level: 'read', refs: [{ type: 'relation', id: 'direct-read' }] },
    { kind: '소속', from: 'id', to: 'grp', refs: [{ type: 'relation', id: 'member' }] },
    { kind: '권한', from: 'grp', to: 'ch', level: 'write', refs: [{ type: 'relation', id: 'grp-write' }] },
  ])
  g.nodes.ch = { kind: 'res', cls: 'content' }
  g.nodes.grp = { kind: 'group' }
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.target === 'ch' && x.types.includes('비인가 접근'))!
  assert.deepEqual(t.path.hops.find(h => h.kind === '권한')!.refs!.map(r => r.id).sort(), ['grp-write', 'member'])
})

test('직접 공유 경로의 출발은 공유를 실제로 가진 같은 사람 계정', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person', org: 'out', same: ['b'] }, b: { kind: 'person', org: 'out', same: ['a'] }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'b', to: 'doc', level: 'read' }],
  }
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.target === 'doc')!
  assert.equal(t.path.hops[0].from, 'b')
})

// 실행 신원 사슬이 여럿이면 출발에서 그 신원까지 가는 모든 사슬의 간선 근거를 합친다. 처음 닿은 사슬만 쓰지 않는다
test('실행 신원 근거는 모든 사슬의 간선을 합치고 그 신원으로 가지 않는 간선은 뺀다', () => {
  const runAs = (from: string, to: string, rel: string) => ({ id: rel, name: '실행 신원', derived: false, from, to, level: 0, postOnly: false, certain: true, refs: [{ type: 'relation', id: rel }] }) as unknown as VocabEdge
  // bot 에서 acct 로 가는 길이 둘(cred1, cred2). cred1 은 다른 계정 other 로도 간다. acct 에서 다시 bot 으로 도는 고리도 있다
  const vocab = [runAs('bot', 'cred1', 'r1'), runAs('cred1', 'acct', 'r2'), runAs('bot', 'cred2', 'r3'), runAs('cred2', 'acct', 'r4'),
    runAs('cred1', 'other', 'r5'), runAs('acct', 'bot', 'r6')]
  const ids = (c: { refs: { id: string }[] } | undefined) => (c?.refs ?? []).map(r => r.id).sort()
  const m = runAsTargets(vocab).get('bot')!
  assert.deepEqual(ids(m.get('acct')), ['r1', 'r2', 'r3', 'r4'])
  assert.deepEqual(ids(m.get('other')), ['r1', 'r5'])
  assert.deepEqual(ids(m.get('cred2')), ['r3'])
  // 고리로 출발에 돌아오는 경우는 고리 위 간선
  assert.deepEqual(ids(m.get('bot')), ['r1', 'r2', 'r3', 'r4', 'r6'])
  // 가지 하나만 있는 사슬은 그 사슬 간선만
  const solo = runAsTargets([runAs('a', 'c', 'x1'), runAs('c', 'i', 'x2'), runAs('a', 'd', 'x3')]).get('a')!
  assert.deepEqual(ids(solo.get('i')), ['x1', 'x2'])
  assert.deepEqual(ids(solo.get('d')), ['x3'])
})

// 확실한 간선만으로 그 신원에 닿지 못하면 사슬 위 불확실 사유를 단다(약한 자동화 연결). 확실한 다른 길이 있으면 달지 않는다
test('실행 신원 사슬이 모두 불확실 간선을 지나면 사유를 단다', () => {
  const runAs = (from: string, to: string, rel: string, reasons: string[] = []) => ({ id: rel, name: '실행 신원', derived: false, from, to, level: 0, postOnly: false, certain: !reasons.length, reasons, refs: [{ type: 'relation', id: rel }] }) as unknown as VocabEdge
  const m = runAsTargets([runAs('app', 'client', 'w1', ['identity_link_weak']), runAs('client', 'user', 'w2'),
    runAs('app', 'key', 'k1'), runAs('key', 'user2', 'k2'), runAs('app', 'user2', 'k3', ['credential_link_by_scope'])]).get('app')!
  assert.deepEqual(m.get('user')?.unsure, ['identity_link_weak'])
  assert.deepEqual(m.get('client')?.unsure, ['identity_link_weak'])
  assert.equal(m.get('user2')?.unsure, undefined, '확실한 길(key)이 따로 있다')
  assert.equal(m.get('key')?.unsure, undefined)
})

// 2026-11-17 검증: 실행 신원 사슬이 약한 연결로만 이어지면(chainUnsure) 그 간선으로 얻은 접근은 경로 종류와 상관없이 미확정(#456 정할 것)
const WEAK = '실행 신원 연결 추정'
const judged = (g: JudgeGraph) => judge(g).threats.map(t => `${t.person}|${t.target}|${t.types.join('+')}|${t.certainty}|${t.flags.includes(WEAK) ? WEAK : ''}`).sort()

test('약한 사슬로만 이은 실행 신원: 호출, 자동화 편집, 자격 보관, 데이터 흐름 모두 미확정과 「실행 신원 연결 추정」', () => {
  const weak = ['identity_link_weak']
  const base: JudgeGraph['nodes'] = { p: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } }
  // 호출: p 가 a 를 부르고 a 는 id 로 doc 을 고친다
  const call = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: base,
    edges: [{ kind: '호출', from: 'p', to: 'a' }, { kind: '실행 신원', from: 'a', to: 'id', cap: { doc: 'write' }, ...(chainUnsure ? { chainUnsure } : {}) },
      { kind: '권한', from: 'id', to: 'doc', level: 'write' }],
  })
  assert.deepEqual(judged(call()), ['p|doc|비인가 접근|확정|'])
  assert.deepEqual(judged(call(weak)), [`p|doc|비인가 접근|미확정|${WEAK}`])
  // 자동화 편집: p 가 a 를 고칠 수 있고 a 는 id 로 doc 을 읽는다
  const edit = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: base,
    edges: [{ kind: '권한', from: 'p', to: 'a', level: 'write' }, { kind: '실행 신원', from: 'a', to: 'id', ...(chainUnsure ? { chainUnsure } : {}) },
      { kind: '권한', from: 'id', to: 'doc', level: 'read' }],
  })
  assert.deepEqual(judged(edit()), ['p|doc|비인가 접근|확정|'])
  assert.deepEqual(judged(edit(weak)), [`p|doc|비인가 접근|미확정|${WEAK}`])
  // 자격 보관: p 가 box 를 읽고 box 안 자격증명 c 는 같은 범위로만 이은 계정 acct 로 돈다
  const cred = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, box: { kind: 'res', cls: 'content' }, c: { kind: 'identity', credential: true }, acct: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'box', level: 'read' }, { kind: '범위', from: 'c', to: 'box' },
      { kind: '실행 신원', from: 'c', to: 'acct', ...(chainUnsure ? { chainUnsure } : {}) }, { kind: '권한', from: 'acct', to: 'doc', level: 'read' }],
  })
  assert.deepEqual(judged(cred()), ['p|doc|비인가 접근|확정|'])
  assert.deepEqual(judged(cred(['credential_link_by_scope'])), [`p|doc|비인가 접근|미확정|${WEAK}`])
  // 데이터 흐름: 자동화 a 가 id 로 doc 을 읽어 s 로 옮기고, p 는 s 를 읽는다
  const flow = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: { ...base, s: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '데이터 흐름', from: 'doc', to: 's', via: 'a' }, { kind: '실행 신원', from: 'a', to: 'id', ...(chainUnsure ? { chainUnsure } : {}) },
      { kind: '권한', from: 'id', to: 'doc', level: 'read' }, { kind: '권한', from: 'p', to: 's', level: 'read' }],
  })
  assert.deepEqual(judged(flow()), ['p|doc|비인가 접근|확정|'])
  assert.deepEqual(judged(flow(weak)), [`p|doc|비인가 접근|미확정|${WEAK}`])
})

test('확실한 사슬의 실행 신원이 같은 곳에 닿으면 확정 그대로', () => {
  // runAsTargets 는 확실한 사슬이 하나라도 있으면 chainUnsure 를 달지 않는다(위 시험). 여기서는 다른 신원 id2 가 확실하게 같은 권한을 준다
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, a: { kind: 'auto' }, id: { kind: 'identity' }, id2: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'a', level: 'write' },
      { kind: '실행 신원', from: 'a', to: 'id', chainUnsure: ['identity_link_weak'] }, { kind: '권한', from: 'id', to: 'doc', level: 'read' },
      { kind: '실행 신원', from: 'a', to: 'id2' }, { kind: '권한', from: 'id2', to: 'doc', level: 'read' }],
  }
  assert.deepEqual(judged(g), ['p|doc|비인가 접근|확정|'])
})

test('약한 사슬의 실행 신원으로 남는 추적성 상실은 미확정', () => {
  const g = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: { owner: { kind: 'person', org: 'in' }, bot: { kind: 'identity', org: 'in' }, rule: { kind: 'auto', org: 'in' }, doc: { kind: 'res', cls: 'content', org: 'in' } },
    edges: [{ kind: '호출', from: 'owner', to: 'rule' }, { kind: '실행 신원', from: 'rule', to: 'bot', cap: { doc: 'write' }, ...(chainUnsure ? { chainUnsure } : {}) },
      { kind: '권한', from: 'bot', to: 'doc', level: 'write' }],
  })
  const tr = (x: JudgeGraph) => judge(x).trace.map(t => `${t.identity}|${t.gain}|${t.unsure ? '미확정' : ''}`)
  assert.deepEqual(tr(g()), ['rule|write|'])
  assert.deepEqual(tr(g(['identity_link_weak'])), ['rule|write|미확정'])
})

test('접속자 권한 차용: 접속자 실행 신원 간선이 모두 약한 사슬이면 빌린 수준도 미확정', () => {
  const g = (chainUnsure?: string[]): JudgeGraph => ({
    nodes: { alice: { kind: 'person' }, bob: { kind: 'person' }, app: { kind: 'auto', obs_borrow: true }, doc: { kind: 'res', cls: 'content' } },
    edges: [
      { kind: '호출', from: 'alice', to: 'app' }, { kind: '실행 신원', from: 'app', to: 'app', mode: 'caller', ...(chainUnsure ? { chainUnsure } : {}) },
      { kind: '권한', from: 'bob', to: 'app', level: 'write' }, { kind: '권한', from: 'alice', to: 'doc', level: 'write' },
    ],
  })
  assert.deepEqual(judged(g()), ['bob|doc|비인가 접근|확정|'])
  assert.deepEqual(judged(g(['identity_link_weak'])), [`bob|doc|비인가 접근|미확정|${WEAK}`])
})

// 위협 유형 개편 적대적 검증(2026-11-19)이 찾은 결함 재현 시험. 유형 이름이 읽기와 쓰기를 가르지 않게 되어(읽기와 쓰기가 같은 비인가 접근) 생긴 것
const byDim = (g: JudgeGraph, who: string) => judge(g).threats.filter(t => t.person === who).map(t => `${t.target}|${t.types.join('+')}|${t.certainty}|${t.dim}`).sort()

test('같은 사람 후보로 읽기와 쓰기가 합친 줄의 읽기만 사라지면 쓰기 줄은 확정, 읽기 줄은 미확정으로 나눈다', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person', weak: ['a2'] }, a2: { kind: 'person', weak: ['a'] }, bot: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'a', to: 'bot', level: 'write' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'admin' },
      { kind: '권한', from: 'a2', to: 'repo', level: 'read' }],
  }
  assert.deepEqual(byDim(g, 'a'), ['repo|비인가 접근|미확정|r', 'repo|비인가 접근|확정|w'])
})

test('같은 연동 지점에서 읽기 대상과 쓰기 대상은 같은 유형이어도 공통 상위 범위로 묶지 않는다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, own: { kind: 'person' }, bot: { kind: 'auto' }, F: { kind: 'res', cls: 'content' }, d1: { kind: 'res', cls: 'content' }, d2: { kind: 'res', cls: 'content' },
      sink: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'F', level: 'admin' }, { kind: '범위', from: 'd1', to: 'F' }, { kind: '범위', from: 'd2', to: 'F' },
      { kind: '권한', from: 'p', to: 'sink', level: 'read' }, { kind: '데이터 흐름', from: 'd1', to: 'bot' }, { kind: '데이터 흐름', from: 'bot', to: 'sink' },
      { kind: '호출', from: 'p', to: 'bot' }, { kind: '효과', from: 'bot', to: 'd2', level: 'write' }],
  }
  const j = judge(g)
  const out = assemble(g, j.threats, j.trace, new Set(), j).filter(x => x.primaryType !== '추적성 상실')
  assert.deepEqual(out.map(x => x.target).sort(), ['d1', 'd2'])
})

test('조치 지점: 사람 자신의 직접 읽기를 지워 유형만 바뀌면(권한 상승이 비인가 접근으로) 닫힌 것이 아니다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, own: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'doc', level: 'admin' }, { kind: '권한', from: 'p', to: 'doc', level: 'read', revocable: true },
      { kind: '호출', from: 'p', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' }, revocable: true }, { kind: '권한', from: 'id', to: 'doc', level: 'write' }],
  }
  const j = judge(g)
  const out = assemble(g, j.threats, j.trace, new Set(), j)
  addCuts(g, out, { verify: true })
  const t = out.find(x => x.target === 'doc' && x.primaryType === '권한 상승')!
  assert.ok(!t.cuts!.some(c => c.at.kind === '권한' && c.at.from === 'p' && c.at.to === 'doc'), JSON.stringify(t.cuts))
  assert.ok(t.cuts!.some(c => c.at.kind === '실행 신원' && c.action === 'caller-identity' && c.verified), JSON.stringify(t.cuts))
})

test('승인 목록의 조직 밖 사람이 제어 객체 관리를 얻으면 권한 상승만이고 「아래 내용 읽기」가 붙지 않는다', () => {
  const g = (approved: boolean): JudgeGraph => ({
    nodes: { q: { kind: 'person', org: 'out', ...(approved ? { approved: 'customer' as const } : {}) }, bot: { kind: 'auto' }, id: { kind: 'identity' }, ch: { kind: 'res', cls: 'control' },
      msg: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'q', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { ch: 'admin' } }, { kind: '권한', from: 'id', to: 'ch', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 'msg', to: 'ch' }],
  })
  const of = (gr: JudgeGraph) => judge(gr).threats.filter(t => t.person === 'q').map(t => `${t.types.join('+')}|${t.flags.includes(HIDDEN)}`)
  assert.deepEqual(of(g(true)), ['권한 상승|false'])
  assert.deepEqual(of(g(false)), ['데이터 반출+비인가 접근|true'])
})

test('데이터 반출은 판정 단계부터 이어지는 데이터 흐름만 본다(자격증명을 거친 앞 흐름은 그 데이터의 흐름이 아님)', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, q: { kind: 'person', org: 'out' }, X: { kind: 'res', cls: 'content', org: 'out' }, Y: { kind: 'res', cls: 'content' },
      K: { kind: 'identity', credential: true }, S: { kind: 'res', cls: 'content' }, O: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'Y', level: 'admin' }, { kind: '권한', from: 'own', to: 'S', level: 'admin' }, { kind: '권한', from: 'own', to: 'O', level: 'admin' },
      { kind: '권한', from: 'q', to: 'X', level: 'read' }, { kind: '데이터 흐름', from: 'Y', to: 'X' }, { kind: '범위', from: 'K', to: 'Y' },
      { kind: '권한', from: 'K', to: 'S', level: 'read' }, { kind: '데이터 흐름', from: 'O', to: 'S' }],
  }
  assert.deepEqual(judge(g).threats.filter(t => t.person === 'q').map(t => `${t.target}|${t.types.join('+')}`).sort(), ['O|데이터 반출+비인가 접근', 'S|데이터 반출+비인가 접근', 'Y|데이터 반출'])
})

test('미확정 경로에서만 서는 「아래 내용 읽기」는 확정 쓰기 판정과 이름이 같아도 미확정 판정으로 따로 낸다', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, b1: { kind: 'auto' }, b2: { kind: 'auto' }, id1: { kind: 'identity' }, id2: { kind: 'identity' }, ch: { kind: 'res', cls: 'control' }, msg: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'b1' }, { kind: '실행 신원', from: 'b1', to: 'id1', cap: { ch: 'write' } }, { kind: '권한', from: 'id1', to: 'ch', level: 'write', appliesTo: ['none'] },
      { kind: '호출', from: 'p', to: 'b2', uncertain: ['호출자 모름'] }, { kind: '실행 신원', from: 'b2', to: 'id2', cap: { ch: 'admin' } }, { kind: '권한', from: 'id2', to: 'ch', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 'msg', to: 'ch' }],
  }
  assert.deepEqual(judge(g).threats.filter(t => t.person === 'p').map(t => `${t.point}|${t.certainty}|${t.level}|${t.flags.includes(HIDDEN)}`).sort(), ['b1|확정|write|false', 'b2|미확정|admin|true'])
})

test('승인된 받는 사람의 제외 줄도 데이터 반출로 남긴다', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, q: { kind: 'person', org: 'out', approved: 'customer' }, r: { kind: 'person', org: 'out' }, O: { kind: 'res', cls: 'content' }, X: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [{ kind: '권한', from: 'own', to: 'O', level: 'admin' }, { kind: '권한', from: 'q', to: 'X', level: 'read' }, { kind: '권한', from: 'r', to: 'X', level: 'read' },
      { kind: '데이터 흐름', from: 'O', to: 'X' }],
  }
  assert.deepEqual(judge(g).excluded.filter(t => t.person === 'q').map(t => `${t.target}|${t.types.join('+')}|${t.excluded}`), ['O|데이터 반출|승인됨'])
})

// 2026-11-19 결정: 미확정 판정 줄에서만 얻은 수준은 유형 이름이 같아도 보인다(「아래 내용 읽기」는 읽기)
test('확정 쓰기와 미확정 읽기가 같은 비인가 접근이면 위협, 사람, Access Gap 에 미확정 수준 읽기가 남는다', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person', weak: ['a2'] }, a2: { kind: 'person', weak: ['a'] }, bot: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'a', to: 'bot', level: 'write' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'admin' },
      { kind: '권한', from: 'a2', to: 'repo', level: 'read' }],
  }
  const j = judge(g)
  const [t] = assemble(g, j.threats, j.trace, new Set(), j).filter(x => x.target === 'repo')
  assert.equal(t.certainty, '확정')
  assert.deepEqual(t.unconfirmedLevels, ['읽기'])
  assert.deepEqual(t.subjects.find(s => s.person === 'a')!.unconfirmedLevels, ['읽기'])
  assert.deepEqual(t.subjects.find(s => s.person === 'a')!.levels, ['읽기', '쓰기', '관리'], '사람마다 새로 얻은 수준은 확정, 미확정을 다 싣는다')
  assert.deepEqual(t.accessGap!.people.find(p => p.person === 'a')!.unconfirmedGained, ['읽기'])
})

test('같은 사람 후보가 아래 내용을 이미 읽으면 「아래 내용 읽기」만 미확정, 쓰기와 관리는 그 사유 없이 확정', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person', weak: ['p2'] }, p2: { kind: 'person', weak: ['p'] }, bot: { kind: 'auto' }, id: { kind: 'identity' }, ch: { kind: 'res', cls: 'control' }, msg: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { ch: 'admin' } }, { kind: '권한', from: 'id', to: 'ch', level: 'admin', appliesTo: ['none'] },
      { kind: '범위', from: 'msg', to: 'ch' }, { kind: '권한', from: 'p2', to: 'msg', level: 'read' }],
  }
  const j = judge(g)
  assert.deepEqual(j.threats.filter(t => t.person === 'p').map(t => `${t.certainty}|${t.flags.includes(HIDDEN)}`).sort(), ['미확정|true', '확정|false'])
  const [t] = assemble(g, j.threats, j.trace, new Set(), j).filter(x => x.target === 'ch')
  assert.equal(t.certainty, '확정')
  assert.deepEqual(t.unconfirmedLevels, ['읽기'])
})

test('조직 밖 표시는 사람 기준: 조직 안 사람이 조직 밖 상자로 받는 데이터 반출에는 붙지 않는다', () => {
  const g = (org: 'in' | 'out'): JudgeGraph => ({
    nodes: { own: { kind: 'person' }, p: { kind: 'person', ...(org === 'out' ? { org } : {}) }, O: { kind: 'res', cls: 'content' }, X: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [{ kind: '권한', from: 'own', to: 'O', level: 'admin' }, { kind: '권한', from: 'p', to: 'X', level: 'read' }, { kind: '데이터 흐름', from: 'O', to: 'X' }],
  })
  for (const [org, outside] of [['in', false], ['out', true]] as const) {
    const j = judge(g(org))
    const [t] = assemble(g(org), j.threats, j.trace, new Set(), j).filter(x => x.target === 'O')
    assert.equal(t.primaryType, '데이터 반출')
    assert.equal(t.subjects.find(s => s.person === 'p')!.outside, outside, org)
  }
})

test('공개 의도로 등록한 내용은 조직 밖으로 흘러도 데이터 반출이 아니다', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, p: { kind: 'person' }, O: { kind: 'res', cls: 'content', public_by_design: true }, X: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [{ kind: '권한', from: 'own', to: 'O', level: 'admin' }, { kind: '권한', from: 'p', to: 'X', level: 'read' }, { kind: '데이터 흐름', from: 'O', to: 'X' }],
  }
  assert.deepEqual(judge(g).threats.filter(t => t.person === 'p').map(t => `${t.target}|${t.types.join('+')}`), ['O|비인가 접근'])
})

test('흐름 자체가 추정인 데이터 흐름 간선의 사건 기록은 데이터 반출 「발생」 근거가 아니다', () => {
  const g = (uncertain: boolean): JudgeGraph => ({
    nodes: { own: { kind: 'person' }, q: { kind: 'person', org: 'out' }, O: { kind: 'res', cls: 'content' }, X: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [{ kind: '권한', from: 'own', to: 'O', level: 'admin' }, { kind: '권한', from: 'q', to: 'X', level: 'read' },
      { kind: '데이터 흐름', from: 'O', to: 'X', observed: true, ...(uncertain ? { uncertain: ['입력 추정'] } : {}) }],
  })
  const occ = (gr: JudgeGraph) => { const j = judge(gr); return assemble(gr, j.threats, j.trace, new Set(), j).find(x => x.target === 'O')!.occurrence }
  assert.equal(occ(g(false)), '발생')
  assert.equal(occ(g(true)), '발생 가능')
})

// 2026-12-02 결정: 공개 접수 창구로 부르는 것은 위협에서 뺀다(judge.ts 공개 접수)
test('공개 접수 창구: 누구나 게시만 하는 폼으로 자동화를 부르는 것은 위협이 아니다. 게시 전용이 아닌 공개는 그대로', () => {
  const g = (level: 'post' | 'write'): JudgeGraph => ({
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, owner: { kind: 'person' }, form: { kind: 'res', cls: 'content' }, script: { kind: 'auto' }, sheet: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: '@everyone', to: 'form', level }, { kind: '호출', from: 'form', to: 'script' },
      { kind: '실행 신원', from: 'script', to: 'owner', cap: { sheet: 'write' } }, { kind: '권한', from: 'owner', to: 'sheet', level: 'admin' }, { kind: '권한', from: 'owner', to: 'form', level: 'admin' }],
  })
  const of = (gr: JudgeGraph) => judge(gr).threats.filter(t => t.person === '@everyone' && t.target === 'sheet').length
  assert.equal(of(g('post')), 0)
  assert.ok(of(g('write')) > 0)
})

// 2026-12-07 결정: 자원 이벤트로만 도는 자동화의 정해진 동작도 그 자동화를 부를 수 있는 사람이 대상 권한이 없으면 위협이다
test('자원 이벤트로만 도는 자동화의 정해진 내용 쓰기도 부를 수 있는 사람의 위협이다. 조치는 호출 제한만, 트리거 자원 권한은 줄이지 않는다', () => {
  const g = (o: { ownerRun?: boolean; bound?: boolean } = {}): JudgeGraph => ({
    nodes: { p: { kind: 'person' }, owner: { kind: 'person' }, sheet: { kind: 'res', cls: 'content' }, script: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'sheet', level: 'write' }, { kind: '권한', from: 'owner', to: 'sheet', level: 'admin' },
      { kind: '호출', from: 'sheet', to: 'script', ...(o.bound ? { refs: [{ type: 'model', id: 'container_bound' }] } : {}) },
      { kind: '실행 신원', from: 'script', to: 'owner', cap: { doc: 'write' } }, { kind: '권한', from: 'owner', to: 'doc', level: 'admin' },
      ...(o.ownerRun ? [{ kind: '호출' as const, from: 'owner', to: 'script' }] : [])],
  })
  const rows = (gr: JudgeGraph) => {
    const j = judge(gr)
    assert.equal(j.excluded.filter(t => t.person === 'p' && t.target === 'doc').length, 0)
    return j.threats.filter(t => t.person === 'p' && t.target === 'doc').map(t => `${t.types.join('+')}|${t.certainty}`)
  }
  assert.deepEqual(rows(g()), ['비인가 접근|확정'])
  assert.deepEqual(rows(g({ ownerRun: true })), ['비인가 접근|확정'])
  assert.deepEqual(rows(g({ bound: true })), ['비인가 접근|확정'])
  const gr = g()
  const j = judge(gr)
  const threats = assemble(gr, j.threats, j.trace)
  addCuts(gr, threats, { verify: true, callers: j.callers, trusted: j.trusted })
  const t = threats.find(x => x.target === 'doc' && x.subjects.some(s => s.person === 'p'))!
  // 트리거 자원의 호출이 호출 제한이고 실행 신원 교체는 내지 않는다(2026-12-07 결정). 트리거 자원(sheet)에 대한 직원 권한은 줄이지 않는다(2026-12-03 결정)
  assert.deepEqual((t.cuts ?? []).map(c => `${c.action}:${c.at.kind}|${c.at.from}|${c.at.to}`), ['limit-callers:호출|sheet|script'])
})

test('공개 접수는 내용 쓰기만 뺀다. 관리 수준, 제어 객체 쓰기, 쓰기도 공개한 폼은 그대로(적대적 검증)', () => {
  const intake = (o: { cap?: Record<string, 'write' | 'admin'>; alsoWrite?: boolean; target?: 'content' | 'group'; ownerLevel?: 'write' | 'admin' }): JudgeGraph => ({
    nodes: { '@everyone': { kind: 'person', org: 'out', multi: 2 }, owner: { kind: 'person' }, form: { kind: 'res', cls: 'content' }, script: { kind: 'auto' },
      sheet: o.target === 'group' ? { kind: 'group' } : { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: '@everyone', to: 'form', level: 'post' }, ...(o.alsoWrite ? [{ kind: '권한' as const, from: '@everyone', to: 'form', level: 'write' as const }] : []),
      { kind: '호출', from: 'form', to: 'script' }, { kind: '실행 신원', from: 'script', to: 'owner', ...(o.cap ? { cap: o.cap } : {}) },
      { kind: '권한', from: 'owner', to: 'sheet', level: o.ownerLevel ?? 'admin' }, { kind: '권한', from: 'owner', to: 'form', level: 'admin' }],
  })
  const ofIntake = (gr: JudgeGraph) => judge(gr).threats.filter(t => t.person === '@everyone' && t.target === 'sheet').length
  assert.equal(ofIntake(intake({ cap: { sheet: 'write' } })), 0)
  assert.ok(ofIntake(intake({ cap: { sheet: 'admin' } })) > 0, '관리 수준')
  // 공개 접수는 동작 범위를 몰라도 내용 쓰기면 뺀다(2026-12-02 결정, 설문지 접수). 주인이 관리 수준이면 범위 모름은 관리까지라 그대로
  assert.equal(ofIntake(intake({ ownerLevel: 'write' })), 0)
  assert.ok(ofIntake(intake({})) > 0, '범위 모름, 주인 관리 수준')
  assert.ok(ofIntake(intake({ cap: { sheet: 'write' }, alsoWrite: true })) > 0, '쓰기도 공개한 폼')
  assert.ok(ofIntake(intake({ cap: { sheet: 'write' }, target: 'group' })) > 0, '제어 객체 쓰기')
})

// 2026-12-04 결정: 자동화 주인과 같은 팀인 편집자는 담당(같은 GWS 조직 단위, 둘 다 믿을 수 있게 들어간 GWS 그룹)
test('담당: 자동화 주인과 같은 조직 단위나 믿을 수 있게 같이 든 그룹의 편집자는 자동화 편집으로 얻은 내용 접근이 위협이 아니다', () => {
  type Mem = { to: string; admin?: boolean }
  const g = (o: { p?: Mem[]; owner?: Mem[]; join?: 'invited' | 'open'; out?: boolean; target?: 'content' | 'group' | 'credential' } = {}): JudgeGraph => ({
    nodes: {
      p: { kind: 'person', ...(o.out ? { org: 'out' as const } : {}) }, owner: { kind: 'person' }, other: { kind: 'person' }, x: { kind: 'person' }, t: { kind: 'tenant' },
      ou1: { kind: 'res', cls: 'control', type: 'orgunit', provider: 'gws' }, ou2: { kind: 'res', cls: 'control', type: 'orgunit', provider: 'gws' },
      team: { kind: 'group', type: 'group', provider: 'gws', ...(o.join ? { join: o.join } : {}) },
      script: { kind: 'auto' }, doc: o.target === 'group' ? { kind: 'group' } : o.target === 'credential' ? { kind: 'identity', credential: true } : { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '소속', from: 'p', to: 't' }, { kind: '소속', from: 'owner', to: 't' }, { kind: '소속', from: 'other', to: 't' },
      ...(o.p ?? []).map(m => ({ kind: '소속' as const, from: 'p', to: m.to, ...(m.admin ? { addedBy: 'admin' as const } : {}) })),
      ...(o.owner ?? []).map(m => ({ kind: '소속' as const, from: 'owner', to: m.to, ...(m.admin ? { addedBy: 'admin' as const } : {}) })),
      { kind: '권한', from: 'p', to: 'script', level: 'write' }, { kind: '권한', from: 'owner', to: 'script', level: 'admin' }, { kind: '권한', from: 'x', to: 'script', level: 'write' },
      { kind: '실행 신원', from: 'script', to: 'owner' }, { kind: '권한', from: 'owner', to: 'doc', level: 'admin' },
    ],
  })
  // 다른 팀 x 의 위협이 같은 대상에 있어야 제외 행이 남는다(제외는 같은 위협이 있을 때만 싣는다)
  const of = (gr: JudgeGraph) => {
    const r = judge(gr)
    return [...new Set([...r.threats.filter(t => t.person === 'p' && t.target === 'doc').map(() => '위협'), ...r.excluded.filter(t => t.person === 'p' && t.target === 'doc').map(t => `제외:${t.excluded}`)])].join(',')
  }
  assert.equal(of(g()), '위협')
  assert.equal(of(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou1' }] })), '제외:담당')
  assert.equal(of(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou2' }] })), '위협', '다른 조직 단위')
  // 그룹은 초대나 요청 승인으로만 들어오거나 관리자가 넣은 소속만 믿는다. 둘 다 그래야 한다
  assert.equal(of(g({ p: [{ to: 'team' }], owner: [{ to: 'team' }], join: 'invited' })), '제외:담당')
  assert.equal(of(g({ p: [{ to: 'team', admin: true }], owner: [{ to: 'team', admin: true }] })), '제외:담당')
  assert.equal(of(g({ p: [{ to: 'team', admin: true }], owner: [{ to: 'team', admin: true }], join: 'open' })), '제외:담당', '스스로 들어오는 그룹이어도 관리자가 넣음')
  assert.equal(of(g({ p: [{ to: 'team' }], owner: [{ to: 'team' }], join: 'open' })), '위협', '스스로 들어오는 그룹')
  assert.equal(of(g({ p: [{ to: 'team' }], owner: [{ to: 'team' }] })), '위협', '들어온 길 모름')
  assert.equal(of(g({ p: [{ to: 'team', admin: true }], owner: [{ to: 'team' }] })), '위협', '주인 소속 길 모름')
  // 테넌트 사람 전부가 든 그룹은 팀이 아니다
  const all = g({ p: [{ to: 'team' }], owner: [{ to: 'team' }], join: 'invited' })
  all.edges.push({ kind: '소속', from: 'other', to: 'team' })
  assert.equal(of(all), '위협', '테넌트 전원 그룹')
  // 주인이 관리 수준인 내용 객체는 관리 수준까지 뺀다. 제어 객체, 자격증명, 조직 밖 사람은 같은 팀이어도 그대로
  const sameOu = judge(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou1' }] })).excluded.filter(t => t.person === 'p' && t.target === 'doc')
  assert.deepEqual(sameOu.map(t => `${t.dim}|${t.level}`).sort(), ['r|read', 'w|admin'])
  assert.equal(of(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou1' }], target: 'group' })), '위협', '제어 객체')
  assert.equal(of(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou1' }], target: 'credential' })), '위협', '자격증명')
  assert.equal(of(g({ p: [{ to: 'ou1' }], owner: [{ to: 'ou1' }], out: true })), '위협', '조직 밖')
})

test('담당: 실행 신원이 사람이 아닌 자동화는 자동화 주인 계정(owners)이 한 사람일 때 그 사람을 주인으로 본다', () => {
  const g = (owners?: string[], same = true): JudgeGraph => ({
    nodes: {
      p: { kind: 'person' }, owner: { kind: 'person' }, owner2: { kind: 'person' }, x: { kind: 'person' }, other: { kind: 'person' }, t: { kind: 'tenant' },
      ou1: { kind: 'res', cls: 'control', type: 'orgunit', provider: 'gws' }, ou2: { kind: 'res', cls: 'control', type: 'orgunit', provider: 'gws' },
      flow: { kind: 'auto', ...(owners ? { owners } : {}) }, cred: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '소속', from: 'p', to: 't' }, { kind: '소속', from: 'owner', to: 't' }, { kind: '소속', from: 'owner2', to: 't' }, { kind: '소속', from: 'other', to: 't' },
      { kind: '소속', from: 'p', to: 'ou1' }, { kind: '소속', from: 'owner', to: 'ou1' }, { kind: '소속', from: 'owner2', to: same ? 'ou1' : 'ou2' },
      { kind: '권한', from: 'p', to: 'flow', level: 'write' }, { kind: '권한', from: 'x', to: 'flow', level: 'write' },
      { kind: '실행 신원', from: 'flow', to: 'cred' }, { kind: '권한', from: 'cred', to: 'doc', level: 'write' },
    ],
  })
  const of = (gr: JudgeGraph) => {
    const r = judge(gr)
    return [...new Set([...r.threats.filter(t => t.person === 'p' && t.target === 'doc').map(() => '위협'), ...r.excluded.filter(t => t.person === 'p' && t.target === 'doc').map(t => `제외:${t.excluded}`)])].join(',')
  }
  assert.equal(of(g()), '위협', '주인 모름')
  assert.equal(of(g(['owner'])), '제외:담당')
  // 주인이 여럿이면 누구 업무인지 정하지 못한다
  assert.equal(of(g(['owner', 'owner2'])), '위협', '주인 여럿')
  assert.equal(of(g(['owner', 'owner2'], false)), '위협', '주인 여럿, 다른 조직 단위')
})

test('자격증명(웹훅)을 쥔 사람은 그 자격증명으로 지나가는 데이터를 읽지 못한다. 받는 곳을 읽는 사람만 읽는다', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, holder: { kind: 'person' }, reader: { kind: 'person' }, src: { kind: 'res', cls: 'content' }, bot: { kind: 'auto' },
      hook: { kind: 'identity', credential: true }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'src', level: 'admin' }, { kind: '권한', from: 'own', to: 'bot', level: 'admin' }, { kind: '권한', from: 'holder', to: 'hook', level: 'read' },
      { kind: '권한', from: 'reader', to: 'ch', level: 'read' },
      { kind: '데이터 흐름', from: 'src', to: 'bot' }, { kind: '데이터 흐름', from: 'bot', to: 'hook' }, { kind: '데이터 흐름', from: 'hook', to: 'ch' }],
  }
  assert.deepEqual(judge(g).threats.filter(t => t.target === 'src').map(t => t.person).sort(), ['reader'])
})

test('승인 목록의 조직 밖 사람의 승인 제외 줄에는 데이터 반출을 붙이지 않는다. 승인 범위 안 읽기라 옛 유형 그대로(적대적 검증, 2026-12-07)', () => {
  const g: JudgeGraph = {
    nodes: { q: { kind: 'person', org: 'out', approved: 'vendor' }, own: { kind: 'person' }, doc: { kind: 'res', cls: 'content' }, doc2: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'doc', level: 'admin' }, { kind: '권한', from: 'q', to: 'doc', level: 'read' }, { kind: '권한', from: 'q', to: 'doc2', level: 'write' }],
  }
  const j = judge(g)
  assert.deepEqual(j.threats.filter(t => t.person === 'q').map(t => `${t.target}|${t.types.join('+')}`), ['doc2|권한 상승'])
  assert.deepEqual(j.excluded.filter(t => t.person === 'q').map(t => `${t.target}|${t.types.join('+')}|${t.excluded}`), ['doc2|비인가 접근|승인됨'])
})
