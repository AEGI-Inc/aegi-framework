/**
 * 유효 권한(EA) 색인 시험. 화면이 EA 행 전체를 받지 않고 색인(양 끝, 거쳐 가는 객체, 판정, 규칙)만 받아 세는 경로를 지킨다.
 *  1. 색인 계산 함수가 옛 방식(행 전체를 훑기)과 같은 결과를 낸다
 *  2. 서버 쪽을 이어 붙인 색인이 행 전체로 만든 색인과 같다
 *  3. 나눠 받는 데이터는 name=effective_access 쪽을 부르지 않고 remote 만 싣는다
 *  4. view/ea-index, view/ea-rows 의 인증, 오류, 순서, 색인 사용
 *  5. 저장소: 동시 요청, 실패 뒤 재시도, 데이터셋이 바뀐 뒤 옛 응답 버림, 캐시보다 많은 요청
 *  6. 100만 행 색인에서 선 묶기와 닿는 행 찾기가 1초 안에 끝난다
 * 시험값은 모두 합성값(example.test)이다.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import { fakeD1, loadSnapshot, SNAPSHOT_ID, type Dataset } from '../dashboard/server/testSnapshot.ts'
import { AUTH_KEY, handleMeasured, issueSession, SESSION_COOKIE, type MeasuredEnv } from '../dashboard/server/measured.ts'
import { createDatasetSession } from '../dashboard/src/data/datasetSession.ts'
import {
  buildEaIndex, createEaIndexBuilder, currentEaIndex, eaBetween, eaCountTouching, eaFromSources, eaGroups, eaInsideCount, eaOverlayPairs,
  eaTouching, loadEaIndex, loadEaRows, peekEaRows, setEffectiveAccess, type EaIndexPage,
} from '../dashboard/src/data/effectiveAccessStore.ts'
import { runKgConversation } from '../dashboard/src/assistant/chatClient.ts'
import { buildEvidenceStore, buildGraphStoreV2 } from '../dashboard/src/data/datasetStore.ts'
import type { EaLevel, EaRuleId, EffectiveAccessFile, EffectiveAccessRow } from '../dashboard/src/detection/v2/effectiveAccess/types.ts'
import { snapshotTable } from '../engine/scripts/loader/snapshot.ts'
import { packJson } from '../engine/scripts/loader/jsonBlob.ts'
import type { ComputedSnapshot } from '../engine/scripts/loader/engine.ts'

const NOW = Date.parse('2026-12-07T00:00:00Z')
const SECRET = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
const AUTH_RECORD = JSON.stringify({
  password: { alg: 'PBKDF2-SHA256', iterations: 100000, salt: Buffer.from('saltsaltsaltsalt').toString('base64'), hash: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
  session_secret: SECRET,
})
const ORIGIN = 'https://aegi.example.test'

function makeEnv(d1: ReturnType<typeof fakeD1>['d1']): MeasuredEnv {
  return { MEASURED_KV: { get: async key => (key === AUTH_KEY ? AUTH_RECORD : null) }, EXCEPTIONS_DB: d1 }
}

async function loginCookie(): Promise<string> {
  return `${SESSION_COOKIE}=${await issueSession(SECRET, NOW)}`
}

// ---------------------------------------------------------------------------
// 합성 EA 행
// ---------------------------------------------------------------------------

/** 같은 시드면 같은 수열 */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const LEVELS: EaLevel[] = ['computed', 'computed_cross', 'indeterminate', 'denied']
const RULES: EaRuleId[] = ['runs_as_inherits', 'x_member_grant', 'x_token_inherits']

