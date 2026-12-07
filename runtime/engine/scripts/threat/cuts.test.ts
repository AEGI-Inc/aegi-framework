// 조치 지점 계산(src/detection/threat/cuts.ts) 시험
// 묶음으로 지워 반씩 좁히는 계산이, 조치로 낼 간선(remedyOf)을 하나씩 지워 전체 그래프를 다시 판정한 결과와 같은지 무작위 그래프로 맞춘다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeEdge, type JudgeGraph, type JudgedThreat } from '../../src/detection/threat/judge'
import type { ThreatV2 } from '../../src/detection/threat/contract'
import { assemble, mergeLeftover } from '../../src/detection/threat/assemble'
import { gapSummary } from '../../src/detection/threat/threatGap'
import { addCuts, remedyOf } from '../../src/detection/threat/cuts'

/** 관리자 신뢰 없음, 계정 하나만 모든 대상에서 신뢰 */
const noTrust = () => false
const only = (k: string) => (a: string) => a === k

/** 시드가 같으면 같은 그래프 */
function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

function randomGraph(seed: number): JudgeGraph {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const P = ['p0', 'p1', 'p2', 'p3'], G = ['g0', 'g1'], A = ['a0', 'a1', 'a2'], I = ['i0', 'i1', 'i2'], C = ['c0', 'c1'], R = ['r0', 'r1', 'r2', 'r3', 'r4']
  const nodes: JudgeGraph['nodes'] = {}
  for (const k of P) nodes[k] = { kind: 'person' }
  for (const k of G) nodes[k] = { kind: 'group' }
  for (const k of A) nodes[k] = { kind: 'auto' }
  for (const k of I) nodes[k] = { kind: 'identity' }
  for (const k of C) nodes[k] = { kind: 'identity', credential: true }
  for (const [i, k] of R.entries()) nodes[k] = { kind: 'res', cls: i % 2 ? 'control' : 'content' }
  const lv = () => pick(['read', 'write', 'admin', 'post'] as const)
  const edges: JudgeEdge[] = []
  const n = 14 + Math.floor(r() * 10)
  for (let i = 0; i < n; i++) {
    switch (Math.floor(r() * 10)) {
      case 0: edges.push({ kind: '소속', from: pick(P), to: pick(G) }); break
      case 1: edges.push({ kind: '권한', from: pick([...P, ...G]), to: pick([...R, ...A]), level: lv() }); break
      case 2: edges.push({ kind: '권한', from: pick(I), to: pick(R), level: lv() }); break
      case 3: edges.push({ kind: '호출', from: pick([...P, ...G, ...G, ...R]), to: pick(A) }); break
      case 4: edges.push({ kind: '실행 신원', from: pick(A), to: pick(I) }); break
      case 5: { const a = Math.floor(r() * R.length), b = Math.floor(r() * R.length); if (a < b) edges.push({ kind: '범위', from: R[a], to: R[b] }); break }
      case 6: edges.push({ kind: '데이터 흐름', from: pick(R), to: pick([...R, ...A]), ...(r() < 0.4 ? { via: pick(A) } : {}) }); break
      case 7: edges.push({ kind: '효과', from: pick(A), to: pick(R), level: pick(['write', 'admin', 'post'] as const) }); break
      case 8: edges.push({ kind: '범위', from: pick(C), to: pick(R) }); break
      case 9: edges.push({ kind: '실행 신원', from: pick(C), to: pick(I) }); break
    }
  }
  // 접속자 권한으로 도는 자동화 하나를 가끔 둔다(호출자 힌트 경로까지 시험)
  if (r() < 0.4) edges.push({ kind: '실행 신원', from: 'a2', to: 'a2', mode: 'caller' })
  return { nodes, edges: edges.map(e => ({ ...e, revocable: true })) }
}

const hk = (e: { kind: string; from: string; to: string }) => `${e.kind}|${e.from}|${e.to}`
/** 판정 줄이 연 접근. 데이터 흐름으로 온 데이터 반출은 그 유형, 그 밖은 차원(읽기 r, 쓰기 이상 w). 유형만 바뀌어도(권한 상승이 비인가 접근으로) 같은 접근이면 열림.
 * 조직 밖 사람의 비인가 접근에 같이 붙은 데이터 반출은 차원으로만 본다(cuts.ts opensOf) */
