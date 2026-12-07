// 실데이터 채점에서 찾은 일반 규칙 시험 (2026-11-12)
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { assemble } from '../../src/detection/threat/assemble'
import { accessTable } from '../../src/detection/threat/accessTable'

const kinds = (g: JudgeGraph) => judge(g).threats.map(t => `${t.person}|${t.target}|${t.types.join('+')}`).sort()

test('다른 사람 계정을 관리하게 되면 접근이 없던 사람은 비인가 접근, 프로필을 읽던 사람은 권한 상승', () => {
  const g = (reads: boolean): JudgeGraph => ({
    nodes: { a: { kind: 'person' }, b: { kind: 'person' }, bot: { kind: 'auto' }, svc: { kind: 'identity' } },
    edges: [{ kind: '호출', from: 'a', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'svc' }, { kind: '권한', from: 'svc', to: 'b', level: 'admin' },
      ...(reads ? [{ kind: '권한' as const, from: 'a', to: 'b', level: 'read' as const }] : [])],
  })
  assert.ok(kinds(g(false)).includes('a|b|비인가 접근'))
  assert.ok(kinds(g(true)).includes('a|b|권한 상승'))
})

test('자동화가 내는 효과는 호출자가 얻음', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person' }, bot: { kind: 'auto' }, b: { kind: 'identity' } },
    edges: [{ kind: '호출', from: 'a', to: 'bot' }, { kind: '효과', from: 'bot', to: 'b', level: 'write' }],
  }
  assert.ok(kinds(g).includes('a|b|비인가 접근'))
})

test('같은 사람의 다른 계정이 이미 가진 권한은 위협 아님, 약한 연결이면 미확정', () => {
  const base = (link: 'same' | 'weak'): JudgeGraph => ({
    nodes: { a: { kind: 'person', [link]: ['a2'] }, a2: { kind: 'person', [link]: ['a'] }, bot: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '호출', from: 'a', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'write' },
      { kind: '권한', from: 'a2', to: 'repo', level: 'write' }],
  })
  assert.ok(!judge(base('same')).threats.some(t => t.person === 'a' && t.target === 'repo'))
  assert.ok(judge(base('weak')).threats.some(t => t.person === 'a' && t.target === 'repo' && t.certainty === '미확정'))
})

test('승인한 조직 밖 수신자는 읽기가 빠지고 쓰기는 남음(사례 N20), 취소 행은 게시가 안 읽음', async () => {
  const { applyApprovals } = await import('../../src/detection/threat/approvals')
  const g = (): JudgeGraph => ({
    nodes: { 'outside:a@partner.test': { kind: 'person', org: 'unknown' }, doc: { kind: 'res', cls: 'content' }, cfg: { kind: 'res', cls: 'control' },
      bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [{ kind: '권한', from: 'outside:a@partner.test', to: 'doc', level: 'read' }, { kind: '호출', from: 'outside:a@partner.test', to: 'bot' },
      { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'cfg', level: 'write' }],
  })
  const graph = { objectsByKey: new Map() } as never
  const before = kinds(g())
  assert.ok(before.some(k => k.startsWith('outside:a@partner.test|doc|')))
  const approved = g()
  applyApprovals(approved, [{ list: 'destination', kind: 'domain', target: 'partner.test', source: 'customer' }], graph)
  const after = kinds(approved)
  assert.ok(!after.some(k => k.startsWith('outside:a@partner.test|doc|')), '읽기는 빠짐')
  assert.ok(after.some(k => k.startsWith('outside:a@partner.test|cfg|')), '쓰기는 남음')
  const pub = g()
  applyApprovals(pub, [{ list: 'public', kind: 'object', target: 'doc', source: 'customer' }], graph)
  assert.ok(!kinds(pub).some(k => k.startsWith('outside:a@partner.test|doc|')), '공개 의도 대상은 빠짐')
})

test('직접 수준을 모르는 대상(수준 없는 역할)의 판정은 미확정', () => {
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' }, org: { kind: 'res', cls: 'control' } },
    edges: [{ kind: '권한', from: 'a', to: 'org' }, { kind: '호출', from: 'a', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'org', level: 'admin' }],
  }
  const t = judge(g).threats.find(x => x.person === 'a' && x.target === 'org')
  assert.equal(t?.certainty, '미확정')
})