/** relation 과 link 를 섞은 via 와 denied 를 섞은 합성 EA 행. deniedRun 이 있으면 그 범위(시작, 길이)는 모두 denied */
function syntheticRows(seed: number, count: number, keyCount: number, deniedRun?: { from: number; length: number }): EffectiveAccessRow[] {
  const rand = random(seed)
  const key = () => `im:example:Object:k${Math.floor(rand() * keyCount)}`
  const rows: EffectiveAccessRow[] = []
  for (let i = 0; i < count; i++) {
    const source = key(), target = key()
    const level = deniedRun && i >= deniedRun.from && i < deniedRun.from + deniedRun.length ? 'denied' : LEVELS[Math.floor(rand() * LEVELS.length)]
    const via: unknown[] = []
    for (let n = Math.floor(rand() * 4); n > 0; n--) {
      if (rand() < 0.5) via.push({ kind: 'relation', ref: `rel:${i}:${n}`, relation_type: 'member_of', source: key(), target: key(), basis: 'stated' })
      else via.push({ kind: 'link', ref: `link:${i}:${n}`, a: key(), b: key(), level: 'confirmed', rule: 'same_email' })
    }
    rows.push({
      id: `ea:${seed}:${i}`, level, references: { source, target }, via,
      source: { rule: RULES[Math.floor(rand() * RULES.length)] }, x_asked_by: { rule_id: 'R-TEST' },
    } as unknown as EffectiveAccessRow)
  }
  return rows
}

