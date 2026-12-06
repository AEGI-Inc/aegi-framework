// Cross-SaaS 연결 판정 간선 투영 — 정본은 aegi-knowledge schema/ontology/crosswalk.yaml (ontology:sync -> CROSSWALK_CROSS_SAAS_FIELDS)
//
// 별도 하드코딩 표를 두지 않고 crosswalk.yaml 의 kind(tenant_pointer, request_host, credential_endpoint, workload_federation)
// 규칙을 그대로 읽어 표준 JudgeGraph 간선(실행 신원, 데이터 흐름, 호출)으로 투영한다.
import type { GraphStoreV2 } from '../../model/graph'
import type { FixtureObject } from '../../model/object'
import type { JudgeGraph } from './judge'
import { linkPairGrade } from '../v2/identity'
import {
  CROSSWALK_CROSS_SAAS_FIELDS,
  type CrosswalkCrossSaasField,
  type CrosswalkTransform,
} from '../../ontology/generated'

type Props = Record<string, unknown>

const INACTIVE_STATES = new Set(['suspended', 'deprovisioned', 'inactive', 'disabled', 'deleted', 'locked'])

const propsOf = (o: FixtureObject): Props => (o.canonical.properties ?? {}) as Props

function displayNameOf(o: FixtureObject): string {
  const meta = o.fixture_meta?.display_name
  if (typeof meta === 'string' && meta) return meta
  const p = propsOf(o)
  for (const k of ['displayName', 'display_name', 'name']) {
    if (typeof p[k] === 'string' && p[k]) return p[k] as string
  }
  return ''
}

function matchesWhere(o: FixtureObject, field: CrosswalkCrossSaasField): boolean {
  const want = field.where?.self?.property
  if (!want) return true
  const p = propsOf(o)
  for (const [k, expected] of Object.entries(want)) {
    const actual = Object.hasOwn(p, k) ? p[k] : p[Object.keys(p).find(x => x.toLowerCase() === k.toLowerCase()) ?? '']
    if (String(actual ?? '').toLowerCase() !== String(expected).toLowerCase()) return false
  }
  return true
}

function isAccountActive(o: FixtureObject): boolean {
  const p = propsOf(o)
  const state = String(p.account_state ?? p.status ?? '').toLowerCase()
  if (state) return !INACTIVE_STATES.has(state)
  if (p.accountEnabled === false || p.suspended === true || p.active === false || p.isActive === false || p.IsActive === false) return false
  return true
}

function readPath(o: FixtureObject, path: string): unknown {
  const dot = path.indexOf('.')
  if (dot < 0) return undefined
  const root = path.slice(0, dot)
  let cur: unknown = root === 'properties'
    ? o.canonical.properties
    : root === 'identifiers'
      ? o.canonical.identifiers
      : undefined
  for (const part of path.slice(dot + 1).split('.')) {
    if (typeof cur === 'string' && part.toLowerCase() === 'host') {
      try { cur = new URL(cur).hostname } catch { cur = cur.includes('://') ? undefined : cur.split('/')[0] }
      continue
    }
    if (!cur || typeof cur !== 'object') return undefined
    const rec = cur as Props
    if (Object.hasOwn(rec, part)) {
      cur = rec[part]
    } else {
      // 대소문자 변형(Endpoint vs endpoint, data_source vs dataSource)도 허용
      const alt = Object.keys(rec).find(k => k.toLowerCase() === part.toLowerCase())
      cur = alt ? rec[alt] : undefined
    }
  }
  return cur
}

function applyTransforms(raw: unknown, transforms?: readonly CrosswalkTransform[]): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  let v = String(raw).trim()
  for (const t of transforms ?? []) {
    if (typeof t === 'object' && 'strip_suffix' in t) {
      v = v.toLowerCase().endsWith(t.strip_suffix.toLowerCase()) ? v.slice(0, v.length - t.strip_suffix.length) : v
    } else if (typeof t === 'object' && 'require_suffix' in t) {
      v = v.toLowerCase().endsWith(t.require_suffix.toLowerCase()) ? v.slice(0, v.length - t.require_suffix.length) : ''
    } else if (typeof t === 'object' && 'map' in t) {
      const hit = t.map[v] ?? t.map[v.toLowerCase()]
      v = hit !== undefined ? String(hit) : ''
    } else if (typeof t === 'object' && 'const' in t) {
      v = String(t.const)
    } else if (t === 'url_host') {
      try {
        v = new URL(v).hostname
      } catch {
        // 이미 host 문자열만 들어 있는 경우(예: Endpoint.host)는 그대로 통과
        v = v.includes('://') ? '' : v.split('/')[0]
      }
    } else if (t === 'oidc_github_repo') {
      const m = /^repo:([^:]+):/i.exec(v)
      v = m ? m[1] : ''
    } else if (t === 'email_domain') {
      v = v.includes('@') ? v.split('@')[1] : ''
    } else if (typeof t === 'object' && 'path_segment_after' in t) {
      const parts = v.split('/')
      const i = parts.indexOf(t.path_segment_after)
      v = i >= 0 && i + 1 < parts.length ? parts[i + 1] : ''
    }
    if (!v) return null
  }
  return v.trim().toLowerCase() || null
}

