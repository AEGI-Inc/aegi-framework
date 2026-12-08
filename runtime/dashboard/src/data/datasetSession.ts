import type { RawDataset } from './datasetStore'
import { hasLocalServer } from '../demoMode'
import { setDetailSnapshot } from './detail'

export type LoginOutcome = { ok: true } | { ok: false; message: string }
export type BootstrapResult = 'ready' | 'password'
const UNAVAILABLE = '최신 실측 데이터가 아직 올라가 있지 않습니다.'
const CONNECTION = '실측 데이터를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
const MAX_SNAPSHOT_RETRIES = 3
const BUNDLE_KEYS = ['manifest', 'objects', 'relations', 'links', 'observations', 'evidence_links'] as const

const PART_ORDER = [
  'objects',
  'relations',
  'links',
  'observations',
  'evidence_links',
  'effective_access',
  'findings',
  'blast_summary',
  'access_table',
] as const

const PART_LABEL: Record<string, string> = {
  objects: '객체',
  relations: '관계',
  links: '연결',
  observations: '관찰',
  evidence_links: '증거',
  effective_access: '접근',
  findings: '위협',
  blast_summary: '피해 범위',
  access_table: '접근 표',
}

interface ViewManifestResponse {
  format: string
  snapshot_id: string
  parts: Record<string, { count: number; page_size: number; max_limit: number }>
  small: Record<string, unknown>
}