const opensOf = (x: JudgedThreat): string[] => {
  const x0 = x.flowOut || !x.types.includes('비인가 접근') ? ['x'] : []
  return x.types.flatMap(ty => (ty === '데이터 반출' ? x0 : x.dim === 'rw' ? ['r', 'w'] : [x.dim]))
}
/** 위협 t 가 연 접근(지우기 전 판정에서 그 연동 지점의 판정 줄) */
const openedOf = (g: JudgeGraph, t: ThreatV2, persons: Set<string>) =>
  new Set(judge(g, { keepAll: true }).threats.filter(x => x.point === t.point && persons.has(x.person) && t.targets.includes(x.target)).flatMap(opensOf))

test('조치 지점은 조치로 낼 간선을 하나씩 지워 전체를 다시 판정한 결과와 같다(무작위 그래프 60개)', () => {
  let checked = 0
  let found = 0
  let partial = 0
  for (let seed = 1; seed <= 60; seed++) {
    const g = randomGraph(seed)
    const j = judge(g)
    const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
    addCuts(g, threats, { verify: true, callers: j.callers })
    for (const t of threats) {
      const targets = new Set(t.targets)
      // 같은 두 객체 사이 같은 종류 간선은 한 묶음. 묶음 간선이 모두 조치로 낼 간선일 때만 후보
      const persons = new Set(t.subjects.map(s => s.person))
      const accounts = new Set([...persons].flatMap(p => [p, ...[g.nodes[p]?.same ?? []].flat()]))
      const keys = [...new Set(g.edges.map(hk))].filter(k => g.edges.filter(e => hk(e) === k).every(e => remedyOf(g, e, j.trusted, targets, accounts)))
      const opened = openedOf(g, t, persons)
      const want = new Map<string, number>()
      for (const k of keys) {
        // 목적지 변경은 보내는 신원(사람 아님)이 받는 곳에 가진 권한도 함께 없앤다
        const head = g.edges.find(e => hk(e) === k)!
        const sender = g.nodes[head.from]?.kind
        const companion = remedyOf(g, head, j.trusted, targets, accounts) === 'change-destination' && sender !== 'person' && sender !== 'group' && sender !== 'tenant'
        const gone = (e: JudgeEdge) => hk(e) === k || (companion && e.kind === '권한' && e.from === head.from && e.to === head.to)
        const r = judge({ nodes: g.nodes, edges: g.edges.filter(e => !gone(e)) }, { keepAll: true })
        const open = new Set(r.threats.filter(x => persons.has(x.person) && t.targets.includes(x.target) &&
          opensOf(x).some(o => opened.has(o))).map(x => x.person))
        if (open.size < persons.size) want.set(k, persons.size - open.size)
      }
      const got = new Map((t.cuts ?? []).filter(c => !c.with).map(c => [hk(c.at), c.closes]))
      assert.deepEqual([...got].sort(), [...want].sort(), `seed ${seed} ${t.point} > ${t.target}`)
      checked++
      found += want.size
      partial += [...want.values()].filter(v => v < persons.size).length
    }
  }
  // 시험이 빈 경우만 보지 않도록 위협, 조치 지점, 일부만 닫는 지점이 충분히 나와야 한다
  assert.ok(checked > 30 && found > 50 && partial > 5, `위협 ${checked}, 조치 지점 ${found}, 일부 ${partial}`)
})

test('조합은 함께 지운 판정으로 다시 확인한 값', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = randomGraph(seed)
    const j = judge(g)
    const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
    addCuts(g, threats, { verify: true, callers: j.callers })
    for (const t of threats) for (const c of (t.cuts ?? []).filter(c => c.with)) {
      const ks = new Set([c.at, ...c.with!.map(w => w.at)].map(hk))
      const persons = new Set(t.subjects.map(s => s.person))
      const opened = openedOf(g, t, persons)
      const r = judge({ nodes: g.nodes, edges: g.edges.filter(e => !ks.has(hk(e))) }, { keepAll: true })
      const open = new Set(r.threats.filter(x => persons.has(x.person) && t.targets.includes(x.target) &&
        opensOf(x).some(o => opened.has(o))).map(x => x.person))
      assert.equal(c.closes, persons.size - open.size, `seed ${seed}`)
    }
  }
})

test('호출자 힌트를 준 판정은 그 사람들에 대해 전체 판정과 같다', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = randomGraph(seed)
    const full = judge(g, { keepAll: true })
    for (const p of ['p0', 'p1', 'p2', 'p3']) {
      const row = (x: { person: string; target: string; types: string[]; point: string }) => `${x.target}|${x.types.join('+')}|${x.point}`
      const a = full.threats.filter(x => x.person === p).map(row).sort()
      const b = judge(g, { persons: new Set([p]), keepAll: true, callers: full.callers }).threats.filter(x => x.person === p).map(row).sort()
      assert.deepEqual(b, a, `seed ${seed} ${p}`)
    }
  }
})