/**
 * crosswalk.yaml 규칙(CROSSWALK_CROSS_SAAS_FIELDS)을 JudgeGraph 간선으로 투영하는 단일 투영기.
 * 새 Cross-SaaS 연결을 추가할 때는 aegi-knowledge/schema/ontology/crosswalk.yaml 만 수정하고 ontology:sync 를 실행한다.
 */
class CrosswalkEdgeProjector {
  private readonly repoByFullName = new Map<string, FixtureObject>()

  constructor(
    private readonly graph: GraphStoreV2,
    private readonly g: JudgeGraph,
    private readonly fields: readonly CrosswalkCrossSaasField[] = CROSSWALK_CROSS_SAAS_FIELDS,
  ) {
    for (const r of this.objectsOf('github', 'Repository')) {
      const p = propsOf(r)
      const fn = String(p.full_name ?? p.fullName ?? p.name ?? '').trim().toLowerCase()
      if (fn) this.repoByFullName.set(fn, r)
    }
  }

  projectAll(): void {
    for (const field of this.fields) {
      switch (field.kind) {
        case 'workload_federation':
          this.projectWorkloadFederation(field)
          break
        case 'credential_endpoint':
        case 'request_host':
          this.projectEndpointToIdentities(field)
          break
        case 'tenant_pointer':
          this.projectTenantPointer(field)
          break
      }
    }
    this.projectGwsDelegateSspr()
  }

  private objectsOf(provider: string, objectType: string): FixtureObject[] {
    return (this.graph.objectsByProvider.get(provider) ?? []).filter(o => o.canonical.object_type === objectType)
  }

  private hasEdge(kind: JudgeGraph['edges'][number]['kind'], from: string, to: string): boolean {
    return this.g.edges.some(e => e.kind === kind && e.from === from && e.to === to)
  }

  private promoteAuto(key: string): void {
    const n = this.g.nodes[key]
    if (n && n.kind !== 'auto') this.g.nodes[key] = { ...n, kind: 'auto', cls: undefined }
  }

  private refFor(field: CrosswalkCrossSaasField) {
    return [{ type: 'model', id: `${field.provider}.${field.object_type}.${field.path.replace(/^properties\./, '')}` }]
  }

  /** 대상 SaaS 에서 외부 엔드포인트/커넥터가 실행 신원으로 쓸 수 있는 활성 서비스 신원 목록 */
  private targetIdentities(provider: string): FixtureObject[] {
    if (provider === 'microsoft') {
      const tenantKey = this.objectsOf('microsoft', 'Tenant')[0]?.fixture_key
      if (!tenantKey) return []
      return this.objectsOf('microsoft', 'ServicePrincipal').filter(sp => {
        const isMsGraph = propsOf(sp).appId === '00000003-0000-0000-c000-000000000000'
        return !isMsGraph && this.g.edges.some(e => e.kind === '권한' && e.from === sp.fixture_key && e.to === tenantKey)
      })
    }
    if (provider === 'slack') {
      return [...this.objectsOf('slack', 'App'), ...this.objectsOf('slack', 'Bot')]
        .filter(o => this.g.edges.some(e => e.kind === '권한' && e.from === o.fixture_key))
    }
    if (provider === 'snowflake') {
      return this.objectsOf('snowflake', 'User').filter(o => {
        if (!isAccountActive(o)) return false
        const t = String(propsOf(o).type ?? propsOf(o).user_type ?? propsOf(o).userType ?? '').toUpperCase()
        return t === 'SERVICE' || t === 'LEGACY_SERVICE'
      })
    }
    if (provider === 'onepassword') {
      return this.objectsOf('onepassword', 'ServiceAccount')
    }
    return []
  }

