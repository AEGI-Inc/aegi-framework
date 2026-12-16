import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const RUNTIME_DIR = path.resolve(import.meta.dirname, '..')
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
const EXTS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx']

function resolveLocal(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const ext of EXTS) {
    const p = base + ext
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
  }
  for (const ext of EXTS.slice(1)) {
    const p = path.join(base, `index${ext}`)
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
  }
  return null
}

function collectRuntimeGraph(entries: string[]) {
  const visited = new Set<string>()
  const externalImports: Array<{ file: string; pkg: string }> = []
  const queue = entries.map(e => path.resolve(RUNTIME_DIR, e))

  while (queue.length) {
    const file = queue.pop()!
    if (visited.has(file)) continue
    visited.add(file)
    const code = fs.readFileSync(file, 'utf8')
    // type-only import (`import type ...`) 는 런타임 의존성이 아니다
    for (const m of code.matchAll(IMPORT_RE)) {
      const full = m[0]
      if (/^(?:import|export)\s+type\b/.test(full)) continue
      const spec = m[1] ?? m[2]
      if (!spec || spec.startsWith('node:')) continue
      const local = resolveLocal(file, spec)
      if (local) {
        queue.push(local)
      } else {
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!
        externalImports.push({ file: path.relative(RUNTIME_DIR, file), pkg })
      }
    }
  }
  return { visited, externalImports }
}

test('bin/aegi.ts 및 서버 데이터 저장소의 런타임 import 그래프는 react 등 devDependencies 에 의존하지 않는다', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(RUNTIME_DIR, 'package.json'), 'utf8')) as {
    devDependencies?: Record<string, string>
  }
  const devDeps = new Set(Object.keys(pkg.devDependencies ?? {}))
  const { externalImports } = collectRuntimeGraph([
    'bin/aegi.ts',
    'dashboard/server/snapshotGraph.ts',
    'dashboard/server/graphTools.ts',
    'dashboard/src/data/datasetStore.ts',
  ])
  const bad = externalImports.filter(e => devDeps.has(e.pkg))
  assert.deepEqual(bad, [], `프로덕션 런타임이 devDependencies 를 불러옵니다: ${JSON.stringify(bad)}`)

  // datasetStore.ts 도 직접 import 가능해야 한다
  const store = await import('../dashboard/src/data/datasetStore.ts')
  assert.equal(typeof store.buildGraphStoreV2, 'function')
})
