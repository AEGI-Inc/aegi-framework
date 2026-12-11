/**
 * 데이터셋 폴더를 읽어 화면이 쓰는 판정 결과를 미리 계산한다.
 * 위협 판정 V2(src/detection/threat, docs/spec/AEGI_THREAT_JUDGMENT_V2.md. 위협마다 Access Gap 벤 accessGap 포함),
 * 자격증명별 피해 범위(두 가정, EA 행과 판정 그래프의 위임 쓰기 포함).
 */
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { StringDecoder } from 'string_decoder'
import { fileURLToPath } from 'url'
import { buildEvidenceStore, buildGraphStoreV2 } from '../../src/data/datasetStore.ts'
import { runAccessEngine } from '../../src/detection/v2/engine/index.ts'
import { attachEdgeUsage, collectLogUsage, eaExerciseOf, type ActivityLike, type DerivedQuery, type EaExercise, type LogUsage, type RelationProvenance, type RelationUsage, type Window } from '../../src/detection/v2/engine/usage.ts'
import { computeBlastRadius, delegatedWrites, listCredentials, type BlastRadius } from '../../src/detection/v2/blastRadius.ts'
import { linkViaExists } from '../../src/detection/v2/effectiveAccess/common.ts'
import { apartPairs } from '../../src/events/eventLinks.ts'
import type { EffectiveAccessFile, EffectiveAccessRow } from '../../src/detection/v2/effectiveAccess/types.ts'
import type { CoverageFile } from '../../src/detection/v2/engine/types.ts'
import type { DisplayTextDocument } from '../../src/model/displayText.ts'
import type { EvidenceObservation, FindingEvidenceLink } from '../../src/model/evidence.ts'
import type { IdentityLink } from '../../src/model/link.ts'
import type { FixtureObject } from '../../src/model/object.ts'
import type { FixtureRelation } from '../../src/model/relation.ts'
import { assemble, blastExtent, hopEdges, mergeLeftover, usedKey } from '../../src/detection/threat/assemble.ts'
import type { ThreatV2 } from '../../src/detection/threat/contract.ts'
import { judgeGraphFromIndex } from '../../src/detection/threat/fromIndex.ts'
import { inactiveAccounts, isIdpAccountInactive, isLeftReason, outsideAccounts, type HrLeaver } from '../../src/detection/threat/boundary.ts'
import { addCuts } from '../../src/detection/threat/cuts.ts'
import { applyApprovals, type ApprovalRow } from '../../src/detection/threat/approvals.ts'
import { judge, type JudgeGraph, type JudgeResult } from '../../src/detection/threat/judge.ts'
import { gapSummary } from '../../src/detection/threat/threatGap.ts'
import type { AccessV2Rows } from '../../src/detection/threat/accessV2.ts'
import { composeDisplayText } from '../displayText/compose.ts'
import { CACHE_FILE, loadCanonical, readCache } from '../displayText/files.ts'

/** 번들과 스냅샷에 들어가는 필수 파일 (파일 번들과 D1 스냅샷 번들이 같은 목록을 쓴다) */
export const REQUIRED_FILES = ['manifest', 'objects', 'relations', 'links', 'observations', 'evidence_links'] as const
/** 있으면 싣는 파일 */
/** SaaS 감사 로그 수집 호출(scripts/collect/coverage/auditKinds.ts 와 같은 목록). 노드 provider 이름으로 */
const AUDIT_CALLS: Record<string, string> = { 'OK-12': 'okta', 'GH-17': 'github', 'GH-19': 'github', 'SL-11': 'slack', 'GW-10': 'gws' }
export function auditLogged(coverage: CoverageFile | undefined): Set<string> {
  const out = new Set<string>()
  for (const c of coverage?.calls ?? []) { const v = AUDIT_CALLS[c.call_id]; if (v && (c.completeness === 'full' || c.completeness === 'partial')) out.add(v) }
  return out
}

export const OPTIONAL_FILES = ['effective_access', 'coverage', 'lineage_events', 'standard_results', 'hr_records'] as const
/** 표가 아닌 한 덩어리로 두는 파일 */
export const DOCUMENT_FILES = ['manifest', 'coverage', 'lineage_events', 'effective_access', 'standard_results', 'hr_records'] as const

export interface DatasetFiles {
  manifest: Record<string, any>
  objects: FixtureObject[]
  relations: FixtureRelation[]
  links: IdentityLink[]
  observations: EvidenceObservation[]
  evidence_links: FindingEvidenceLink[]
  effective_access?: EffectiveAccessFile
  coverage?: CoverageFile
  lineage_events?: Record<string, any>
  /** 기준별 설정 판정(scripts/standards). Config Findings 화면이 읽는다 */
  standard_results?: Record<string, any>
  /** 인사 자료(scripts/collect/shared/hr.ts). 퇴사 판정(boundary.ts)이 읽는다. 대시보드 번들 목록에는 없어 화면으로 나가지 않는다 */
  hr_records?: HrLeaver[]
}

export interface CredentialBlast {
  key: string
  provider: string
  token: BlastRadius
  account: BlastRadius
}

export interface Aggregate {
  id: string
  kind: string
  detail: unknown
}