function insertEa(db: DatabaseSync, rows: readonly EffectiveAccessRow[], snapshotId = SNAPSHOT_ID): void {
  const insert = db.prepare('INSERT INTO snap_effective_access (snapshot_id, id, ord, subject_key, target_key, level, paths_json, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  rows.forEach((row, i) => insert.run(snapshotId, row.id, i, row.references.source, row.references.target, row.level, JSON.stringify(row.via), JSON.stringify(row)))
  // 엔진 migrations/graph/0011_snapshot_page_indexes.sql 과 같은 색인
  db.exec('CREATE INDEX IF NOT EXISTS idx_snap_effective_access_page ON snap_effective_access(snapshot_id, ord)')
}

const EMPTY_DATASET: Dataset = { objects: [], relations: [], links: [], observations: [], evidenceLinks: [], manifest: { name: 'example' } }

function publish(rows: readonly EffectiveAccessRow[]) {
  const fake = fakeD1()
  loadSnapshot(fake.db, EMPTY_DATASET)
  insertEa(fake.db, rows)
  return { ...fake, env: makeEnv(fake.d1) }
}

/** 서버(handleMeasured)로 가는 fetch. 로그인 쿠키를 붙인다 */
function serverFetch(env: MeasuredEnv, cookie: string, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), ORIGIN)
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`)
    const headers = new Headers(init?.headers)
    headers.set('Cookie', cookie)
    return handleMeasured(new Request(url, { method: init?.method, headers, body: init?.body as string | undefined }), env, { now: NOW })
  }) as typeof fetch
}

// ---------------------------------------------------------------------------
// 1. 옛 방식(행 전체 훑기)과 같은 결과
// ---------------------------------------------------------------------------

/** 옛 계산. 행 전체를 훑는다. denied 를 뺀 행의 차례가 position 이다 */
function oldMid(row: EffectiveAccessRow): Set<string> {
  const out = new Set<string>()
  for (const v of row.via as unknown as Array<Record<string, string>>) {
    for (const key of v.kind === 'link' ? [v.a, v.b] : [v.source, v.target]) out.add(key)
  }
  out.delete(row.references.source)
  out.delete(row.references.target)
  return out
}

function oldTouching(rows: EffectiveAccessRow[], keys: Set<string>, via: boolean) {
  const positions: number[] = [], where: number[] = []
  rows.forEach((row, i) => {
    let at = -1
    if (keys.has(row.references.source)) at = 0
    else if (keys.has(row.references.target)) at = 1
    else if (via && [...oldMid(row)].some(key => keys.has(key))) at = 2
    if (at >= 0) { positions.push(i); where.push(at) }
  })
  return { positions, where }
}

function oldGroups(rows: EffectiveAccessRow[], positions: number[]) {
  const groups = new Map<string, { level: string; rule: string; targetKey: string; positions: number[]; sources: string[] }>()
  for (const p of positions) {
    const row = rows[p]
    const id = `${row.level}|${row.source.rule}|${row.references.target}`
    const group = groups.get(id) ?? { level: row.level, rule: row.source.rule, targetKey: row.references.target, positions: [], sources: [] }
    group.positions.push(p)
    if (!group.sources.includes(row.references.source)) group.sources.push(row.references.source)
    groups.set(id, group)
  }
  return [...groups.values()]
}

for (const seed of [1, 2, 3, 4, 5]) {
  test(`1. 색인 계산이 옛 전체 훑기와 같다 (시드 ${seed})`, () => {
    const all = syntheticRows(seed, 400, 30, { from: 50, length: 20 })
    const shown = all.filter(row => row.level !== 'denied')
    assert.ok(shown.length < all.length, 'denied 가 섞여야 한다')
    const index = buildEaIndex(all)
    assert.equal(index.count, shown.length)
    // 서버 표의 ord 는 denied 를 포함한 원래 자리다
    assert.deepEqual(Array.from(index.ord), all.map((row, i) => row.level === 'denied' ? -1 : i).filter(i => i >= 0))

    const rand = random(seed * 100)
    const pickKeys = (): Set<string> => {
      const keys = new Set<string>()
      for (let n = 1 + Math.floor(rand() * 8); n > 0; n--) keys.add(`im:example:Object:k${Math.floor(rand() * 33)}`) // 33: 일부는 색인에 없는 키
      return keys
    }
    for (let round = 0; round < 25; round++) {
      const keys = pickKeys(), other = pickKeys()
      for (const via of [false, true]) {
        const want = oldTouching(shown, keys, via)
        const got = eaTouching(index, keys, { via })
        assert.deepEqual(Array.from(got.positions), want.positions, `touching via=${via}`)
        assert.deepEqual(Array.from(got.where), want.where, `where via=${via}`)
      }
      const direct = oldTouching(shown, keys, false).positions
      assert.deepEqual(eaCountTouching(index, keys), { total: direct.length, pending: direct.filter(p => shown[p].level === 'indeterminate').length })
      assert.deepEqual(Array.from(eaFromSources(index, keys)), shown.flatMap((row, i) => keys.has(row.references.source) ? [i] : []))
      assert.deepEqual(Array.from(eaBetween(index, keys, other)), shown.flatMap((row, i) => {
        const { source, target } = row.references
        return (keys.has(source) && other.has(target)) || (keys.has(target) && other.has(source)) ? [i] : []
      }))
      assert.equal(eaInsideCount(index, keys), shown.filter(row => keys.has(row.references.source) && keys.has(row.references.target)).length)
      const touching = eaTouching(index, keys, { via: true }).positions
      assert.deepEqual(eaGroups(index, touching), oldGroups(shown, Array.from(touching)))
    }
  })
}

// ---------------------------------------------------------------------------
// 2. 서버 쪽 이어 붙임 = 행 전체 색인
// ---------------------------------------------------------------------------

async function assembleFromServer(env: MeasuredEnv, cookie: string, limit: number) {
  const builder = createEaIndexBuilder()
  let after = -1, pages = 0
  for (;;) {
    const res = await handleMeasured(new Request(`${ORIGIN}/api/measured/view/ea-index?snapshot=${SNAPSHOT_ID}&after=${after}&limit=${limit}`, { headers: { Cookie: cookie } }), env, { now: NOW })
    assert.equal(res.status, 200)
    const page = await res.json() as EaIndexPage & { next_after: number | null; snapshot_id: string; rows: number }
    assert.equal(page.snapshot_id, SNAPSHOT_ID)
    assert.equal(page.rows, page.ord.length)
    builder.addPage(page)
    pages++
    if (page.next_after === null) break
    after = page.next_after
  }
  return { index: builder.finish(), pages }
}

test('2. 서버 쪽을 이어 붙인 색인이 행 전체로 만든 색인과 같다 (쪽 크기 1, 7, 20,000, 통째로 denied 인 쪽 포함)', async () => {
  const rows = syntheticRows(11, 60, 12, { from: 14, length: 10 }) // 쪽 크기 7 이면 ord 14..20 이 통째로 denied
  const { env } = publish(rows)
  const cookie = await loginCookie()
  const want = buildEaIndex(rows)
  for (const limit of [1, 7, 20_000]) {
    const { index, pages } = await assembleFromServer(env, cookie, limit)
    assert.deepEqual(index, want, `쪽 크기 ${limit}`)
    if (limit === 20_000) assert.equal(pages, 1)
    if (limit === 7) assert.ok(pages >= Math.ceil(rows.length / 7))
  }
})

// ---------------------------------------------------------------------------
// 3. createDatasetSession 은 name=effective_access 를 부르지 않는다
// ---------------------------------------------------------------------------

test('3. 나눠 받는 데이터는 effective_access 쪽을 받지 않고 remote 만 싣는다', async () => {
  const urls: string[] = []
  const fakeFetch: typeof fetch = async input => {
    const url = String(input)
    urls.push(url)
    if (url === '/api/measured/dataset-v2') return new Response(null, { status: 413 })
    if (url === '/api/measured/view/manifest') {
      return new Response(JSON.stringify({
        format: 'aegi-view/v1', snapshot_id: 'snap-ea',
        parts: {
          objects: { count: 1, page_size: 10, max_limit: 10 },
          relations: { count: 0, page_size: 10, max_limit: 10 },
          links: { count: 0, page_size: 10, max_limit: 10 },
          observations: { count: 0, page_size: 10, max_limit: 10 },
          evidence_links: { count: 0, page_size: 10, max_limit: 10 },
          effective_access: { count: 1234, page_size: 5000, max_limit: 5000 },
          findings: { count: 0, page_size: 10, max_limit: 10 },
          blast_summary: { count: 0, page_size: 10, max_limit: 10 },
        },
        small: {
          manifest: { created_at: '2026-12-06T12:00:00Z', providers: ['okta'], name: 'snap-ea' },
          aggregates: {},
          effective_access_meta: { version: 1, generated_at: '2026-12-06T12:00:00Z' },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('name=effective_access')) return new Response(JSON.stringify({ snapshot_id: 'snap-ea', name: 'effective_access', offset: 0, items: [{ id: 'must-not-load' }] }), { status: 200 })
    return new Response(JSON.stringify({ snapshot_id: 'snap-ea', name: 'objects', offset: 0, items: [{
      fixture_key: 'im:okta:User:u-0', catalog_ref: { id: 'okta.user', provider_term: 'User', interface: 'Principal' },
      canonical: { provider: 'okta', object_type: 'User', interfaces: ['Principal'], identifiers: { primary: ['id'], id: { value: 'u-0' } }, properties: {}, source: { schema_version: 1, api: '/x', record: 'measured', collected_at: '2026-12-06T10:00:00Z' } },
      fixture_meta: { display_name: 'User 0' },
    }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  let registered: { effective_access?: EffectiveAccessFile } | null = null
  const session = createDatasetSession(null, data => { registered = data as never }, fakeFetch, () => undefined)
  assert.equal(await session.bootstrap(), 'ready')
  assert.equal(urls.filter(url => url.includes('name=effective_access')).length, 0)
  const ea = (registered as unknown as { effective_access?: EffectiveAccessFile }).effective_access
  assert.deepEqual(ea?.rows, [])
  assert.deepEqual(ea?.remote, { snapshotId: 'snap-ea', total: 1234 })
})

// ---------------------------------------------------------------------------
// 4. 서버 API
// ---------------------------------------------------------------------------

const post = (cookie: string | null, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  new Request(`${ORIGIN}/api/measured/view/ea-rows`, { method: 'POST', headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const get = (cookie: string | null, query: string) =>
  new Request(`${ORIGIN}/api/measured/view/ea-index?${query}`, { headers: cookie ? { Cookie: cookie } : {} })

test('4. view/ea-index 와 view/ea-rows: 인증, 409, 400, 출처 검사, 행 순서, 색인 사용', async () => {
  const rows = syntheticRows(21, 40, 10, { from: 5, length: 3 })
  const { env, db } = publish(rows)
  const cookie = await loginCookie()
  const run = (request: Request) => handleMeasured(request, env, { now: NOW })

  // 로그인 없이는 둘 다 401
  assert.equal((await run(get(null, `snapshot=${SNAPSHOT_ID}&after=-1`))).status, 401)
  assert.equal((await run(post(null, { snapshot: SNAPSHOT_ID, ords: [1] }))).status, 401)

  // 스냅샷이 다르면 409 와 지금 스냅샷
  for (const res of [await run(get(cookie, 'snapshot=other&after=-1')), await run(post(cookie, { snapshot: 'other', ords: [1] }))]) {
    assert.equal(res.status, 409)
    assert.deepEqual(await res.json(), { error: 'snapshot_changed', snapshot_id: SNAPSHOT_ID })
  }
  assert.equal((await run(get(cookie, 'after=-1'))).status, 409)

  // 나쁜 커서
  for (const after of ['abc', '-2', '1.5', '', '9007199254740993']) {
    const res = await run(get(cookie, `snapshot=${SNAPSHOT_ID}&after=${after}`))
    assert.equal(res.status, 400, `after=${after}`)
    assert.equal((await res.json() as { error: string }).error, 'invalid_cursor')
  }

  // 나쁜 ord
  const tooMany = Array.from({ length: 501 }, (_, i) => i)
  for (const ords of [tooMany, [-1], ['1'], [1.5], 'x', null, [Number.MAX_SAFE_INTEGER + 2]]) {
    const res = await run(post(cookie, { snapshot: SNAPSHOT_ID, ords }))
    assert.equal(res.status, 400, JSON.stringify(ords)?.slice(0, 40))
    assert.equal((await res.json() as { error: string }).error, 'invalid_ords')
  }
  // 정확히 500 개는 된다
  assert.equal((await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: tooMany.slice(0, 500) }))).status, 200)

  // POST 출처 검사: 다른 Origin, JSON 이 아닌 Content-Type
  assert.equal((await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: [1] }, { 'Content-Type': 'application/json', Origin: 'https://evil.example.test' }))).status, 403)
  assert.equal((await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: [1] }, { 'Content-Type': 'text/plain' }))).status, 403)
  assert.equal((await run(post(cookie, '{broken', { 'Content-Type': 'application/json' }))).status, 400)
  // 같은 Origin 은 통과
  assert.equal((await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: [1] }, { 'Content-Type': 'application/json', Origin: ORIGIN }))).status, 200)

  // 메서드가 다르면 405
  assert.equal((await run(new Request(`${ORIGIN}/api/measured/view/ea-rows`, { headers: { Cookie: cookie } }))).status, 405)
  assert.equal((await run(new Request(`${ORIGIN}/api/measured/view/ea-index?snapshot=${SNAPSHOT_ID}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' }))).status, 405)

  // 행 순서: 요청 순서와 상관없이 ord 오름차순, 중복은 한 번
  const res = await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: [9, 2, 30, 2, 5] }))
  assert.equal(res.status, 200)
  const body = await res.json() as { snapshot_id: string; rows: Array<{ ord: number; row: EffectiveAccessRow }> }
  assert.deepEqual(body.rows.map(r => r.ord), [2, 5, 9, 30])
  for (const { ord, row } of body.rows) assert.deepEqual(row, rows[ord])
  // 없는 ord 는 빠진다
  const none = await (await run(post(cookie, { snapshot: SNAPSHOT_ID, ords: [999] }))).json() as { rows: unknown[] }
  assert.deepEqual(none.rows, [])

  // denied 는 색인에 싣지 않는다
  const page = await (await run(get(cookie, `snapshot=${SNAPSHOT_ID}&after=-1`))).json() as EaIndexPage & { next_after: number | null }
  assert.equal(page.ord.length, rows.filter(row => row.level !== 'denied').length)
  assert.ok(!page.levels.includes('denied'))
  assert.equal(page.next_after, null)
  // limit 가 행 수보다 작으면 next_after 가 마지막 ord
  const small = await (await run(get(cookie, `snapshot=${SNAPSHOT_ID}&after=-1&limit=4`))).json() as { next_after: number | null }
  assert.equal(small.next_after, 3)

  // 두 쿼리 모두 (snapshot_id, ord) 색인을 탄다
  const plan = (sql: string, ...params: unknown[]) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params as never[]) as Array<{ detail: string }>).map(r => r.detail).join('\n')
  assert.match(plan(`SELECT ord, subject_key, target_key, level, paths_json, rule, CASE WHEN rule IS NULL THEN detail END AS detail
     FROM snap_effective_access WHERE snapshot_id = ? AND ord > ? ORDER BY ord LIMIT ?`, SNAPSHOT_ID, -1, 20000), /idx_snap_effective_access_page/)
  assert.match(plan('SELECT ord, detail FROM snap_effective_access WHERE snapshot_id = ? AND ord IN (CAST(? AS INTEGER), CAST(? AS INTEGER))', SNAPSHOT_ID, '1', '2'), /idx_snap_effective_access_page/)
})

