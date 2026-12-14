/**
 * 수집기 호출 차례 (고객 PoC 12-09 3.4).
 * 오래 걸리는 호출(yieldable)이 한 몫을 쓰면 쉬고, 시작하지 않은 호출을 먼저 돌린다. 앞 호출을 읽는 호출(after)은 기다린다.
 * 그래서 2시간 상한 안에서 독립 호출은 모두 시작하고, 무거운 호출만 partial(time_limit) 로 남아 다음 실행이 이어 받는다
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { HttpLayer, type HttpRequest, type HttpResponse } from '../engine/scripts/collect/lib/http.ts'
import { Runner, type CallDef } from '../engine/scripts/collect/lib/runner.ts'
import { CollectStore } from '../engine/scripts/collect/lib/store.ts'
import { GWS_TURNS } from '../engine/scripts/collect/providers/gws.ts'

const json = (status: number, body: unknown): HttpResponse => ({ status, headers: {}, body })
const PERIOD = { since: '2026-09-17T00:00:00Z', until: '2026-09-27T00:00:00.000Z' }

// ---- 3.4 ----

/** 요청마다 시계를 minutesPerPage 분 앞당기는 가짜 SaaS. 경로 /<call>/<page> 는 쪽 하나에 항목 하나 */
function clockedSaaS(minutesPerPage: number) {
  let nowMs = Date.UTC(2026, 8, 27, 0, 0, 0)
  const order: string[] = []
  const transport = async (req: HttpRequest): Promise<HttpResponse> => {
    nowMs += minutesPerPage * 60_000
    const u = new URL(req.url)
    order.push(u.pathname.split('/')[1])
    return json(200, { item: { id: u.pathname } })
  }
  return { transport, order, now: () => new Date(nowMs), at: () => nowMs }
}

const pagesCall = (id: string, pages: number, extra: Partial<CallDef> = {}, onDone?: () => void): CallDef => ({
  id, provider: 'gws', title: id, credential: 'CRED-GW-01', ...extra,
  run: async api => {
    for (let i = 0; i < pages; i++) await api.get({ url: `https://h.test/${id}/${i}`, auth: null })
    onDone?.()
  },
})

