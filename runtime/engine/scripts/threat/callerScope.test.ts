// 접속자 권한 차용을 자동화가 받은 scope 로 자르는지 (2026-11-13)
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { callerScopeCap, ownerScopeCap, VENDOR_EDGES } from '../../src/detection/threat/vendorEdges'
import { assemble } from '../../src/detection/threat/assemble'

const table = VENDOR_EDGES.callerRunAs[0].scopes
const g = (scope: string): JudgeGraph => ({
  nodes: {
    author: { kind: 'person', org: 'in' },
    admin: { kind: 'person', org: 'in' },
    domain: { kind: 'tenant', org: 'in' },
    webapp: { kind: 'auto', org: 'in', provider: 'gws' },
    users: { kind: 'res', cls: 'content', org: 'in', provider: 'gws', type: 'user' },
    roles: { kind: 'res', cls: 'control', org: 'in', provider: 'gws', type: 'roleassignment' },
  },
  edges: [
    { kind: '소속', from: 'author', to: 'domain' },
    { kind: '소속', from: 'admin', to: 'domain' },
    { kind: '권한', level: 'admin', from: 'author', to: 'webapp' },
    { kind: '호출', from: 'domain', to: 'webapp' },
    { kind: '실행 신원', mode: 'caller', from: 'webapp', to: 'webapp', borrowAdminOnly: true, borrowCap: callerScopeCap([`https://www.googleapis.com/auth/${scope}`], table) },
    { kind: '권한', level: 'admin', from: 'admin', to: 'users' },
    { kind: '권한', level: 'admin', from: 'admin', to: 'roles' },
  ],
})
const rows = (scope: string) => judge(g(scope)).threats.filter(t => t.person === 'author').map(t => `${t.target}:${t.types.join('+')}`).sort()

test('scope 표: readonly 는 읽기, 종류는 scope 묶음대로, 표에 없으면 버림', () => {
  assert.deepEqual(callerScopeCap(['https://www.googleapis.com/auth/admin.directory.user.readonly'], table), [{ level: 'read', types: ['user'] }])
  assert.deepEqual(callerScopeCap(['https://www.googleapis.com/auth/admin.directory.rolemanagement'], table), [{ level: 'admin', types: ['role', 'roleassignment'] }])
  assert.deepEqual(callerScopeCap(['https://www.googleapis.com/auth/admin.reports.audit.readonly'], table), [{ level: 'read' }])
  assert.deepEqual(callerScopeCap(['https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/script.external_request'], table), [])
})

test('사용자 읽기 scope 만 받은 웹앱은 사용자 읽기만 빌린다', () => {
  assert.deepEqual(rows('admin.directory.user.readonly'), ['users:비인가 접근'])
})

test('역할 관리 scope 를 받은 웹앱은 역할 관리만 빌린다', () => {
  assert.deepEqual(rows('admin.directory.rolemanagement'), ['roles:비인가 접근'])
})

// 실데이터 모양: 관리 콘솔 역할은 테넌트에 걸리고 사용자 계정은 테넌트에 소속으로 이어진다(2026-11-13 r3)
const people = (): JudgeGraph => ({
  nodes: {
    author: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
    admin: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
    u1: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
    u2: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
    customer: { kind: 'tenant', provider: 'gws', type: 'customer' },
    webapp: { kind: 'auto', org: 'in', provider: 'gws' },
  },
  edges: [
    ...['author', 'admin', 'u1', 'u2'].map(k => ({ kind: '소속' as const, from: k, to: 'customer' })),
    { kind: '권한', level: 'admin', from: 'author', to: 'webapp' },
    { kind: '호출', from: 'customer', to: 'webapp' },
    { kind: '실행 신원', mode: 'caller', from: 'webapp', to: 'webapp', borrowAdminOnly: true, borrowCap: callerScopeCap(['https://www.googleapis.com/auth/admin.directory.user.readonly'], table) },
    { kind: '권한', level: 'admin', from: 'admin', to: 'customer' },
  ],
})

