/**
 * 데이터셋 폴더를 로컬 SQLite 에 게시한다. 운영 게시(engine scripts/loader/publish.ts)와 같은 함수를 같은 순서로 부른다:
 * 판정 계산 → 스냅샷 적재·검증 → 번들 대조 → current 포인터 변경 → 옛 스냅샷 정리.
 * 다른 점: 대상이 D1 이 아니라 로컬 파일이고, 게시 전 EA 견주기(fromCurrent.ts effectiveAccessDrift)를 하지 않는다. 여기서 게시하는 데이터셋은
 * 방금 같은 코드로 정규화한 것(EA 도 정규화가 쓴다)과 표본, 빈 데이터셋뿐이다. 견주기는 데이터셋 전체를 다시 읽고 EA 를 처음부터 계산해 1배에서 힙이 바닥난다
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { aggregatesOf, computeSnapshot, engineSha256, type ComputedSnapshot, type DatasetFiles } from '../engine/scripts/loader/engine.ts'
import { composeDisplayText } from '../engine/scripts/displayText/compose.ts'
import { loadCanonical, readCache } from '../engine/scripts/displayText/files.ts'
import { sameBundle } from '../engine/scripts/loader/kv.ts'
import { snapshotDiffersFromFiles } from '../engine/scripts/loader/snapshotCompare.ts'
import { bundleFromSnapshot, getHead, graphHeadUpdate, loadSnapshot, pruneSnapshots, setHead } from '../engine/scripts/loader/snapshot.ts'
import type { SqlExecutor } from '../engine/scripts/loader/sql.ts'
import { readApprovals } from '../engine/scripts/loader/approvalRows.ts'
import { gapSummary } from '../engine/src/detection/threat/threatGap.ts'
import { ONTOLOGY_SOURCE } from '../engine/src/ontology/generated.ts'
import { HOME } from './paths.ts'
import type { LocalDb } from './db.ts'
import { describeFailedDetectors, type PreparedStandards } from './standards.ts'
import { assessmentHeadUpdate, stageSnapshotAssessment } from '../engine/scripts/standards/history.ts'

function runtimeVersion(): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(HOME, 'package.json'), 'utf8')) as { version?: string }
    return pkg.version ?? null
  } catch {
    return null
  }
}

export interface PublishResult { snapshotId: string; reused: boolean; findings: number; accessGaps: number }

/**
 * 판정을 계산해 스냅샷으로 적재한다. 판정 결과(ComputedSnapshot)는 이 함수 안에서만 산다.
 * 호출한 쪽은 반환의 건수만 받으므로 뒤의 파일 비교 단계가 판정 결과와 함께 메모리에 남지 않는다
 */
async function computeAndLoad(exec: SqlExecutor, datasetDir: string, isEmpty: boolean, opts: { name?: string; log: (line: string) => void }): Promise<{ id: string; reused: boolean; findings: number; accessGaps: number; previousHead: string | null }> {
  const t0 = Date.now()
  let computed: ComputedSnapshot
  if (isEmpty) {
    const manifestFile = path.join(datasetDir, 'manifest.json')
    const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {}
    const files: DatasetFiles = {
      manifest,
      objects: [],
      relations: [],
      links: [],
      observations: [],
      evidence_links: [],
    }
    const datasetSha256 = crypto.createHash('sha256').update(fs.existsSync(manifestFile) ? fs.readFileSync(manifestFile, 'utf8') : '').digest('hex')
    computed = {
      datasetDir,
      datasetSha256,
      engineSha256: engineSha256(),
      files,
      threatsV2: [],
      blast: [],
      aggregates: aggregatesOf(files, [], []),
      displayText: composeDisplayText([], loadCanonical(), readCache()),
      accessV2: { holders: () => [], members: () => [], exceptions: () => [], accounts: () => ({}) },
    }
  } else {
    // 운영 게시(engine scripts/loader/publish.ts)와 같이 대시보드 승인 목록을 판정에 넣는다.
    // verifyCuts 는 AEGI_VERIFY_CUTS 또는 데이터셋 규모 문턱('auto')을 따르고, 로컬 SQLite(insertRows)는 원본 배열을 해제해 디스크에서 흘려 적재한다
    const approvals = await readApprovals(exec)
    computed = computeSnapshot(datasetDir, {
      approvals,
      verifyCuts: 'auto',
      verdicts: 'integration',
      log: opts.log,
      releaseFiles: Boolean(exec.insertRows),
    })
  }
  const findings = computed.threatsV2.length
  const accessGaps = gapSummary(computed.threatsV2).threats
  opts.log(`판정: 위협 ${findings}, 권한 차집합 위협 ${accessGaps} (${Date.now() - t0}ms)`)

  const head = await getHead(exec)
  const loaded = await loadSnapshot(exec, computed, {
    datasetName: opts.name ?? path.basename(datasetDir),
    engineVersion: runtimeVersion(),
    knowledgeVersion: ONTOLOGY_SOURCE.commit.slice(0, 7),
  })
  return { id: loaded.id, reused: loaded.reused, findings, accessGaps, previousHead: head?.snapshot_id ?? null }
}

type PublishOptions = { name?: string; log?: (line: string) => void; skipPrune?: boolean }
type StagedDataset = PublishResult & { previousHead: string | null }

