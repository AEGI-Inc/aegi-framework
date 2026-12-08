import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SqlExecutor } from '../loader/sql.ts'
import { processOne, runPythonCheck, snapshotObjectLines } from './worker.ts'

const CHECKS_PY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'checks.py')
const python = ['python', 'python3'].find(p => spawnSync(p, ['-c', 'import sys; assert sys.version_info >= (3, 9)'], { windowsHide: true }).status === 0)

const gwsAdmin = (i: number, enforced: boolean) => ({ fixture_key: `gws-user-${i}`, canonical: { provider: 'gws', object_type: 'User', properties: { isAdmin: true, suspended: false, isEnforcedIn2Sv: enforced }, source: { observations: [{ collected_at: '2026-12-01T00:00:00Z' }] } } })
const oktaUser = (i: number) => ({ fixture_key: `okta-user-${i}`, canonical: { provider: 'okta', object_type: 'User', properties: { login: `u${i}@x.test`, padding: 'x'.repeat(200) } } })

/** snap_objects 만 흉내 내는 DB. 읽기는 ord 커서로만 받는다 */
function fakeDb(objects: unknown[]) {
  const rows = objects.map((o, ord) => ({ ord, detail: JSON.stringify(o) }))
  const run = { id: 'run-1', workspace: 'local', check_id: 'admin_auth', snapshot_id: 'snap-1', policy: '{}' }
  const updates: Array<{ sql: string; params: unknown[] }> = []
  const queries: string[] = []
  let taken = false
  const db: SqlExecutor = {
    async query(sql: string, params: unknown[] = []) {
      queries.push(sql)
      if (sql.startsWith("UPDATE compliance_runs SET status='running'")) { if (taken) return [] as any; taken = true; return [run] as any }
      if (sql.startsWith('SELECT id FROM graph_snapshots')) return [{ id: 'snap-1' }] as any
      if (sql.includes('FROM snap_objects')) {
        assert.ok(!/OFFSET/i.test(sql), '쪽 읽기는 OFFSET 을 쓰지 않는다')
        const [, after, limit] = params as [string, number, number]
        return rows.filter(r => r.ord > after).slice(0, limit) as any
      }
      updates.push({ sql, params })
      return [{ id: run.id }] as any
    },
  } as SqlExecutor
  return { db, updates, queries }
}

test('snapshotObjectLines: 객체를 ord 커서로 쪽마다 읽어 detail 문자열을 순서대로 모두 내보낸다', async () => {
  const objects = Array.from({ length: 2500 }, (_, i) => oktaUser(i))
  const { db, queries } = fakeDb(objects)
  const lines: string[] = []
  for await (const line of snapshotObjectLines(db, 'snap-1')) lines.push(line)
  assert.equal(lines.length, 2500)
  assert.equal(JSON.parse(lines[2499]).fixture_key, 'okta-user-2499')
  assert.equal(queries.length, 3)
})

test('processOne: 검사 함수는 객체 배열이 아니라 객체 JSON 줄을 받고, 결과를 completed 로 저장한다', async () => {
  const { db, updates } = fakeDb([gwsAdmin(1, true), oktaUser(1)])
  let received = 0
  const done = await processOne(db, 'local', async (_check, objects) => {
    assert.ok(!Array.isArray(objects))
    for await (const line of objects.jsonLines) { JSON.parse(line); received++ }
    return { ok: true }
  })
  assert.equal(done, true)
  assert.equal(received, 2)
  const completed = updates.find(u => u.sql.includes("status='completed'"))
  assert.ok(completed)
  assert.deepEqual(JSON.parse(String(completed.params[0])), { ok: true })
})

test('runPythonCheck + checks.py: 객체 JSON 줄로 보낸 결과가 배열로 보낸 결과, 예전 한 줄 입력의 결과와 같다', { skip: !python && 'Python 3 없음' }, async () => {
  const objects = [gwsAdmin(1, true), gwsAdmin(2, false), ...Array.from({ length: 3000 }, (_, i) => oktaUser(i))]
  async function* lines() { for (const o of objects) yield JSON.stringify(o) }
  const streamed = await runPythonCheck(python!, CHECKS_PY, 'admin_auth', { jsonLines: lines() }, { require_mfa: true }) as any
  const fromArray = await runPythonCheck(python!, CHECKS_PY, 'admin_auth', objects, { require_mfa: true }) as any
  assert.deepEqual(fromArray, streamed)
  const legacy = spawnSync(python!, [CHECKS_PY], { input: JSON.stringify({ check: 'admin_auth', objects, policy: { require_mfa: true } }), encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' }, windowsHide: true })
  assert.equal(legacy.status, 0, legacy.stderr)
  const parsed = JSON.parse(legacy.stdout)
  assert.deepEqual(streamed, { ...parsed.result, check_version: parsed.check_version })
  assert.deepEqual(streamed.gws.map((r: any) => r.status), ['compliant', 'noncompliant'])
})

test('checks.py: 없는 검사 이름이면 evaluation_failed, 객체가 없어도 결과를 낸다', { skip: !python && 'Python 3 없음' }, async () => {
  await assert.rejects(runPythonCheck(python!, CHECKS_PY, 'no_such_check', { jsonLines: [JSON.stringify(oktaUser(1))] }, {}), /evaluation_failed/)
  const empty = await runPythonCheck(python!, CHECKS_PY, 'admin_privilege_alert', { jsonLines: [] }, {}) as any
  assert.equal(empty.gws[0].status, 'not_collected')
})