test('설정으로 회수할 수 없는 간선은 닫아도 조치 지점이 아니다', () => {
  // 본인 메일함 권한처럼 회수할 설정이 없는 간선. 데이터 흐름만 회수 가능
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, out: { kind: 'person', org: 'out' }, mail: { kind: 'res', cls: 'content' }, box: { kind: 'res', cls: 'content', org: 'out' } },
    edges: [
      { kind: '권한', from: 'p', to: 'mail', level: 'admin' },
      { kind: '권한', from: 'out', to: 'box', level: 'admin' },
      { kind: '데이터 흐름', from: 'mail', to: 'box', revocable: true },
    ],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'mail')!
  assert.deepEqual(t.cuts!.map(c => hk(c.at)), ['데이터 흐름|mail|box'])
  assert.ok(t.cuts![0].verified)
})

test('호출은 사람 묶음(그룹, 테넌트, 누구나)에서 오는 것만 조치 지점. 사람 한 명의 호출 기록과 효과는 업무 연결이라 닫혀도 내지 않는다(2026-12-02 결정)', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, grp: { kind: 'group' }, cmd: { kind: 'auto' }, u: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '호출', from: 'p', to: 'cmd' }, { kind: '소속', from: 'q', to: 'grp' }, { kind: '호출', from: 'grp', to: 'cmd' },
      { kind: '효과', from: 'cmd', to: 'u', level: 'write' }],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'u')!
  assert.deepEqual(t.cuts!.map(c => `${c.action}:${hk(c.at)}:${c.closes}/${c.of}`), ['limit-callers:호출|grp|cmd:1/2'])
})

test('데이터 흐름은 받는 곳으로 들어가는 마지막 구간만 받는 곳 바꾸기. 자동화, 자격증명을 거치는 앞 구간은 내지 않는다(2026-12-02 결정)', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, p: { kind: 'person' }, src: { kind: 'res', cls: 'content' }, bot: { kind: 'auto' },
      hook: { kind: 'identity', credential: true }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'src', level: 'admin' }, { kind: '권한', from: 'p', to: 'ch', level: 'read' },
      { kind: '데이터 흐름', from: 'src', to: 'bot' }, { kind: '데이터 흐름', from: 'bot', to: 'hook' }, { kind: '데이터 흐름', from: 'hook', to: 'ch' }],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'src' && x.subjects.some(s => s.person === 'p'))!
  assert.deepEqual(t.cuts!.map(c => `${c.action}:${hk(c.at)}`), ['change-destination:데이터 흐름|hook|ch'])
})

test('받은 곳이 다시 흘려보내는 중간 구간은 받는 곳 바꾸기가 아니다(적대적 검증)', () => {
  const g: JudgeGraph = {
    nodes: { own: { kind: 'person' }, p: { kind: 'person' }, src: { kind: 'res', cls: 'content' }, sheet: { kind: 'res', cls: 'content' },
      script: { kind: 'auto' }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'src', level: 'admin' }, { kind: '권한', from: 'own', to: 'sheet', level: 'admin' }, { kind: '권한', from: 'p', to: 'ch', level: 'read' },
      { kind: '데이터 흐름', from: 'src', to: 'sheet' }, { kind: '데이터 흐름', from: 'sheet', to: 'script' }, { kind: '데이터 흐름', from: 'script', to: 'ch' }],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'src' && x.subjects.some(s => s.person === 'p'))!
  assert.deepEqual(t.cuts!.filter(c => c.action === 'change-destination').map(c => hk(c.at)), ['데이터 흐름|script|ch'])
})

