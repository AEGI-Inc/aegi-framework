import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'

const RUNTIME_DIR = path.resolve(import.meta.dirname, '..')
const DASHBOARD_INDEX = path.join(RUNTIME_DIR, 'dashboard', 'index.html')
const WEB_INDEX = path.join(RUNTIME_DIR, 'web', 'index.html')
const TOKENS_CSS = path.join(RUNTIME_DIR, 'dashboard', 'src', 'styles', 'tokens.css')

// 문서 링크(<a href>)나 SaaS·AI 제공자·Splunk 주소를 만드는 코드가 위 6종 패턴에 걸릴 경우 파일 단위로 허용한다.
// 현재 dashboard/src 와 web 아래에서는 6종 패턴에 걸리는 허용 파일이 없다.
const ALLOWED_EXTERNAL_ASSET_FILES = new Set<string>([])

const EXTERNAL_PATTERNS: Array<{ kind: string; re: RegExp }> = [
  { kind: 'script-src', re: /<script[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']+/gi },
  { kind: 'link-href', re: /<link[^>]*\bhref\s*=\s*["']https?:\/\/[^"']+/gi },
  { kind: 'css-url', re: /(?<![A-Za-z0-9_])url\(\s*["']?https?:\/\/[^)"']+/gi },
  { kind: 'css-import', re: /@import\s+(?:url\(\s*)?["']?https?:\/\/[^"');\s]+/gi },
  { kind: 'img-src', re: /<img[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']+/gi },
  { kind: 'fetch-url', re: /\bfetch\(\s*["'`]https?:\/\/[^"'`)]+/gi },
]

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(full, out)
    else if (/\.(html|css|ts|tsx|js|mjs|svg|json)$/i.test(ent.name)) out.push(full)
  }
  return out
}

test('dashboard/index.html, web/index.html, dashboard/src, web 아래에 실행 중 외부 자산/요청 주소가 없다', () => {
  const filesToScan = [
    DASHBOARD_INDEX,
    WEB_INDEX,
    ...walkFiles(path.join(RUNTIME_DIR, 'dashboard', 'src')),
    ...walkFiles(path.join(RUNTIME_DIR, 'web')),
  ]
  const uniqueFiles = [...new Set(filesToScan)]
  const hits: string[] = []

  for (const file of uniqueFiles) {
    const rel = path.relative(RUNTIME_DIR, file).replace(/\\/g, '/')
    if (ALLOWED_EXTERNAL_ASSET_FILES.has(rel)) continue
    const content = fs.readFileSync(file, 'utf8')
    for (const { kind, re } of EXTERNAL_PATTERNS) {
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(content)) !== null) {
        hits.push(`${rel} [${kind}]: ${m[0]}`)
      }
    }
  }

  assert.deepStrictEqual(hits, [])
})

test('두 index.html 과 tokens.css 가 cdn.jsdelivr.net 을 쓰지 않고 시스템 글꼴 목록을 쓴다', () => {
  const expectedFont = '"Pretendard", "Pretendard Variable", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "맑은 고딕", "Segoe UI", sans-serif'
  const dashHtml = fs.readFileSync(DASHBOARD_INDEX, 'utf8')
  const webHtml = fs.readFileSync(WEB_INDEX, 'utf8')
  const tokensCss = fs.readFileSync(TOKENS_CSS, 'utf8')

  assert.ok(!dashHtml.includes('cdn.jsdelivr.net'), 'dashboard/index.html still references cdn.jsdelivr.net')
  assert.ok(!webHtml.includes('cdn.jsdelivr.net'), 'web/index.html still references cdn.jsdelivr.net')
  assert.ok(dashHtml.includes(expectedFont), 'dashboard/index.html missing system font list')
  assert.ok(webHtml.includes(expectedFont) || webHtml.includes('Apple SD Gothic Neo'), 'web/index.html missing system font list')
  assert.ok(tokensCss.includes(expectedFont), 'tokens.css missing system font list')
})
