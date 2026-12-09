import test from 'node:test'
import assert from 'node:assert/strict'
import { holds, MatchCtx, valueOk, type Expr, type MatchObject, type MatchRelation } from '../../src/model/match'

// --- 고치기 전(색인 없는) exists 그대로 복사: 동등성 비교 기준 ---
function legacyKeyOf(ctx: MatchCtx, ref: unknown): unknown {
  if (typeof ref === 'string' && ref.startsWith('$')) {
    const place = ctx.place(ref.slice(1))
    if (Array.isArray(place)) return place.map(o => o.k)
    return place ? place.k : null
  }
  return ref
}

const legacyIsKey = (value: unknown, key: unknown) => (Array.isArray(key) ? key.includes(value) : value === key)

const legacyByTypeCache = new WeakMap<readonly MatchRelation[], { n: number; m: Map<string, MatchRelation[]> }>()
function legacyRelationsOfType(all: readonly MatchRelation[], type: string): MatchRelation[] {
  let c = legacyByTypeCache.get(all)
  if (!c || c.n !== all.length) {
    const m = new Map<string, MatchRelation[]>()
    for (const r of all) {
      const l = m.get(r.rt)
      if (l) l.push(r)
      else m.set(r.rt, [r])
    }
    c = { n: all.length, m }
    legacyByTypeCache.set(all, c)
  }
  return c.m.get(type) ?? []
}

function legacyExists(spec: Expr, ctx: MatchCtx): boolean {
  const src = 'source' in spec ? legacyKeyOf(ctx, spec.source) : null
  const tgt = 'target' in spec ? legacyKeyOf(ctx, spec.target) : null
  const wantProps = Object.fromEntries(Object.entries(spec.property ?? {}).map(([n, w]) => [n, legacyKeyOf(ctx, w)]))
  return legacyRelationsOfType(ctx.relations, spec.type).some(r => {
    if ('source' in spec && !legacyIsKey(r.s, src)) return false
    if ('target' in spec && !legacyIsKey(r.d, tgt)) return false
    if ('role' in spec && !legacyIsKey(r.role, legacyKeyOf(ctx, spec.role))) return false
    if ('target_interface' in spec && !(ctx.objects[r.d]?.i ?? []).includes(spec.target_interface)) return false
    return Object.entries(wantProps).every(([n, w]) => valueOk((r.props ?? {})[n], w))
  })
}

function makeRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

test('동등성 시험: 무작위 관계와 exists_relation 식에서 색인 판과 옛 판의 결과가 모두 같다', () => {
  const rng = makeRng(20261209)
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!

  const types = ['member_of', 'has_role_on', 'excludes', 'owned_by', 'runs_as'] as const
  const ifaces = ['Principal', 'Group', 'Resource', 'Tenant', 'Role', 'Credential'] as const
  const roles = ['role:admin', 'role:reader', 'name:editor', undefined] as const
  const basisVals = ['stated', 'computed', undefined] as const

  const nodeKeys: string[] = []
  const objects: Record<string, MatchObject> = {}
  for (let i = 0; i < 120; i++) {
    const k = `obj:${i}`
    nodeKeys.push(k)
    const objIfaces: string[] = []
    if (rng() < 0.7) objIfaces.push(pick(ifaces))
    if (rng() < 0.3) objIfaces.push(pick(ifaces))
    objects[k] = { k, p: 'okta', t: 'Entity', i: [...new Set(objIfaces)] }
  }

  const relations: MatchRelation[] = []
  for (let i = 0; i < 3000; i++) {
    const rt = pick(types)
    // 일부 관계는 출발·도착이 null/undefined (널 키 일치 확인용)
    const nullEnd = (): string => pick([null, undefined] as const) as unknown as string
    const s = rng() < 0.08 ? nullEnd() : pick(nodeKeys)
    const d = rng() < 0.08 ? nullEnd() : pick(nodeKeys)
    const role = pick(roles)
    const basis = pick(basisVals)
    const cross = rng() < 0.2 ? true : undefined
    const props: Record<string, unknown> = {}
    if (basis !== undefined) props.basis = basis
    if (cross !== undefined) props.cross_provider = cross
    relations.push({
      rt,
      s,
      d,
      ...(role !== undefined ? { role } : {}),
      ...(Object.keys(props).length ? { props } : {}),
    })
  }

  const arrPlace = [objects['obj:1']!, objects['obj:1']!, objects['obj:2']!, objects['obj:3']!]
  const emptyPlace: MatchObject[] = []
  const places: Record<string, MatchObject | MatchObject[] | null | undefined> = {
    p: objects['obj:1'],
    g: objects['obj:2'],
    x: objects['obj:5'],
    arr: arrPlace,
    empty: emptyPlace,
    nil: null,
    undef: undefined,
    roleObj: { k: 'role:admin', p: 'okta', t: 'Role' },
    roleArr: [
      { k: 'role:admin', p: 'okta', t: 'Role' },
      { k: 'name:editor', p: 'okta', t: 'role_name' },
    ],
  }

  const keyRefs = ['$p', '$g', '$x', '$arr', '$empty', '$nil', '$undef', '$missing_place', 'obj:10', 'obj:999', null, null, undefined] as const
  const roleRefs = ['$roleObj', '$roleArr', '$nil', 'role:reader', 'role:none'] as const
  const propSpecs: Array<Record<string, unknown>> = [
    { basis: 'stated' },
    { basis: ['stated', 'computed'] },
    { basis: 'present' },
    { basis: 'missing' },
    { basis: { not: 'stated' } },
    { cross_provider: true },
  ]

  const buildSpecs = (): Expr[] => {
    const specs: Expr[] = []
    for (let i = 0; i < 600; i++) {
      const spec: Expr = {
        type: rng() < 0.9 ? pick(types) : 'nonexistent_type',
      }
      const mode = i % 4
      if (mode === 0 || mode === 2) spec.source = pick(keyRefs)
      if (mode === 1 || mode === 2) spec.target = pick(keyRefs)
      if (rng() < 0.35) spec.role = pick(roleRefs)
      if (rng() < 0.3) spec.target_interface = pick(ifaces)
      if (rng() < 0.4) spec.property = pick(propSpecs)
      specs.push(spec)
    }
    return specs
  }

  const specs = buildSpecs()
  const ctx = new MatchCtx(places, relations, {}, objects)
  for (const spec of specs) {
    const expected = legacyExists(spec, ctx)
    const actual = holds({ exists_relation: spec }, ctx)
    assert.equal(actual, expected, `불일치 spec=${JSON.stringify(spec)}`)
  }

  // 길이가 바뀐 목록(캐시 무효화) 확인
  relations.push({ rt: 'has_role_on', s: 'obj:999', d: 'obj:5', role: 'role:admin', props: { basis: 'stated' } })
  relations.push({ rt: 'excludes', s: 'role:admin', d: 'obj:2' })
  for (const spec of specs) {
    const expected = legacyExists(spec, ctx)
    const actual = holds({ exists_relation: spec }, ctx)
    assert.equal(actual, expected, `길이 변경 후 불일치 spec=${JSON.stringify(spec)}`)
  }
})