test('트리거 자원의 호출은 조치 지점이 아니고, 봇이 쓰는 토큰은 실행 신원 교체, 공개 범위 간선은 비공개 전환, 접속자 권한 자기 간선은 작성자 권한 실행(2026-12-02, 12-03 결정)', () => {
  const g: JudgeGraph = {
    nodes: { t: { kind: 'tenant' }, p: { kind: 'person' }, ch: { kind: 'res', cls: 'content' }, bot: { kind: 'auto', outsideLogic: true }, tok: { kind: 'res', cls: 'control' },
      repo: { kind: 'res', cls: 'content' }, own: { kind: 'person' } },
    edges: [{ kind: '소속', from: 'p', to: 't' }, { kind: '권한', from: 't', to: 'ch', level: 'write', refs: [{ type: 'model', id: 'slack.conversation.is_private' }] },
      { kind: '호출', from: 'ch', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'tok', cap: { repo: 'write' } }, { kind: '권한', from: 'tok', to: 'repo', level: 'write' },
      { kind: '권한', from: 'own', to: 'repo', level: 'admin' }],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'repo')!
  // 봇이 쓰는 토큰은 같은 권한의 새 토큰 교체가 아니라 권한이 좁은 신원으로 바꾸는 실행 신원 교체
  assert.deepEqual(t.cuts!.map(c => `${c.action}:${hk(c.at)}`).sort(), ['caller-identity:실행 신원|bot|tok', 'make-private:권한|t|ch'])
  // 접속자 권한으로 도는 자동화의 자기 간선
  const self: JudgeEdge = { kind: '실행 신원', from: 'web', to: 'web', mode: 'caller', revocable: true }
  assert.equal(remedyOf({ nodes: { web: { kind: 'auto' } }, edges: [self] }, self, noTrust, new Set()), 'fixed-identity')
  // 작성자가 신뢰하는 관리자면 모든 접속자가 관리자 권한을 빌리게 되어 내지 않는다(2026-12-03 결정)
  const owned: JudgeGraph = { nodes: { web: { kind: 'auto' }, own: { kind: 'person' } }, edges: [self, { kind: '권한', from: 'own', to: 'web', level: 'admin' }] }
  assert.equal(remedyOf(owned, self, noTrust, new Set()), 'fixed-identity')
  assert.equal(remedyOf(owned, self, only('own'), new Set()), undefined)
})

test('자원에 든 자격증명은 자동화가 쓰는 토큰이어도 빼고 교체한다. 자동화에서 토큰으로 가는 실행 신원은 내지 않는다(2026-12-03 결정)', () => {
  // 공유 금고 항목에 봇 토큰이 들어 있고 직원이 그 항목을 읽는다
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, vault: { kind: 'res', cls: 'content' }, bot: { kind: 'auto' }, tok: { kind: 'identity', credential: true }, repo: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'vault', level: 'read' }, { kind: '범위', from: 'tok', to: 'vault', revocable: true },
      { kind: '실행 신원', from: 'bot', to: 'tok' }, { kind: '권한', from: 'tok', to: 'repo', level: 'write' }],
  }
  const held = g.edges[1]
  assert.equal(remedyOf(g, held, noTrust, new Set(['repo']), new Set(['p'])), 'remove-credential')
  // 자동화에서 토큰으로 가는 실행 신원은 권한이 좁은 신원으로 바꾸는 실행 신원 교체(자격증명 교체 아님)
  assert.equal(remedyOf(g, g.edges[2], noTrust, new Set(['repo']), new Set(['p'])), 'caller-identity')
  // 자동화가 도는 토큰을 담은 곳이 자원이 아니면(자동화 등) 내지 않는다
  const inAuto = { ...g, nodes: { ...g.nodes, vault: { kind: 'auto' as const } } }
  assert.equal(remedyOf(inAuto, held, noTrust, new Set(['repo']), new Set(['p'])), undefined)
  // 사슬 끝까지 자동화 사슬로 본다(자동화, tok, tok2, tok3)
  const deep: JudgeGraph = { nodes: { ...g.nodes, tok2: { kind: 'identity', credential: true }, tok3: { kind: 'identity', credential: true } },
    edges: [...g.edges, { kind: '실행 신원', from: 'tok', to: 'tok2' }, { kind: '실행 신원', from: 'tok2', to: 'tok3' }] }
  assert.equal(remedyOf(deep, deep.edges.at(-1)!, noTrust, new Set()), undefined)
  // 자동화 사슬 안의 토큰에서 토큰으로 가는 실행 신원도 내지 않는다. 자동화 밖 자격증명이 도는 토큰은 교체
  const nodes = { ...g.nodes, tok2: { kind: 'identity' as const, credential: true }, key: { kind: 'identity' as const, credential: true } }
  assert.equal(remedyOf({ ...g, nodes }, { kind: '실행 신원', from: 'tok', to: 'tok2' }, noTrust, new Set()), undefined)
  assert.equal(remedyOf({ ...g, nodes }, { kind: '실행 신원', from: 'key', to: 'tok2' }, noTrust, new Set()), 'remove-credential')
})