test('4-1. 게시 행(압축 detail, rule 칸)과 옛 행(평문, rule 칸 없음)의 색인이 같고, 게시 행의 규칙은 rule 칸에서 읽는다 (#209)', async () => {
  const rows = syntheticRows(21, 40, 10, { from: 5, length: 3 })
  const cookie = await loginCookie()
  const indexOf = async (env: MeasuredEnv) => {
    const res = await handleMeasured(get(cookie, `snapshot=${SNAPSHOT_ID}&after=-1`), env, { now: NOW })
    assert.equal(res.status, 200)
    return res.json()
  }

  // 옛 행: 평문, rule 칸이 비어 있어 detail 에서 규칙을 읽는다
  const plain = publish(rows)
  // 게시 행: 엔진 게시(loader/snapshot.ts snapshotTable)가 만드는 행 그대로
  const packed = fakeD1()
  loadSnapshot(packed.db, EMPTY_DATASET)
  const table = snapshotTable({ files: { effective_access: { rows } } } as unknown as ComputedSnapshot, 'snap_effective_access')
  const insert = packed.db.prepare(`INSERT INTO snap_effective_access (snapshot_id, ${table.columns.join(', ')}) VALUES (?, ${table.columns.map(() => '?').join(', ')})`)
  for (const values of table.rows()) insert.run(SNAPSHOT_ID, ...values as never[])
  const stored = packed.db.prepare('SELECT paths_json, detail, rule FROM snap_effective_access WHERE snapshot_id = ? ORDER BY ord').all(SNAPSHOT_ID) as Array<{ paths_json: unknown; detail: unknown; rule: string | null }>
  assert.ok(stored.every(r => r.detail instanceof Uint8Array), 'detail 은 압축 BLOB')
  assert.ok(stored.every(r => typeof r.paths_json === 'string'), 'paths_json 은 평문')
  assert.deepEqual(stored.map(r => r.rule), rows.map(r => r.source.rule))

  const expected = await indexOf(plain.env)
  assert.deepEqual(await indexOf(makeEnv(packed.d1)), expected)

  // rule 칸이 있으면 규칙은 그 칸에서 읽는다: detail 의 규칙을 바꾸거나 detail 을 깨뜨려도 색인이 같다
  packed.db.prepare('UPDATE snap_effective_access SET detail = ? WHERE snapshot_id = ?').run(packJson({ source: { rule: 'R-OTHER' } }), SNAPSHOT_ID)
  assert.deepEqual(await indexOf(makeEnv(packed.d1)), expected)
  packed.db.prepare('UPDATE snap_effective_access SET detail = ? WHERE snapshot_id = ?').run(new Uint8Array([1, 2, 3]), SNAPSHOT_ID)
  assert.deepEqual(await indexOf(makeEnv(packed.d1)), expected)
})

