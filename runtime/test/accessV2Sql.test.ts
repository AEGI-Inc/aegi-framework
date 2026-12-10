/**
 * 접근 표 v2: 판정 → 게시(snap_access_* 표) → 서버 API 로 푼 줄이 v1 접근 표와 순서까지 같다 (#164 2단계).
 * 풀이 규칙의 시험은 engine/scripts/threat/accessV2.test.ts(메모리 저장소), 여기는 SQLite 로 쓰고 읽는 길과 API 를 본다
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, openDb, type LocalDb } from '../src/db.ts'
import { judge, type JudgeGraph } from '../engine/src/detection/threat/judge.ts'
import { accessTable } from '../engine/src/detection/threat/accessTable.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'
import { loadSnapshot, setHead } from '../engine/scripts/loader/snapshot.ts'
import { createRowCache } from '../dashboard/server/accessV2.ts'
import { accessSourceOf } from '../dashboard/server/accessV2Source.ts'
import { AUTH_KEY, handleMeasured, issueSession, SESSION_COOKIE, type MeasuredEnv } from '../dashboard/server/measured.ts'
import { bundleFromD1Snapshot, clearSnapshotBundleCache } from '../dashboard/server/snapshotBundle.ts'
import { cases, compareAccess, judgeGraph, randomGraph, S, res } from '../engine/scripts/threat/accessV2Compare.ts'

const NOW = Date.parse('2026-12-07T00:00:00Z')
const SECRET = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
const AUTH_RECORD = JSON.stringify({
  password: { alg: 'PBKDF2-SHA256', iterations: 100000, salt: Buffer.from('saltsaltsaltsalt').toString('base64'), hash: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
  session_secret: SECRET,
})
const envOf = (local: LocalDb): MeasuredEnv => ({ MEASURED_KV: { get: async key => (key === AUTH_KEY ? AUTH_RECORD : null) }, EXCEPTIONS_DB: local.d1 })
async function req(path: string, init: { method?: string; body?: unknown; cookie?: boolean } = {}): Promise<Request> {
  const cookie = init.cookie === false ? undefined : `${SESSION_COOKIE}=${await issueSession(SECRET, NOW)}`
  return new Request(`https://aegi.example.test${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  })
}

let n = 0
/** 판정 결과를 접근 표 v2 로 적재한다. 스냅샷마다 지문이 달라야 한다 */
async function publish(local: LocalDb, g: JudgeGraph) {
  const judged = judge(g)
  n++
  const c = {
    findings: [], threatsV2: [], blast: [], aggregates: [], accessV2: judged.accessV2(),
    datasetSha256: String(n).padEnd(64, 'a'), engineSha256: 'b'.repeat(64),
    files: { manifest: { created_at: `2026-12-08T00:00:${String(n % 60).padStart(2, '0')}Z` }, objects: [], relations: [], links: [], observations: [], evidence_links: [] },
  } as unknown as ComputedSnapshot
  const loaded = await loadSnapshot(local.exec, c)
  return { judged, id: loaded.id }
}

test('SQLite 로 게시한 v2 를 SQL 저장소로 풀면 사례 그래프 전부와 무작위 그래프 60개의 v1 표와 같다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    let persons = 0, targets = 0, rows = 0
    const graphs = [...cases.map(c => ({ label: c.id, g: judgeGraph(c.graph) })), ...Array.from({ length: 60 }, (_, i) => ({ label: `seed ${i + 1}`, g: randomGraph(i + 1) }))]
    for (const { label, g } of graphs) {
      const { judged, id } = await publish(local, g)
      const r = await compareAccess(judged, accessSourceOf(local.d1, id), label)
      persons += r.persons; targets += r.targets; rows += r.rows
    }
    console.log(`SQL 저장소: 그래프 ${graphs.length}개, 사람 ${persons}, 대상 ${targets}, 줄 ${rows} 비교`)
    assert.ok(rows > 500)
  } finally {
    local.close()
  }
})