test('게시만 하는 웹훅은 실행 신원 교체 대신 목적지 변경으로 닫는다. 확인은 웹훅의 게시 권한까지 없앤 판정(2026-12-03 결정)', () => {
  // 사람이 부르는 규칙이 웹훅으로 채널에 글을 올린다(보안 알림이 영업 채널로 감)
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, rule: { kind: 'auto' }, hook: { kind: 'identity', credential: true }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'rule' }, { kind: '실행 신원', from: 'rule', to: 'hook', revocable: true }, { kind: '데이터 흐름', from: 'rule', to: 'hook', level: 'read' },
      { kind: '권한', from: 'hook', to: 'ch', level: 'post', revocable: true }, { kind: '데이터 흐름', from: 'hook', to: 'ch', level: 'read', revocable: true }],
  }
  assert.equal(remedyOf(g, g.edges[1], noTrust, new Set(['ch'])), undefined)
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted })
  const t = threats.find(x => x.target === 'ch')!
  assert.deepEqual(t.cuts!.map(c => `${c.action}:${hk(c.at)}:${c.closes}/${c.of}`), ['change-destination:데이터 흐름|hook|ch:1/1'])
})

test('트리거 자원에 대한 사람의 권한, 소속은 업무라 조치로 내지 않는다(2026-12-03 결정)', () => {
  // 직원이 Jira 프로젝트에 이슈를 만들면 자동화가 채널에 알린다
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, proj: { kind: 'res', cls: 'content' }, rule: { kind: 'auto' }, grp: { kind: 'group' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'p', to: 'proj', level: 'write', revocable: true }, { kind: '호출', from: 'proj', to: 'rule' },
      { kind: '소속', from: 'p', to: 'proj', revocable: true }, { kind: '권한', from: 'p', to: 'doc', level: 'write', revocable: true },
      { kind: '소속', from: 'p', to: 'grp', revocable: true }, { kind: '권한', from: 'grp', to: 'proj', level: 'write', revocable: true }],
  }
  const [grant, , member, other, inGroup, groupGrant] = g.edges
  assert.equal(remedyOf(g, grant, noTrust, new Set()), undefined)
  assert.equal(remedyOf(g, member, noTrust, new Set()), undefined)
  assert.equal(remedyOf(g, groupGrant, noTrust, new Set()), undefined)
  // 트리거가 아닌 자원 권한과 그룹 소속은 그대로
  assert.equal(remedyOf(g, other, noTrust, new Set()), 'reduce-grant')
  assert.equal(remedyOf(g, inGroup, noTrust, new Set()), 'remove-member')
  // 조직 밖 사람이 공유받은 트리거 자원 권한, 신원의 권한은 줄인다
  const guest = { ...g, nodes: { ...g.nodes, p: { kind: 'person' as const, org: 'out' as const } } }
  assert.equal(remedyOf(guest, grant, noTrust, new Set()), 'reduce-grant')
  const bot = { ...g, nodes: { ...g.nodes, p: { kind: 'identity' as const } } }
  assert.equal(remedyOf(bot, grant, noTrust, new Set()), 'reduce-grant')
  // 제어 객체(조직 웹훅 등)는 트리거 자원이 아니다
  const ctl = { ...g, nodes: { ...g.nodes, proj: { kind: 'res' as const, cls: 'control' as const } } }
  assert.equal(remedyOf(ctl, grant, noTrust, new Set()), 'reduce-grant')
})

test('신뢰하는 관리자의 권한과 대상 계정 자신의 소속, 권한은 조치로 내지 않는다(2026-12-02 결정)', () => {
  const g: JudgeGraph = { nodes: { a: { kind: 'person' }, x: { kind: 'person' }, grp: { kind: 'group' }, doc: { kind: 'res', cls: 'content' } }, edges: [] }
  const grant: JudgeEdge = { kind: '권한', from: 'a', to: 'doc', level: 'write', revocable: true }
  const member: JudgeEdge = { kind: '소속', from: 'x', to: 'grp', revocable: true }
  assert.equal(remedyOf(g, grant, noTrust, new Set()), 'reduce-grant')
  assert.equal(remedyOf(g, grant, only('a'), new Set()), undefined)
  assert.equal(remedyOf(g, member, noTrust, new Set()), 'remove-member')
  assert.equal(remedyOf(g, member, noTrust, new Set(['x'])), undefined)
  // 계정으로 도는 실행 신원은 회수 표시와 상관없이 실행 신원 교체(2026-12-03 결정)
  const runAs: JudgeEdge = { kind: '실행 신원', from: 'bot', to: 'a' }
  assert.equal(remedyOf({ ...g, nodes: { ...g.nodes, bot: { kind: 'auto' } } }, runAs, only('a'), new Set()), 'caller-identity')
  assert.equal(remedyOf({ ...g, nodes: { ...g.nodes, bot: { kind: 'auto' } } }, runAs, noTrust, new Set()), 'caller-identity')
})

