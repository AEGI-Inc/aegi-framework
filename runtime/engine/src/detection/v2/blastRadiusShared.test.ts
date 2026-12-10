// 같은 주인의 계정 장악 탐색 나눠 쓰기(견본)가 자격증명마다 직접 계산한 결과와 같은지 보는 무작위 그래프 시험 (#173 6번)
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildGraphStoreV2 } from '../../data/datasetStore.ts'
import type { GraphStoreV2 } from '../../model/graph.ts'
import { computeBlastRadius, computeBlastRadiusUnshared, listCredentials, type BlastMode } from './blastRadius.ts'
import type { EaLevel, EaVia, EffectiveAccessRow } from './effectiveAccess/types.ts'

// 나눠 쓰기를 넣기 전 코드(v2 의 745e52f)로 만든 결과 해시. 같은 파일의 직접 계산(computeBlastRadiusUnshared)과만 견주면 둘이 같은 쪽으로 틀린 것을 놓친다.
// 기대값을 다시 만들 때: BLAST_SHARED_IMPL=<옛 blastRadius.ts 경로> UPDATE_BLAST_SHARED_EXPECTED=1 node --import tsx --test blastRadiusShared.test.ts
const EXPECTED = new URL('./__fixtures__/blast-shared.expected.json', import.meta.url)
const impl: Pick<typeof import('./blastRadius.ts'), 'computeBlastRadius'> = process.env.BLAST_SHARED_IMPL
  ? await import(pathToFileURL(path.resolve(process.env.BLAST_SHARED_IMPL)).href)
  : { computeBlastRadius }
const sha = (parts: string[]) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12)