async function stageDataset(exec: SqlExecutor, datasetDir: string, opts: PublishOptions): Promise<StagedDataset> {
  const log = opts.log ?? (() => undefined)
  const objectsFile = path.join(datasetDir, 'objects.json')
  // 빈 데이터셋인지만 본다. 큰 objects.json 을 여기서 파싱해 판정 내내 들고 있지 않게 작은 파일만 읽는다
  const isEmpty = fs.existsSync(objectsFile) && fs.statSync(objectsFile).size < 64 && (() => {
    const o = JSON.parse(fs.readFileSync(objectsFile, 'utf8'))
    return Array.isArray(o) && o.length === 0
  })()

  const loaded = await computeAndLoad(exec, datasetDir, isEmpty, { name: opts.name, log })
  const mismatch = 'SQLite 스냅샷에서 만든 번들이 데이터셋 파일과 다르다. current 를 바꾸지 않는다'
  if (isEmpty) {
    // 빈 데이터셋은 번들이 작다. 지금 방식 그대로 번들을 만들어 견준다
    const manifestFile = path.join(datasetDir, 'manifest.json')
    const publishedAt = new Date().toISOString()
    const bundle = await bundleFromSnapshot(exec, loaded.id, publishedAt)
    const fileBundle = {
      format: 'aegi-measured-bundle/v1',
      variant: 'v2',
      published_at: publishedAt,
      manifest: fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {},
      objects: [],
      relations: [],
      links: [],
      observations: [],
      evidence_links: [],
    }
    if (!sameBundle(bundle, fileBundle)) throw new Error(mismatch)
  } else {
    // 번들 전체를 만들지 않고 스냅샷과 파일을 하나씩 흘려 견준다
    const differs = await snapshotDiffersFromFiles(exec, loaded.id, datasetDir)
    if (differs) throw new Error(`${mismatch} (${differs})`)
  }
  return { snapshotId: loaded.id, previousHead: loaded.previousHead, reused: loaded.reused, findings: loaded.findings, accessGaps: loaded.accessGaps }
}

async function finishPublication(exec: SqlExecutor, stage: StagedDataset, opts: PublishOptions): Promise<PublishResult> {
  if (!opts.skipPrune) await pruneSnapshots(exec)
  const { previousHead: _previousHead, ...result } = stage
  opts.log?.(`스냅샷 ${result.snapshotId} ${result.reused ? '(이미 있음)' : '적재'} → current`)
  return result
}

export async function publishDataset(exec: SqlExecutor, datasetDir: string, opts: PublishOptions = {}): Promise<PublishResult> {
  const stage = await stageDataset(exec, datasetDir, opts)
  if (stage.previousHead !== stage.snapshotId) await setHead(exec, stage.snapshotId, 'publish', undefined, stage.previousHead)
  return finishPublication(exec, stage, opts)
}

const STANDARD_HEAD_SQL = `SELECT h.run_id, r.source_snapshot_id
  FROM standard_head h JOIN standard_runs r ON r.id = h.run_id WHERE h.name = 'current'`
type StandardHead = { run_id: string; source_snapshot_id: string | null }

/** 로컬 수집 그래프와 기준별 판정의 current 를 같은 SQLite 커밋에서 바꾼다. */
export async function publishCollectionDataset(
  local: LocalDb, datasetDir: string, assess: () => PreparedStandards | Promise<PreparedStandards>, opts: PublishOptions = {},
): Promise<PublishResult> {
  const [before] = await local.exec.query<StandardHead>(STANDARD_HEAD_SQL)
  const stage = await stageDataset(local.exec, datasetDir, opts)
  const assessment = await assess()
  const now = new Date().toISOString()
  const report = assessment.state === 'prepared'
    ? await stageSnapshotAssessment(local.exec, assessment.value, stage.snapshotId, now)
    : null

  // 검증과 외부 판정이 끝난 뒤 두 포인터만 같은 트랜잭션에서 바꾼다.
  local.transaction(query => {
    const [graph] = query<{ snapshot_id: string }>("SELECT snapshot_id FROM graph_head WHERE name = 'current'")
    const [standard] = query<StandardHead>(STANDARD_HEAD_SQL)
    if ((graph?.snapshot_id ?? null) !== stage.previousHead || standard?.run_id !== before?.run_id) {
      throw new Error('다른 게시가 현재 결과를 바꿨습니다. 처음부터 다시 검증합니다')
    }
    const [snapshot] = query<{ status: string }>('SELECT status FROM graph_snapshots WHERE id = ?', [stage.snapshotId])
    if (snapshot?.status !== 'ready') throw new Error('검증된 수집 스냅샷이 없습니다')
    if (graph?.snapshot_id !== stage.snapshotId) {
      const change = graphHeadUpdate(stage.snapshotId, stage.previousHead, 'publish', now)
      if (!query(change.sql, change.params).length) throw new Error('그래프 current 를 바꾸지 못했습니다')
    }
    if (report && standard?.run_id !== report.id) {
      const change = assessmentHeadUpdate(report.id, standard?.run_id ?? null, now)
      if (!query(change.sql, change.params).length) throw new Error('기준별 판정 current 를 바꾸지 못했습니다')
    } else if (!report && standard && standard.source_snapshot_id !== stage.snapshotId) {
      // 판정을 건너뛰면 이전 이력은 두고 새 그래프의 current 에서만 내린다.
      query("DELETE FROM standard_head WHERE name = 'current'")
    }
  })

  if (assessment.state === 'skipped') opts.log?.(`기준별 판정 건너뜀: ${assessment.reason}`)
  if (assessment.state === 'prepared' && report) {
    if (assessment.failed.length) opts.log?.(describeFailedDetectors(assessment.failed, assessment.causes))
    opts.log?.(`기준별 판정: 기준 ${report.standards}, finding ${report.findings}`)
  }
  return finishPublication(local.exec, stage, opts)
}