test('자동화 자신의 권한(자동화, 실행 신원인 봇, 웹훅, 토큰, 주인 계정)은 줄이지 않고 실행 신원 교체와 사용자 제한만 낸다(2026-12-03 결정)', () => {
  // 회사 전체가 부르는 봇 명령. 봇 계정이 채널 구성원이고 자동화 자체도 채널 권한을 가진다
  const g: JudgeGraph = {
    nodes: { t: { kind: 'tenant' }, p: { kind: 'person' }, cmd: { kind: 'auto' }, botUser: { kind: 'identity' }, ch: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '소속', from: 'p', to: 't', revocable: true }, { kind: '호출', from: 't', to: 'cmd' }, { kind: '실행 신원', from: 'cmd', to: 'botUser' },
      { kind: '소속', from: 'botUser', to: 'ch', revocable: true }, { kind: '권한', from: 'botUser', to: 'ch', level: 'write', revocable: true, member: true },
      { kind: '권한', from: 'cmd', to: 'ch', level: 'write', revocable: true }],
  }
  const actions = new Set(g.edges.map(e => remedyOf(g, e, noTrust, new Set(['ch']), new Set(['p']))).filter(Boolean))
  assert.deepEqual([...actions].sort(), ['caller-identity', 'limit-callers', 'remove-member'])
  assert.equal(remedyOf(g, g.edges[3], noTrust, new Set(['ch']), new Set(['p'])), undefined)
  assert.equal(remedyOf(g, g.edges[4], noTrust, new Set(['ch']), new Set(['p'])), undefined)
  assert.equal(remedyOf(g, g.edges[5], noTrust, new Set(['ch']), new Set(['p'])), undefined)
  // 주인 계정이 그 위협의 사람이면 그 사람 자신의 권한은 조치 대상
  const owner: JudgeGraph = { nodes: { own: { kind: 'person' }, script: { kind: 'auto' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '실행 신원', from: 'script', to: 'own' }, { kind: '권한', from: 'own', to: 'doc', level: 'write', revocable: true }] }
  assert.equal(remedyOf(owner, owner.edges[1], noTrust, new Set(['doc'])), undefined)
  assert.equal(remedyOf(owner, owner.edges[1], noTrust, new Set(['doc']), new Set(['own'])), 'reduce-grant')
})

test('추적성 상실은 조치 지점을 내지 않는다(2026-12-02 결정)', () => {
  const g: JudgeGraph = {
    nodes: { p: { kind: 'person' }, q: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'p', to: 'bot' }, { kind: '호출', from: 'q', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', revocable: true },
      { kind: '권한', from: 'id', to: 'doc', level: 'write' }],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.primaryType === '추적성 상실')!
  assert.equal(t.cuts, undefined)
  assert.deepEqual(t.trace?.callers.map(c => c.person), ['p', 'q'])
})

test('자원 안 자격증명은 범위 간선으로 닿는다: 경로는 범위, 실행 신원, 권한이고 차단은 자격증명 제거', () => {
  const g: JudgeGraph = {
    nodes: {
      a: { kind: 'person', org: 'in' }, b: { kind: 'person', org: 'in' }, ch: { kind: 'res', cls: 'content', org: 'in' },
      tok: { kind: 'identity', credential: true, org: 'in' }, gh: { kind: 'identity', org: 'in' }, repo: { kind: 'res', cls: 'content', org: 'in' },
      // 테넌트 아래 자격증명은 테넌트 권한으로 꺼내지 않는다
      org: { kind: 'tenant' }, admin: { kind: 'person', org: 'in' }, key: { kind: 'identity', credential: true, org: 'in' }, vault: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '권한', from: 'a', to: 'ch', level: 'read' }, { kind: '권한', from: 'b', to: 'ch', level: 'read' },
      { kind: '범위', from: 'tok', to: 'ch', revocable: true }, { kind: '실행 신원', from: 'tok', to: 'gh' },
      { kind: '권한', from: 'gh', to: 'repo', level: 'write' },
      { kind: '권한', from: 'admin', to: 'org', level: 'admin' }, { kind: '범위', from: 'key', to: 'org' }, { kind: '권한', from: 'key', to: 'vault', level: 'read' },
    ],
  }
  const j = judge(g)
  assert.deepEqual(j.threats.map(t => `${t.person}|${t.target}`).sort(), ['a|repo', 'b|repo'])
  const ts = assemble(g, j.threats, j.trace)
  addCuts(g, ts, { verify: true, callers: j.callers })
  const t = ts.find(x => x.primaryType !== '추적성 상실')!
  assert.equal(t.point, 'ch')
  assert.deepEqual(t.path.hops.map(h => `${h.kind}:${h.from}>${h.to}`), ['범위:tok>ch', '실행 신원:tok>gh', '권한:gh>repo'])
  assert.deepEqual(t.cuts?.map(c => `${c.action}:${c.at.kind}:${c.at.from}>${c.at.to}:${c.verified}`), ['remove-credential:범위:tok>ch:true'])
  // 자원을 읽는 사람이 둘이라 그 신원 이름만 남는다(추적성 상실)
  assert.deepEqual(j.trace.map(x => x.identity), ['gh'])
})

