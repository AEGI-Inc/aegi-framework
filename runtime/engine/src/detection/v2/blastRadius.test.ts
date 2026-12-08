import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { buildGraphStoreV2 } from '../../data/datasetStore.ts'
import { computeBlastRadius, listCredentials, type BlastMode } from './blastRadius.ts'

/**
 * 합성 Okta 조직: 사람 계정 70, 그중 조직 관리 역할(USER_ADMIN)을 직접 받은 계정 3, 관리 역할 그룹 2, 앱 4, 자격증명 18.
 * 수집 원본을 정규화한 결과에서 피해 범위가 읽는 것(객체, 관계)만 남겼다. 값은 모두 합성이다.
 */
const FIXTURE = new URL('./__fixtures__/blast-okta-admins.json', import.meta.url)
/**
 * 경우마다 피해 범위 결과(JSON)의 sha256 앞 16자. 계산을 빠르게 고치기 전 코드로 만들었다.
 * 피해 범위 결과를 일부러 바꿨다면 `UPDATE_BLAST_EXPECTED=1` 로 이 시험을 한 번 돌려 다시 만든다.
 */
const EXPECTED = new URL('./__fixtures__/blast-okta-admins.expected.json', import.meta.url)

const load = () => {
  const { objects, relations } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  return buildGraphStoreV2(objects, relations, [])
}
const MODES: BlastMode[] = ['token', 'account']
/** 12 는 노드 상한에 걸리는 경우(관리자가 차지할 계정이 상한보다 많다) */
const MAX_NODES = [undefined, 12]

test('피해 범위 결과가 기대값과 같다 (관리자의 계정 차지, 노드 상한 포함)', () => {
  const graph = load()
  const got: Record<string, string> = {}
  let truncated = 0, takeover = 0
  for (const cred of listCredentials(graph)) for (const mode of MODES) for (const maxNodes of MAX_NODES) {
    const r = computeBlastRadius(cred.fixture_key, mode, { graph, maxNodes })
    if (r.notes.some(n => n.code === 'truncated')) truncated++
    if (r.hops.some(h => h.kind === 'takeover')) takeover++
    got[`${cred.fixture_key}|${mode}|${maxNodes ?? 'default'}`] = crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex').slice(0, 16)
  }
  // 이 데이터가 두 경로를 실제로 타는지 먼저 본다
  assert.ok(takeover > 0, '계정 차지 경로가 없다')
  assert.ok(truncated > 0, '노드 상한에 걸린 경우가 없다')
  if (process.env.UPDATE_BLAST_EXPECTED === '1') fs.writeFileSync(EXPECTED, JSON.stringify(got, null, 1) + '\n')
  assert.deepEqual(got, JSON.parse(fs.readFileSync(EXPECTED, 'utf8')))
})

test('계정 차지는 SaaS 의 객체 전체를 그래프마다 한 번만 훑는다', () => {
  const graph = load()
  let scans = 0
  const byProvider = new Map(graph.objectsByProvider)
  const get = byProvider.get.bind(byProvider)
  byProvider.get = key => { scans++; return get(key) }
  ;(graph as { objectsByProvider: typeof byProvider }).objectsByProvider = byProvider
  for (const cred of listCredentials(graph)) for (const mode of MODES) computeBlastRadius(cred.fixture_key, mode, { graph })
  // 관리자 자격증명·역할·차지한 계정마다 다시 훑으면 큰 테넌트에서 자격증명 하나에 수십 초가 걸린다
  assert.equal(scans, 1)
})
