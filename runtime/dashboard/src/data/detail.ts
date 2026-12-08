import { useEffect, useState } from 'react'
import type { FixtureObject } from '../model/object'
import type { EvidenceObservation, FindingEvidenceLink } from '../model/evidence'
import type { CredentialBlast } from '../blast-radius/useBlastRadii'

export interface ObjectDetailEntry {
  object: FixtureObject
  observations: EvidenceObservation[]
  evidenceLinks: FindingEvidenceLink[]
}

const MAX_OBJECT_CACHE = 500
const MAX_BLAST_CACHE = 50

let currentSnapshot = ''
const objectCache = new Map<string, ObjectDetailEntry>()
const blastCache = new Map<string, CredentialBlast>()

export function setDetailSnapshot(snapshotId: string): void {
  if (snapshotId === currentSnapshot) return
  clearDetailCache()
  currentSnapshot = snapshotId
}

function lruSet<V>(cache: Map<string, V>, key: string, value: V, max: number): void {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, value)
  if (cache.size > max) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

function lruGet<V>(cache: Map<string, V>, key: string): V | undefined {
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
  }
  return hit
}

export function clearDetailCache(): void {
  currentSnapshot = ''
  objectCache.clear()
  blastCache.clear()
}

export function isSkeletonObject(obj: FixtureObject | undefined): boolean {
  return !!obj && obj.canonical.source === undefined
}

export async function fetchObjectDetail(
  keys: string[],
  request: typeof fetch = (...args) => fetch(...args),
): Promise<Map<string, ObjectDetailEntry>> {
  const snapshot = currentSnapshot
  const unique = [...new Set(keys)].filter(Boolean)
  const result = new Map<string, ObjectDetailEntry>()
  const missing: string[] = []

  for (const k of unique) {
    const hit = lruGet(objectCache, k)
    if (hit) result.set(k, hit)
    else missing.push(k)
  }

  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50)
    const params = new URLSearchParams(chunk.map(key => ['key', key]))
    if (snapshot) params.set('snapshot', snapshot)
    const res = await request(`/api/measured/view/object?${params}`, { credentials: 'same-origin', cache: 'no-store' })
    if (!res.ok) throw new Error(`object detail failed: ${res.status}`)
    const body = await res.json() as {
      snapshot_id?: string
      objects?: FixtureObject[]
      observations?: EvidenceObservation[]
      evidence_links?: FindingEvidenceLink[]
    }
    if (currentSnapshot !== snapshot || (snapshot && body.snapshot_id !== snapshot)) throw new Error('snapshot_changed')
    const obsList = body.observations ?? []
    const evList = body.evidence_links ?? []
    const endpointKey = (ep: unknown): string | undefined =>
      typeof ep === 'string' ? ep : (ep && typeof ep === 'object' && 'id' in ep ? String((ep as { id: unknown }).id) : undefined)
    for (const obj of body.objects ?? []) {
      const k = obj.fixture_key
      const entry: ObjectDetailEntry = {
        object: obj,
        observations: obsList.filter(o => o.objectKeys?.includes(k)),
        evidenceLinks: evList.filter(e => endpointKey(e.from) === k || endpointKey(e.to) === k),
      }
      lruSet(objectCache, k, entry, MAX_OBJECT_CACHE)
      result.set(k, entry)
    }
  }

  return result
}

export function useObjectDetail(
  key: string | undefined,
  fallback?: FixtureObject,
): { detail: ObjectDetailEntry | undefined; loading: boolean; error: boolean } {
  const needsFetch = !!key && isSkeletonObject(fallback)
  const cached = key ? lruGet(objectCache, key) : undefined
  const stateKey = key && `${currentSnapshot}\0${key}`
  const [state, setState] = useState<{ key?: string; detail?: ObjectDetailEntry; loading: boolean; error: boolean }>({
    key: stateKey,
    detail: cached,
    loading: needsFetch && !cached,
    error: false,
  })

  useEffect(() => {
    if (!key || !needsFetch) {
      setState({ key: stateKey, detail: undefined, loading: false, error: false })
      return
    }
    const hit = lruGet(objectCache, key)
    if (hit) {
      setState({ key: stateKey, detail: hit, loading: false, error: false })
      return
    }
    let cancelled = false
    setState({ key: stateKey, detail: undefined, loading: true, error: false })
    fetchObjectDetail([key])
      .then(map => {
        if (!cancelled) setState({ key: stateKey, detail: map.get(key), loading: false, error: false })
      })
      .catch(() => {
        if (!cancelled) setState({ key: stateKey, detail: undefined, loading: false, error: true })
      })
    return () => { cancelled = true }
  }, [key, needsFetch, stateKey])

  return { detail: state.key === stateKey ? state.detail : undefined, loading: state.key === stateKey ? state.loading : needsFetch, error: state.key === stateKey ? state.error : false }
}

export function isSummaryBlast(c: CredentialBlast | undefined): boolean {
  return !!c && c.token.nodeCount !== undefined
}

export async function fetchBlastRadius(
  credentialKey: string,
  request: typeof fetch = (...args) => fetch(...args),
): Promise<CredentialBlast | null> {
  const snapshot = currentSnapshot
  const hit = lruGet(blastCache, credentialKey)
  if (hit) return hit
  const params = new URLSearchParams({ key: credentialKey })
  if (snapshot) params.set('snapshot', snapshot)
  const res = await request(`/api/measured/view/blast?${params}`, { credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) throw new Error(`blast detail failed: ${res.status}`)
  const body = await res.json() as { snapshot_id?: string; blast?: CredentialBlast | null }
  if (currentSnapshot !== snapshot || (snapshot && body.snapshot_id !== snapshot)) throw new Error('snapshot_changed')
  if (body.blast) lruSet(blastCache, credentialKey, body.blast, MAX_BLAST_CACHE)
  return body.blast ?? null
}

export function useBlastRadius(
  credentialKey: string | undefined,
  fallback?: CredentialBlast,
): { blast: CredentialBlast | undefined; loading: boolean; error: boolean } {
  const needsFetch = !!credentialKey && isSummaryBlast(fallback)
  const cached = credentialKey ? lruGet(blastCache, credentialKey) : undefined
  const stateKey = credentialKey && `${currentSnapshot}\0${credentialKey}`
  const [state, setState] = useState<{ key?: string; blast?: CredentialBlast; loading: boolean; error: boolean }>({
    key: stateKey,
    blast: cached ?? fallback,
    loading: needsFetch && !cached,
    error: false,
  })

  useEffect(() => {
    if (!credentialKey || !needsFetch) {
      setState({ key: stateKey, blast: fallback, loading: false, error: false })
      return
    }
    const hit = lruGet(blastCache, credentialKey)
    if (hit) {
      setState({ key: stateKey, blast: hit, loading: false, error: false })
      return
    }
    let cancelled = false
    setState({ key: stateKey, blast: fallback, loading: true, error: false })
    fetchBlastRadius(credentialKey)
      .then(blast => {
        if (!cancelled) setState({ key: stateKey, blast: blast ?? fallback, loading: false, error: false })
      })
      .catch(() => {
        if (!cancelled) setState({ key: stateKey, blast: fallback, loading: false, error: true })
      })
    return () => { cancelled = true }
  }, [credentialKey, needsFetch, fallback, stateKey])

  return {
    blast: state.key === stateKey ? (state.blast ?? fallback) : fallback,
    loading: state.key === stateKey ? state.loading : needsFetch,
    error: state.key === stateKey ? state.error : false,
  }
}