export interface ComputedSnapshot {
  datasetDir: string
  /** 데이터셋 파일 내용의 지문. 같은 데이터셋이면 같은 값 (미리보기와 운영을 잇는 열쇠) */
  datasetSha256: string
  /** 판정 코드의 지문(engineSha256). 데이터셋이 같아도 판정 코드나 제목 틀이 바뀌면 새 스냅샷이 된다 */
  engineSha256: string
  /** 판정 입력(대시보드 승인 목록)의 지문. 승인 행이 없으면 없음. 승인을 바꾸면 같은 데이터셋, 같은 코드라도 새 스냅샷이 된다 */
  inputsSha256?: string
  /**
   * 데이터셋 파일 내용. computeSnapshot 은 effective_access 의 행을 싣지 않는다(rows: [], 머리 칸만).
   * 행은 effectiveAccessRows 로 파일을 다시 흘려 읽는다
   */
  files: DatasetFiles
  /**
   * 파일에서 EA 행을 하나씩 흘려 읽는 반복자를 만든다. 있으면 files.effective_access.rows 대신 이것을 쓴다(snapshotTable).
   * 게시가 끝날 때까지 데이터셋 폴더의 파일을 다시 연다. 그 사이 폴더를 다시 쓰면(fromCurrent) 판정과 게시 행이 어긋난다
   */
  effectiveAccessRows?: () => Iterable<EffectiveAccessRow>
  /** 위협 판정 V2 결과. snap_findings 에는 이것만 싣는다(0008 migration 의 네 열 포함) */
  threatsV2: ThreatV2[]
  blast: CredentialBlast[]
  aggregates: Aggregate[]
  /** 화면 설명 문구(display-text/ 정본 + AI 생성 캐시). 스냅샷 문서 display_text 로 싣는다 */
  displayText: DisplayTextDocument
  /**
   * 게시 접근 표 v2(accessV2.ts): 보유 주체 줄, 소속 줄, 예외 줄. snap_access_* 표로 싣는다(snapshot.ts). Explorer, AI access 도구가 서버 API 로 읽는다.
   * 판정 직후 떼어 낸 조각에서 줄을 하나씩 만든다. 판정 결과(judged)는 붙잡지 않는다
   */
  accessV2?: AccessV2Rows
  /**
   * 사건 기록(activities.json)으로 본 「실제로 쓰였나」(aegi-knowledge specs/Activity_Usage_v1.md). 사건이 없으면 없다.
   * 판정(위협, EA level)과 게시 내용(D1 적재 칸)은 바꾸지 않는다. EA 행 id 로 잇는 옆 표다
   */
  activityUsage?: ActivityUsageReport
  /** 위 표를 만든 사건별 판정(점수판 gt:logs, gt:board 가 읽는다). 게시하지 않는다 */
  logUsage?: LogUsage
}

export interface ActivityUsageReport {
  activities: number
  windows: Record<string, Window>
  edges: { with_usage: number; observed_with_usage: number }
  relations: Record<string, { usage?: RelationUsage; provenance?: RelationProvenance }>
  effective_access: Record<string, EaExercise>
}

/**
 * 큰 JSON 배열 파일(activities.json 같은 것)을 한 문자열로 읽지 않고 원소마다 꺼낸다(V8 문자열 한도 약 512MB).
 * 최상위 배열의 원소를 차례로 JSON.parse 해 내보낸다. 서식(공백, 줄바꿈)에 기대지 않고 문자열 안의 괄호, 쉼표, 이스케이프를 건너뛴다.
 * 최상위가 배열이 아니면 아무것도 내보내지 않는다. 깨진 JSON 은 JSON.parse 오류가 난다.
 */
export function* readJsonArrayItems(file: string, chunkBytes = 1 << 20): Generator<unknown> {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(Math.max(1, chunkBytes))
    const decoder = new StringDecoder('utf8')
    let started = false
    let depth = 0, inString = false, escaped = false
    let item = ''
    let ended = false
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      const text = n > 0 ? decoder.write(buf.subarray(0, n)) : decoder.end()
      let from = 0
      for (let i = 0; i < text.length && !ended; i++) {
        const c = text[i]
        if (!started) {
          if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\uFEFF') continue
          if (c !== '[') return
          started = true
          from = i + 1
          continue
        }
        if (inString) {
          if (escaped) escaped = false
          else if (c === '\\') escaped = true
          else if (c === '"') inString = false
          continue
        }
        if (c === '"') inString = true
        else if (c === '[' || c === '{') depth++
        else if (depth > 0 && (c === ']' || c === '}')) depth--
        else if (depth === 0 && (c === ',' || c === ']')) {
          item += text.slice(from, i)
          from = i + 1
          if (item.trim()) yield JSON.parse(item)
          item = ''
          if (c === ']') ended = true
        }
      }
      if (ended) return
      if (started) item += text.slice(from)
      if (n <= 0) break
    }
    if (started) throw new SyntaxError(`${file}: 배열이 닫히지 않았다`)
  } finally {
    fs.closeSync(fd)
  }
}

/** 데이터셋 폴더의 사건 기록. 파일이 없으면 빈 목록(로그가 없는 환경) */
export function readActivities(dir: string): ActivityLike[] {
  return [...iterActivities(dir)]
}

/** 사건 기록을 한 건씩 흘려 읽는다. 큰 파일도 한 문자열로 읽지 않는다. 파일이 없거나 배열이 아니면 0건 */
export function* iterActivities(dir: string): Generator<ActivityLike> {
  const file = path.join(dir, 'activities.json')
  if (!fs.existsSync(file)) return
  yield* readJsonArrayItems(file) as Generator<ActivityLike>
}

