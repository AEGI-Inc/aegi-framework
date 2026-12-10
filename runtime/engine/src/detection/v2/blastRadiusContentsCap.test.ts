// 노드 상한이 찬 뒤 폴더 아래 걷기(expandContents)가 남은 파일을 끝까지 돌지 않는지 지키는 시험 (#164)
// 결과가 고치기 전과 같은지는 blastRadiusRandom.test.ts(무작위 그래프 300개, 노드 상한 포함)가 본다
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraphStoreV2 } from '../../data/datasetStore.ts'
import { computeBlastRadius, listCredentials, type BlastMode } from './blastRadius.ts'

const MODES: BlastMode[] = ['token', 'account']
const key = (type: string, id: string) => `im:gws:${type}:${id}`

/** gws 사람 USERS 명이 모두 한 폴더의 쓰기 역할과 drive 토큰을 가진다. 폴더 아래 하위 폴더 3개에 파일이 FILES 개씩 있다. readerOn 을 주면 그 파일에 읽기 역할도 직접 가진다 */
function folderGraph(USERS: number, FILES: number, readerOn?: string) {
  const objects: unknown[] = []
  const relations: unknown[] = []
  let relN = 0
  const obj = (type: string, id: string, interfaces: string[], properties: Record<string, unknown> = {}, judged: Record<string, unknown> = {}, tenant?: string) => {
    const k = key(type, id)
    objects.push({
      fixture_key: k,
      canonical: {
        provider: 'gws', object_type: type, interfaces,
        identifiers: { primary: ['id'], id: { value: id, stability: 'catalog_reviewed' } },
        references: tenant ? { tenant: { kind: 'tenant', targets: [{ provider: 'gws', object_type: 'Tenant', identifier_type: 'primary', value: tenant }] } } : {},
        properties: { id, ...properties }, judged,
      },
    })
    return k
  }
  const rel = (type: string, from: string, to: string, roleName?: string) => {
    relations.push({
      fixture_key: `R|${type}|${from}|${to}|${relN++}`,
      canonical: {
        provider: 'gws', relation_type: type, template: 'direct',
        references: {
          source: { provider: 'gws', object_type: 'x', identifier_type: 'primary', value: from, kind: 'source' },
          ...(roleName ? { role: { provider: 'gws', object_type: null, kind: 'name_key', value: roleName } } : {}),
          target: { provider: 'gws', object_type: 'x', identifier_type: 'primary', value: to, kind: 'target' },
        },
        properties: { basis: 'stated' },
      },
    })
  }
  const tenant = obj('Customer', 'c', ['Tenant'])
  const root = obj('Folder', 'root', ['Resource'])
  for (let s = 0; s < 3; s++) {
    const sub = obj('Folder', `sub${s}`, ['Resource'])
    rel('contained_in', sub, root)
    for (let f = 0; f < FILES; f++) rel('contained_in', obj('File', `s${s}f${f}`, ['Resource']), sub)
  }
  for (let u = 0; u < USERS; u++) {
    const user = obj('User', `u${u}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }, tenant)
    // 읽기 역할을 먼저 둔다(폴더 쓰기 역할이 먼저 펼쳐지면 그 사이 상한이 차서 이 파일에 닿지 못한다)
    if (readerOn) rel('has_role_on', user, key('File', readerOn), 'reader')
    rel('has_role_on', user, root, 'writer')
    const token = obj('OAuthToken', `t${u}`, ['Credential'], { status: 'ACTIVE', scopes: ['https://www.googleapis.com/auth/drive'] })
    rel('authenticates_with', user, token)
  }
  return buildGraphStoreV2(objects as never, relations as never, [])
}

test('노드 상한이 찬 뒤에는 폴더 아래 남은 파일을 하나씩 확인하지 않는다', () => {
  const USERS = 6, FILES = 2000, MAX = 50
  const graph = folderGraph(USERS, FILES)
  // 상한이 찬 뒤 남은 파일마다 settled 가 객체 있음(objectsByKey.has)을 물었다. 그 수를 센다
  let asks = 0
  const has = graph.objectsByKey.has.bind(graph.objectsByKey)
  graph.objectsByKey.has = (k: string) => { asks++; return has(k) }
  const creds = listCredentials(graph)
  assert.equal(creds.length, USERS)
  let contains = 0
  for (const cred of creds) for (const mode of MODES) {
    const r = computeBlastRadius(cred.fixture_key, mode, { graph, maxNodes: MAX })
    contains += r.hops.filter(h => h.kind === 'contains').length
    // 폴더 아래로 내려가 상한까지 채우고 잘림을 알린다
    assert.equal(r.nodes.length, MAX)
    assert.ok(r.notes.some(n => n.code === 'truncated'), '잘림 안내가 있어야 한다')
  }
  assert.ok(contains > 0, '폴더 아래 경로를 실제로 탄다')
  // 고치기 전에는 결과마다 남은 파일 수(약 6,000)만큼 물었다(6명 × 2모드 = 약 7만 번)
  assert.ok(asks < USERS * MODES.length * MAX, `상한이 찬 뒤에도 남은 파일을 확인했다: ${asks}번`)
})

test('노드 상한이 찬 뒤에도 이미 닿은 파일은 폴더 아래 경로로 더 높은 수준이 된다: 남은 단계가 닿은 노드보다 많을 때', () => {
  // 마지막 하위 폴더의 마지막 파일에 읽기 역할로 먼저 닿는다. 폴더 쓰기 역할로 내려가다 상한이 차도, 남은 단계(약 6,000)를 훑는 대신
  // 닿은 노드(MAX 개)를 훑어 그 파일로 가는 단계를 찾아 쓰기로 올린다
  const late = 's2f1999'
  const graph = folderGraph(1, 2000, late)
  const [cred] = listCredentials(graph)
  for (const mode of MODES) {
    const r = computeBlastRadius(cred.fixture_key, mode, { graph, maxNodes: 50 })
    assert.ok(r.notes.some(n => n.code === 'truncated'), '잘림 안내가 있어야 한다')
    const node = r.nodes.find(n => n.key === key('File', late))
    assert.ok(node, `${mode}: 읽기 역할로 닿은 파일이 노드에 있어야 한다`)
    assert.equal(node.level, 'write', `${mode}: 폴더 쓰기 역할이 내려와 쓰기가 되어야 한다`)
    assert.ok(r.hops.some(h => h.kind === 'contains' && h.to === key('File', late)), `${mode}: 폴더 아래 경로(contains)가 있어야 한다`)
  }
})
