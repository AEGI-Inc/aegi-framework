/**
 * 그 환경 D1 의 current 스냅샷을 데이터셋 폴더 모양으로 꺼낸다(--from-current).
 * 데이터셋 폴더(collected/<run>) 없이, 판정 코드나 제목 틀만 바뀌었을 때 같은 데이터를 다시 판정해 게시하고 검증할 때 쓴다.
 * 스냅샷에는 판정에 쓰는 파일(objects, relations, links, observations, evidence_links, manifest, coverage 등)이 모두 들어 있다.
 * EA 도 판정 코드가 만들므로 게시와 검증은 꺼낸 뒤 EA 를 지금 코드로 다시 쓴다(refreshExported).
 * 계보는 꺼낸 바이트로 잰 지문이 맞지 않을 때만 꺼낸 데이터로 다시 만든다(refreshExportedLineage).
 */
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { LINEAGE_FILE, lineageForDir, sourceDigest } from '../lineage/run.ts'
import { validateLineageEvents } from '../lineage/validate.ts'
import { OPTIONAL_FILES, REQUIRED_FILES } from './engine.ts'
import { bundleFromSnapshot, getHead, getSnapshot } from './snapshot.ts'
import type { SqlExecutor } from './sql.ts'

export interface ExportedDataset {
  dir: string
  snapshotId: string
  /** 처음 게시할 때 쓴 데이터셋 이름 */
  datasetName: string | null
  /**
   * 처음 게시한 데이터셋 파일의 지문. 꺼낸 파일은 원본이 정규화 모양이 아니면 바이트가 달라 지문이 달라지므로,
   * 다시 판정한 스냅샷은 이 지문을 이어 쓴다. 내용이 같은지는 게시 때 D1 번들과 꺼낸 파일을 견줘 확인한다.
   * EA 를 다시 계산해 내용이 바뀌면 refreshExported 가 원래 지문과 새 EA 로 다시 만든다
   */
  datasetSha256: string
}

export async function exportCurrentDataset(exec: SqlExecutor, dir?: string): Promise<ExportedDataset> {
  const head = await getHead(exec)
  if (!head) throw new Error('current 스냅샷이 없다. --from-current 는 이미 게시한 스냅샷이 있어야 한다')
  const snap = await getSnapshot(exec, head.snapshot_id)
  if (!snap) throw new Error(`current 스냅샷 ${head.snapshot_id} 의 기록이 없다`)
  const bundle = await bundleFromSnapshot(exec, head.snapshot_id)
  const out = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), `aegi-current-${head.snapshot_id}-`))
  fs.mkdirSync(out, { recursive: true })
  for (const name of [...REQUIRED_FILES, ...OPTIONAL_FILES]) {
    if (bundle[name] === undefined) continue
    // 정규화(runner/products.ts writeProducts)와 같은 모양(1칸 들여쓰기, 끝 줄바꿈)으로 쓴다. 정규화가 쓴 데이터셋이면 바이트까지 같아,
    // 계보(lineage_events)가 원본 바이트로 잰 지문이 맞는다. 다른 도구가 쓴 데이터셋은 바이트가 달라 refreshExported 가 계보를 맞춘다.
    // 데이터셋 지문은 원본 것(datasetSha256)을 이어 쓴다
    fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(bundle[name], null, 1) + '\n')
  }
  return { dir: out, snapshotId: head.snapshot_id, datasetName: snap.dataset_name ?? null, datasetSha256: snap.dataset_sha256 }
}

export function refreshExported(exported: ExportedDataset): { lineage: ReturnType<typeof refreshExportedLineage> } {
  const lineage = refreshExportedLineage(exported.dir)
  if (lineage === 'reanchored' || lineage === 'rebuilt') {
    exported.datasetSha256 = crypto.createHash('sha256').update(`${exported.datasetSha256}\n`).update(fs.readFileSync(path.join(exported.dir, LINEAGE_FILE))).digest('hex')
  }
  return { lineage }
}