/**
 * 수집기 자신의 그래프 객체 키. 환경 변수 AEGI_SELF_KEYS_FILE 이 가리키는 파일(JSON 배열 또는 줄마다 키 하나).
 * 사건 기록의 self(AEGI_GWS_SELF_CLIENT_IDS 등 registry 기준)에 더한다. 없으면 빈 집합
 */
export function selfKeysFromEnv(file = process.env.AEGI_SELF_KEYS_FILE): Set<string> {
  if (!file) return new Set()
  const text = fs.readFileSync(file, 'utf8').trim()
  const list: unknown = text.startsWith('[') ? JSON.parse(text) : text.split(/\r?\n/)
  return new Set((Array.isArray(list) ? list : []).map(String).map(s => s.trim()).filter(Boolean))
}

/** JSON 파일의 첫 공백 아닌 문자를 확인한다. 없으면 null */
export function firstJsonChar(file: string): string | null {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(1024)
    const decoder = new StringDecoder('utf8')
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      const text = n > 0 ? decoder.write(buf.subarray(0, n)) : decoder.end()
      for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (c !== ' ' && c !== '\n' && c !== '\r' && c !== '\t' && c !== '\uFEFF') return c
      }
      if (n <= 0) return null
    }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * 큰 JSON 객체 파일(effective_access.json 의 rows 등)을 한 문자열로 읽지 않고 속성별로 나눠 읽는다.
 * 최상위 속성이 배열이면 원소마다 JSON.parse 해 모으고, 그 외 속성은 해당 속성 값만 파싱한다.
 * streamKey 를 주면 그 키의 배열 원소는 모으지 않고 하나씩 yield 한다. 끝나면 나머지를 return 한다(그 키는 빈 배열, 키 순서는 파일과 같다)
 */
function* walkJsonObject(file: string, chunkBytes = 1 << 20, streamKey?: string): Generator<unknown, Record<string, unknown>> {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(Math.max(1, chunkBytes))
    const decoder = new StringDecoder('utf8')
    const out: Record<string, unknown> = {}
    type State = 'beforeOpen' | 'keyOrClose' | 'inKey' | 'colon' | 'beforeValue' | 'inArrayValue' | 'inScalarOrObjValue' | 'commaOrClose'
    let state: State = 'beforeOpen'
    let key = '', keyBuf = '', keyEsc = false
    let arr: unknown[] = [], elem = ''
    let val = ''
    let depth = 0, inStr = false, esc = false
    let ended = false
    const isWs = (c: string) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\uFEFF'

    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      const text = n > 0 ? decoder.write(buf.subarray(0, n)) : decoder.end()
      let from = 0
      for (let i = 0; i < text.length && !ended; i++) {
        const c = text[i]
        if (state === 'beforeOpen') {
          if (isWs(c)) continue
          if (c !== '{') throw new SyntaxError(`${file}: JSON 객체가 아니다`)
          state = 'keyOrClose'
        } else if (state === 'keyOrClose') {
          if (isWs(c)) continue
          if (c === '}') { ended = true; break }
          if (c !== '"') throw new SyntaxError(`${file}: 객체 키가 문자열이 아니다`)
          state = 'inKey'
          keyBuf = ''
          keyEsc = false
          from = i + 1
        } else if (state === 'inKey') {
          if (keyEsc) keyEsc = false
          else if (c === '\\') keyEsc = true
          else if (c === '"') {
            keyBuf += text.slice(from, i)
            key = JSON.parse(`"${keyBuf}"`)
            state = 'colon'
          }
        } else if (state === 'colon') {
          if (isWs(c)) continue
          if (c !== ':') throw new SyntaxError(`${file}: ':' 이 없다`)
          state = 'beforeValue'
        } else if (state === 'beforeValue') {
          if (isWs(c)) continue
          depth = 0; inStr = false; esc = false
          if (c === '[') {
            state = 'inArrayValue'
            arr = []
            elem = ''
            from = i + 1
          } else {
            state = 'inScalarOrObjValue'
            val = ''
            from = i
            i--
          }
        } else if (state === 'inArrayValue') {
          if (inStr) {
            if (esc) esc = false
            else if (c === '\\') esc = true
            else if (c === '"') inStr = false
            continue
          }
          if (c === '"') inStr = true
          else if (c === '[' || c === '{') depth++
          else if (depth > 0 && (c === ']' || c === '}')) depth--
          else if (depth === 0 && (c === ',' || c === ']')) {
            elem += text.slice(from, i)
            from = i + 1
            // streamKey 의 원소는 호출자가 가져가므로 모으지 않는다
            if (elem.trim()) { const item = JSON.parse(elem); if (key === streamKey) yield item; else arr.push(item) }
            elem = ''
            if (c === ']') {
              out[key] = arr
              state = 'commaOrClose'
            }
          }
        } else if (state === 'inScalarOrObjValue') {
          if (inStr) {
            if (esc) esc = false
            else if (c === '\\') esc = true
            else if (c === '"') inStr = false
            continue
          }
          if (c === '"') inStr = true
          else if (c === '{' || c === '[') depth++
          else if (depth > 0 && (c === '}' || c === ']')) depth--
          else if (depth === 0 && (c === ',' || c === '}')) {
            val += text.slice(from, i)
            out[key] = JSON.parse(val)
            val = ''
            if (c === '}') ended = true
            else state = 'keyOrClose'
          }
        } else if (state === 'commaOrClose') {
          if (isWs(c)) continue
          if (c === ',') state = 'keyOrClose'
          else if (c === '}') ended = true
          else throw new SyntaxError(`${file}: ',' 또는 '}' 가 없다`)
        }
      }
      if (ended) return out
      if (state === 'inKey') keyBuf += text.slice(from)
      else if (state === 'inArrayValue') elem += text.slice(from)
      else if (state === 'inScalarOrObjValue') val += text.slice(from)
      if (n <= 0) break
    }
    throw new SyntaxError(`${file}: 객체가 닫히지 않았다`)
  } finally {
    fs.closeSync(fd)
  }
}

