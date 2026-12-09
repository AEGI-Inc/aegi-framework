import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const RUNTIME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const TARGET_DIRS = [
  'src',
  'bin',
  'engine/src',
  'engine/scripts/collect',
  'engine/scripts/loader',
  'engine/scripts/standards',
  'engine/scripts/accessRules',
  'engine/scripts/lineage',
  'engine/scripts/threat',
  'engine/scripts/compliance',
  'dashboard/src',
  'dashboard/server',
]

const TARGET_EXTS = new Set(['.ts', '.tsx', '.mjs', '.js', '.cjs'])
const SKIP_PATH_SEGMENTS = ['/perf/', '/apiWatch/', '/fixtures/']
const DATASET_FILE_RE = /\b(objects|relations|links|observations|evidence_links|activities|effective_access|lineage_events)\.json\b/

/**
 * 단독 CLI 커버리지 도구는 대상 데이터셋 파일을 1회 직접 읽으므로 예외 목록으로 관리한다.
 */
const KNOWN_WHOLE_DATASET_READS = new Set([
  'engine/scripts/collect/coverage/run.ts:main',
])

export interface PatternFinding {
  file: string
  line: number
  shape: string
  message: string
}

function collectSourceFiles(rootDir: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      const rel = path.relative(rootDir, full).replaceAll('\\', '/')
      if (ent.isDirectory()) {
        walk(full)
        continue
      }
      if (!TARGET_EXTS.has(path.extname(ent.name))) continue
      if (ent.name.includes('.test.')) continue
      if (SKIP_PATH_SEGMENTS.some(seg => `/${rel}`.includes(seg))) continue
      out.push(rel)
    }
  }
  for (const d of TARGET_DIRS) walk(path.join(rootDir, d))
  return out.sort()
}

function enclosingFunctionName(node: ts.Node, sf: ts.SourceFile): string {
  let cur: ts.Node | undefined = node.parent
  while (cur) {
    if (ts.isFunctionDeclaration(cur) && cur.name) return cur.name.text
    if (ts.isMethodDeclaration(cur) && cur.name) return cur.name.getText(sf)
    if (
      ts.isVariableDeclaration(cur) &&
      ts.isIdentifier(cur.name) &&
      cur.initializer &&
      (ts.isArrowFunction(cur.initializer) || ts.isFunctionExpression(cur.initializer))
    ) {
      return cur.name.text
    }
    cur = cur.parent
  }
  return '<top>'
}

function checkExceptionComment(lines: string[], zeroBasedLine: number): 'ok' | 'empty_reason' | 'none' {
  if (zeroBasedLine <= 0) return 'none'
  const prev = lines[zeroBasedLine - 1] ?? ''
  const m = /^\s*\/\/\s*large-data-ok:(.*)$/.exec(prev)
  if (!m) return 'none'
  return m[1]!.trim().length > 0 ? 'ok' : 'empty_reason'
}

export function scanLargeDataPatterns(file: string, sourceText: string): PatternFinding[] {
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true)
  const lines = sourceText.split(/\r?\n/)
  const findings: PatternFinding[] = []
  const seen = new Set<string>()

  const record = (node: ts.Node, shape: string, skipKnownCheck = false) => {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    const lineNum = pos.line + 1
    const key = `${lineNum}:${shape}`
    if (seen.has(key)) return
    seen.add(key)

    if (skipKnownCheck) {
      const fn = enclosingFunctionName(node, sf)
      if (KNOWN_WHOLE_DATASET_READS.has(`${file}:${fn}`)) return
    }

    const commentState = checkExceptionComment(lines, pos.line)
    if (commentState === 'ok') return

    const detail =
      commentState === 'empty_reason'
        ? `${shape} (// large-data-ok: 이유가 비어 있습니다)`
        : shape
    findings.push({
      file,
      line: lineNum,
      shape,
      message: `${file}:${lineNum} ${detail} — 큰 데이터에서 스택·문자열 한도를 넘을 수 있습니다. 반복문으로 바꾸거나, 크기가 작게 고정이면 윗줄에 // large-data-ok: <이유>`,
    })
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression
      const hasSpread = node.arguments.some(a => ts.isSpreadElement(a))
      if (hasSpread && ts.isPropertyAccessExpression(expr)) {
        const method = expr.name.text
        const obj = expr.expression.getText(sf)
        if (method === 'push' || method === 'unshift' || method === 'splice' || method === 'concat' || (obj === 'Object' && method === 'assign')) {
          record(node, `${expr.getText(sf)}(...a)`)
        } else if (obj === 'Math' && (method === 'max' || method === 'min')) {
          record(node, `Math.${method}(...a)`)
        } else if (obj === 'String' && method === 'fromCharCode') {
          record(node, 'String.fromCharCode(...a)')
        }
      }
      if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'apply' && node.arguments.length >= 2) {
        record(node, `${expr.getText(sf)}(thisArg, arr)`)
      }
      const name = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isIdentifier(expr) ? expr.text : ''
      const fileArg = node.arguments[0]
      if ((name === 'readFileSync' || name === 'readFile') && fileArg && DATASET_FILE_RE.test(fileArg.getText(sf))) {
        record(node, 'readFile(<dataset>.json)', true)
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return findings
}

test('자체 시험: 금지 모양 탐지, 예외 주석 통과, 빈 이유 주석 실패', () => {
  const badSamples = [
    'const x: number[] = []; x.push(...items)',
    'const x: number[] = []; x.unshift(...items)',
    'const x: number[] = []; x.splice(0, 0, ...items)',
    'const m = Math.max(...nums)',
    'const x = [].concat(...lists)',
    'const x = Object.assign({}, ...rows)',
    'const m = Math.min(...nums)',
    'const s = String.fromCharCode(...codes)',
    'fn.apply(null, args)',
    "const objs = JSON.parse(fs.readFileSync(path.join(dir, 'objects.json'), 'utf8'))",
    "const raw = await fs.promises.readFile(path.join(dir, 'relations.json'), 'utf8'); const relations = JSON.parse(raw)",
  ]
  for (const sample of badSamples) {
    const hits = scanLargeDataPatterns('sample.ts', sample)
    assert.equal(hits.length, 1, `탐지 실패: ${sample}`)
    assert.match(hits[0]!.message, /^sample\.ts:\d+ .+ — 큰 데이터에서 스택·문자열 한도를 넘을 수 있습니다\./)
  }

  const okWithReason = [
    '// large-data-ok: 최대 3개 상수만 비교한다',
    'const m = Math.max(...[1, 2, 3])',
  ].join('\n')
  assert.equal(scanLargeDataPatterns('sample.ts', okWithReason).length, 0)

  const emptyReason = [
    '// large-data-ok:   ',
    'const m = Math.max(...nums)',
  ].join('\n')
  const emptyHits = scanLargeDataPatterns('sample.ts', emptyReason)
  assert.equal(emptyHits.length, 1)
  assert.match(emptyHits[0]!.message, /이유가 비어 있습니다/)
})

test('대상 코드베이스에 대용량 위험 코드 모양이 없다', () => {
  const files = collectSourceFiles(RUNTIME_DIR)
  assert.ok(files.length > 0, '대상 소스 파일을 찾지 못했다')
  const allFindings: PatternFinding[] = []
  for (const rel of files) {
    const src = fs.readFileSync(path.join(RUNTIME_DIR, rel), 'utf8')
    allFindings.push(...scanLargeDataPatterns(rel, src))
  }
  assert.equal(
    allFindings.length,
    0,
    allFindings.map(f => f.message).join('\n'),
  )
})
