// 고리 정리(2026-12-07 결정): 사람이 파생 단계로 대상에 이미 선 뒤 다른 연동 지점을 거쳐 그 대상으로 돌아오는 길은
// 처음 대상에 선 연동 지점의 위협에 둔다. 서로 거치지 않는 다른 연동 지점의 길은 따로 둔다
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { assemble } from '../../src/detection/threat/assemble'

/**
 * 운영 사례(가명). 사용자 A 는 채널 구성원이라 Slack 명령을 부르고, 명령은 PAT 로 저장소에 쓴다.
 * 저장소에 쓸 수 있어 GitHub Actions workflow 를 부르고, workflow 는 저장소를 읽어 결과를 돌려준다.
 * 관리자 B 는 명령을 관리해 PAT 권한 전부를 얻는다. 연동 지점 키는 workflow 가 명령보다 작다(같은 수준이면 작은 키를 고른다)
 */
const loopCase = (): JudgeGraph => ({
  nodes: {
    userA: { kind: 'person' }, adminB: { kind: 'person' },
    channel: { kind: 'res', cls: 'content' }, 'slack-command': { kind: 'auto' }, pat: { kind: 'identity' },
    repo: { kind: 'res', cls: 'content' }, 'gh-workflow': { kind: 'auto' },
  },
  edges: [
    { kind: '권한', from: 'userA', to: 'channel', level: 'read' },
    { kind: '권한', from: 'adminB', to: 'channel', level: 'read' },
    { kind: '권한', from: 'adminB', to: 'slack-command', level: 'admin' },
    { kind: '호출', from: 'channel', to: 'slack-command', need: 'read' },
    { kind: '실행 신원', from: 'slack-command', to: 'pat', cap: { repo: 'write' } },
    { kind: '권한', from: 'pat', to: 'repo', level: 'write' },
    { kind: '호출', from: 'repo', to: 'gh-workflow' },
    { kind: '데이터 흐름', from: 'repo', to: 'gh-workflow' },
  ],
})

test('고리: 저장소에 선 뒤 workflow 를 거쳐 저장소로 돌아온 읽기는 처음 선 Slack 명령의 위협에 둔다', () => {
  const g = loopCase()
  const j = judge(g)
  const a = j.threats.filter(t => t.person === 'userA' && t.target === 'repo')
  assert.deepEqual(a.map(t => [t.dim, t.point]).sort(), [['r', 'slack-command'], ['w', 'slack-command']])
  const read = a.find(t => t.dim === 'r')!
  // 경로는 명령에서 저장소까지, lead 는 저장소를 지나지 않는다
  assert.deepEqual(read.hops, [{ kind: '실행 신원', from: 'slack-command', to: 'pat' }, { kind: '권한', from: 'pat', to: 'repo' }])
  assert.ok(!read.lead!.some(h => h.to === 'repo' || h.from === 'repo'))
  // 관리자 B 의 읽기도 명령 쪽
  assert.ok(j.threats.filter(t => t.person === 'adminB' && t.target === 'repo').every(t => t.point === 'slack-command'))
  // 사건 기록 대조와 접근 표도 같은 연동 지점
  assert.equal(j.derivedAt('userA', 'read', 'repo')?.point, 'slack-command')
  assert.equal(j.access().find(x => x.person === 'userA' && x.target === 'repo')?.points.r, 'slack-command')

  const v2 = assemble(g, j.threats, j.trace, undefined, j)
  assert.equal(v2.filter(t => t.point === 'gh-workflow' && t.target === 'repo').length, 0, 'workflow 을 통해 저장소 위협은 없다')
  const one = v2.filter(t => t.target === 'repo')
  assert.equal(one.length, 1)
  assert.equal(one[0].point, 'slack-command')
  assert.deepEqual(one[0].subjects.find(s => s.person === 'userA')?.levels, ['읽기', '쓰기'])
  assert.deepEqual(one[0].subjects.map(s => s.person).sort(), ['adminB', 'userA'])
})

test('조직 밖 받는 곳으로 나가는 데이터 반출은 고리여도 받는 곳 위협에 남긴다', () => {
  const g = loopCase()
  g.nodes['gh-workflow'] = { kind: 'auto', org: 'out' }
  g.edges = g.edges.map(e => (e.kind === '데이터 흐름' ? { ...e, observed: true as const } : e))
  const j = judge(g)
  const read = j.threats.find(t => t.person === 'userA' && t.target === 'repo' && t.dim === 'r')!
  assert.equal(read.point, 'gh-workflow')
  assert.ok(read.types.includes('데이터 반출'))
  assert.equal(read.sent, true)
  assert.equal(j.derivedAt('userA', 'read', 'repo')?.point, 'gh-workflow')
  const v2 = assemble(g, j.threats, j.trace, undefined, j).filter(t => t.target === 'repo')
  assert.deepEqual(v2.map(t => t.point).sort(), ['gh-workflow', 'slack-command'])
  assert.equal(v2.find(t => t.point === 'gh-workflow')!.occurrence, '발생')
})