/** 제너레이터를 끝까지 돌려 return 값을 돌려준다. yield 한 원소는 onItem 에 넘긴다 */
function drainGenerator<Y, R>(gen: Generator<Y, R>, onItem?: (item: Y) => void): R {
  for (;;) {
    const step = gen.next()
    if (step.done) return step.value
    onItem?.(step.value)
  }
}

function readJsonObject(file: string, chunkBytes = 1 << 20): Record<string, unknown> {
  return drainGenerator(walkJsonObject(file, chunkBytes))
}

/**
 * 큰 JSON 파일(배열 또는 큰 배열 속성을 가진 객체)을 한 문자열로 읽지 않고 파싱한다.
 * V8 문자열 한도(약 512MB)를 넘는 objects.json, relations.json, effective_access.json 등에 쓴다.
 */
export function readJsonFile(file: string, chunkBytes = 1 << 20): unknown {
  const first = firstJsonChar(file)
  if (first === '[') return [...readJsonArrayItems(file, chunkBytes)]
  if (first === '{') return readJsonObject(file, chunkBytes)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/** 파일을 조각으로 읽어 해시에 더한다 (2GB 넘는 파일의 ERR_FS_FILE_TOO_LARGE 방지) */
export function updateHashFromFile(hash: crypto.Hash, file: string, chunkBytes = 1 << 20): void {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(Math.max(1, chunkBytes))
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      if (n <= 0) break
      hash.update(buf.subarray(0, n))
    }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * effective_access.json 의 행을 하나씩 yield 한다. 끝나면 행을 뺀 머리(rows: [], 키 순서는 파일과 같다)를 return 한다.
 * 객체가 아니면(옛 모양) 통째로 읽어 행을 하나씩 내보낸다
 */
export function* iterEffectiveAccess(file: string, chunkBytes = 1 << 20): Generator<EffectiveAccessRow, EffectiveAccessFile> {
  if (firstJsonChar(file) !== '{') {
    const whole = readJsonFile(file, chunkBytes) as EffectiveAccessFile
    for (const row of whole.rows ?? []) yield row
    return { ...whole, rows: [] }
  }
  return (yield* walkJsonObject(file, chunkBytes, 'rows') as Generator<EffectiveAccessRow, Record<string, unknown>>) as unknown as EffectiveAccessFile
}

/**
 * effective_access.json 을 한 번 흘려 읽는다. 행은 하나씩 onRow 로 넘기고 모으지 않는다.
 * 돌려주는 값은 행을 뺀 머리(rows: [], 키 순서는 파일과 같다). 객체가 아니면(옛 모양) 통째로 읽어 행을 하나씩 넘긴다
 */
export function streamEffectiveAccess(file: string, onRow: (row: EffectiveAccessRow) => void, chunkBytes = 1 << 20): EffectiveAccessFile {
  return drainGenerator(iterEffectiveAccess(file, chunkBytes), onRow)
}

export interface ReadDatasetOptions {
  /** 읽지 않을 파일 이름(확장자 뺀 것). 값은 undefined 로 두니 호출자가 따로 흘려 읽어 채운다(computeSnapshot 의 effective_access) */
  skip?: readonly string[]
}

export function readDatasetFiles(dir: string, chunkBytes = 1 << 20, opts: ReadDatasetOptions = {}): DatasetFiles {
  const missing = REQUIRED_FILES.filter(f => !fs.existsSync(path.join(dir, `${f}.json`)))
  if (missing.length) throw new Error(`데이터셋 파일이 없다: ${missing.join(', ')} (${dir})`)
  const out: Record<string, unknown> = {}
  for (const f of [...REQUIRED_FILES, ...OPTIONAL_FILES]) {
    const file = path.join(dir, `${f}.json`)
    // 건너뛴 파일도 키 자리는 잡아 둔다(_files 의 키 순서가 같아야 한다). 값은 호출자가 채운다
    if (opts.skip?.includes(f)) { if (fs.existsSync(file)) out[f] = undefined; continue }
    if (fs.existsSync(file)) out[f] = readJsonFile(file, chunkBytes)
  }
  const files = out as unknown as DatasetFiles
  if (!Array.isArray(files.objects) || !files.objects.length) throw new Error('objects.json 이 비어 있다')
  return files
}

/** 필수, 선택 파일의 원문 바이트로 만든 지문 (파일 이름 순서 고정) */
export function datasetSha256(dir: string, chunkBytes = 1 << 20): string {
  const hash = crypto.createHash('sha256')
  for (const f of [...REQUIRED_FILES, ...OPTIONAL_FILES]) {
    const file = path.join(dir, `${f}.json`)
    if (!fs.existsSync(file)) continue
    hash.update(`${f}\n`)
    updateHashFromFile(hash, file, chunkBytes)
  }
  return hash.digest('hex')
}

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let engineShaCache: string | undefined

/**
 * EA 를 만드는 코드와 규칙 파일. runs_as_inherits 는 규칙 파일(ontology/)을 읽는 실행기가 계산하고,
 * --from-current 는 EA 를 다시 계산한다(fromCurrent.ts refreshEffectiveAccess). 규칙만 바뀌어도 새 스냅샷이 되도록 지문에 넣는다
 */
export const EA_CODE_FILES = [
  'scripts/accessRules/production.ts', 'scripts/accessRules/executor.ts', 'scripts/collect/shared/match.ts', 'scripts/loader/fromCurrent.ts',
  'ontology/access_rules.yaml', 'ontology/relation_semantics.yaml',
] as const

/**
 * 판정 결과를 바꾸는 코드의 지문: src 의 코드(.ts, .tsx, src/data 밖의 .json), 이 파일, EA 를 만드는 코드와 규칙 파일(EA_CODE_FILES, 없는 것은 건너뜀).
 * src/ontology/generated.ts 에 aegi-knowledge 의 제목 틀이 들어 있어 틀이 바뀌어도 달라진다.
 * 줄바꿈을 LF 로 맞춰 Windows 와 Linux 체크아웃에서 같은 값이 나온다.
 */
export function engineSha256(root = ENGINE_ROOT): string {
  if (root === ENGINE_ROOT && engineShaCache) return engineShaCache
  const files: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      const rel = path.relative(root, full).replace(/\\/g, '/')
      if (e.isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(e.name) || (e.name.endsWith('.json') && !rel.startsWith('src/data/'))) files.push(rel)
    }
  }
  walk(path.join(root, 'src'))
  files.push('scripts/loader/engine.ts')
  // 화면 설명 문구의 정본과 AI 생성 캐시도 스냅샷 내용(display_text, 위협의 조치 상세)을 바꾼다
  const textDir = path.join(root, 'display-text')
  const walkText = (dir: string) => {
    if (!fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walkText(full)
      else if (/\.(yaml|md|json)$/.test(e.name)) files.push(path.relative(root, full).split(path.sep).join('/'))
    }
  }
  walkText(textDir)
  for (const rel of EA_CODE_FILES) if (fs.existsSync(path.join(root, rel))) files.push(rel)
  const hash = crypto.createHash('sha256')
  for (const rel of files.sort()) {
    hash.update(`${rel}\n`)
    hash.update(fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'))
  }
  // AI 생성 캐시는 코드 폴더 밖에 있을 수 있다(AEGI_DISPLAY_TEXT_CACHE). 이 체크아웃의 지문에만 넣는다
  if (root === ENGINE_ROOT && fs.existsSync(CACHE_FILE)) {
    hash.update('display-text-cache\n')
    hash.update(fs.readFileSync(CACHE_FILE, 'utf8').replace(/\r\n/g, '\n'))
  }
  const sha = hash.digest('hex')
  if (root === ENGINE_ROOT) engineShaCache = sha
  return sha
}