test('화면 인원은 누구나를 숫자에 넣지 않고 따로 둔다(2026-11-20 결정)', () => {
  // 사람 둘과 누구나가 같은 자동화로 메시지를 바꾼다. 한 사람은 그룹 호출로만 들어온다
  const g: JudgeGraph = {
    nodes: {
      '@everyone': { kind: 'person', org: 'out', multi: 2 }, p: { kind: 'person' }, q: { kind: 'person' }, grp: { kind: 'group' },
      a: { kind: 'auto' }, id: { kind: 'identity' }, msg: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '호출', from: '@everyone', to: 'a' }, { kind: '호출', from: 'p', to: 'a' },
      { kind: '소속', from: 'q', to: 'grp' }, { kind: '호출', from: 'grp', to: 'a', revocable: true },
      { kind: '실행 신원', from: 'a', to: 'id', cap: { msg: 'write' }, revocable: true }, { kind: '권한', from: 'id', to: 'msg', level: 'write' },
    ],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace)
  addCuts(g, threats, { verify: true, callers: j.callers })
  const t = threats.find(x => x.target === 'msg')!
  assert.deepEqual(t.subjects.map(s => s.person).sort(), ['@everyone', 'p', 'q'])
  assert.deepEqual(t.headcount, { people: 2, everyone: true })
  const all = t.cuts!.find(c => hk(c.at) === '실행 신원|a|id')!
  assert.deepEqual(all.closed, { people: 2, everyone: true })
  assert.equal(all.closes, 3)
  const group = t.cuts!.find(c => hk(c.at) === '호출|grp|a')!
  assert.deepEqual(group.closed, { people: 1, everyone: false })
})

test('구성원 관계로 받은 권한은 구성원에서 빼기로 낸다', () => {
  const g: JudgeGraph = { nodes: { p: { kind: 'person' }, ch: { kind: 'res', cls: 'content' } }, edges: [] }
  const e: JudgeEdge = { kind: '권한', from: 'p', to: 'ch', level: 'write', revocable: true, member: true }
  assert.equal(remedyOf(g, e, noTrust, new Set()), 'remove-member')
})

test('퇴사 뒤 남은 활성 계정의 직접 권한은 계정마다 한 건으로 묶고 계정 비활성화 하나로 닫는다(2026-12-02 결정)', () => {
  const g: JudgeGraph = {
    nodes: {
      hub: { kind: 'person', org: 'out', provider: 'idp', hub: true, same: 'acct' }, acct: { kind: 'person', org: 'out', provider: 's', same: 'hub' },
      other: { kind: 'person', org: 'out', provider: 's' }, emp: { kind: 'person', provider: 's' },
      org: { kind: 'tenant', provider: 's' }, r1: { kind: 'res', cls: 'content', provider: 's' }, r2: { kind: 'res', cls: 'control', provider: 's' },
      r3: { kind: 'res', cls: 'content', provider: 's' },
    },
    edges: [
      { kind: '소속', from: 'acct', to: 'org', revocable: true }, { kind: '권한', from: 'acct', to: 'r1', level: 'write', revocable: true },
      { kind: '권한', from: 'acct', to: 'r2', level: 'admin', revocable: true }, { kind: '권한', from: 'acct', to: 'r3', level: 'read', revocable: true },
      { kind: '권한', from: 'other', to: 'r3', level: 'read', revocable: true }, { kind: '권한', from: 'emp', to: 'r1', level: 'read', revocable: true },
    ],
  }
  const j = judge(g)
  const before = assemble(g, j.threats, j.trace, undefined, j)
  assert.equal(before.filter(t => t.path.hops[0]?.from === 'acct' && t.subjects.length === 1).length, 2)
  const threats = mergeLeftover(g, before, new Set(['acct']), j)
  const merged = threats.filter(t => t.point === 'acct')
  assert.equal(merged.length, 1)
  assert.equal(merged[0].target, 'org')
  assert.deepEqual(merged[0].targets, ['r1', 'r2'])
  assert.deepEqual(merged[0].path.hops.map(h => `${h.kind}|${h.from}|${h.to}`), ['소속|acct|org'])
  assert.deepEqual(merged[0].subjects.map(s => `${s.person}|${s.levels.join(',')}`), ['hub|읽기,쓰기,관리'])
  // 맞춤 심각도 재료: 묶은 위협들의 같은 길은 한 번, 범위는 넓은 쪽
  assert.deepEqual(merged[0].entries, [{ spot: 'member', need: 'none', effort: 'usual', recorded: true, outside: true }])
  assert.equal(merged[0].extent, 'some')
  // Access Gap 벤: 파생 접근 원은 묶은 사람, 직접 권한 원은 묶인 대상의 직접 권한 보유자. 권한 없는 접근자 합계에 남는다(2026-12-03 결정)
  const gap = merged[0].accessGap!
  assert.deepEqual(gap.people.map(p => `${p.person}|${p.direct}|${p.derived}|${p.gained.join(',')}`), ['hub|null|관리|읽기,쓰기,관리', 'emp|읽기|null|'])
  assert.deepEqual([gap.unauthorized, gap.excess, gap.derivedCount, gap.directCount], [1, 0, 1, 1])
  // 묶은 위협만으로도 합계에 퇴사자가 들어간다
  assert.deepEqual(gapSummary(merged), { people: 1, peopleConfirmed: 1, peopleUnconfirmed: 0, threats: 1 })
  // 다른 사람과 함께 받은 대상의 위협은 묶지 않는다
  assert.ok(threats.some(t => t.target === 'r3' && t.subjects.length === 2))
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted, leftover: new Set(['acct']) })
  assert.deepEqual(merged[0].cuts!.map(c => `${c.action}:${hk(c.at)}:${c.closes}/${c.of}:${c.verified}`), ['disable-account:소속|acct|org:1/1:true'])
})