test('테넌트 관리자의 사용자 읽기를 빌리면 다른 사람 계정 읽기는 비인가 접근, 관리자 본인은 새 접근 아님', () => {
  const t = judge(people()).threats
  assert.deepEqual(t.filter(x => x.person === 'admin'), [])
  assert.deepEqual(t.filter(x => x.person === 'author').map(x => `${x.target}:${x.types.join('+')}`).sort(), ['admin:비인가 접근', 'u1:비인가 접근', 'u2:비인가 접근'])
})

test('같은 웹앱의 다른 사람 계정 대상은 테넌트 한 건으로 묶는다', () => {
  const g = people()
  const j = judge(g)
  const a = assemble(g, j.threats, j.trace)
  assert.equal(a.length, 1)
  assert.equal(a[0].target, 'customer')
  assert.equal(a[0].primaryType, '비인가 접근')
  assert.deepEqual([...a[0].targets].sort(), ['admin', 'u1', 'u2'])
})

// 경로에 실행 방식과 권한을 빌려 주는 사람을 싣는다(2026-12-07)
const callerHopOf = (g: JudgeGraph) => {
  const j = judge(g)
  const a = assemble(g, j.threats, j.trace)
  return { threat: a[0], hop: a[0].path.hops.find(h => h.kind === '실행 신원')! }
}

test('접속자 권한 차용 간선은 caller 와 빌려 주는 사람, 모두 테넌트 관리자면 관리자 표시', () => {
  const { hop } = callerHopOf(people())
  assert.equal(hop.mode, 'caller')
  assert.deepEqual(hop.lenders, ['admin'])
  assert.equal(hop.lendersAdmin, true)
})

test('관리자가 아닌 사람도 대상 권한을 빌려 주면 빌려 주는 사람에 들고 관리자 표시는 없다', () => {
  const g = people()
  g.nodes.reader = { kind: 'person', org: 'in', provider: 'gws', type: 'user' }
  g.edges.push({ kind: '소속', from: 'reader', to: 'customer' }, { kind: '권한', level: 'read', from: 'reader', to: 'customer' })
  const { hop } = callerHopOf(g)
  assert.deepEqual(hop.lenders, ['admin', 'reader'])
  assert.equal(hop.lendersAdmin, undefined)
})

test('자동화를 만든 계정의 권한 간선에만 작성자 표시', () => {
  const g = people()
  assert.equal(callerHopOf(g).threat.subjects[0].lead?.[0]?.author, undefined)
  g.nodes.webapp = { ...g.nodes.webapp, author: 'author' }
  const lead = callerHopOf(g).threat.subjects[0].lead!
  assert.deepEqual(lead.map(h => [h.kind, h.from, h.to, h.author]), [['권한', 'author', 'webapp', true]])
})

test('고정 실행 신원 간선에는 caller 와 빌려 주는 사람이 없다', () => {
  const g = fixedGraph({ answers: 'write' })
  const j = judge(g)
  const hops = assemble(g, j.threats, j.trace).flatMap(t => t.path.hops).filter(h => h.kind === '실행 신원')
  assert.ok(hops.length > 0)
  assert.ok(hops.every(h => h.mode === undefined && h.lenders === undefined))
})

// 고정 실행 신원 자동화의 동작 범위를 토큰 scope 로 정한다(engine#608, 2026-12-01)
const owner = VENDOR_EDGES.ownerRunAs[0]
const SHEET = 'application/vnd.google-apps.spreadsheet'
const DOC = 'application/vnd.google-apps.document'
const ownerNodes: JudgeGraph['nodes'] = {
  caller: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
  owner: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
  other: { kind: 'person', org: 'in', provider: 'gws', type: 'user' },
  tenant: { kind: 'tenant', provider: 'gws', type: 'customer' },
  script: { kind: 'auto', org: 'in', provider: 'gws', type: 'project' },
  answers: { kind: 'res', cls: 'content', org: 'in', provider: 'gws', type: 'file' },
  sheet: { kind: 'res', cls: 'content', org: 'in', provider: 'gws', type: 'file' },
  doc: { kind: 'res', cls: 'content', org: 'in', provider: 'gws', type: 'file' },
  engine: { kind: 'res', cls: 'content', org: 'in', provider: 'gcp', type: 'engine' },
}
const mime = new Map([['answers', SHEET], ['sheet', SHEET], ['doc', DOC]])
const cap = (scopes: string[], container?: string) =>
  ownerScopeCap(scopes.map(s => (s.startsWith('http') || s === 'openid' ? s : `https://www.googleapis.com/auth/${s}`)), owner, table, ownerNodes, mime, 'gws', container)