/** EA 행의 끝점 객체, via 관계(끝점과 어휘까지), via 링크 간선이 이 그래프에 없으면 그 문제를 돌려준다 */
export function danglingEffectiveAccess(file: EffectiveAccessFile, graph: ReturnType<typeof buildGraphStoreV2>): string[] {
  const out: string[] = []
  for (const row of file.rows) danglingOfRow(row, graph, out)
  return out
}

/** EA 행 하나의 끊긴 참조를 out 에 더한다(행을 흘려 읽으면서 검사할 때 쓴다) */
function danglingOfRow(row: EffectiveAccessRow, graph: ReturnType<typeof buildGraphStoreV2>, out: string[]): void {
  for (const end of [row.references.source, row.references.target]) if (!graph.objectsByKey.has(end)) out.push(`${row.id}: 없는 객체 ${end}`)
  row.via.forEach((v, i) => {
    if (v.kind === 'relation') {
      const rel = graph.relationsByKey.get(v.ref)
      if (!rel) out.push(`${row.id}: via[${i}] 관계 ${v.ref} 가 없다`)
      else if (rel.sourceKey !== v.source || rel.targetKey !== v.target || rel.relationType !== v.relation_type) out.push(`${row.id}: via[${i}] 가 관계 ${v.ref} 와 끝점, 어휘가 다르다`)
    } else if (v.kind === 'link' && !linkViaExists(v, graph)) out.push(`${row.id}: via[${i}] 링크 간선 ${v.ref} 가 없다`)
  })
}

/**
 * 피해 범위가 읽는 칸만 남긴 EA 행(blastRadius 의 EA 홉: id, level, references, via 의 kind·ref·relation_type·level).
 * 행 전체(effect_query, cut, undecomposed, source ...)는 들고 있지 않는다. 키 문자열은 intern 으로 한 벌만 둔다
 */