test('범위 부모에 선 길은 그 대상 수준이 부모에서 오지 않으면 옮기지 않고, 범위 묶기도 옮긴 뒤 연동 지점으로 한다', () => {
  // PAT 가 조직(저장소의 범위 부모)에 쓴다. 조직에서 workflow 를 부르고 조직과 저장소 내용이 workflow 로 흐른다.
  // 조직 읽기는 고리라 Slack 명령으로 옮기고, 저장소 읽기는 workflow 로만 얻어 그대로 둔다(옮기기 전 연동 지점으로 묶으면 조직 행에 가려진다)
  const g: JudgeGraph = {
    nodes: {
      userA: { kind: 'person' }, channel: { kind: 'res', cls: 'content' }, 'slack-command': { kind: 'auto' }, pat: { kind: 'identity' },
      org: { kind: 'res', cls: 'content' }, repo: { kind: 'res', cls: 'content' }, 'gh-workflow': { kind: 'auto' },
    },
    edges: [
      { kind: '권한', from: 'userA', to: 'channel', level: 'read' },
      { kind: '호출', from: 'channel', to: 'slack-command', need: 'read' },
      { kind: '실행 신원', from: 'slack-command', to: 'pat', cap: { org: 'write' } },
      { kind: '권한', from: 'pat', to: 'org', level: 'write' },
      { kind: '범위', from: 'repo', to: 'org' },
      { kind: '호출', from: 'org', to: 'gh-workflow' },
      { kind: '데이터 흐름', from: 'org', to: 'gh-workflow' },
      { kind: '데이터 흐름', from: 'repo', to: 'gh-workflow' },
    ],
  }
  const rows = (keepAll: boolean) => judge(g, { keepAll }).threats.map(t => `${t.target} ${t.dim} ${t.point}`).sort()
  const want = ['org r slack-command', 'org w slack-command', 'repo r gh-workflow']
  assert.deepEqual(rows(false), want)
  assert.deepEqual(rows(true), want, '조치 지점 다시 판정(keepAll)과 같다')
  const j = judge(g)
  assert.equal(j.access().find(x => x.target === 'repo')?.points.r, 'gh-workflow')
  assert.deepEqual(assemble(g, j.threats, j.trace, undefined, j).filter(t => t.primaryType !== '추적성 상실').map(t => `${t.point} ${t.target}`).sort(), ['gh-workflow repo', 'slack-command org'])
})

test('서로 거치지 않는 두 길은 연동 지점마다 따로 둔다', () => {
  // 사용자 C 는 자동화로 문서에 쓰고, 문서 사본을 읽어 문서 내용을 본다. 두 길은 서로를 지나지 않는다
  const g: JudgeGraph = {
    nodes: {
      userC: { kind: 'person' }, bot: { kind: 'auto' }, botId: { kind: 'identity' },
      doc: { kind: 'res', cls: 'content' }, copy: { kind: 'res', cls: 'content' },
    },
    edges: [
      { kind: '호출', from: 'userC', to: 'bot' }, { kind: '실행 신원', from: 'bot', to: 'botId', cap: { doc: 'write' } },
      { kind: '권한', from: 'botId', to: 'doc', level: 'write' },
      { kind: '데이터 흐름', from: 'doc', to: 'copy' }, { kind: '권한', from: 'userC', to: 'copy', level: 'read' },
    ],
  }
  const j = judge(g)
  assert.deepEqual(j.threats.filter(t => t.target === 'doc').map(t => [t.dim, t.point]).sort(), [['r', 'copy'], ['w', 'bot']])
  const v2 = assemble(g, j.threats, j.trace, undefined, j)
  assert.deepEqual(v2.filter(t => t.target === 'doc').map(t => t.point).sort(), ['bot', 'copy'])
})

test('직접 권한으로 대상에 선 길은 옮기지 않는다: 파일에 쓰고 붙은 스크립트로 관리를 얻으면 스크립트가 연동 지점', () => {
  const g: JudgeGraph = {
    nodes: { userD: { kind: 'person' }, file: { kind: 'res', cls: 'content' }, script: { kind: 'auto' }, owner: { kind: 'identity' } },
    edges: [
      { kind: '권한', from: 'userD', to: 'file', level: 'write' },
      { kind: '호출', from: 'file', to: 'script' }, { kind: '실행 신원', from: 'script', to: 'owner', cap: { file: 'admin' } },
      { kind: '권한', from: 'owner', to: 'file', level: 'admin' },
    ],
  }
  const t = judge(g).threats.filter(x => x.person === 'userD' && x.target === 'file')
  assert.ok(t.length > 0)
  assert.ok(t.every(x => x.point === 'script'))
})