test('동작 범위: currentonly 는 붙은 파일 하나, 붙은 파일을 모르면 모름', () => {
  assert.deepEqual(cap(['script.external_request', 'script.scriptapp', 'spreadsheets.currentonly'], 'answers'), { answers: 'write' })
  assert.equal(cap(['spreadsheets.currentonly']), undefined)
})

test('동작 범위: 편집기 scope 는 그 종류 파일 쓰기, drive.readonly 는 Drive 전체 읽기', () => {
  assert.deepEqual(cap(['spreadsheets', 'drive.readonly']), { answers: 'write', sheet: 'write', doc: 'read' })
  assert.deepEqual(cap(['spreadsheets.readonly']), { answers: 'read', sheet: 'read' })
  assert.deepEqual(cap(['admin.directory.user.readonly']), { caller: 'read', owner: 'read', other: 'read' })
})

test('동작 범위: 표에 없는 scope, 종류를 정하지 못하는 scope, drive.file 은 모름', () => {
  assert.equal(cap(['gmail.readonly']), undefined)
  assert.equal(cap(['cloud-platform']), undefined)
  assert.equal(cap(['drive.file']), undefined)
  assert.equal(cap(['openid', 'drive']), undefined)
})

const fixedGraph = (c?: Record<string, 'read' | 'write' | 'admin'>): JudgeGraph => ({
  nodes: ownerNodes,
  edges: [
    ...['caller', 'owner', 'other'].map(k => ({ kind: '소속' as const, from: k, to: 'tenant' })),
    { kind: '호출', from: 'tenant', to: 'script' },
    { kind: '권한', level: 'admin', from: 'owner', to: 'script' },
    { kind: '실행 신원', from: 'script', to: 'owner', ...(c ? { cap: c } : {}) },
    ...['answers', 'sheet', 'doc', 'engine'].map(t => ({ kind: '권한' as const, level: 'admin' as const, from: 'owner', to: t })),
  ],
})
const callerRows = (c?: Record<string, 'read' | 'write' | 'admin'>) => judge(fixedGraph(c)).threats.filter(t => t.person === 'caller')

test('동작 범위가 있으면 호출자는 그 대상만 얻고 확정, 없으면 신원 권한 전부를 능력 범위 모름으로 얻는다', () => {
  const capped = callerRows({ answers: 'write' })
  assert.deepEqual([...new Set(capped.map(t => t.target))], ['answers'])
  assert.ok(capped.every(t => t.certainty !== '미확정'))
  const open = callerRows()
  assert.deepEqual([...new Set(open.map(t => t.target))].sort(), ['answers', 'doc', 'engine', 'sheet'])
  assert.ok(open.every(t => t.certainty === '미확정'))
})

// 빌려 주는 사람은 판정이 얻은 수준을 빌려 주는 사람만, 묶인 위협 사람은 빼고, 확정 판정은 확정 호출자만(2026-12-07 검증 지적)
const editors = (extra: JudgeGraph['edges'] = []): JudgeGraph => ({
  nodes: {
    a: { kind: 'person', org: 'in' }, b: { kind: 'person', org: 'in' }, c: { kind: 'person', org: 'in' }, u: { kind: 'person', org: 'in' },
    domain: { kind: 'tenant', org: 'in' },
    webapp: { kind: 'auto', org: 'in', obs_borrow: true },
    file: { kind: 'res', cls: 'content', org: 'in' },
  },
  edges: [
    ...['a', 'b', 'c'].map(k => ({ kind: '소속' as const, from: k, to: 'domain' })),
    { kind: '호출', from: 'domain', to: 'webapp' },
    { kind: '실행 신원', mode: 'caller', from: 'webapp', to: 'webapp' },
    { kind: '권한', level: 'write', from: 'a', to: 'webapp' },
    { kind: '권한', level: 'write', from: 'c', to: 'webapp' },
    { kind: '권한', level: 'read', from: 'a', to: 'file' },
    { kind: '권한', level: 'read', from: 'c', to: 'file' },
    { kind: '권한', level: 'write', from: 'b', to: 'file' },
    ...extra,
  ],
})