function compactEaRow(r: EffectiveAccessRow, s: (x: string) => string): EffectiveAccessRow {
  const via = r.via.map(v => v.kind === 'link' ? { kind: v.kind, ref: s(v.ref), level: v.level } : v.kind === 'relation' ? { kind: v.kind, ref: s(v.ref), relation_type: v.relation_type } : v)
  return { id: r.id, level: r.level, references: { source: s(r.references.source), target: s(r.references.target) }, via } as unknown as EffectiveAccessRow
}

export interface SnapshotOptions {
  /** 대시보드 승인 목록(D1 destination_approvals, 취소 안 한 행). 게시 때 publish.ts 가 읽어 넘긴다 */
  approvals?: ApprovalRow[]
  /** 조치 지점마다 그 간선을 지운 그래프로 다시 판정해 확인한다. 느려서 게시 때만 켠다 */
  verifyCuts?: boolean
  selfIds?: ReadonlySet<string>
  /** 수집기 자신의 그래프 객체 키. AEGI_SELF_KEYS_FILE 의 키와 합친다 */
  selfKeys?: ReadonlySet<string>
  /** 사건 기록 대조의 판정 줄(logUsage.verdicts)을 얼마나 남기나. 기본 'all'(점수판이 다 쓴다). 게시는 'integration'(위협 「발생」 대조만 쓴다) */
  verdicts?: 'all' | 'integration'
}

/** 승인 행 지문. 읽은 순서와 상관없게 정렬한다 */
export function approvalsSha256(rows: ApprovalRow[]): string {
  const lines = rows.map(r => JSON.stringify([r.list, r.kind, r.target.trim().toLowerCase(), r.source])).sort()
  return crypto.createHash('sha256').update(lines.join(',')).digest('hex')
}

/**
 * EA 파일을 한 행씩 다시 읽는 함수. 결과(ComputedSnapshot)에 담겨 게시가 끝날 때까지 산다.
 * computeSnapshot 안에서 만들면 V8 이 그 함수 문맥(그래프, 접근 엔진, 판정 그래프)을 같이 쥐므로 경로만 쥐게 밖에서 만든다
 */
function effectiveAccessReader(eaFile: string): () => Iterable<EffectiveAccessRow> {
  return () => iterEffectiveAccess(eaFile)
}

