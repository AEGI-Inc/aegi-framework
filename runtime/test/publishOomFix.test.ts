import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import v8 from 'node:v8'
import vm from 'node:vm'
import { migrate, openDb } from '../src/db.ts'
import { HOME, SAMPLE_DIR } from '../src/paths.ts'
import { publishDataset } from '../src/publish.ts'
import {
  AUTO_SKIP_VERIFY_CUTS_OBJECTS,
  AUTO_SKIP_VERIFY_CUTS_RELATIONS,
  computeSnapshot,
  readDatasetFiles,
  resolveVerifyCuts,
} from '../engine/scripts/loader/engine.ts'
import { ACCESS_V2_TABLES, loadSnapshot, SNAPSHOT_TABLES } from '../engine/scripts/loader/snapshot.ts'
import { snapshotDiffersFromFiles } from '../engine/scripts/loader/snapshotCompare.ts'
import { buildEvidenceStore, buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { runAccessEngine } from '../engine/src/detection/v2/engine/index.ts'
import { addRuleScopes, judgeGraphFromIndex } from '../engine/src/detection/threat/fromIndex.ts'
import type { JudgeGraph } from '../engine/src/detection/threat/judge.ts'

v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc') as () => void

const SAMPLE_DATASET = path.join(SAMPLE_DIR, 'dataset')

test('resolveVerifyCuts: 환경변수 우선, 미설정 시 대규모 데이터셋에서만 자동 비활성화한다', () => {
  assert.deepEqual(resolveVerifyCuts(undefined, { objects: 100, relations: 200 }), { enabled: true })
  const bigObj = resolveVerifyCuts(undefined, { objects: AUTO_SKIP_VERIFY_CUTS_OBJECTS, relations: 10 })
  assert.equal(bigObj.enabled, false)
  assert.equal(bigObj.skipped, 'scale')
  assert.equal(resolveVerifyCuts(undefined, { objects: 346_017, relations: 1_324_153 }).enabled, true, '끝까지 게시해 본 1배 규모는 계산한다')
  assert.match(bigObj.reason ?? '', /AEGI_VERIFY_CUTS=1/)
  const bigRel = resolveVerifyCuts(undefined, { objects: 10, relations: AUTO_SKIP_VERIFY_CUTS_RELATIONS })
  assert.equal(bigRel.enabled, false)
  assert.match(bigRel.reason ?? '', /AEGI_VERIFY_CUTS=1/)

  assert.equal(resolveVerifyCuts('0', { objects: 10, relations: 10 }).enabled, false)
  assert.equal(resolveVerifyCuts('false', { objects: 10, relations: 10 }).enabled, false)
  assert.equal(resolveVerifyCuts('off', { objects: 10, relations: 10 }).enabled, false)
  assert.equal(resolveVerifyCuts('1', { objects: 3_000_000, relations: 5_000_000 }).enabled, true)
  assert.equal(resolveVerifyCuts('true', { objects: 3_000_000, relations: 5_000_000 }).enabled, true)
})

test('computeSnapshot: 단계별 경과 시간과 heap/rss 메모리 로그를 남긴다', () => {
  const lines: string[] = []
  computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration', verifyCuts: 'auto', log: line => lines.push(line) })
  const joined = lines.join('\n')
  for (const stage of ['readDatasetFiles', 'buildGraphStoreV2', 'runAccessEngine', 'judgeGraphFromIndex', 'judge', 'addCuts']) {
    assert.match(joined, new RegExp(stage), `단계 로그 누락: ${stage}`)
  }
  assert.match(joined, /heap \d+(?:\.\d+)?\/\d+(?:\.\d+)?MB, rss \d+(?:\.\d+)?MB/)
})

test('computeSnapshot + publishDataset: AEGI_VERIFY_CUTS=0 이면 verifyCuts 를 건너뛰고 로그에 사유를 남긴다', async () => {
  const prev = process.env.AEGI_VERIFY_CUTS
  process.env.AEGI_VERIFY_CUTS = '0'
  const local = openDb(':memory:')
  const lines: string[] = []
  try {
    await migrate(local)
    const snap = computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration', verifyCuts: 'auto', log: line => lines.push(line) })
    for (const t of snap.threatsV2) {
      assert.deepEqual(t.cuts, [])
      assert.equal(t.cutsSkipped, t.primaryType === '추적성 상실' ? undefined : 'off', '조치 지점이 없는 것과 계산하지 않은 것을 가린다')
    }
    assert.ok(snap.threatsV2.some(t => t.cutsSkipped === 'off'))
    assert.match(lines.join('\n'), /addCuts 건너뜀/)
    const pubLogs: string[] = []
    await publishDataset(local.exec, SAMPLE_DATASET, { log: line => pubLogs.push(line) })
    assert.match(pubLogs.join('\n'), /addCuts 건너뜀/)
  } finally {
    local.close()
    if (prev === undefined) delete process.env.AEGI_VERIFY_CUTS
    else process.env.AEGI_VERIFY_CUTS = prev
  }
})

test('computeSnapshot(releaseFiles: true) + loadSnapshot: 원본 배열을 비우고 디스크에서 흘려 적재해도 DB 내용이 100% 같다', async () => {
  const memDb = openDb(':memory:')
  const diskDb = openDb(':memory:')
  try {
    await migrate(memDb)
    await migrate(diskDb)
    const full = computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration', verifyCuts: true })
    const lean = computeSnapshot(SAMPLE_DATASET, { verdicts: 'integration', verifyCuts: true, releaseFiles: true })

    assert.equal(lean.filesStreamedFromDisk, true)
    assert.equal(lean.files.objects.length, 0)
    assert.equal(lean.files.relations.length, 0)
    assert.equal(lean.files.links.length, 0)
    assert.equal(lean.files.observations.length, 0)
    assert.equal(lean.files.evidence_links.length, 0)
    assert.deepEqual(lean.aggregates, full.aggregates)
    assert.deepEqual(lean.threatsV2, full.threatsV2)

    const a = await loadSnapshot(memDb.exec, full)
    const b = await loadSnapshot(diskDb.exec, lean)
    assert.equal(b.id, a.id)

    for (const table of [...SNAPSHOT_TABLES, ...ACCESS_V2_TABLES]) {
      const order = table === 'snap_object_sources' ? 'object_key, ord'
        : table === 'snap_access_exceptions' ? 'person, target'
          : table === 'snap_access_members' ? 'person, ord'
            : table === 'snap_access_holders' ? 'holder, target'
              : 'ord'
      const rowsA = await memDb.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${order}`, [a.id])
      const rowsB = await diskDb.exec.query(`SELECT * FROM ${table} WHERE snapshot_id = ? ORDER BY ${order}`, [b.id])
      assert.deepEqual(rowsB, rowsA, `표 ${table} 내용이 같다`)
    }
    const differs = await snapshotDiffersFromFiles(diskDb.exec, b.id, SAMPLE_DATASET)
    assert.equal(differs, null)
  } finally {
    memDb.close()
    diskDb.close()
  }
})

test('addRuleScopes: editScope/callerScope 클로저가 EdgeIndex(ix) 전체를 붙잡지 않는다', async () => {
  const ruleObj = {
    fixture_key: 'rule',
    canonical: {
      provider: 'atlassian',
      object_type: 'AutomationRule',
      interfaces: ['Automation'],
      properties: { scope_project_ids: ['10006'], components: [{ type: 'jira.issue.outgoing.webhook' }] },
    },
  }
  const graph = {
    objectsByKey: new Map([['rule', ruleObj]]),
    outgoingRelationsByObject: new Map(),
  }
  const g: JudgeGraph = {
    nodes: { rule: { kind: 'auto' }, id1: { kind: 'identity' } },
    edges: [{ kind: '실행 신원', from: 'rule', to: 'id1' }],
  }
  let ixRef: WeakRef<object> | undefined
  ;(() => {
    const fakeEdgeIndex = {
      bigPayload: Array.from({ length: 50_000 }, (_, i) => `edge-${i}`),
      graph,
      obj: (k: string) => graph.objectsByKey.get(k),
    }
    ixRef = new WeakRef(fakeEdgeIndex)
    addRuleScopes(fakeEdgeIndex as never, g)
  })()
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))
  gc()
  assert.equal(typeof g.edges[0].editScope, 'function')
  assert.equal(typeof g.edges[0].callerScope, 'function')
  assert.equal(Boolean(ixRef!.deref()), false, 'EdgeIndex 가 클로저에 잡혀 수거되지 않음')
})

test('judgeGraphFromIndex: 판정 그래프가 간선 색인, 그래프, 원본 관계를 붙잡지 않는다', async () => {
  const refs: Record<string, WeakRef<object>> = {}
  const g = (() => {
    const files = readDatasetFiles(SAMPLE_DATASET)
    // 범위가 수집된 Jira 자동화 규칙을 하나 넣어 범위 함수(editScope, callerScope)도 달리게 한다
    const rule = { fixture_key: 'syn:rule', canonical: { provider: 'atlassian', object_type: 'AutomationRule', interfaces: ['Automation', 'Principal'], identifiers: {}, references: {}, properties: { scope_project_ids: ['10006'], components: [{ type: 'jira.issue.outgoing.webhook' }] } } }
    const graph = buildGraphStoreV2([...files.objects, rule as never], files.relations, files.links)
    const access = runAccessEngine({ graph, evidence: buildEvidenceStore(files.observations, files.evidence_links), coverage: files.coverage })
    refs.ix = new WeakRef(access.engine.ix)
    refs.graph = new WeakRef(graph)
    refs.relation = new WeakRef(files.relations[0])
    const out = judgeGraphFromIndex(access.engine.ix)
    out.edges.push({ kind: '실행 신원', from: 'syn:rule', to: Object.keys(out.nodes)[0] })
    addRuleScopes(access.engine.ix, out)
    return out
  })()
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))
  gc()
  assert.ok(g.direct)
  assert.ok(g.edges.some(e => typeof e.editScope === 'function'))
  assert.deepEqual(Object.entries(refs).filter(([, r]) => r.deref()).map(([k]) => k), [], '회수되지 않은 것')
})

test('import --raw: 정규화와 판정·게시를 서로 다른 자식 프로세스로 실행하고 단계별 메모리 로그를 남긴다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegi-split-proc-'))
  const runId = '20261216T000000Z-split'
  const rawDir = path.join(tmp, 'collected')
  const dataDir = path.join(tmp, 'data')
  fs.mkdirSync(path.join(rawDir, 'runs'), { recursive: true })
  fs.mkdirSync(path.join(rawDir, 'raw', runId, 'atlassian'), { recursive: true })
  fs.writeFileSync(path.join(rawDir, 'runs', `${runId}.json`), JSON.stringify({
    run_id: runId,
    started_at: '2026-12-16T00:00:00Z',
    finished_at: '2026-12-16T00:01:00Z',
    calls: [{ provider: 'atlassian', call_id: 'RG-AT-getOrgs', completeness: 'full', page_count: 1 }],
  }))
  fs.writeFileSync(path.join(rawDir, 'raw', runId, 'atlassian', 'RG-AT-getOrgs-0001.json'), JSON.stringify({
    provider: 'atlassian',
    call_id: 'RG-AT-getOrgs',
    page: 1,
    method: 'GET',
    endpoint: 'https://api.atlassian.com/admin/v1/orgs',
    request_params: {},
    collected_at: '2026-12-16T00:00:05Z',
    http_status: 200,
    response_sha256: 'x',
    payload_sha256: 'x',
    collector_version: 'test',
    credential_ref: 'CRED-AT-ORG-01',
    sanitization: {},
    operation: { id: 'op:atlassian_admin_organization:getOrgs', path_template: '/v1/orgs', registry_id: 'RG-AT-getOrgs' },
    payload: { data: [{ id: 'org-1', type: 'orgs', attributes: { name: 'Example Org' } }] },
  }))
  try {
    const res = spawnSync(
      process.execPath,
      ['--import', 'tsx', path.join(HOME, 'bin', 'aegi.ts'), 'import', '--raw', rawDir, '--run', runId],
      {
        cwd: HOME,
        encoding: 'utf8',
        env: { ...process.env, AEGI_HOME: HOME, AEGI_DATA_DIR: dataDir, AEGI_SKIP_PYTHON_STANDARDS: '1' },
      },
    )
    const output = `${res.stdout}\n${res.stderr}`
    assert.equal(res.status, 0, `import 실패 (status=${res.status}):\n${output}`)
    const pidMatches = [...output.matchAll(/\[pid (\d+)\]/g)].map(m => m[1])
    assert.ok(pidMatches.length >= 2, `단계별 자식 PID 로그가 2개 이상이어야 한다:\n${output}`)
    assert.notEqual(pidMatches[0], pidMatches[1], `정규화와 판정·게시는 다른 자식 프로세스(PID)여야 한다:\n${output}`)
    assert.match(output, /\[판정\] readDatasetFiles/, `판정 단계 메모리 로그가 없다:\n${output}`)
    assert.match(output, /\[판정\] done/, `판정 완료 메모리 로그가 없다:\n${output}`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