test('3.4-1 무거운 호출이 한 몫(15분)을 쓰면 쉬고, 뒤의 독립 호출이 먼저 끝난 뒤 이어 받는다. 그 상태를 읽는 호출(after)은 기다린다', async () => {
  const s = clockedSaaS(5)
  let heavyDone = false
  let dependentSaw: boolean | null = null
  const calls: CallDef[] = [
    pagesCall('A', 1),
    pagesCall('HEAVY', 12, { yieldable: true }, () => { heavyDone = true }),
    { ...pagesCall('DEP', 1, { after: ['HEAVY'] }), run: async api => { dependentSaw = heavyDone; await api.get({ url: 'https://h.test/DEP/0', auth: null }) } },
    pagesCall('B', 2),
    pagesCall('C', 1),
  ]
  const run = await new Runner({ store: new CollectStore(null, 'run-yield'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now }).runAll(calls, {})
  assert.equal(run.ended, 'complete')
  for (const r of run.calls) assert.equal(r.completeness, 'full', `${r.call_id}: ${r.reasons}`)
  assert.equal(dependentSaw, true)
  // B, C 는 HEAVY 가 끝나기 전에 받는다. DEP 는 HEAVY 뒤
  const firstB = s.order.indexOf('B'), lastHeavy = s.order.lastIndexOf('HEAVY'), dep = s.order.indexOf('DEP')
  assert.ok(firstB < lastHeavy, s.order.join(','))
  assert.ok(s.order.indexOf('C') < lastHeavy, s.order.join(','))
  assert.ok(dep > lastHeavy, s.order.join(','))
  assert.deepEqual(run.calls.map(c => c.call_id), ['A', 'B', 'C', 'HEAVY', 'DEP'])
  assert.ok(run.calls.find(c => c.call_id === 'HEAVY')!.notes.includes('call_slice_yielded:1'))
})

test('3.4-2 시간 상한: 무거운 호출 때문에 뒤 호출이 시작도 못 하던 것이, 이제는 독립 호출이 다 끝나고 무거운 호출만 partial(time_limit) 이다', async () => {
  const build = () => [
    pagesCall('A', 1),
    pagesCall('HEAVY', 100, { yieldable: true }),
    pagesCall('DEP', 1, { after: ['HEAVY'] }),
    pagesCall('B', 3),
    pagesCall('C', 3),
  ]
  const go = async (callSliceMinutes?: number) => {
    const s = clockedSaaS(5)
    const deadline = s.at() + 120 * 60_000
    return new Runner({ store: new CollectStore(null, 'run-cap'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now, deadline, timeLimitMinutes: 120, callSliceMinutes }).runAll(build(), {})
  }
  const before = await go(0)
  const byIdBefore = new Map(before.calls.map(c => [c.call_id, c]))
  assert.equal(byIdBefore.get('B')!.completeness, 'skipped')
  assert.equal(byIdBefore.get('C')!.completeness, 'skipped')

  const after = await go()
  assert.equal(after.ended, 'time_limit')
  const byId = new Map(after.calls.map(c => [c.call_id, c]))
  assert.equal(byId.get('A')!.completeness, 'full')
  assert.equal(byId.get('B')!.completeness, 'full')
  assert.equal(byId.get('C')!.completeness, 'full')
  assert.equal(byId.get('HEAVY')!.completeness, 'partial')
  assert.ok(byId.get('HEAVY')!.reasons.includes('time_limit:120'))
  assert.equal(byId.get('DEP')!.completeness, 'skipped')
  assert.deepEqual(byId.get('DEP')!.reasons, ['time_limit:120'])
})

test('3.4-3 쉬는 호출이 채울 상태를 unavailable 로 기다리는 호출(GCP 의 dependency:GCP-01)은 건너뛰지 않고 쉬는 호출 뒤에 돈다', async () => {
  const s = clockedSaaS(5)
  let projectsDone = false
  const calls: CallDef[] = [
    pagesCall('GCP-01', 8, { yieldable: true }, () => { projectsDone = true }),
    pagesCall('GCP-02', 1, { unavailable: () => (projectsDone ? null : 'dependency:GCP-01') }),
    pagesCall('GCP-07', 1),
  ]
  const run = await new Runner({ store: new CollectStore(null, 'run-held'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now }).runAll(calls, {})
  for (const r of run.calls) assert.equal(r.completeness, 'full', `${r.call_id}: ${r.reasons}`)
  assert.deepEqual(run.calls.map(c => c.call_id), ['GCP-07', 'GCP-01', 'GCP-02'])
})

test('3.4-8 여러 번 쉬고 이어 받은 호출도 기록 메모(call_slice_yielded)는 하나다 (#193 리뷰)', async () => {
  const s = clockedSaaS(5)
  const calls: CallDef[] = [pagesCall('H1', 12, { yieldable: true }), pagesCall('H2', 12, { yieldable: true }), pagesCall('FREE', 1)]
  const run = await new Runner({ store: new CollectStore(null, 'run-notes'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now }).runAll(calls, {})
  assert.equal(run.ended, 'complete')
  for (const id of ['H1', 'H2']) {
    const rec = run.calls.find(c => c.call_id === id)!
    const yielded = rec.notes.filter(n => n.startsWith('call_slice_yielded:'))
    assert.equal(yielded.length, 1, `${id}: ${rec.notes.join('; ')}`)
    assert.ok(Number(yielded[0]!.split(':')[1]) >= 2, `${id}: ${yielded[0]}`)
  }
})

test('3.4-4 무거운 호출 둘은 한 몫씩 번갈아 받는다 (먼저 시작한 쪽이 상한까지 다 쓰지 않는다)', async () => {
  const s = clockedSaaS(5)
  const calls: CallDef[] = [pagesCall('H1', 30, { yieldable: true }), pagesCall('H2', 30, { yieldable: true })]
  const deadline = s.at() + 120 * 60_000
  const run = await new Runner({ store: new CollectStore(null, 'run-rr'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now, deadline, timeLimitMinutes: 120 }).runAll(calls, {})
  const pages = Object.fromEntries(run.calls.map(c => [c.call_id, c.pages]))
  assert.ok(pages.H1 >= 10 && pages.H2 >= 10, JSON.stringify(pages))
  for (const r of run.calls) assert.equal(r.completeness, 'partial')
})

test('3.4-5 끊긴 무거운 호출은 다음 실행이 받은 쪽을 재생하고 이어 받는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-sched-resume-'))
  try {
    const build = () => [pagesCall('HEAVY', 40, { yieldable: true }), pagesCall('B', 2)]
    const s1 = clockedSaaS(5)
    const r1 = await new Runner({ store: new CollectStore(dir, 'run-1'), http: new HttpLayer({ transport: s1.transport, retryDelayMs: 0 }), period: PERIOD, now: s1.now, deadline: s1.at() + 60 * 60_000, timeLimitMinutes: 60 }).runAll(build(), {})
    assert.equal(r1.ended, 'time_limit')
    const heavy1 = r1.calls.find(c => c.call_id === 'HEAVY')!
    assert.equal(r1.calls.find(c => c.call_id === 'B')!.completeness, 'full')
    assert.equal(heavy1.completeness, 'partial')

    const s2 = clockedSaaS(5)
    const r2 = await new Runner({ store: new CollectStore(dir, 'run-2'), http: new HttpLayer({ transport: s2.transport, retryDelayMs: 0 }), period: PERIOD, now: s2.now }).runAll(build(), {})
    const heavy2 = r2.calls.find(c => c.call_id === 'HEAVY')!
    assert.equal(heavy2.completeness, 'full', heavy2.reasons.join('; '))
    assert.equal(heavy2.pages, 40)
    assert.ok(heavy2.notes.some(n => n === `replayed:${heavy1.pages}`), heavy2.notes.join('; '))
    // 재생한 쪽은 다시 요청하지 않는다
    assert.equal(s2.order.filter(c => c === 'HEAVY').length, 40 - heavy1.pages)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('3.4-6 GWS: GW-07 은 쉴 수 있고, GW-07 의 Form·Apps Script 목록을 읽는 호출은 GW-07 뒤에 돈다', () => {
  assert.equal(GWS_TURNS['GW-07']?.yieldable, true)
  for (const id of ['GW-08', 'GW-09', 'GW-11', 'GW-12', 'GW-13']) assert.deepEqual(GWS_TURNS[id]?.after, ['GW-07'], id)
})

test('3.4-7 사용자 중지: 쉬던 호출은 깨워서 partial(stopped), 시작하지 않은 호출은 skipped(stopped) 로 끝난다', async () => {
  const s = clockedSaaS(5)
  let stop = false
  const calls: CallDef[] = [
    pagesCall('HEAVY', 20, { yieldable: true }),
    { ...pagesCall('B', 3), run: async api => { for (let i = 0; i < 3; i++) { if (i === 1) stop = true; await api.get({ url: `https://h.test/B/${i}`, auth: null }) } } },
    pagesCall('C', 1),
  ]
  const run = await new Runner({ store: new CollectStore(null, 'run-stop'), http: new HttpLayer({ transport: s.transport, retryDelayMs: 0 }), period: PERIOD, now: s.now, shouldStop: () => stop }).runAll(calls, {})
  assert.equal(run.ended, 'stopped')
  const byId = new Map(run.calls.map(c => [c.call_id, c]))
  assert.equal(byId.get('B')!.completeness, 'partial')
  assert.equal(byId.get('HEAVY')!.completeness, 'partial')
  assert.deepEqual(byId.get('HEAVY')!.reasons, ['stopped'])
  assert.equal(byId.get('C')!.completeness, 'skipped')
  assert.equal(run.calls.length, 3)
})