export function computeSnapshot(dir: string, opts: SnapshotOptions = {}): ComputedSnapshot {
  // effective_access 는 행이 가장 커서(큰 환경에서 GB) 통째로 파싱해 들고 있지 않고 아래에서 한 번 흘려 읽는다
  const files = readDatasetFiles(dir, undefined, { skip: ['effective_access'] })
  const graph = buildGraphStoreV2(files.objects, files.relations, files.links)
  const evidence = buildEvidenceStore(files.observations, files.evidence_links)
  // 게시 전 검사: EA 행이 가리키는 관계, 연결, 객체가 같은 데이터셋에 있어야 한다.
  // 규칙 형식 검사(lintEffectiveAccess)는 EA 를 만드는 함수 하나(scripts/accessRules/production.ts datasetEffectiveAccess)가 한다.
  // 여기서 다시 하면 형식이 바뀐 뒤 옛 EA 가 든 데이터셋을 --dataset 으로 게시할 수 없다
  // 같은 한 번의 읽기에서 피해 범위가 읽는 칸만 남긴 행(denied 뺌)을 모은다
  const eaFile = path.join(dir, 'effective_access.json')
  const hasEa = fs.existsSync(eaFile)
  // 게시가 끝날 때까지 이 파일을 다시 연다. 그 사이 같은 폴더에 EA 를 다시 쓰면(fromCurrent) 판정과 게시 행이 어긋나니 쓰지 않는다
  const eaIter = effectiveAccessReader(eaFile)
  let eaRows: EffectiveAccessRow[] = []
  if (hasEa) {
    const problems: string[] = []
    const interned = new Map<string, string>()
    const intern = (x: string) => { const had = interned.get(x); if (had !== undefined) return had; interned.set(x, x); return x }
    files.effective_access = streamEffectiveAccess(eaFile, row => {
      danglingOfRow(row, graph, problems)
      if (row.level !== 'denied') eaRows.push(compactEaRow(row, intern))
    })
    if (problems.length) throw new Error(`effective_access 검사 실패 ${problems.length}건: ${problems.slice(0, 5).join('; ')}`)
  }

  const displayText = composeDisplayText(files.objects, loadCanonical(), readCache())
  // 범용 접근 엔진의 간선 색인(access.engine.ix)을 위협 판정과 사건 기록 대조가 같이 쓴다
  const access = runAccessEngine({ graph, evidence, coverage: files.coverage })
  // 조직 경계: 벤더가 계정 속성으로 밝힌 게스트, 고객, 외부 워크스페이스 계정 (src/detection/threat/boundary.ts)
  // 인사 자료 퇴사자도 같이 본다. 기준 시각은 데이터셋 만든 시각(퇴사 예정자는 아직 재직)
  const outside = outsideAccounts(graph, { hr: files.hr_records, asOf: files.manifest?.created_at })
  const left = new Set([...outside].filter(([, why]) => isLeftReason(why)).map(([k]) => k))
  const judgeGraph = judgeGraphFromIndex(access.engine.ix, { outside: new Set(outside.keys()), left, inactive: inactiveAccounts(graph) })
  // 퇴사 뒤 남은 활성 계정(비활성 IdP 계정 자신은 뺌). 이 계정이 직접 받은 권한은 계정마다 한 건으로 묶고 계정 비활성화로 조치한다(assemble.ts mergeLeftover)
  const leftover = new Set([...outside].filter(([k, why]) => {
    const o = graph.objectsByKey.get(k)
    return isLeftReason(why) && !!o && !isIdpAccountInactive(o)
  }).map(([k]) => k))
  if (opts.approvals?.length) applyApprovals(judgeGraph, opts.approvals, graph)
  // 침입 탐지: 감사 로그를 수집한 SaaS(수집 범위에 그 호출이 있고 비지 않음)
  judgeGraph.logged = auditLogged(files.coverage)
  // 판정 결과는 Access Gap 원천(holders, reach)과 사건 기록 대조의 파생 접근을 물을 때 쓰려고 파생 표를 붙잡는다.
  // 접근 표 v2 의 조각(보유 주체 표, 소속 줄, 예외 줄)은 판정 직후 판정 상태에서 떼어 내므로 판정 결과(judged)는 놓아 준다. 보유 주체 줄은 그 표에서 게시할 때 그때그때 만든다. 조치 지점 확인의 다시 판정과 겹치지 않게 한다. 사건 기록 대조는 간선 사용(e.usage)만 남기고,
  // 조치 지점, 피해 범위는 e.usage 를 읽지 않는다. 위협은 사건 기록 대조의 판정(연동으로만 설명된 확실한 사건)으로 「발생」만 정한다
  // 피해 범위의 위임 쓰기는 판정 그래프(앱의 다른 SaaS 실행 신원)에서 읽는다
  const delegated = delegatedWrites(judgeGraph)
  const blast = listCredentials(graph).map(obj => ({
    key: obj.fixture_key,
    provider: obj.canonical.provider,
    token: computeBlastRadius(obj.fixture_key, 'token', { graph, eaRows, delegated }),
    account: computeBlastRadius(obj.fixture_key, 'account', { graph, eaRows, delegated }),
  }))
  // 압축 행은 피해 범위에서만 쓴다. 판정 전에 놓아 힙을 비운다
  eaRows = []
  // 대상이 자격증명인 위협의 심각도 범위는 그 자격증명 피해 범위(토큰 권한만 가정, 명세 「심각도」)
  const credentialExtent = new Map(blast.map(b => [b.key, blastExtent(b.token)]))
  const { threatsV2, callers, trusted, usage, accessV2 } = (() => {
    const judged = judge(judgeGraph)
    // 사건 기록은 한 건씩 흘려 읽어 한 번 돈다. 0 건이면 대조하지 않는다(사건 기록이 없는 것과 같다)
    const acts = iterActivities(dir)
    const first = acts.next()
    const usage = first.done
      ? undefined
      : collectLogUsage(access.engine, (function* () { yield first.value; yield* acts })(), { selfKeys: new Set([...selfKeysFromEnv(), ...(opts.selfKeys ?? [])]), selfIds: opts.selfIds, derived: derivedQuery(judged, judgeGraph, access.engine.ix.edges), verdicts: opts.verdicts })
    const threatsV2 = mergeLeftover(judgeGraph, assemble(judgeGraph, judged.threats, judged.trace, usage ? occurredOf(usage, judged) : undefined, judged, credentialExtent, leftover), leftover, judged)
    // 제외 행과 대상별 보유 주체 역색인은 Access Gap 벤을 만든 뒤 쓰지 않는다
    judged.releaseGapRows()
    return {
      threatsV2,
      callers: judged.callers, trusted: judged.trusted,
      accessV2: judged.accessV2(),
      usage,
    }
  })()
  // 조치 지점마다 그 간선을 지운 그래프로 다시 판정해 위협이 닫히는지 확인한다
  addCuts(judgeGraph, threatsV2, { verify: !!opts.verifyCuts, callers, trusted, leftover })

  const inputsSha256 = opts.approvals?.length ? approvalsSha256(opts.approvals) : undefined
  const out: ComputedSnapshot = { datasetDir: dir, datasetSha256: datasetSha256(dir), engineSha256: engineSha256(), ...(inputsSha256 ? { inputsSha256 } : {}), files, ...(hasEa ? { effectiveAccessRows: eaIter } : {}), threatsV2, blast, aggregates: aggregatesOf(files, threatsV2.map(t => ({ category: t.primaryType })), threatsV2), displayText, accessV2 }
  // 사건 기록은 판정이 다 끝난 뒤 별도 단계로 붙인다. 사건이 0 건이면 아무것도 하지 않는다(결과가 지금과 같다)
  if (usage) {
    const withUsage = attachEdgeUsage(access.engine.ix.edges.values(), usage)
    const providerOf = (k: string) => graph.objectsByKey.get(k)?.canonical.provider
    out.logUsage = usage
    const eaUsage: Record<string, EaExercise> = {}
    if (hasEa) for (const r of eaIter()) { const x = eaExerciseOf(r, usage, providerOf); if (x) eaUsage[r.id] = x }
    out.activityUsage = {
      activities: usage.activities,
      windows: usage.windows,
      edges: { with_usage: withUsage, observed_with_usage: [...access.engine.ix.edges.values()].filter(e => e.usage && e.observed).length },
      relations: Object.fromEntries([...usage.relations].sort(([a], [b]) => a.localeCompare(b))),
      // 압축 행에는 denied 가 없어 파일을 다시 흘려 읽는다(id 와 끝점만 쓴다)
      effective_access: eaUsage,
    }
  }
  return out
}