test('규모 시험: 사람 5,000 · 그룹 6,000 · 소속 35만 · has_role_on 12만에서 holds 30만 번이 60초 안에 끝난다', () => {
  const numUsers = 5000
  const numGroups = 6000
  const numResources = 2000
  const numMemberOf = 350_000
  const numHasRoleOn = 120_000

  const objects: Record<string, MatchObject> = {}
  const users: MatchObject[] = new Array(numUsers)
  const groups: MatchObject[] = new Array(numGroups)
  const resources: MatchObject[] = new Array(numResources)
  const roles: MatchObject[] = [
    { k: 'role:admin', p: 'okta', t: 'Role', i: ['Policy'] },
    { k: 'role:editor', p: 'okta', t: 'Role', i: ['Policy'] },
    { k: 'role:viewer', p: 'okta', t: 'Role', i: ['Policy'] },
  ]

  for (let i = 0; i < numUsers; i++) {
    const o: MatchObject = { k: `u:${i}`, p: 'okta', t: 'User', i: ['Principal'] }
    users[i] = o
    objects[o.k] = o
  }
  for (let i = 0; i < numGroups; i++) {
    const o: MatchObject = { k: `g:${i}`, p: 'okta', t: 'Group', i: ['Principal'] }
    groups[i] = o
    objects[o.k] = o
  }
  for (let i = 0; i < numResources; i++) {
    const o: MatchObject = { k: `r:${i}`, p: 'okta', t: 'App', i: ['Resource'] }
    resources[i] = o
    objects[o.k] = o
  }

  const relations: MatchRelation[] = []
  for (let i = 0; i < numMemberOf; i++) {
    relations.push({ rt: 'member_of', s: `u:${i % numUsers}`, d: `g:${(i * 7) % numGroups}` })
  }
  for (let i = 0; i < numHasRoleOn; i++) {
    const basis = i % 5 === 0 ? 'stated' : 'computed'
    const s = i % 3 === 0 ? `u:${i % numUsers}` : `g:${i % numGroups}`
    relations.push({
      rt: 'has_role_on',
      s,
      d: `r:${(i * 13) % numResources}`,
      role: roles[i % roles.length]!.k,
      props: { basis },
    })
  }
  for (let i = 0; i < 200; i++) {
    relations.push({ rt: 'excludes', s: roles[i % roles.length]!.k, d: `u:${i * 10}` })
  }

  const whereExpr: Expr = {
    not: {
      any: [
        { exists_relation: { type: 'excludes', source: '$h.role', target: '$p' } },
        { exists_relation: { type: 'excludes', source: '$h.role', target: '$g' } },
        { exists_relation: { type: 'has_role_on', source: '$p', target: '$x', role: '$h.role', property: { basis: 'stated' } } },
      ],
    },
  }

  const places: Record<string, MatchObject> = {
    p: users[0]!,
    g: groups[0]!,
    x: resources[0]!,
    'h.role': roles[0]!,
  }
  const ctx = new MatchCtx(places, relations, {}, objects)

  const calls = 300_000
  const start = performance.now()
  let passed = 0
  for (let i = 0; i < calls; i++) {
    places.p = users[i % numUsers]!
    places.g = groups[(i * 7) % numGroups]!
    places.x = resources[(i * 13) % numResources]!
    places['h.role'] = roles[i % roles.length]!
    if (holds(whereExpr, ctx)) passed++
  }
  const elapsedMs = performance.now() - start
  assert.ok(passed > 0, '적어도 일부 경로는 통과해야 한다')
  assert.ok(elapsedMs < 60_000, `규모 시험 시간 초과: ${elapsedMs.toFixed(1)}ms`)
})