test('약한 연결은 대상이 아니라 차원마다 본다: 같은 대상의 쓰기 이상이 남아도 이미 읽던 읽기는 미확정', () => {
  // a2 는 repo 를 읽기만, a 는 자동화를 고쳐 repo 를 관리. 같은 사람이면 읽기는 새것이 아니고 관리는 새것.
  // 같은 사람으로 합치면 유형이 권한 상승으로 바뀌지만 관리는 그래도 새 접근이라 확정 줄은 그 사람 기준선대로 비인가 접근(2026-11-19 결정)
  const g: JudgeGraph = {
    nodes: { a: { kind: 'person', weak: ['a2'] }, a2: { kind: 'person', weak: ['a'] }, bot: { kind: 'auto' }, id: { kind: 'identity' }, repo: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'a', to: 'bot', level: 'write' }, { kind: '실행 신원', from: 'bot', to: 'id' }, { kind: '권한', from: 'id', to: 'repo', level: 'admin' },
      { kind: '권한', from: 'a2', to: 'repo', level: 'read' }],
  }
  const r = judge(g).threats.filter(t => t.person === 'a' && t.target === 'repo').map(t => `${t.types.join('+')}|${t.certainty}`).sort()
  assert.deepEqual(r, ['비인가 접근|미확정', '비인가 접근|확정'])
  assert.ok(judge(g).threats.find(t => t.person === 'a' && t.certainty === '미확정')!.flags.includes('같은 사람 연결 약함'))
})

test('연결이 하나도 없는 계정은 다른 사람: 그 SaaS 계정이 없는 사람이 이미 닿는 대상도 확정(2026-11-30 결정)', () => {
  // x 는 SaaS A 계정(연결 없음). y 는 SaaS B 사람이고 A 계정이 없다. 연결이 없으니 x 와 y 는 다른 사람이고 y 의 직접 권한을 합치지 않는다
  const g: JudgeGraph = {
    nodes: {
      x: { kind: 'person', provider: 'A' }, y: { kind: 'person', provider: 'B' },
      z: { kind: 'person', provider: 'A', same: ['w'] }, w: { kind: 'person', provider: 'B', same: ['z'] },
      bot: { kind: 'auto' }, id: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' }, note: { kind: 'res', cls: 'content' }, cfg: { kind: 'res', cls: 'control' },
    },
    edges: [{ kind: '권한', from: 'x', to: 'bot', level: 'write' }, { kind: '실행 신원', from: 'bot', to: 'id' },
      { kind: '권한', from: 'id', to: 'doc', level: 'read' }, { kind: '권한', from: 'id', to: 'note', level: 'read' },
      { kind: '권한', from: 'id', to: 'y', level: 'admin' }, { kind: '권한', from: 'id', to: 'z', level: 'admin' }, { kind: '권한', from: 'id', to: 'cfg', level: 'write' },
      { kind: '권한', from: 'y', to: 'doc', level: 'read' }, { kind: '권한', from: 'z', to: 'note', level: 'read' }],
  }
  const r = judge(g)
  assert.deepEqual(r.threats.filter(t => t.person === 'x').map(t => `${t.target}|${t.types.join('+')}|${t.certainty}`).sort(),
    ['cfg|비인가 접근|확정', 'doc|비인가 접근|확정', 'note|비인가 접근|확정', 'y|비인가 접근|확정', 'z|비인가 접근|확정'])
  // 접근 표에도 미확정 이유가 붙지 않는다
  assert.ok(r.access().filter(a => a.person === 'x').every(a => Object.values(a.gained ?? {}).every(v => v?.certainty === '확정')))
})

test('실물이 SaaS 밖에 있는 자격증명(배포 키, 인증서)은 담긴 자원을 읽어도 꺼내지 못한다', () => {
  const mk = (heldElsewhere: boolean): JudgeGraph => ({
    nodes: {
      p: { kind: 'person' }, q: { kind: 'person' }, repo: { kind: 'res', cls: 'content' }, doc: { kind: 'res', cls: 'content' },
      key: { kind: 'identity', credential: true, ...(heldElsewhere ? { heldElsewhere: true } : {}) },
    },
    edges: [{ kind: '권한', from: 'p', to: 'repo', level: 'read' }, { kind: '권한', from: 'q', to: 'repo', level: 'read' },
      { kind: '범위', from: 'key', to: 'repo' }, { kind: '권한', from: 'key', to: 'doc', level: 'read' }],
  })
  const open = judge(mk(false))
  assert.ok(open.threats.some(t => t.target === 'doc'))
  assert.deepEqual(open.trace.map(t => t.identity), ['key'])
  const sealed = judge(mk(true))
  assert.deepEqual(sealed.threats.filter(t => t.target === 'doc'), [])
  assert.deepEqual(sealed.trace, [])
})

// Access Gap 먼저, 분류기는 Access Gap 만 (2026-11-18 결정, aegi-adapter-engine#489)

test('그룹에 읽기만 새로 생기면 위협 아님, 쓰기가 생기면 비인가 접근', () => {
  const g = (level: 'read' | 'write'): JudgeGraph => ({
    nodes: { a: { kind: 'person' }, vault: { kind: 'res', cls: 'content' }, tok: { kind: 'identity', credential: true }, grp: { kind: 'group' } },
    edges: [{ kind: '권한', from: 'a', to: 'vault', level: 'read' }, { kind: '범위', from: 'tok', to: 'vault' }, { kind: '권한', from: 'tok', to: 'grp', level }],
  })
  assert.ok(!kinds(g('read')).some(k => k.startsWith('a|grp|')))
  assert.ok(kinds(g('write')).includes('a|grp|비인가 접근'))
})

