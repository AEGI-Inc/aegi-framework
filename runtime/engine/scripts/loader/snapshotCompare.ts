/**
 * D1(로컬 SQLite) 스냅샷이 데이터셋 파일과 같은지 흘려 견준다.
 * bundleFromSnapshot + bundleFromFiles + sameBundle 과 같은 판정이다. 둘 다 번들 전체를 메모리에 만들지 않고
 * 배열 파일은 파일에서 원소 하나, DB 에서 ord 키셋 쪽을 읽어 원소마다 견준다.
 */
import fs from 'fs'
import path from 'path'
import { isDeepStrictEqual } from 'util'
import { firstJsonChar, OPTIONAL_FILES, readJsonArrayItems, readJsonFile, REQUIRED_FILES } from './engine.ts'
import { assertLineageFresh, assertObjectsNotEmpty, assertRequiredFiles } from './kv.ts'
import { ATTACH_BY_KEY_MAX, attachObjectSources, BUNDLE_TABLES, DETAIL_PAGE_ROWS, hasObjectSourcesTable, ordPages, snapshotDocumentReader, type SnapshotTable } from './snapshot.ts'
import type { SqlExecutor } from './sql.ts'

type DetailRow = { ord: number; detail: string }

/** 배열 파일 하나를 견준다. 다른 곳을 짧게 돌려주고 같으면 null */
async function compareArrayFile(exec: SqlExecutor, snapshotId: string, name: string, file: string, table: SnapshotTable, hasSources: boolean): Promise<string | null> {
  if (firstJsonChar(file) !== '[') return `${name}: 파일이 배열이 아니다`
  const items = readJsonArrayItems(file)
  try {
    // 객체는 쪽마다 출처 기록을 되붙인다. 쪽을 ATTACH_BY_KEY_MAX 이하로 해야 표 전체를 읽지 않고 키로 묻는다
    const pageRows = name === 'objects' ? Math.min(DETAIL_PAGE_ROWS, ATTACH_BY_KEY_MAX) : DETAIL_PAGE_ROWS
    let index = 0
    for await (const page of ordPages<DetailRow>(exec, table, snapshotId, 'detail', pageRows)) {
      let stored: unknown[] = page.map(r => JSON.parse(r.detail))
      if (name === 'objects' && hasSources) stored = await attachObjectSources(exec.query, snapshotId, stored as Record<string, any>[], true)
      for (const item of stored) {
        const next = items.next()
        if (next.done) return `${name}: 파일 원소가 ${index}개뿐이라 스냅샷보다 적다`
        if (!isDeepStrictEqual(item, next.value)) return `${name}: ${index}번째 원소가 다르다`
        index++
      }
    }
    return items.next().done ? null : `${name}: 파일 원소가 스냅샷(${index}개)보다 많다`
  } finally {
    items.return(undefined)
  }
}

/** 파일 쪽이 비어 있지 않은 배열인지만 본다. 한 원소만 읽고 닫는다 */
function hasItems(file: string): boolean {
  const items = readJsonArrayItems(file)
  const first = items.next()
  items.return(undefined)
  return !first.done
}

/**
 * 스냅샷이 데이터셋 폴더의 파일과 다르면 첫 번째 다른 곳을 짧게 돌려주고 같으면 null.
 * 필수 파일 없음, objects 비어 있음, lineage_events 지문 불일치는 bundleFromFiles 와 같은 오류를 던진다
 */
export async function snapshotDiffersFromFiles(exec: SqlExecutor, snapshotId: string, dir: string): Promise<string | null> {
  assertRequiredFiles(dir)
  const fileOf = (name: string) => path.join(dir, `${name}.json`)
  assertObjectsNotEmpty(hasItems(fileOf('objects')))
  const names = [...REQUIRED_FILES, ...OPTIONAL_FILES].filter(n => fs.existsSync(fileOf(n)))
  const lineage = names.includes('lineage_events') ? readJsonFile(fileOf('lineage_events')) as { source_sha256?: unknown } | null : undefined
  if (lineage) assertLineageFresh(dir, lineage)

  const unpackDoc = await snapshotDocumentReader(exec, snapshotId)
  const filesText = unpackDoc('_files')
  const present = new Set<string>(filesText ? JSON.parse(filesText) : [])
  const expectedNames = [...REQUIRED_FILES, ...OPTIONAL_FILES].filter(n => present.has(n))
  if (!isDeepStrictEqual(names, expectedNames)) return `파일 목록이 다르다 (파일 ${names.join(', ')} / 스냅샷 ${expectedNames.join(', ')})`

  const hasSources = await hasObjectSourcesTable(exec.query, snapshotId)
  for (const name of names) {
    const table = BUNDLE_TABLES[name]
    let differs: string | null
    if (table) differs = await compareArrayFile(exec, snapshotId, name, fileOf(name), table, hasSources)
    else {
      const text = unpackDoc(name)
      const stored = text !== undefined ? JSON.parse(text) : undefined
      differs = isDeepStrictEqual(stored, name === 'lineage_events' ? lineage : readJsonFile(fileOf(name))) ? null : `${name}: 문서가 다르다`
    }
    if (differs) return differs
  }
  return null
}