// ---------------------------------------------------------------------------
// 5. 저장소
// ---------------------------------------------------------------------------

function remoteFile(snapshotId: string, total: number): EffectiveAccessFile {
  return { version: 1, generated_at: '2026-12-06T00:00:00Z', rows: [], remote: { snapshotId, total } } as unknown as EffectiveAccessFile
}

async function withFetch<T>(fake: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = fake
  try { return await run() } finally { globalThis.fetch = original }
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve))

test('5-1. 색인 요청이 동시에 와도 한 번만 받는다', async () => {
  const rows = syntheticRows(31, 50, 10)
  const { env } = publish(rows)
  const calls: string[] = []
  await withFetch(serverFetch(env, await loginCookie(), calls), async () => {
    setEffectiveAccess(remoteFile(SNAPSHOT_ID, rows.length))
    assert.equal(currentEaIndex(), null, '다 받기 전에는 null')
    const [a, b, c] = await Promise.all([loadEaIndex(), loadEaIndex(), loadEaRows([0, 1])])
    assert.strictEqual(a, b)
    assert.equal(c.length, 2)
    assert.equal(calls.filter(call => call.includes('view/ea-index')).length, 1)
    assert.deepEqual(a, buildEaIndex(rows))
    // 다 받은 뒤에는 서버를 다시 부르지 않는다
    await loadEaIndex()
    assert.equal(calls.filter(call => call.includes('view/ea-index')).length, 1)
  })
  setEffectiveAccess(undefined)
})