const shareGraph = (level: 'read' | 'write' | 'admin', approved = false): JudgeGraph => ({
  nodes: { ext: { kind: 'person', org: 'out', ...(approved ? { approved: 'customer' as const } : {}) }, own: { kind: 'person' }, doc: { kind: 'res', cls: 'content' } },
  edges: [{ kind: '권한', from: 'own', to: 'doc', level: 'admin' }, { kind: '권한', from: 'ext', to: 'doc', level }],
})

test('조직 밖 사람의 기준선은 없음: 직접 공유 읽기와 쓰기는 비인가 접근과 데이터 반출, 사람마다 조직 밖 표시', () => {
  assert.ok(kinds(shareGraph('read')).includes('ext|doc|데이터 반출+비인가 접근'))
  assert.ok(kinds(shareGraph('write')).includes('ext|doc|데이터 반출+비인가 접근'))
  const admin = judge(shareGraph('admin')).threats.find(t => t.person === 'ext' && t.target === 'doc')!
  assert.equal(admin.level, 'admin')
  assert.ok(admin.external)
  assert.ok(judge(shareGraph('read')).threats.every(t => t.person !== 'ext' || t.external))
})

test('승인 범위는 읽기: 승인된 사람의 직접 공유 읽기는 승인됨으로 빠지고 쓰기는 권한 상승', () => {
  assert.ok(!judge(shareGraph('read', true)).threats.some(t => t.person === 'ext'))
  assert.ok(kinds(shareGraph('write', true)).includes('ext|doc|권한 상승'))
  // 같은 대상에 승인 없는 사람의 직접 공유 위협이 있으면 승인된 사람은 그 벤에 승인됨으로 보인다
  const g = shareGraph('read', true)
  g.nodes.ext2 = { kind: 'person', org: 'out' }
  g.edges.push({ kind: '권한', from: 'ext2', to: 'doc', level: 'read' })
  const r = judge(g)
  const t = assemble(g, r.threats, r.trace, undefined, r).find(x => x.target === 'doc')!
  assert.deepEqual(t.accessGap!.people.filter(p => p.person.startsWith('ext')).map(p => `${p.person}|${p.excluded ?? ''}|${p.share ?? ''}`), ['ext|승인됨|읽기', 'ext2||읽기'])
  assert.equal(t.accessGap!.unauthorized, 1)
})

test('조직 밖 사람의 직접 공유는 Access Gap 벤에 직접 공유로 들어가 권한 없는 접근자로 세고, 접근 표 새 권한에도 들어간다', () => {
  const g = shareGraph('read')
  const r = judge(g)
  const t = assemble(g, r.threats, r.trace, undefined, r).find(x => x.target === 'doc')!
  const ext = t.accessGap!.people.find(p => p.person === 'ext')!
  assert.deepEqual({ direct: ext.direct, derived: ext.derived, gained: ext.gained, share: ext.share }, { direct: null, derived: '읽기', gained: ['읽기'], share: '읽기' })
  assert.equal(t.accessGap!.unauthorized, 1)
  assert.equal(t.accessGap!.directCount, 1)
  const row = accessTable(r.access()).targets.doc.find(x => x.person === 'ext')!
  assert.deepEqual(row.gained, { 읽기: { certainty: '확정', share: true } })
  // 승인된 사람은 승인 범위(읽기) 안이라 접근 표 새 권한이 없고 벤에는 승인됨으로 보인다
  const ga = shareGraph('read', true)
  const ra = judge(ga)
  assert.equal(accessTable(ra.access()).targets.doc.find(x => x.person === 'ext')!.gained, undefined)
})

test('조직 밖 사람의 읽기와 쓰기가 다른 경로에서 오면 연동 지점마다 비인가 접근과 데이터 반출. 조직 안 대상으로 가는 흐름은 반출 흐름이 아님', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, src: { kind: 'res', cls: 'content' }, flow: { kind: 'auto' }, fid: { kind: 'identity' }, doc: { kind: 'res', cls: 'content' },
      bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [
      { kind: '권한', from: 'ext', to: 'src', level: 'read' }, { kind: '데이터 흐름', from: 'doc', to: 'src', via: 'flow' },
      { kind: '실행 신원', from: 'flow', to: 'fid' }, { kind: '권한', from: 'fid', to: 'doc', level: 'read' },
      { kind: '호출', from: 'ext', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' } }, { kind: '권한', from: 'id', to: 'doc', level: 'write' },
    ],
  }
  const rows = judge(g).threats.filter(t => t.person === 'ext' && t.target === 'doc').map(t => `${t.point}|${t.types.join('+')}|${t.certainty}`).sort()
  assert.deepEqual(rows, ['bot|데이터 반출+비인가 접근|확정', 'flow|데이터 반출+비인가 접근|확정'])
})