test('쓰기를 얻은 위협의 빌려 주는 사람은 쓰기를 빌려 주는 사람만이고 묶인 위협 사람은 들지 않는다', () => {
  const g = editors()
  const j = judge(g)
  const a = assemble(g, j.threats, j.trace).find(t => t.target === 'file')!
  assert.deepEqual(a.subjects.map(s => s.person).sort(), ['a', 'c'])
  assert.deepEqual(a.path.hops.find(h => h.mode === 'caller')?.lenders, ['b'])
})

test('확정 판정의 빌려 주는 사람은 부르는 길이 확정인 사람만', () => {
  const g = editors([
    { kind: '권한', level: 'write', from: 'u', to: 'file' },
    { kind: '호출', from: 'u', to: 'webapp', uncertain: ['허용 호출자 모름'] },
  ])
  const j = judge(g)
  const row = j.threats.find(t => t.person === 'a' && t.target === 'file')!
  assert.equal(row.certainty, '확정')
  assert.deepEqual(row.hops.find(h => h.mode === 'caller')?.lent?.map(l => l.person), ['b'])
})

test('lead 중간의 접속자 권한 차용 간선도 게시에 실행 방식과 빌려 주는 사람을 싣는다', () => {
  const g: JudgeGraph = {
    nodes: {
      p1: { kind: 'person', org: 'in' }, p2: { kind: 'person', org: 'in' }, p3: { kind: 'person', org: 'in' },
      A1: { kind: 'auto', obs_borrow: true }, A2: { kind: 'auto', obs_borrow: true }, R1: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '권한', from: 'p1', to: 'A1', level: 'write' },
      { kind: '호출', from: 'p3', to: 'A1' },
      { kind: '실행 신원', from: 'A1', to: 'A1', mode: 'caller' },
      { kind: '권한', from: 'p3', to: 'A2', level: 'write' },
      { kind: '호출', from: 'p2', to: 'A2' },
      { kind: '실행 신원', from: 'A2', to: 'A2', mode: 'caller' },
      { kind: '권한', from: 'p2', to: 'R1', level: 'write' },
    ],
  }
  const j = judge(g)
  const t = assemble(g, j.threats, j.trace).find(x => x.target === 'R1')!
  const lead = t.subjects.find(s => s.person === 'p1')!.lead!
  assert.deepEqual(lead.filter(h => h.mode === 'caller').map(h => [h.from, h.to, h.lenders]), [['A1', 'A2', ['p3']]])
})

test('위협 사람끼리 서로 빌려 주면 판정 줄마다 받는 사람만 빼고 합친다', () => {
  const g: JudgeGraph = {
    nodes: {
      a: { kind: 'person', org: 'in' }, c: { kind: 'person', org: 'in' }, domain: { kind: 'tenant', org: 'in' },
      webapp: { kind: 'auto', org: 'in', obs_borrow: true }, x: { kind: 'res', cls: 'content', org: 'in' }, y: { kind: 'res', cls: 'content', org: 'in' },
    },
    edges: [
      { kind: '소속', from: 'a', to: 'domain' }, { kind: '소속', from: 'c', to: 'domain' },
      { kind: '호출', from: 'domain', to: 'webapp' }, { kind: '실행 신원', mode: 'caller', from: 'webapp', to: 'webapp' },
      { kind: '권한', level: 'write', from: 'a', to: 'webapp' }, { kind: '권한', level: 'write', from: 'c', to: 'webapp' },
      { kind: '권한', level: 'read', from: 'a', to: 'x' }, { kind: '권한', level: 'read', from: 'c', to: 'y' },
    ],
  }
  const rows = judge(g).threats
  const lentTo = (p: string, t: string) => rows.find(r => r.person === p && r.target === t)?.hops.find(h => h.mode === 'caller')?.lent?.map(l => l.person)
  assert.deepEqual(lentTo('a', 'y'), ['c'])
  assert.deepEqual(lentTo('c', 'x'), ['a'])
})