/**
 * 사건 기록 대조가 묻는 파생 접근(usage.ts DerivedQuery). 판정 경로 간선을 게시 근거 찾기와 같은 규칙(hopEdges)으로 판정 그래프 간선에 잇고,
 * 간선 색인(edgeIds)에 있는 간선 id 와, id 로 못 잇는 간선(실행 신원 사슬)의 관계로 옮긴다
 */
export function derivedQuery(judged: Pick<JudgeResult, 'derivedAt'>, g: JudgeGraph, edgeIds: { has(id: string): boolean }): DerivedQuery {
  const find = hopEdges(g)
  return {
    at(account, cap, t) {
      const r = judged.derivedAt(account, cap, t)
      if (!r) return undefined
      const edges = new Set<string>()
      const relations = new Set<string>()
      for (const h of r.hops) for (const e of find(h)) {
        if (e.id && edgeIds.has(e.id)) edges.add(e.id)
        else for (const ref of e.refs ?? []) if (ref.type === 'relation') relations.add(ref.id)
      }
      return { sure: r.sure, edges: [...edges].sort(), relations: [...relations].sort() }
    },
  }
}

/**
 * 위협 「발생」의 열쇠(assemble observed, 명세 5절 규칙 12 「발생(로그로 쓰인 것 확인)」).
 * 사건 기록 대조가 원래 권한으로는 설명 못 하고 파생 접근(연동)으로만, 확실하게(uncertain 아님) 설명한 사건만 본다.
 * 그 사건의 행위자, 수준, 대상으로 파생 접근을 다시 물어(이미 센 표를 찾기만 함) 확실한 답의 연동 지점과 사람으로 판정 행을 고른다.
 * 원래 권한으로 설명된 사건(실행 신원이 사람 계정인 자동화의 그 사람 행위 등)과 불확실한 사건은 쓰지 않는다
 */
export function occurredOf(usage: Pick<LogUsage, 'verdicts'>, judged: Pick<JudgeResult, 'derivedAt'>): Set<string> {
  const out = new Set<string>()
  const asked = new Set<string>()
  for (const v of usage.verdicts) {
    if (v.cls !== 'integration' || v.uncertain || !v.actor) continue
    if (v.capability !== 'read' && v.capability !== 'write' && v.capability !== 'admin') continue
    for (const t of v.asked) {
      // 같은 행위자, 수준, 대상의 사건이 많아도 한 번만 묻는다
      const k = JSON.stringify([v.actor, v.capability, t])
      if (asked.has(k)) continue
      asked.add(k)
      const r = judged.derivedAt(v.actor, v.capability, t)
      if (!r?.sure) continue
      out.add(r.person ? usedKey(r.point, r.person, t) : r.point)
    }
  }
  return out
}

/**
 * 화면이 첫 칸에 쓰는 숫자들. 화면이 전체 그래프를 받지 않아도 그릴 수 있게 미리 센다. findings 는 게시하는 위협(V2)의 대표 유형.
 * threats: 게시하는 위협(V2). 위협 Access Gap 벤 집계 threat_access_gap 을 센다
 */
export function aggregatesOf(files: DatasetFiles, findings: Array<{ category?: string }>, threats: ReadonlyArray<Pick<ThreatV2, 'accessGap'>> = []): Aggregate[] {
  const providerOf = new Map(files.objects.map(o => [o.fixture_key, o.canonical?.provider ?? 'unknown']))
  const countBy = <T>(items: T[], key: (x: T) => string) => items.reduce<Record<string, number>>((acc, x) => { const k = key(x); acc[k] = (acc[k] ?? 0) + 1; return acc }, {})
  const relProvider = (r: FixtureRelation) => {
    const ref = (r as any).canonical?.references
    const from = providerOf.get(String(ref?.source?.value ?? (r as any).from_key ?? '')) ?? 'unknown'
    const to = providerOf.get(String(ref?.target?.value ?? (r as any).to_key ?? '')) ?? 'unknown'
    return `${from}>${to}`
  }
  return [
    { id: 'objects_by_provider', kind: 'count', detail: countBy(files.objects, o => o.canonical?.provider ?? 'unknown') },
    { id: 'relations_by_type', kind: 'count', detail: countBy(files.relations, r => (r as any).canonical?.relation_type ?? (r as any).type ?? 'unknown') },
    { id: 'relations_by_provider_pair', kind: 'count', detail: countBy(files.relations, relProvider) },
    { id: 'findings_by_category', kind: 'count', detail: countBy(findings, f => f.category ?? 'uncategorized') },
    // 위협마다 Access Gap 벤(threatGap.ts)의 사람 수
    { id: 'threat_access_gap', kind: 'summary', detail: gapSummary(threats) },
    { id: 'totals', kind: 'summary', detail: { objects: files.objects.length, relations: files.relations.length, links: files.links.length, findings: findings.length } },
    // 한 동일인 연결 안에 같이 들었지만 같은 사람으로 보지 않는 계정 쌍(이벤트 연결의 같은 사람 판단). 대시보드 행위 흐름이 따로 표시한다
    { id: 'identity_pairs_apart', kind: 'pairs', detail: apartPairs(files.links) },
  ]
}