test('서버 API: 사람, 대상, 일괄, 계정을 풀어 주고 쪽을 나눠도 같은 줄이다. 세션이 없으면 막는다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const g: JudgeGraph = {
      nodes: { a: { kind: 'person', ...S, same: 'a2' }, a2: { kind: 'person', ...S }, b: { kind: 'person', ...S }, grp: { kind: 'group', ...S }, d1: res(), d2: res(), d3: res() },
      edges: [
        { kind: '소속', from: 'a', to: 'grp' }, { kind: '소속', from: 'b', to: 'grp' },
        { kind: '권한', from: 'grp', to: 'd1', level: 'read', id: 'e0' }, { kind: '권한', from: 'grp', to: 'd2', level: 'write', id: 'e1' }, { kind: '권한', from: 'b', to: 'd3', level: 'admin', id: 'e2' },
      ],
    }
    const { judged, id } = await publish(local, g)
    await setHead(local.exec, id, 'test', undefined, null)
    const env = envOf(local)
    const v1 = accessTable(judged.access(), judged.accountsOf)
    const call = async (path: string, init?: Parameters<typeof req>[1]) => handleMeasured(await req(path, init), env, { now: NOW })

    const person = await (await call('/api/measured/access/person?key=b')).json() as { total: number; items: Array<{ target: string; row: unknown }> }
    assert.deepEqual(person.items.map(i => i.target), ['d1', 'd2', 'd3'])
    assert.deepEqual(person.items.map(i => i.row), Object.entries(v1.targets).flatMap(([, rows]) => rows.filter(r => r.person === 'b')))
    const paged = await (await call('/api/measured/access/person?key=b&offset=1&limit=1')).json() as { total: number; items: Array<{ target: string }> }
    assert.equal(paged.total, 3)
    assert.deepEqual(paged.items.map(i => i.target), ['d2'])

    const target = await (await call('/api/measured/access/target?key=d1')).json() as { total: number; items: unknown[] }
    assert.deepEqual(target.items, v1.targets.d1)
    const batch = await (await call('/api/measured/access/targets', { method: 'POST', body: { keys: ['d1', 'd3', 'nope'] } })).json() as { targets: Record<string, { total: number; rows: unknown[] }> }
    assert.deepEqual(batch.targets.d1.rows, v1.targets.d1)
    assert.deepEqual(batch.targets.d3.rows, v1.targets.d3)
    assert.deepEqual(batch.targets.nope, { total: 0, rows: [] })

    const accounts = await (await call('/api/measured/access/accounts')).json() as { accounts: Record<string, string[]> }
    assert.deepEqual(accounts.accounts, v1.accounts)
    assert.deepEqual((await (await call('/api/measured/access/accounts?key=a')).json() as { accounts: unknown }).accounts, { a: ['a', 'a2'] })

    // 세션 없음, 잘못된 요청, 틀린 방식
    assert.equal((await call('/api/measured/access/person?key=b', { cookie: false })).status, 401)
    assert.equal((await call('/api/measured/access/person')).status, 400)
    assert.equal((await call('/api/measured/access/targets')).status, 405)
    assert.equal((await call('/api/measured/access/everything')).status, 404)

    // 뼈대 manifest 와 번들에는 계정 묶음만 싣는다(줄은 싣지 않는다)
    const manifest = await (await call('/api/measured/view/manifest')).json() as { parts: Record<string, unknown>; small: { access_v2?: unknown } }
    assert.deepEqual(manifest.small.access_v2, { version: 2, accounts: v1.accounts })
    assert.equal('access_table' in manifest.parts, false)
    clearSnapshotBundleCache()
    const bundle = await bundleFromD1Snapshot(local.d1) as { derived?: { access_v2?: unknown; access_table?: unknown } }
    assert.deepEqual(bundle.derived?.access_v2, { version: 2, accounts: v1.accounts })
    assert.equal(bundle.derived?.access_table, undefined)
  } finally {
    local.close()
  }
})