  /** workload_federation (OIDC WIF): subject "repo:ORG/REPO:..." -> github.Repository --실행 신원--> 대상 계정 */
  private projectWorkloadFederation(field: CrosswalkCrossSaasField): void {
    if (field.to.provider !== 'github') return
    if (!field.transform?.includes('oidc_github_repo')) return
    if (field.provider === 'microsoft' && field.object_type === 'FederatedIdentityCredential') return // vendorEdges.ts addM365VendorEdges 가 Application->SP 해석까지 처리
    for (const obj of this.objectsOf(field.provider, field.object_type)) {
      if (!isAccountActive(obj) || !matchesWhere(obj, field)) continue
      const matched = applyTransforms(readPath(obj, field.path), field.transform)
      if (!matched) continue
      const repo = this.repoByFullName.get(matched)
      if (!repo || this.hasEdge('실행 신원', repo.fixture_key, obj.fixture_key)) continue
      this.g.edges.push({
        kind: '실행 신원',
        from: repo.fixture_key,
        to: obj.fixture_key,
        refs: this.refFor(field),
        revocable: true,
      })
    }
  }

  /** credential_endpoint / request_host: 외부 엔드포인트 -> 대상 SaaS 신원 */
  private projectEndpointToIdentities(field: CrosswalkCrossSaasField): void {
    const targets = this.targetIdentities(field.to.provider)
    if (!targets.length) return
    for (const obj of this.objectsOf(field.provider, field.object_type)) {
      const matched = applyTransforms(readPath(obj, field.path), field.transform)
      if (!matched) continue
      this.promoteAuto(obj.fixture_key)
      for (const tgt of targets) {
        if (this.hasEdge('실행 신원', obj.fixture_key, tgt.fixture_key)) continue
        this.g.edges.push({
          kind: '실행 신원',
          from: obj.fixture_key,
          to: tgt.fixture_key,
          chainUnsure: ['endpoint_host_match'],
          refs: this.refFor(field),
          revocable: true,
        })
      }
    }
  }

  /** tenant_pointer: DataConnector 데이터 흐름 & RovoConnector 실행 신원 */
  private projectTenantPointer(field: CrosswalkCrossSaasField): void {
    // 1) Gemini DataConnector -> 원본 SaaS 내용 객체(최대 2건)에서 데이터 흐름 투영
    if (field.provider === 'gcp' && (field.object_type === 'DataConnector' || field.object_type === 'DataStore')) {
      const provObjs = this.graph.objectsByProvider.get(field.to.provider) ?? []
      const contentSources = provObjs.filter(o => this.g.nodes[o.fixture_key]?.kind === 'res' && this.g.nodes[o.fixture_key]?.cls === 'content')
      const wantTypes = Array.isArray(field.to.object_type) ? field.to.object_type : [field.to.object_type]
      const sources = contentSources.length
        ? contentSources.slice(0, 2)
        : provObjs.filter(o => wantTypes.includes(o.canonical.object_type) && this.g.nodes[o.fixture_key]).slice(0, 1)
      if (!sources.length) return

      for (const conn of this.objectsOf(field.provider, field.object_type)) {
        if (!this.g.nodes[conn.fixture_key] || !matchesWhere(conn, field)) continue
        const raw = readPath(conn, field.path)
        let matched = applyTransforms(raw, field.transform)
        // data_source 가 비어 있고 displayName/key 에 커넥터 이름이 담긴 운영 스냅샷(예: aegi-drive_...)도 같은 map 으로 해석
        if (!matched && field.transform?.some(t => typeof t === 'object' && 'map' in t)) {
          const mapT = field.transform.find((t): t is { map: Record<string, string> } => typeof t === 'object' && 'map' in t)!
          const hint = `${displayNameOf(conn)} ${conn.fixture_key}`.toLowerCase()
          const hitKey = Object.keys(mapT.map).find(k => hint.includes(k.toLowerCase()))
          if (hitKey) matched = mapT.map[hitKey].toLowerCase()
        }
        if (!matched) continue
        for (const src of sources) {
          if (this.hasEdge('데이터 흐름', src.fixture_key, conn.fixture_key)) continue
          this.g.edges.push({
            kind: '데이터 흐름',
            from: src.fixture_key,
            to: conn.fixture_key,
            chainUnsure: ['connector_source_match'],
            refs: this.refFor(field),
            revocable: true,
          })
        }
      }
      return
    }

    // 2) Atlassian RovoConnector -> 대상 SaaS(M365) ServicePrincipal 실행 신원 투영
    if (field.provider === 'atlassian' && field.object_type === 'RovoConnector') {
      const targets = this.targetIdentities(field.to.provider)
      if (!targets.length) return
      for (const conn of this.objectsOf(field.provider, field.object_type)) {
        const matched = applyTransforms(readPath(conn, field.path), field.transform)
        if (!matched) continue
        this.promoteAuto(conn.fixture_key)
        for (const tgt of targets) {
          if (this.hasEdge('실행 신원', conn.fixture_key, tgt.fixture_key)) continue
          this.g.edges.push({
            kind: '실행 신원',
            from: conn.fixture_key,
            to: tgt.fixture_key,
            chainUnsure: ['endpoint_host_match'],
            refs: this.refFor(field),
            revocable: true,
          })
        }
      }
    }
  }