test('5-2. 색인 받기가 실패하면 다음 요청 때 다시 받는다', async () => {
  const rows = syntheticRows(32, 20, 8)
  const { env } = publish(rows)
  const real = serverFetch(env, await loginCookie())
  let attempts = 0
  const flaky: typeof fetch = async (input, init) => {
    attempts++
    if (attempts === 1) return new Response('{}', { status: 500 })
    return real(input, init)
  }
  await withFetch(flaky, async () => {
    setEffectiveAccess(remoteFile(SNAPSHOT_ID, rows.length))
    await assert.rejects(loadEaIndex())
    await tick()
    assert.equal(currentEaIndex(), null)
    const index = await loadEaIndex()
    assert.equal(index.count, rows.filter(row => row.level !== 'denied').length)
    assert.equal(attempts, 2)
  })
  setEffectiveAccess(undefined)
})

test('5-3. 받는 도중 데이터셋이 바뀌면 옛 응답을 버린다', async () => {
  const rows = syntheticRows(33, 20, 8)
  const { env } = publish(rows)
  const real = serverFetch(env, await loginCookie())
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const slow: typeof fetch = async (input, init) => { await gate; return real(input, init) }
  await withFetch(slow, async () => {
    setEffectiveAccess(remoteFile(SNAPSHOT_ID, rows.length))
    const pending = loadEaIndex()
    const settled = assert.rejects(pending, /snapshot_changed/)
    setEffectiveAccess(remoteFile('another-snapshot', 5)) // 받는 동안 데이터셋이 바뀜
    release()
    await settled
    await tick()
    assert.equal(currentEaIndex(), null, '옛 색인이 새 데이터셋에 남지 않는다')
    assert.equal(peekEaRows([0]), null)
  })
  setEffectiveAccess(undefined)
})