test('조직 밖 계정은 직원 계정과 약하게 이어져도, 직접 수준을 몰라도 판정이 그대로 확정', () => {
  const g = (link: 'weak' | 'unknown'): JudgeGraph => ({
    nodes: { ext: { kind: 'person', org: 'out', ...(link === 'weak' ? { weak: ['emp'] } : {}) }, emp: { kind: 'person', ...(link === 'weak' ? { weak: ['ext'] } : {}) },
      doc: { kind: 'res', cls: 'content' }, bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [
      { kind: '권한', from: 'emp', to: 'doc', level: 'write' }, { kind: '호출', from: 'ext', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { doc: 'write' } },
      { kind: '권한', from: 'id', to: 'doc', level: 'write' },
      ...(link === 'unknown' ? [{ kind: '권한' as const, from: 'ext', to: 'doc' }] : []),
    ],
  })
  for (const link of ['weak', 'unknown'] as const) {
    const t = judge(g(link)).threats.find(x => x.person === 'ext' && x.target === 'doc' && x.types.includes('비인가 접근'))
    assert.ok(t, link)
    assert.equal(t.certainty, '확정', link)
  }
})

test('조직 밖 사람의 본인 객체는 읽기, 쓰기 모두 대상이 아니다', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, own: { kind: 'person' }, doc: { kind: 'res', cls: 'content', owner: 'ext' } },
    edges: [{ kind: '권한', from: 'own', to: 'doc', level: 'admin' }, { kind: '권한', from: 'ext', to: 'doc', level: 'write' }],
  }
  assert.ok(!judge(g).threats.some(t => t.person === 'ext'))
})

test('조직 경계 모름은 유형 전체를 미확정으로 두고 사유를 단다', () => {
  const g = shareGraph('write')
  g.nodes.ext = { kind: 'person', org: 'unknown' }
  const t = judge(g).threats.find(x => x.person === 'ext' && x.target === 'doc')!
  assert.deepEqual([t.types, t.certainty, t.flags.includes('조직 경계 모름'), t.external], [['비인가 접근'], '미확정', true, true])
})

test('조직 밖 사람의 게시 전용 직접 공유는 비인가 접근과 데이터 반출(게시 전용). 누구나 게시(공개 폼 응답)는 위협 아님', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, '@everyone': { kind: 'person', org: 'out', multi: 2 }, own: { kind: 'person' }, ch: { kind: 'res', cls: 'content' }, form: { kind: 'res', cls: 'content' } },
    edges: [{ kind: '권한', from: 'own', to: 'ch', level: 'admin' }, { kind: '권한', from: 'own', to: 'form', level: 'admin' },
      { kind: '권한', from: 'ext', to: 'ch', level: 'post' }, { kind: '권한', from: '@everyone', to: 'form', level: 'post' }],
  }
  const r = judge(g)
  const t = r.threats.filter(x => x.person === 'ext' && x.target === 'ch')
  assert.deepEqual(t.map(x => [x.types, x.level, x.external, x.certainty]), [[['데이터 반출', '비인가 접근'], 'post', true, '확정']])
  assert.ok(!r.threats.some(x => x.person === '@everyone'))
})

test('사내 계정 프로필을 새로 읽으면 조직 밖 사람도 안 사람도 비인가 접근, 조직 밖 사람만 데이터 반출과 조직 밖 표시', () => {
  const g: JudgeGraph = {
    nodes: { ext: { kind: 'person', org: 'out' }, emp: { kind: 'person' }, bot: { kind: 'auto' }, id: { kind: 'identity' } },
    edges: [{ kind: '호출', from: 'ext', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'id', cap: { emp: 'read' } }, { kind: '권한', from: 'id', to: 'emp', level: 'read' },
      { kind: '데이터 흐름', via: 'bot', from: 'emp', to: 'bot' }],
  }
  assert.deepEqual(judge(g).threats.filter(t => t.person === 'ext' && t.target === 'emp').map(t => `${t.types.join('+')}|${t.certainty}|${!!t.external}`), ['데이터 반출+비인가 접근|확정|true'])
  // 같은 경로를 조직 안 사람이 얻어도 비인가 접근. 조직 밖 표시는 없다
  g.nodes.ext = { kind: 'person' }
  assert.deepEqual(judge(g).threats.filter(t => t.person === 'ext' && t.target === 'emp').map(t => `${t.types.join('+')}|${!!t.external}`), ['비인가 접근|false'])
})