  /** GWS Delegate + 동일인 링크(linksById) 조합 -> M365 SSPR 가로채기 경로 (SC-M365-13) */
  private projectGwsDelegateSspr(): void {
    const delegates = this.objectsOf('gws', 'Delegate')
    if (!delegates.length) return

    const gwsUserByEmail = new Map<string, FixtureObject>()
    for (const u of this.objectsOf('gws', 'User')) {
      const p = propsOf(u)
      const email = String(p.primaryEmail ?? p.email ?? p.userEmail ?? '').trim().toLowerCase()
      if (email) gwsUserByEmail.set(email, u)
    }

    const m365ByGwsUser = new Map<string, FixtureObject[]>()
    for (const link of this.graph.linksById?.values() ?? []) {
      const members = (link.set ?? [])
        .map(m => this.graph.objectsByKey.get(m.object_key))
        .filter((o): o is FixtureObject => Boolean(o))
      const m365Users = members.filter(o => o.canonical.provider === 'microsoft' && o.canonical.object_type === 'User' && isAccountActive(o))
      if (!m365Users.length) continue
      for (const gu of members.filter(o => o.canonical.provider === 'gws' && o.canonical.object_type === 'User')) {
        const strong = m365Users.filter(mu => linkPairGrade(link, gu.fixture_key, mu.fixture_key) === 'strong')
        if (!strong.length) continue
        const prev = m365ByGwsUser.get(gu.fixture_key) ?? []
        for (const mu of strong) if (!prev.some(x => x.fixture_key === mu.fixture_key)) prev.push(mu)
        m365ByGwsUser.set(gu.fixture_key, prev)
      }
    }

    for (const del of delegates) {
      const p = propsOf(del)
      let ownerKey = typeof p.userKey === 'string' && this.graph.objectsByKey.has(p.userKey) ? p.userKey : undefined
      if (!ownerKey) {
        const parent = (del.canonical as { references?: Record<string, { targets?: { value?: unknown }[] }> }).references?.parent?.targets ?? []
        ownerKey = parent.map(t => t.value).find((v): v is string => typeof v === 'string' && this.graph.objectsByKey.has(v))
      }
      if (!ownerKey) {
        for (const rel of this.graph.outgoingRelationsByObject.get(del.fixture_key) ?? []) {
          if (rel.relationType === 'contained_in' && rel.targetKey && this.graph.objectsByKey.has(rel.targetKey)) {
            ownerKey = rel.targetKey
            break
          }
        }
      }
      if (!ownerKey) continue
      const linkedM365 = m365ByGwsUser.get(ownerKey) ?? []
      if (!linkedM365.length) continue

      const delegateEmail = String(p.delegateEmail ?? p.delegate_email ?? p.email ?? '').trim().toLowerCase()
      const delegateUser = delegateEmail ? gwsUserByEmail.get(delegateEmail) : undefined
      if (!delegateUser || delegateUser.fixture_key === ownerKey) continue

      this.promoteAuto(del.fixture_key)
      if (!this.hasEdge('호출', delegateUser.fixture_key, del.fixture_key)) {
        this.g.edges.push({
          kind: '호출',
          from: delegateUser.fixture_key,
          to: del.fixture_key,
          gate: [delegateUser.fixture_key],
          refs: [{ type: 'model', id: 'gws.Delegate.delegateEmail' }],
          revocable: true,
        })
      }
      for (const mu of linkedM365) {
        if (!this.hasEdge('실행 신원', del.fixture_key, mu.fixture_key)) {
          this.g.edges.push({
            kind: '실행 신원',
            from: del.fixture_key,
            to: mu.fixture_key,
            chainUnsure: ['gws_delegate_sspr_overlap'],
            refs: [{ type: 'model', id: 'gws.Delegate.userKey' }],
            revocable: true,
          })
        }
      }
    }
  }
}

export function addCrossSaasVendorEdges(graph: GraphStoreV2, g: JudgeGraph): void {
  new CrosswalkEdgeProjector(graph, g).projectAll()
}