test('5-4. 캐시(2,000행)보다 많은 행을 달라고 해도 모두 돌려준다', async () => {
  const rows = syntheticRows(34, 4_000, 40)
  const { env } = publish(rows)
  const calls: string[] = []
  await withFetch(serverFetch(env, await loginCookie(), calls), async () => {
    setEffectiveAccess(remoteFile(SNAPSHOT_ID, rows.length))
    const index = await loadEaIndex()
    const shown = rows.filter(row => row.level !== 'denied')
    const positions = Array.from({ length: index.count }, (_, i) => i)
    const got = await loadEaRows(positions)
    assert.equal(got.length, shown.length)
    assert.deepEqual(got.map(row => row.id), shown.map(row => row.id))
    assert.equal(calls.filter(call => call.startsWith('POST')).length, Math.ceil(index.count / 500))
    // 캐시에는 가장 최근 2,000행만 남는다
    assert.equal(peekEaRows(positions), null)
    assert.ok(peekEaRows(positions.slice(-100)))
    assert.equal(peekEaRows(positions.slice(0, 100)), null)
  })
  setEffectiveAccess(undefined)
})

test('5-5. 행 전체가 있는 데이터는 서버를 부르지 않는다', async () => {
  const rows = syntheticRows(35, 30, 8, { from: 3, length: 4 })
  let calls = 0
  await withFetch((async () => { calls++; return new Response('{}', { status: 500 }) }) as typeof fetch, async () => {
    setEffectiveAccess({ version: 1, generated_at: '2026-12-06T00:00:00Z', rows } as unknown as EffectiveAccessFile)
    const index = currentEaIndex()!
    assert.deepEqual(index, buildEaIndex(rows))
    const got = await loadEaRows([0, 1, 2, index.count - 1])
    assert.deepEqual(got.map(row => row.id), [0, 1, 2, index.count - 1].map(p => rows[index.ord[p]].id))
    assert.equal(calls, 0)
  })
  setEffectiveAccess(undefined)
})

