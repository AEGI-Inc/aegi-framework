// 피해 범위 계산의 거르기(그룹 다시 펼치기, 노드 settled, SSO 다시 보기)를 지키는 무작위 그래프 시험 (#170)
// 거르기를 넣기 전 코드(v2-judge-holder 의 blastRadius.ts)로 만든 결과 해시와 같아야 한다.
// 기대값을 다시 만들 때: 옛 파일을 이 폴더에 복사해 두고
//   BLAST_RANDOM_IMPL=<옛 파일 경로> UPDATE_BLAST_RANDOM_EXPECTED=1 node --import tsx --test blastRadiusRandom.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildGraphStoreV2 } from '../../data/datasetStore.ts'
import type { BlastMode, BlastRadius } from './blastRadius.ts'

type Impl = typeof import('./blastRadius.ts')
const impl: Impl = process.env.BLAST_RANDOM_IMPL
  ? await import(pathToFileURL(path.resolve(process.env.BLAST_RANDOM_IMPL)).href)
  : await import('./blastRadius.ts')
const { computeBlastRadius, listCredentials } = impl

const EXPECTED = new URL('./__fixtures__/blast-random.expected.json', import.meta.url)
const GRAPHS = 300
const MODES: BlastMode[] = ['token', 'account']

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
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
  }
}

const key = (provider: string, type: string, id: string) => `im:${provider}:${type}:${id}`