test('조직 밖 사람의 비인가 접근에 같이 붙은 데이터 반출은 차원으로 연다. 다른 연동 지점의 같은 사람 줄이 겹쳐 조합이 되지 않는다(적대적 검증, 2026-12-07)', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, own: { kind: 'person' }, doc: { kind: 'res', cls: 'content' }, bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [
      { kind: '권한', from: 'own', to: 'doc', level: 'admin' },
      { kind: '권한', from: 'ext', to: 'doc', level: 'read', revocable: true },
      { kind: '호출', from: 'ext', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' } }, { kind: '권한', from: 'id', to: 'doc', level: 'write' },
    ],
  }
  const j = judge(g)
  const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted })
  const of = (point: string) => threats.find(t => t.point === point)!.cuts!.map(c => `${hk(c.at)}|${(c.with ?? []).length}`)
  assert.deepEqual(threats.map(t => `${t.point}|${t.types.join('+')}`).sort(), ['bot|데이터 반출+비인가 접근', 'doc|데이터 반출+비인가 접근'])
  assert.deepEqual(of('doc'), ['권한|ext|doc|0'])
  assert.deepEqual(of('bot'), ['실행 신원|bot|id|0'])
})

test('흐름으로 온 반출 읽기와 조직 밖 사람 쓰기가 한 줄로 합쳐져도 흐름 반출 접근을 연다. 쓰기만 끊는 호출 제한은 닫지 못한다(적대적 검증, 2026-12-07)', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, own: { kind: 'person' }, grp: { kind: 'group' }, doc: { kind: 'res', cls: 'content' }, box: { kind: 'res', cls: 'content', org: 'out' },
      flow: { kind: 'auto' }, fid: { kind: 'identity' } },
    edges: [
      { kind: '권한', from: 'own', to: 'doc', level: 'admin' },
      { kind: '소속', from: 'ext', to: 'grp' },
      { kind: '권한', from: 'ext', to: 'box', level: 'read' },
      { kind: '데이터 흐름', from: 'doc', to: 'box', via: 'flow' },
      { kind: '호출', from: 'grp', to: 'flow' },
      { kind: '실행 신원', from: 'flow', to: 'fid', cap: { doc: 'write' } }, { kind: '권한', from: 'fid', to: 'doc', level: 'write' },
    ],
  }
  const j = judge(g)
  const row = j.threats.find(t => t.person === 'ext' && t.target === 'doc')!
  assert.deepEqual([row.types.join('+'), row.dim, !!row.flowOut], ['데이터 반출+비인가 접근', 'rw', true])
  const threats = assemble(g, j.threats, j.trace).filter(t => t.primaryType !== '추적성 상실')
  addCuts(g, threats, { verify: true, callers: j.callers, trusted: j.trusted })
  const t = threats.find(x => x.point === 'flow' && x.targets.includes('doc'))!
  assert.ok(!t.cuts!.some(c => c.action === 'limit-callers'))
})
