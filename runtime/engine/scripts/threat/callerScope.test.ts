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