/**
 * 합성 그래프 하나. 같은 그룹에 여러 길로 닿고, 능력(토큰 범위)·깊이가 다른 길이 섞이고,
 * 조직 차지 그룹과 SSO 앱 그룹이 같이 있고, 한 사람의 SaaS 계정이 이미 지난 그룹 너머에서 다시 나오는 모양이 나오게 만든다.
 */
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
  const rel = (provider: string, type: string, from: [string, string], to: [string, string], roleName?: string) => {
    relations.push({
      fixture_key: `R|${type}|${from[1]}|${to[1]}|${relN++}`,
      canonical: {
        provider, relation_type: type, template: 'direct',
        references: {
          source: { provider: from[0], object_type: 'x', identifier_type: 'primary', value: from[1], kind: 'source' },
          ...(roleName ? { role: { provider, object_type: null, kind: 'name_key', value: roleName } } : {}),
          target: { provider: to[0], object_type: 'x', identifier_type: 'primary', value: to[1], kind: 'target' },
        },
        properties: { basis: 'stated' },
      },
    })
  }

  const density = 0.15 + r.next() * 0.5
  const okTenant = obj('okta', 'OrgSetting', 't', ['Tenant'])
  const gwTenant = obj('gws', 'Customer', 'c', ['Tenant'])
  const nUsers = 5 + r.int(10)
  const nGroups = 3 + r.int(5)
  const users = Array.from({ length: nUsers }, (_, i) => obj('okta', 'User', `u${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }, okTenant))
  const groups = Array.from({ length: nGroups }, (_, i) => obj('okta', 'Group', `g${i}`, ['Principal'], {}, { principal_kind: 'group' }, okTenant))
  const apps = ['slack', 'google', 'slack', 'github', 'plain'].slice(0, 2 + r.int(4)).map((name, i) => obj('okta', 'Application', `a${i}`, ['Integration'], { name, signOnMode: name === 'plain' ? 'OPENID_CONNECT' : 'SAML_2_0' }, {}, okTenant))
  const okRoles = ['ORG_ADMIN', 'USER_ADMIN', 'HELP_DESK_ADMIN', 'READ_ONLY_ADMIN', 'APP_ADMIN']

  // Okta 그룹은 서로 안에 들어가고(고리도 생긴다), 사람은 여러 그룹에 든다
  for (const g of groups) for (const h of groups) if (g !== h && r.chance(density * 0.35)) rel('okta', 'member_of', ['okta', g], ['okta', h])
  for (const u of users) for (const g of groups) if (r.chance(density)) rel('okta', 'member_of', ['okta', u], ['okta', g])
  // 앱 할당과 조직 관리 역할은 그룹과 사람 모두가 받는다
  for (const holder of [...groups, ...users]) {
    for (const a of apps) if (r.chance(density * 0.5)) rel('okta', 'has_role_on', ['okta', holder], ['okta', a], 'assigned')
    if (r.chance(density * 0.25)) rel('okta', 'has_role_on', ['okta', holder], ['okta', okTenant], r.pick(okRoles))
  }

  // 다른 SaaS 계정: 사람마다 gws, slack 계정이 있거나 없다. 연결 세기는 강약이 섞인다
  const gwUsers: string[] = []
  const slUsers: string[] = []
  const links: unknown[] = []
  users.forEach((u, i) => {
    const set = [{ provider: 'okta', object_key: u }]
    if (r.chance(0.7)) {
      const k = obj('gws', 'User', `w${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' }, gwTenant)
      gwUsers.push(k)
      set.push({ provider: 'gws', object_key: k })
    }
    if (r.chance(0.5)) {
      const k = obj('slack', 'User', `s${i}`, ['Principal'], { status: 'ACTIVE' }, { principal_kind: 'human' })
      slUsers.push(k)
      set.push({ provider: 'slack', object_key: k })
    }
    if (set.length > 1 && r.chance(0.9)) {
      links.push({ link_id: `L${i}`, set, level: r.pick(['resolved', 'resolved', 'disclosed_relation', 'possibly_same']), source: { method: 'deterministic_rule', view_version: 1, basis: 'x' } })
    }
  })

  // gws: 그룹, 조직 관리자, 폴더와 파일
  const gwGroups = Array.from({ length: 2 + r.int(4) }, (_, i) => obj('gws', 'Group', `wg${i}`, ['Principal'], {}, { principal_kind: 'group' }, gwTenant))
  const folders = Array.from({ length: 2 + r.int(3) }, (_, i) => obj('gws', 'Folder', `f${i}`, ['Resource']))
  folders.forEach((f, i) => {
    for (let j = 0; j < 1 + r.int(4); j++) {
      const file = obj('gws', 'File', `f${i}x${j}`, ['Resource'])
      rel('gws', 'contained_in', ['gws', file], ['gws', f])
    }
  })
  for (const f of folders) if (r.chance(0.4)) rel('gws', 'contained_in', ['gws', f], ['gws', r.pick(folders)])
  for (const g of gwGroups) for (const h of gwGroups) if (g !== h && r.chance(density * 0.3)) rel('gws', 'member_of', ['gws', g], ['gws', h])
  for (const u of gwUsers) for (const g of gwGroups) if (r.chance(density * 0.8)) rel('gws', 'member_of', ['gws', u], ['gws', g])
  for (const holder of [...gwGroups, ...gwUsers]) {
    for (const f of folders) if (r.chance(density * 0.4)) rel('gws', 'has_role_on', ['gws', holder], ['gws', f], r.pick(['reader', 'writer', 'writer', 'organizer']))
    if (r.chance(density * 0.15)) rel('gws', 'has_role_on', ['gws', holder], ['gws', gwTenant], '_seed_admin_role')
  }

  // slack 채널
  const channels = Array.from({ length: 1 + r.int(3) }, (_, i) => obj('slack', 'Conversation', `ch${i}`, ['Resource']))
  for (const u of slUsers) for (const c of channels) if (r.chance(0.4)) rel('slack', 'member_of', ['slack', u], ['slack', c])

  // 자격증명: 범위가 다르면 능력이 다르다(관리 쓰기, 읽기, 신원만, 범위 모름)
  const scopeSets: Record<string, unknown>[] = [
    { scopes: ['okta.users.manage', 'okta.groups.manage'] },
    { scopes: ['okta.groups.read'] },
    { scopes: ['okta.apps.manage'] },
    { scopes: ['openid'] },
    {},
  ]
  users.forEach((u, i) => {
    if (r.chance(0.8)) {
      const c = obj('okta', 'OAuth2RefreshToken', `rt${i}`, ['Credential'], { status: 'ACTIVE', ...r.pick(scopeSets) })
      rel('okta', 'authenticates_with', ['okta', u], ['okta', c])
    }
  })
  gwUsers.forEach((u, i) => {
    if (r.chance(0.4)) {
      const c = obj('gws', 'OAuthToken', `wt${i}`, ['Credential'], { status: 'ACTIVE', scopes: r.pick([['https://www.googleapis.com/auth/admin.directory.user', 'https://www.googleapis.com/auth/drive'], ['https://www.googleapis.com/auth/drive.readonly'], ['https://www.googleapis.com/auth/admin.directory.group']]) })
      rel('gws', 'authenticates_with', ['gws', u], ['gws', c])
    }
  })
  slUsers.forEach((u, i) => {
    if (r.chance(0.3)) {
      const c = obj('slack', 'Token', `st${i}`, ['Credential'], { status: 'ACTIVE', scopes: r.pick([['chat:write'], ['channels:history'], ['admin.users:write']]) })
      rel('slack', 'authenticates_with', ['slack', u], ['slack', c])
    }
  })

  return { graph: buildGraphStoreV2(objects as never, relations as never, links as never), maxNodes: [undefined, 6 + r.int(10), 30 + r.int(40)] }
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12)