/** 최신 실측만 등록한다. 로그인이나 로딩 실패 시 다른 데이터로 대체하지 않는다. */
export function createDatasetSession(
  local: RawDataset | null,
  register: (data: RawDataset) => void,
  request: typeof fetch,
  onProgress?: (text: string) => void,
) {
  let problem: string | undefined

  async function receive(): Promise<boolean> {
    try {
      const bundle = await request('/api/measured/dataset-v2', { credentials: 'same-origin', cache: 'no-store' })
      if (bundle.status !== 413) {
        if (bundle.status === 401) { problem = undefined; return false }
        if (!bundle.ok || !(bundle.headers.get('content-type') ?? '').includes('application/json')) {
          problem = UNAVAILABLE
          return false
        }
        const data = await bundle.json() as RawDataset & { variant?: string }
        if (data.variant !== 'v2' || BUNDLE_KEYS.some(key => data[key] === undefined) ||
            !Array.isArray(data.objects) || (!data.objects.length && !hasLocalServer())) {
          problem = UNAVAILABLE
          return false
        }
        const snapshotId = (data.derived as { snapshot_id?: unknown } | undefined)?.snapshot_id
        setDetailSnapshot(typeof snapshotId === 'string' ? snapshotId : '')
        register(data)
        problem = undefined
        return true
      }
      for (let attempt = 0; attempt < MAX_SNAPSHOT_RETRIES; attempt++) {
        onProgress?.('실측 데이터 목록 확인 중…')
        const mRes = await request('/api/measured/view/manifest', { credentials: 'same-origin', cache: 'no-store' })
        if (mRes.status === 401) { problem = undefined; return false }
        if (!mRes.ok || !(mRes.headers.get('content-type') ?? '').includes('application/json')) {
          problem = UNAVAILABLE
          return false
        }
        const manifestBody = await mRes.json() as ViewManifestResponse
        if (manifestBody.format !== 'aegi-view/v1' || !manifestBody.snapshot_id || !manifestBody.parts || !manifestBody.small) {
          problem = UNAVAILABLE
          return false
        }

        const collected: Record<string, unknown[]> = {}
        let snapshotChanged = false

        const progressState: Record<string, string> = {}
        const emitProgress = (part: string, done: number, total: number) => {
          const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100
          progressState[part] = `${PART_LABEL[part] ?? part} ${pct}%`
          const summary = ['objects', 'relations']
            .filter(p => (manifestBody.parts[p]?.count ?? 0) > 0)
            .map(p => progressState[p] ?? `${PART_LABEL[p]} 0%`)
            .join(' · ')
          onProgress?.(`실측 데이터 불러오는 중… ${summary || progressState[part]}`)
        }

        for (const part of PART_ORDER) {
          const spec = manifestBody.parts[part]
          const total = spec?.count ?? 0
          const pageSize = spec?.page_size ?? 5000
          const items: unknown[] = []
          collected[part] = items
          if (total <= 0) continue

          let after: number | undefined = part === 'access_table' ? undefined : -1
          for (let offset = 0; offset < total; ) {
            const cursor = after === undefined ? '' : `&after=${after}`
            const url = `/api/measured/view/part?name=${encodeURIComponent(part)}&snapshot=${encodeURIComponent(manifestBody.snapshot_id)}&offset=${offset}&limit=${pageSize}${cursor}`
            const pRes = await request(url, { credentials: 'same-origin', cache: 'no-store' })
            if (pRes.status === 401) { problem = undefined; return false }
            if (pRes.status === 409) {
              snapshotChanged = true
              break
            }
            if (!pRes.ok || !(pRes.headers.get('content-type') ?? '').includes('application/json')) {
              problem = UNAVAILABLE
              return false
            }
            const page = await pRes.json() as { items?: unknown[]; next_after?: number }
            if (!Array.isArray(page.items) || !page.items.length || page.items.length > total - offset) {
              problem = UNAVAILABLE
              return false
            }
            for (const item of page.items) items.push(item)
            emitProgress(part, items.length, total)
            offset += page.items.length
            after = page.next_after
          }
          if (snapshotChanged) break
        }

        if (snapshotChanged) continue

        const small = manifestBody.small
        const objects = collected.objects
        if (!objects.length && !hasLocalServer()) {
          problem = UNAVAILABLE
          return false
        }

        const accessTableEntries = collected.access_table as Array<{ target: string; rows: unknown[] }>
        const accessTableMeta = small.access_table_meta as Record<string, unknown> | undefined
        const effectiveAccessMeta = small.effective_access_meta as Record<string, unknown> | undefined

        const raw: RawDataset = {
          manifest: small.manifest,
          objects,
          relations: collected.relations,
          links: collected.links,
          observations: collected.observations,
          evidence_links: collected.evidence_links,
          ...(small.coverage !== undefined ? { coverage: small.coverage } : {}),
          ...(effectiveAccessMeta ? { effective_access: { ...effectiveAccessMeta, rows: collected.effective_access } } : {}),
          ...(small.latest_collected_by_provider ? { latest_collected_by_provider: small.latest_collected_by_provider as Record<string, string> } : {}),
          derived: {
            snapshot_id: manifestBody.snapshot_id,
            findings: collected.findings,
            blast_radius: collected.blast_summary,
            aggregates: small.aggregates ?? {},
            ...(small.display_text !== undefined ? { display_text: small.display_text } : {}),
            ...(accessTableMeta ? {
              access_table: {
                ...accessTableMeta,
                targets: Object.fromEntries(accessTableEntries.map(e => [e.target, e.rows])),
              },
            } : {}),
          },
        }

        setDetailSnapshot(manifestBody.snapshot_id)
        register(raw)
        problem = undefined
        return true
      }

      problem = CONNECTION
      return false
    } catch {
      problem = CONNECTION
      return false
    }
  }

  return {
    get problem() { return problem },
    async bootstrap(): Promise<BootstrapResult> {
      if (local) { register(local); return 'ready' }
      return await receive() ? 'ready' : 'password'
    },
    async login(password: string): Promise<LoginOutcome> {
      let res: Response
      try {
        res = await request('/api/measured/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
      } catch { return { ok: false, message: '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.' } }
      if (res.status === 401) return { ok: false, message: '비밀번호가 맞지 않습니다.' }
      if (res.status === 503 || !(res.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, message: '실측 데이터 서버 설정이 아직 끝나지 않았습니다.' }
      if (!res.ok) return { ok: false, message: `로그인하지 못했습니다 (${res.status}).` }
      return await receive() ? { ok: true } : { ok: false, message: problem ?? CONNECTION }
    },
  }
}