/** 시드로 정하는 난수 (mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n: number) => Math.floor(next() * n), chance: (p: number) => next() < p, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] }
}

const key = (provider: string, type: string, id: string) => `im:${provider}:${type}:${id}`

/** 한 주인이 자격증명을 여럿 가지고, 일부는 폴더 아래(탐색 중 대상이 됨), 웹훅, 비활성, 앱 소유가 섞인 그래프 */
function makeGraph(seed: number) {
  const r = rng(seed)
  const objects: unknown[] = []
  const relations: unknown[] = []
  let relN = 0
  const obj = (provider: string, type: string, id: string, interfaces: string[], properties: Record<string, unknown> = {}, judged: Record<string, unknown> = {}, tenant?: string) => {
    const k = key(provider, type, id)
    objects.push({
      fixture_key: k,
      canonical: {
        provider, object_type: type, interfaces,
        identifiers: { primary: ['id'], id: { value: id, stability: 'catalog_reviewed' } },
        references: tenant ? { tenant: { kind: 'tenant', targets: [{ provider, object_type: 'Tenant', identifier_type: 'primary', value: tenant }] } } : {},
        properties: { id, ...properties }, judged,
      },
    })
    return k
  }
  const rel = (provider: string, type: string, from: string, to: string, roleName?: string) => {
    relations.push({
      fixture_key: `R|${type}|${from}|${to}|${relN++}`,
      canonical: {
        provider, relation_type: type, template: 'direct',
        references: {
          source: { provider, object_type: 'x', identifier_type: 'primary', value: from, kind: 'source' },
          ...(roleName ? { role: { provider, object_type: null, kind: 'name_key', value: roleName } } : {}),
          target: { provider, object_type: 'x', identifier_type: 'primary', value: to, kind: 'target' },
        },
        properties: { basis: 'stated' },
      },
    })
  }

  const density = 0.15 + r.next() * 0.5
  const okTenant = obj('okta', 'OrgSetting', 't', ['Tenant'])
  const gwTenant = obj('gws', 'Customer', 'c', ['Tenant'])
  const users = Array.from({ length: 4 + r.int(8) }, (_, i) => obj('okta', 'User', `u${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }, okTenant))
  const groups = Array.from({ length: 2 + r.int(4) }, (_, i) => obj('okta', 'Group', `g${i}`, ['Principal'], {}, { principal_kind: 'group' }, okTenant))
  const apps = Array.from({ length: 2 + r.int(3) }, (_, i) => obj('okta', 'Application', `a${i}`, ['Integration'], { name: r.pick(['slack', 'google', 'plain']), signOnMode: 'SAML_2_0' }, {}, okTenant))
  for (const g of groups) for (const h of groups) if (g !== h && r.chance(density * 0.3)) rel('okta', 'member_of', g, h)
  for (const u of users) for (const g of groups) if (r.chance(density)) rel('okta', 'member_of', u, g)
  for (const holder of [...groups, ...users]) {
    for (const a of apps) if (r.chance(density * 0.5)) rel('okta', 'has_role_on', holder, a, 'assigned')
    if (r.chance(density * 0.25)) rel('okta', 'has_role_on', holder, okTenant, r.pick(['ORG_ADMIN', 'USER_ADMIN', 'HELP_DESK_ADMIN', 'APP_ADMIN']))
  }

  const gwUsers: string[] = []
  const slUsers: string[] = []
  const links: unknown[] = []
  users.forEach((u, i) => {
    const set = [{ provider: 'okta', object_key: u }]
    if (r.chance(0.7)) { const k = obj('gws', 'User', `w${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }, gwTenant); gwUsers.push(k); set.push({ provider: 'gws', object_key: k }) }
    if (r.chance(0.5)) { const k = obj('slack', 'User', `s${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }); slUsers.push(k); set.push({ provider: 'slack', object_key: k }) }
    if (set.length > 1 && r.chance(0.9)) links.push({ link_id: `L${i}`, set, level: r.pick(['resolved', 'resolved', 'disclosed_relation', 'possibly_same']), source: { method: 'deterministic_rule', view_version: 1, basis: 'x' } })
  })

  const gwGroups = Array.from({ length: 2 + r.int(3) }, (_, i) => obj('gws', 'Group', `wg${i}`, ['Principal'], {}, { principal_kind: 'group' }, gwTenant))
  const folders = Array.from({ length: 2 + r.int(3) }, (_, i) => obj('gws', 'Folder', `f${i}`, ['Resource']))
  folders.forEach((f, i) => {
    for (let j = 0; j < 1 + r.int(4); j++) rel('gws', 'contained_in', obj('gws', 'File', `f${i}x${j}`, ['Resource']), f)
  })
  for (const g of gwGroups) for (const h of gwGroups) if (g !== h && r.chance(density * 0.3)) rel('gws', 'member_of', g, h)
  for (const u of gwUsers) for (const g of gwGroups) if (r.chance(density * 0.8)) rel('gws', 'member_of', u, g)
  for (const holder of [...gwGroups, ...gwUsers]) {
    for (const f of folders) if (r.chance(density * 0.4)) rel('gws', 'has_role_on', holder, f, r.pick(['reader', 'writer', 'organizer']))
    if (r.chance(density * 0.15)) rel('gws', 'has_role_on', holder, gwTenant, '_seed_admin_role')
  }
  const channels = Array.from({ length: 1 + r.int(3) }, (_, i) => obj('slack', 'Conversation', `ch${i}`, ['Resource']))
  for (const u of slUsers) for (const c of channels) if (r.chance(0.4)) rel('slack', 'member_of', u, c)

  // 자격증명: 주인마다 여럿, 일부는 폴더 아래, 일부는 앱 소유, 웹훅, 비활성
  const okScopes: Record<string, unknown>[] = [{ scopes: ['okta.users.manage'] }, { scopes: ['okta.groups.read'] }, { scopes: ['openid'] }, {}]
  let credN = 0
  const status = () => (r.chance(0.2) ? 'REVOKED' : 'ACTIVE')
  for (const u of users) for (let j = 0, n = r.int(5); j < n; j++) {
    const c = obj('okta', 'OAuth2RefreshToken', `rt${credN++}`, r.chance(0.2) ? ['Credential', 'Resource'] : ['Credential'], { status: status(), ...r.pick(okScopes) })
    rel('okta', 'authenticates_with', u, c)
    if (r.chance(0.4)) rel('gws', 'contained_in', c, r.pick(folders))
  }
  for (const u of gwUsers) for (let j = 0, n = r.int(4); j < n; j++) {
    const c = obj('gws', 'OAuthToken', `wt${credN++}`, r.chance(0.3) ? ['Credential', 'Resource'] : ['Credential'], { status: status(), scopes: r.pick([['https://www.googleapis.com/auth/admin.directory.user', 'https://www.googleapis.com/auth/drive'], ['https://www.googleapis.com/auth/drive.readonly']]) })
    rel('gws', 'authenticates_with', u, c)
    if (r.chance(0.5)) rel('gws', 'contained_in', c, r.pick(folders))
  }
  for (const a of apps) for (let j = 0, n = r.int(4); j < n; j++) {
    const c = obj('okta', 'ApiToken', `at${credN++}`, ['Credential'], { status: status() })
    rel('okta', 'owned_by', c, a)
  }
  for (const u of slUsers) for (let j = 0, n = r.int(3); j < n; j++) {
    const c = obj('slack', 'incoming-webhook', `wh${credN++}`, ['Credential'], { status: status() })
    rel('slack', 'authenticates_with', u, c)
    if (r.chance(0.6)) rel('slack', 'receives_into', c, r.pick(channels))
  }
  return { graph: buildGraphStoreV2(objects as never, relations as never, links as never), maxNodes: [undefined, 5 + r.int(8), 20 + r.int(30)], r }
}

test('같은 주인의 자격증명을 견본으로 나눠 만든 결과가 직접 계산과 같다 (무작위 그래프 200개, 부르는 차례와 노드 상한을 바꿔 가며)', () => {
  let groups = 0
  let sharedNodes = 0
  for (let seed = 1; seed <= 200; seed++) {
    const { graph, maxNodes, r } = makeGraph(seed)
    const creds = listCredentials(graph).map(c => c.fixture_key)
    const orders = [creds, [...creds].reverse(), [...creds].sort(() => r.next() - 0.5)]
    for (const m of maxNodes) for (const order of orders) {
      const results = new Map<string, ReturnType<typeof computeBlastRadius>>()
      for (const credKey of order) {
        const mode: BlastMode = 'account'
        const got = computeBlastRadius(credKey, mode, { graph, maxNodes: m })
        assert.equal(JSON.stringify(got), JSON.stringify(computeBlastRadiusUnshared(credKey, mode, { graph, maxNodes: m })), `seed ${seed} ${credKey} maxNodes ${m}`)
        results.set(credKey, got)
      }
      // 같은 주인의 결과끼리 노드 객체를 나눠 쓰는지(견본 경로를 탔는지)
      const byOwner = new Map<string, string[]>()
      for (const [k, v] of results) if (v.ownerKey) (byOwner.get(v.ownerKey) ?? byOwner.set(v.ownerKey, []).get(v.ownerKey)!).push(k)
      for (const list of byOwner.values()) {
        if (list.length < 2) continue
        groups++
        const [a, b] = [results.get(list[0])!, results.get(list[1])!]
        if (a.nodes.length > 2 && b.nodes.length > 2 && a.nodes[2] === b.nodes[2]) sharedNodes++
      }
    }
    // 토큰 모드는 나누지 않고 그대로다
    for (const credKey of creds) assert.equal(JSON.stringify(computeBlastRadius(credKey, 'token', { graph })), JSON.stringify(computeBlastRadiusUnshared(credKey, 'token', { graph })))
  }
  assert.ok(groups > 500, `같은 주인 묶음이 적다: ${groups}`)
  assert.ok(sharedNodes > 100, `견본 경로를 탄 묶음이 적다: ${sharedNodes}`)
})

/** 그래프의 사람, 그룹에서 폴더, 채널, 다른 자격증명으로 가는 EA 행. 근거에 강한 연결과 약한 연결, 역할 관계가 섞인다 */
function eaRowsOf(graph: GraphStoreV2, seed: number): EffectiveAccessRow[] {
  const r = rng(seed + 100_000)
  const keys = [...graph.objectsByKey.keys()]
  const sources = keys.filter(k => /:(User|Group):/.test(k))
  const targets = keys.filter(k => /:(Folder|File|Conversation|OAuthToken|OAuth2RefreshToken):/.test(k))
  const roles = [...graph.relationsByKey].filter(([, x]) => x.relationType === 'has_role_on')
  return Array.from({ length: 10 + r.int(25) }, (_, i): EffectiveAccessRow => {
    const [source, target] = [r.pick(sources), r.pick(targets)]
    const via: EaVia[] = []
    if (r.chance(0.5)) via.push({ kind: 'link', ref: `EL${i}`, a: source, b: target, level: r.pick(['resolved', 'possibly_same']), rule: 'x' })
    if (roles.length && r.chance(0.7)) { const [ref, x] = r.pick(roles); via.push({ kind: 'relation', ref, relation_type: 'has_role_on', source: x.sourceKey, target: x.targetKey, basis: 'stated' }) }
    return {
      id: `ea${i}`, effect: null, effect_query: 'x', references: { source, target }, level: r.pick<EaLevel>(['computed', 'computed_cross', 'indeterminate', 'denied']), via, cut: [], undecomposed: [],
      source: { rule: 'runs_as_inherits', view_version: 1, computed_at: '2026-12-10T00:00:00Z', inputs_view_version: 1 }, x_asked_by: { rule_id: 'x' },
    }
  })
}

test('EA 행을 주거나 안 준 무작위 그래프 200개의 결과가 나눠 쓰기를 넣기 전 코드의 해시와 같다', () => {
  const got: string[] = []
  let eaHops = 0, eaRoles = 0
  for (let seed = 1; seed <= 200; seed++) {
    const { graph, maxNodes } = makeGraph(seed)
    const eaRows = eaRowsOf(graph, seed)
    const parts: string[] = []
    for (const m of maxNodes) for (const rows of [undefined, eaRows]) for (const { fixture_key } of listCredentials(graph)) for (const mode of ['account', 'token'] as const) {
      const res = impl.computeBlastRadius(fixture_key, mode, { graph, maxNodes: m, eaRows: rows })
      parts.push(JSON.stringify(res))
      if (mode === 'account' && res.hops.some(h => h.kind === 'effective_access')) eaHops++
      if (mode === 'account' && res.hops.some(h => h.kind === 'effective_access' && h.roleName)) eaRoles++
    }
    got.push(sha(parts))
  }
  assert.ok(eaHops > 500, `EA 홉이 있는 계정 장악 결과가 적다: ${eaHops}`)
  assert.ok(eaRoles > 500, `역할을 읽은 EA 홉이 적다: ${eaRoles}`)
  if (process.env.UPDATE_BLAST_SHARED_EXPECTED === '1') fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n')
  const want: string[] = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'))
  assert.equal(got.length, want.length)
  assert.deepEqual(got.flatMap((h, i) => (h === want[i] ? [] : [i + 1])), [], '결과가 다른 시드')
})

test('같은 주인의 결과끼리 나눠 쓰는 노드와 홉은 얼려 있어 고쳐 쓰면 던진다', () => {
  let shared = 0
  for (let seed = 1; seed <= 40; seed++) {
    const { graph } = makeGraph(seed)
    const owners = new Map<unknown, string>()
    for (const { fixture_key } of listCredentials(graph)) for (const x of (({ nodes, hops }) => [...nodes, ...hops])(computeBlastRadius(fixture_key, 'account', { graph }))) {
      if (!owners.has(x)) { owners.set(x, fixture_key); continue }
      shared++
      assert.ok(Object.isFrozen(x), `seed ${seed}: ${owners.get(x)} 와 ${fixture_key} 가 나눠 쓰는 객체가 얼려 있지 않다`)
      if ('relationKeys' in x) assert.throws(() => (x.relationKeys as string[]).push('y'), TypeError)
      assert.throws(() => { (x as { certainty: string }).certainty = 'z' }, TypeError)
    }
  }
  assert.ok(shared > 100, `나눠 쓴 객체가 적다: ${shared}`)
})