/** 그래프 하나의 결과 해시와, 이 그래프가 거르기 경로를 탄 정도 */
function run(seed: number) {
  const { graph, maxNodes } = makeGraph(seed)
  const parts: string[] = []
  const seen = { takeover: 0, sso: 0, member_of: 0, contains: 0, truncated: 0, results: 0 }
  for (const cred of listCredentials(graph)) for (const mode of MODES) for (const m of maxNodes) {
    const res: BlastRadius = computeBlastRadius(cred.fixture_key, mode, { graph, maxNodes: m })
    parts.push(JSON.stringify(res))
    seen.results++
    if (res.hops.some(h => h.kind === 'takeover')) seen.takeover++
    if (res.hops.some(h => h.kind === 'sso')) seen.sso++
    if (res.hops.some(h => h.kind === 'member_of')) seen.member_of++
    if (res.hops.some(h => h.kind === 'contains')) seen.contains++
    if (res.notes.some(n => n.code === 'truncated')) seen.truncated++
  }
  return { hash: sha(parts.join('\n')), seen }
}

test(`무작위 그래프 ${GRAPHS}개의 피해 범위 결과가 거르기를 넣기 전 코드의 해시와 같다`, () => {
  const got: string[] = []
  const total = { takeover: 0, sso: 0, member_of: 0, contains: 0, truncated: 0, results: 0 }
  for (let seed = 1; seed <= GRAPHS; seed++) {
    const { hash, seen } = run(seed)
    got.push(hash)
    for (const k of Object.keys(total) as Array<keyof typeof total>) total[k] += seen[k]
  }
  // 그래프가 거르기가 작동하는 모양을 실제로 만드는지 먼저 본다
  assert.ok(total.takeover > 100, `계정 차지 경로가 적다: ${total.takeover}`)
  assert.ok(total.sso > 100, `SSO 경로가 적다: ${total.sso}`)
  assert.ok(total.member_of > 500, `그룹 소속 경로가 적다: ${total.member_of}`)
  assert.ok(total.contains > 100, `폴더 아래 경로가 적다: ${total.contains}`)
  assert.ok(total.truncated > 100, `노드 상한에 걸린 경우가 적다: ${total.truncated}`)
  if (process.env.UPDATE_BLAST_RANDOM_EXPECTED === '1') fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n')
  const want: string[] = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'))
  const bad = got.flatMap((h, i) => (h === want[i] ? [] : [i + 1]))
  assert.deepEqual(bad, [], `결과가 다른 시드: ${bad.slice(0, 20).join(', ')}`)
  assert.equal(got.length, want.length)
})