test('5-6. 나눠 받는 데이터에서 서버가 피해 범위를 답하지 못하면 일부 행으로 세지 않고 조회 실패로 알린다', async () => {
  setEffectiveAccess({ version: 1, generated_at: '2026-12-06T00:00:00Z', rows: [], remote: { snapshotId: 'snap-a', total: 10 } } as unknown as EffectiveAccessFile)
  const sent: Array<{ rounds?: Array<{ outputs: Array<{ summary: string; facts: unknown[] }> }> }> = []
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('/graph/tools')) return new Response('{}', { status: 503 })
    sent.push(JSON.parse(String(init?.body)))
    return Response.json(sent.length === 1
      ? { calls: [{ id: 'call-1', type: 'function', function: { name: 'credential_blast', arguments: '{}' } }] }
      : { answer: '확인하지 못했습니다' })
  }) as typeof fetch
  try {
    await runKgConversation('위험한 토큰은?', [], { graph: buildGraphStoreV2([], [], []), evidence: buildEvidenceStore([], []), findings: [] },
      new AbortController().signal, { fetch: request, remote: { snapshotId: 'snap-a', visibleFindings: 0, hideDefaults: true } })
    const output = sent[1].rounds![0].outputs[0]
    assert.match(output.summary, /조회하지 못했습니다/)
    assert.deepEqual(output.facts, [])
  } finally {
    setEffectiveAccess(undefined)
  }
})

// ---------------------------------------------------------------------------
// 6. 100만 행에서 걸리는 시간
// ---------------------------------------------------------------------------

test('6. 100만 행 색인에서 선 묶기와 닿는 행 찾기가 각각 1초 안에 끝난다', () => {
  const rand = random(7)
  const builder = createEaIndexBuilder()
  const keyCount = 5_000
  const key = () => `im:example:Object:k${Math.floor(rand() * keyCount)}`
  for (let i = 0; i < 1_000_000; i++) {
    builder.addRow(i, key(), key(), LEVELS[Math.floor(rand() * 3)], RULES[Math.floor(rand() * RULES.length)], i % 5 === 0 ? [key()] : [])
  }
  const index = builder.finish()
  assert.equal(index.count, 1_000_000)

  // 칸 500 개에 객체 키 5,000 개를 나눠 담는다(일부 키는 화면에 없다)
  const nodes = Array.from({ length: 500 }, (_, n) => ({
    id: `node-${n}`,
    memberObjectKeys: Array.from({ length: 9 }, (_, m) => `im:example:Object:k${n * 10 + m}`),
  }))
  let start = performance.now()
  const overlay = eaOverlayPairs(index, nodes)
  const overlayMs = performance.now() - start
  assert.equal(overlay.drawn + overlay.hidden, index.count)
  assert.ok(overlay.pairs.length > 0)
  assert.ok(overlayMs < 1000, `선 묶기 ${Math.round(overlayMs)}ms`)

  const keys = Array.from({ length: 300 }, (_, i) => `im:example:Object:k${i * 7}`)
  start = performance.now()
  const touch = eaTouching(index, keys, { via: true })
  const touchMs = performance.now() - start
  assert.ok(touch.positions.length > 0)
  assert.ok(touchMs < 1000, `닿는 행 찾기 ${Math.round(touchMs)}ms`)
})