test('적재 뒤 snapshot counts 에 snap_access_* 줄 수가 실제 줄 수와 같게 남는다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { id } = await publish(local, randomGraph(7))
    const count = async (t: string) => (await local.exec.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE snapshot_id = ?`, [id]))[0].n
    const [snap] = await local.exec.query<{ counts: string }>('SELECT counts FROM graph_snapshots WHERE id = ?', [id])
    const counts = JSON.parse(snap.counts)
    assert.equal(counts.snap_access_holders, await count('snap_access_holders'))
    assert.equal(counts.snap_access_members, await count('snap_access_members'))
    assert.equal(counts.snap_access_exceptions, await count('snap_access_exceptions'))
    assert.ok(counts.snap_access_holders > 0 && counts.snap_access_members > 0)
  } finally {
    local.close()
  }
})

test('화면 저장소(accessTableStore): 로컬 개발 모양은 동기로, 게시본 모양은 서버 API 에서 받아 settleAccess 로 v1 표와 같은 줄을 읽는다', async () => {
  const { accessRows, accountsOf, hasAccessTable, personOf, rowsOfPerson, setAccessTable, settleAccess, prefetchAccess } = await import('../dashboard/src/data/accessTableStore.ts')
  const { accessV2File } = await import('../engine/src/detection/threat/accessV2.ts')
  const judged = judge(randomGraph(11))
  const v1 = accessTable(judged.access(), judged.accountsOf)
  const targets = Object.keys(v1.targets)
  const people = [...new Set(Object.values(v1.targets).flatMap(rows => rows.map(r => r.person)))]
  const read = () => ({
    targets: targets.map(t => accessRows(t)),
    people: people.map(p => rowsOfPerson(p).map(x => x.target)),
  })
  const want = { targets: targets.map(t => v1.targets[t]), people: people.map(p => targets.filter(t => v1.targets[t].some(r => r.person === p))) }

  // 로컬 개발(derived.json): 줄 전체를 받아 같은 모듈로 푼다. 동기
  setAccessTable(accessV2File(judged.accessV2()))
  assert.ok(hasAccessTable())
  assert.deepEqual(JSON.parse(JSON.stringify(read())), JSON.parse(JSON.stringify(want)))
  for (const [p, list] of Object.entries(v1.accounts ?? {})) { assert.deepEqual(accountsOf(p), list); for (const k of list) assert.equal(personOf(k), p) }

  // 게시본: 계정 묶음만 받고 줄은 서버 API 로 받는다
  const local = openDb(':memory:')
  const realFetch = globalThis.fetch
  try {
    await migrate(local)
    const { id } = await publish(local, randomGraph(11))
    await setHead(local.exec, id, 'test', undefined, null)
    const env = envOf(local)
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input).split('?')[0]}`)
      const cookie = `${SESSION_COOKIE}=${await issueSession(SECRET, NOW)}`
      return handleMeasured(new Request(`https://aegi.example.test${String(input)}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Cookie: cookie } }), env, { now: NOW })
    }) as typeof fetch
    setAccessTable({ version: 2, ...(v1.accounts ? { accounts: v1.accounts } : {}) })
    assert.ok(hasAccessTable())
    // 받기 전에는 빈 줄이고, 받을 목록에만 적는다
    assert.deepEqual(accessRows(targets[0]), [])
    // 계산 하나가 읽는 줄을 받아 가며 끝낸다
    const got = await settleAccess(read)
    assert.deepEqual(JSON.parse(JSON.stringify(got)), JSON.parse(JSON.stringify(want)))
    assert.ok(calls.some(c => c === 'POST /api/measured/access/targets'), '대상은 일괄로 받는다')
    assert.ok(calls.some(c => c === 'GET /api/measured/access/person'), '사람은 하나씩 받는다')
    // 받아 둔 줄은 다시 받지 않는다
    const before = calls.length
    await prefetchAccess({ targets, persons: people })
    assert.equal(calls.length, before)
    assert.deepEqual(JSON.parse(JSON.stringify(read())), JSON.parse(JSON.stringify(want)))
  } finally {
    globalThis.fetch = realFetch
    setAccessTable(undefined)
    local.close()
  }
})

test('서버 API: snapshot= 이 다르면 409 snapshot_changed, 같거나 없으면 200 (POST targets 는 쿼리나 본문)', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { id } = await publish(local, randomGraph(5))
    await setHead(local.exec, id, 'test', undefined, null)
    const env = envOf(local)
    const call = async (path: string, init?: Parameters<typeof req>[1]) => handleMeasured(await req(path, init), env, { now: NOW })
    const body = { keys: ['x'] }
    for (const path of ['/api/measured/access/person?key=x', '/api/measured/access/target?key=x', '/api/measured/access/accounts']) {
      const sep = path.includes('?') ? '&' : '?'
      assert.equal((await call(`${path}${sep}snapshot=old`)).status, 409, path)
      assert.equal((await (await call(`${path}${sep}snapshot=old`)).json() as { error: string }).error, 'snapshot_changed')
      assert.equal((await call(`${path}${sep}snapshot=${id}`)).status, 200, path)
      assert.equal((await call(path)).status, 200, path)
    }
    assert.equal((await call('/api/measured/access/targets?snapshot=old', { method: 'POST', body })).status, 409)
    assert.equal((await call('/api/measured/access/targets', { method: 'POST', body: { ...body, snapshot: 'old' } })).status, 409)
    assert.equal((await call(`/api/measured/access/targets?snapshot=${id}`, { method: 'POST', body })).status, 200)
    assert.equal((await call('/api/measured/access/targets', { method: 'POST', body: { ...body, snapshot: id } })).status, 200)
    assert.equal((await call('/api/measured/access/targets', { method: 'POST', body })).status, 200)
  } finally {
    local.close()
  }
})

test('화면 저장소: 번들의 snapshot id 를 접근 API 에 붙이고, 409 면 snapshot_changed 로 던진다', async () => {
  const { accessRows, setAccessTable, settleAccess } = await import('../dashboard/src/data/accessTableStore.ts')
  const realFetch = globalThis.fetch
  const urls: string[] = []
  let status = 200
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input))
    if (status !== 200) return new Response('{}', { status })
    return new Response(JSON.stringify({ targets: { t1: { total: 1, rows: [{ person: 'p' }] } } }), { status: 200 })
  }) as typeof fetch
  try {
    setAccessTable({ version: 2 }, 'snap-1')
    await settleAccess(() => accessRows('t1'))
    assert.ok(urls[0].includes('snapshot=snap-1'), urls[0])
    status = 409
    setAccessTable({ version: 2 }, 'snap-1')
    await assert.rejects(settleAccess(() => accessRows('t1')), /snapshot_changed/)
  } finally {
    globalThis.fetch = realFetch
    setAccessTable(undefined)
  }
})

test('settleAccess: 한 번 계산에 읽은 줄이 CACHE_MAX 를 넘어도 빠지지 않는다(대상 401, 1000개). 끝나면 밀어내기 규칙으로 돌아간다', async () => {
  const { accessRows, setAccessTable, settleAccess } = await import('../dashboard/src/data/accessTableStore.ts')
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { keys } = JSON.parse(String(init?.body)) as { keys: string[] }
    return new Response(JSON.stringify({ targets: Object.fromEntries(keys.map(k => [k, { total: 1, rows: [{ person: `p-${k}` }] }])) }), { status: 200 })
  }) as typeof fetch
  try {
    for (const count of [401, 1000]) {
      setAccessTable({ version: 2 }, 's')
      const keys = Array.from({ length: count }, (_, i) => `t${i}`)
      const got = await settleAccess(() => keys.map(k => accessRows(k).length))
      assert.equal(got.filter(n => n === 1).length, count, `${count}개`)
    }
  } finally {
    globalThis.fetch = realFetch
    setAccessTable(undefined)
  }
})

test('서버가 푼 줄 캐시: 줄 수 합으로 한도를 두고 오래 안 쓴 것부터 버린다. 혼자 한도를 넘는 목록도 다음 쪽을 위해 남긴다', async () => {
  const cache = createRowCache(10, 4)
  const loads: string[] = []
  const get = (key: string, n: number) => cache.get(key, async () => { loads.push(key); return Array.from({ length: n }, (_, i) => i) })
  for (const k of ['a', 'b', 'c']) await get(k, 3)
  await get('a', 3)
  assert.deepEqual(loads, ['a', 'b', 'c'])
  // 합이 10 을 넘으면 가장 오래 안 쓴 b 부터 버린다
  await get('d', 3)
  assert.deepEqual(cache.size(), { entries: 3, rows: 9 })
  await get('a', 3)
  assert.deepEqual(loads, ['a', 'b', 'c', 'd'])
  await get('b', 3)
  assert.equal(loads.at(-1), 'b')
  // 혼자 한도를 넘는 목록은 그것만 남고, 다시 물어도 풀지 않는다
  await get('big', 50)
  await get('big', 50)
  assert.equal(loads.filter(k => k === 'big').length, 1)
  assert.deepEqual(cache.size(), { entries: 1, rows: 50 })
  // 빈 목록은 줄 수가 없으므로 개수 한도로 버린다
  for (let i = 0; i < 9; i++) await get(`empty${i}`, 0)
  assert.equal(cache.size().entries, 4)
})

test('서버 API: 대상 30개를 한 번에 받은 뒤 나머지 쪽을 번갈아 물어도 대상마다 한 번만 푼다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const targets = Array.from({ length: 30 }, (_, i) => `doc${String(i).padStart(2, '0')}`)
    const people = Array.from({ length: 6 }, (_, i) => `u${i}`)
    const g: JudgeGraph = {
      nodes: { grp: { kind: 'group', ...S }, ...Object.fromEntries(people.map(p => [p, { kind: 'person' as const, ...S }])), ...Object.fromEntries(targets.map(t => [t, res()])) },
      edges: [...people.map(p => ({ kind: '소속' as const, from: p, to: 'grp' })), ...targets.map((t, i) => ({ kind: '권한' as const, from: 'grp', to: t, level: 'read' as const, id: `e${i}` }))],
    }
    const { judged, id } = await publish(local, g)
    await setHead(local.exec, id, 'test', undefined, null)
    let solved = 0
    const d1 = { ...local.d1, prepare: (sql: string) => { if (sql.includes('GROUP BY m.person')) solved++; return local.d1.prepare(sql) } }
    const env = { ...envOf(local), EXCEPTIONS_DB: d1 }
    const call = async (path: string, init?: Parameters<typeof req>[1]) => (await handleMeasured(await req(path, init), env, { now: NOW })).json() as Promise<any>
    const first = await call('/api/measured/access/targets', { method: 'POST', body: { keys: targets, limit: 2 } })
    const got = Object.fromEntries(targets.map(t => [t, [...first.targets[t].rows]]))
    for (const offset of [2, 4]) for (const t of targets) got[t].push(...(await call(`/api/measured/access/target?key=${t}&offset=${offset}&limit=2`)).items)
    assert.deepEqual(got, accessTable(judged.access(), judged.accountsOf).targets)
    assert.equal(solved, targets.length)
  } finally {
    local.close()
  }
})

test('서버 API: 접근 표 v2 없이 게시한 옛 스냅샷이면 빈 목록이 아니라 404 access_not_published 다', async () => {
  const local = openDb(':memory:')
  try {
    await migrate(local)
    const { id } = await publish(local, randomGraph(3))
    await setHead(local.exec, id, 'test', undefined, null)
    const env = envOf(local)
    const call = async (path: string, init?: Parameters<typeof req>[1]) => handleMeasured(await req(path, init), env, { now: NOW })
    const asks: Array<[string, Parameters<typeof req>[1]?]> = [
      ['/api/measured/access/person?key=p0'], ['/api/measured/access/target?key=r0'], ['/api/measured/access/accounts'],
      ['/api/measured/access/targets', { method: 'POST', body: { keys: ['r0'] } }],
    ]
    for (const [path, init] of asks) assert.equal((await call(path, init)).status, 200, path)
    for (const t of ['snap_access_holders', 'snap_access_members', 'snap_access_exceptions']) await local.exec.query(`DELETE FROM ${t}`)
    await local.exec.query("DELETE FROM snap_documents WHERE id LIKE 'access_v2%'")
    for (const [path, init] of asks) {
      const res = await call(path, init)
      assert.equal(res.status, 404, path)
      assert.deepEqual(await res.json(), { error: 'access_not_published' })
    }
  } finally {
    local.close()
  }
})
