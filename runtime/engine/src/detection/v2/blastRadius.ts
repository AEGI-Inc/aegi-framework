/**
 * 피해범위 (blast radius) — 자격증명 하나가 새면 공격자가 어디까지 닿는가.
 *
 * 두 가정을 따로 계산한다.
 * - token (토큰 권한만): 새어 나간 것은 그 자격증명 하나다. 토큰의 scope 가 허락하는 것만 쓴다.
 *   Okta 관리 API 읽기 scope 면 주인의 Okta 관리 역할을 읽기로만 쓰고, SSO 로그인은 하지 못한다.
 * - account (소유 계정 탈취): 자격증명의 주인(사람 계정 또는 앱)을 공격자가 차지했다고 본다.
 *   역할, 그룹, SSO 앱 할당, 그 계정으로 도는 자동화를 모두 쓴다.
 *
 * 확산은 저장된 것으로만 한다.
 * - 관계(Relation): authenticates_with, owned_by, acts_as, receives_into, has_role_on, member_of, runs_as, contained_in
 * - 신원 판단(Link): SSO 로 넘어간 SaaS 에서 어느 계정인지, 같은 자동화가 다른 SaaS 에 가진 신원
 * - Effective Access 행: 탐지 룰이 이미 계산한 교차 경로 (계정 장악 가정에서만)
 * - 위임 쓰기(위협 판정 그래프): 앱이 다른 SaaS 신원(개인 토큰, 다른 SaaS 계정)으로 도는 쓰기.
 *   앱에 닿으면 그 신원을 거쳐 쓰기까지 이어 간다 (계정 장악 가정에서만, delegatedWrites)
 *
 * SaaS 경계는 Link 만으로 넘지 않는다. 같은 사람이라는 판단은 접근 수단이 아니다.
 * 넘는 수단(Okta SSO 앱 할당, 같은 자동화 런타임, EA 행)이 있을 때 Link 는 "어느 계정인지"만 정한다.
 * 약한 Link(possibly_same 등)를 거친 노드는 「추정」이고, 거기서 다시 Link 를 타지 않는다 (weak Link 전이 금지).
 */
import type { GraphStoreV2 } from '../../model/graph'
import type { FixtureObject, Provider } from '../../model/object'
import type { IdentityLink } from '../../model/link'
import type { ResolvedRelation } from '../../model/relation'
import type { EffectiveAccessRow } from './effectiveAccess/types'
import type { JudgeEdge, JudgeGraph } from '../threat/judge'
import { addTo } from '../../utils/multimap'
import { roleRank } from './access'
import { roleCaps } from './engine/semantic/capability'
import { identityLinkOf, levelGrade, linkPairGrade, principalKind } from './identity'

export type BlastMode = 'token' | 'account'
export type BlastCertainty = 'confirmed' | 'inferred'
/** 닿은 객체에 대해 얻는 권한. use 는 로그인, 소속처럼 권한 수준을 말할 수 없는 것 */
export type BlastLevel = 'admin' | 'write' | 'read' | 'use'

export type BlastHopKind =
  /** 자격증명 → 그것으로 인증하는 계정 */
  | 'holder'
  /** 자격증명 → 그것을 가진 앱 */
  | 'owner_app'
  /** 앱 → 앱이 쓰는 봇 계정 */
  | 'acts_as'
  /** 웹훅 → 메시지를 받는 채널 */
  | 'delivers_to'
  /** 계정 → 그룹, 채널, 조직 소속 */
  | 'member_of'
  /** 계정이나 그룹 → 역할을 가진 대상 */
  | 'role'
  /** 상위 폴더 권한이 안의 파일로 내려간다 */
  | 'contains'
  /** 계정 → 그 계정 권한으로 실행되는 자동화 */
  | 'runs_as'
  /** Okta 앱 할당 → 그 앱으로 로그인하는 다른 SaaS 계정 */
  | 'sso'
  /** 같은 자동화가 다른 SaaS 에 가진 신원 */
  | 'automation_link'
  /** 관리자 역할로 다른 계정의 비밀번호, 인증 요소를 초기화해 차지한다 */
  | 'takeover'
  /** Effective Access 행이 계산한 경로 */
  | 'effective_access'
  /** 앱이 쓰는 다른 SaaS 자격증명으로 한 쓰기 (위임 경로) */
  | 'delegated_write'

export interface BlastHop {
  id: string
  from: string
  to: string
  kind: BlastHopKind
  certainty: BlastCertainty
  /** to 에 대해 얻는 권한 */
  level?: BlastLevel
  /** 역할 이름 (기본 제공 역할 이름 또는 역할 객체 이름) */
  roleName?: string
  relationKeys: string[]
  /** sso 는 거친 Okta 앱, takeover 는 관리 역할을 가진 조직 */
  throughKey?: string
  linkId?: string
  linkLevel?: string
  eaRowId?: string
}

export interface BlastNode {
  key: string
  provider: Provider
  depth: number
  certainty: BlastCertainty
  level?: BlastLevel
  roleName?: string
  /** 조직(Tenant) 단위 권한인가 */
  tenantWide: boolean
  /** 공격자가 이 계정으로 행동할 수 있다 (더 퍼질 수 있는 노드) */
  controlled: boolean
  /** 들어온 홉. 시작 자격증명은 null */
  via: string | null
}

export type BlastNoteCode =
  /** 인증 요소 하나로는 로그인할 수 없다 */
  | 'factor_alone'
  /** 토큰 scope 가 관리 API 를 포함하지 않는다 */
  | 'scope_identity_only'
  /** 토큰 scope 를 모른다 */
  | 'scope_unknown'
  /** 토큰 scope 가 읽기 전용이다 */
  | 'scope_read_only'
  /** 그래프에 노드가 없는 권한 (메일함, 외부 요청 등) */
  | 'scope_outside_graph'
  /** 역할 객체의 권한 목록을 수집하지 않았다 */
  | 'role_permissions_unknown'
  /** SSO 로 넘어가지만 그 SaaS 의 어느 계정인지 연결이 없다 */
  | 'sso_account_unknown'
  /** 약한 연결 뒤에서 다시 연결을 타지 않았다 */
  | 'weak_link_stopped'
  /** 자격증명이 활성 상태가 아니다 */
  | 'credential_inactive'
  /** 노드 수 한도에 닿아 탐색을 멈췄다 */
  | 'truncated'

export interface BlastNote {
  code: BlastNoteCode
  /** 관련 객체 */
  objectKey?: string
  detail?: string
}

export interface BlastProviderSummary {
  provider: Provider
  count: number
  highest?: BlastLevel
}

export interface BlastRadius {
  credentialKey: string
  mode: BlastMode
  /** 자격증명 주인 (사람 계정 또는 앱). 없으면 null */
  ownerKey: string | null
  nodes: BlastNode[]
  hops: BlastHop[]
  providers: BlastProviderSummary[]
  /** 다른 SaaS 로 퍼졌는가 */
  crossProvider: boolean
  /** 가장 센 권한을 얻은 노드 */
  highest: BlastNode | null
  /** 조직(Tenant) 단위 관리 권한에 닿은 노드. SaaS 마다 하나, 확인 경로 우선 */
  tenantAdmins: BlastNode[]
  /** 가장 센 권한까지의 경로가 확인인가 */
  certainty: BlastCertainty
  /** 계산하지 못했거나 일부만 계산한 이유 */
  incomplete: boolean
  notes: BlastNote[]
}

/* ───────────── 상수표 ───────────── */

/**
 * Okta 앱이 로그인시키는 SaaS. 앱에서 다른 SaaS 테넌트로 가는 registered_in(crosswalk tenant_pointer, 앱 설정이 가리킨 테넌트)이
 * 있으면 그 테넌트의 SaaS 다. 없으면 SAML 서비스 제공자 주소, 그다음 OIN 앱 이름으로 찾는다. 모두 없으면 SSO 홉을 만들지 않는다.
 * Atlassian 은 사이트가 아니라 공용 로그인 서비스(auth.atlassian.com)가 SAML 을 받아 앱 설정에 사이트가 없다. 수집하는 Atlassian
 * 관리 API 에도 SAML 설정이 없어 registered_in 은 못 만들지만, 어느 SaaS 인지는 이 주소로 확실하다
 */
export function oktaAppProvider(app: FixtureObject, graph: GraphStoreV2): Provider | undefined {
  for (const rel of graph.outgoingRelationsByObject.get(app.fixture_key) ?? []) {
    if (rel.relationType !== 'registered_in') continue
    const provider = graph.objectsByKey.get(rel.targetKey)?.canonical.provider
    if (provider && provider !== 'okta') return provider
  }
  const signOn = (app.canonical.properties.settings as { signOn?: Record<string, unknown> } | undefined)?.signOn
  for (const url of [signOn?.audience, signOn?.ssoAcsUrl]) {
    if (typeof url !== 'string') continue
    let host = ''
    try { host = new URL(url).hostname.toLowerCase() } catch { continue }
    if (host === 'auth.atlassian.com') return 'atlassian'
  }
  const name = String(app.canonical.properties.name ?? '').toLowerCase()
  if (name === 'google' || name.startsWith('google')) return 'gws'
  if (name === 'slack' || name.startsWith('slack')) return 'slack'
  if (name.startsWith('github') || name.startsWith('ghe')) return 'github'
  return undefined
}

/** 로그인을 대신해 주는 방식. OIDC 사용자 앱, 북마크는 다른 SaaS 계정으로 넘어가지 않는다 */
const SSO_SIGN_ON = new Set(['SAML_2_0', 'SAML_1_1', 'BROWSER_PLUGIN', 'SECURE_PASSWORD_STORE', 'WS_FEDERATION', 'AUTO_LOGIN'])

/** 다른 계정의 비밀번호, 인증 요소를 초기화할 수 있는 Okta 표준 역할. HELP_DESK 는 관리자가 아닌 계정만 */
const OKTA_TAKEOVER_ALL = new Set(['super_admin', 'org_admin'])
const OKTA_TAKEOVER_NON_ADMIN = new Set(['help_desk_admin', 'user_admin'])

/** 관리 역할 이름 (순위표에 없고 조직 단위 역할로 쓰이는 것) */
const ADMIN_ROLE_NAMES = new Set([
  'super_admin', 'org_admin', 'app_admin', 'user_admin', 'help_desk_admin', 'group_membership_admin',
  'api_access_management_admin', 'report_admin', 'mobile_admin', 'access_certifications_admin', 'access_requests_admin',
  'owner', 'primary_owner', 'admin', '_seed_admin_role',
])

const LEVEL_RANK: Record<BlastLevel, number> = { use: 0, read: 1, write: 2, admin: 3 }

export function blastLevelRank(level: BlastLevel | undefined): number {
  return level ? LEVEL_RANK[level] : -1
}

function minLevel(a: BlastLevel, cap: BlastLevel | undefined): BlastLevel {
  if (!cap) return a
  return LEVEL_RANK[a] <= LEVEL_RANK[cap] ? a : cap
}

/* ───────────── 토큰이 허락하는 것 ───────────── */

interface Capability {
  /** 이 주체로 얻는 권한의 상한. 없으면 제한 없음 */
  cap?: BlastLevel
  tenantRoles: boolean
  resourceRoles: boolean
  /** 그 사람으로 로그인한다: Okta 앱으로 다른 SaaS, 로그인 · 동의만 주는 부여(signIn). 토큰과 대신 동작하는 앱은 못 한다 */
  sso: boolean
  /** 다른 계정 초기화 */
  takeover: boolean
  /** 그 계정 권한으로 도는 자동화를 바꾼다, 같은 자동화의 다른 신원 */
  automations: boolean
  /** EA 행을 쓴다 */
  effectiveAccess: boolean
  /** 채널 소속으로 얻는 권한. 없으면 채널을 쓰지 못한다 */
  channelLevel?: BlastLevel
  /**
   * 토큰 하나로 얻은 능력이면 그 토큰의 SaaS. 토큰 범위는 그 SaaS 의 API 범위라, 다른 SaaS 그룹·주체에 소속돼 생긴 역할까지 쓸 수 있는지는
   * 범위 표에 없어 모른다(principles.unknown_without_table). 그 역할은 막지 않고 추정으로 둔다. 다른 신원으로 넘어가면(SSO, 같은 자동화의 다른 신원) 없어진다
   */
  tokenProvider?: string
}

/** 계정을 차지했다. 채널 멤버는 읽고 쓴다 */
const FULL: Capability = { tenantRoles: true, resourceRoles: true, sso: true, takeover: true, automations: true, effectiveAccess: true, channelLevel: 'write' }
const NONE: Capability = { tenantRoles: false, resourceRoles: false, sso: false, takeover: false, automations: false, effectiveAccess: false }

function scopesOf(obj: FixtureObject): string[] | undefined {
  const raw = obj.canonical.properties.scopes ?? obj.canonical.properties.scope
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string') return raw.split(/[\s,]+/).filter(Boolean)
  return undefined
}

/** 토큰 하나만 새었을 때 주인 계정으로 할 수 있는 것 */
function tokenCapability(cred: FixtureObject, notes: BlastNote[]): Capability {
  const c = cred.canonical
  const type = c.object_type.toLowerCase()
  const scopes = scopesOf(cred)

  // 웹훅 주소는 그 채널에 글을 쓰는 것 말고는 아무것도 못 한다 (receives_into 로 따로 센다)
  if (c.provider === 'slack' && type === 'incoming-webhook') return NONE
  if (c.provider === 'okta' && type === 'userfactor') {
    notes.push({ code: 'factor_alone', objectKey: cred.fixture_key })
    return NONE
  }
  if (!scopes) {
    notes.push({ code: 'scope_unknown', objectKey: cred.fixture_key })
    return { ...FULL, sso: false, takeover: false, effectiveAccess: false }
  }

  if (c.provider === 'okta') {
    const mgmt = scopes.filter(s => /^okta\.[a-z]/i.test(s) && !/^okta\.internal\./i.test(s))
    const manage = mgmt.filter(s => s.endsWith('.manage'))
    const read = mgmt.filter(s => s.endsWith('.read'))
    if (!manage.length && !read.length) {
      notes.push({ code: 'scope_identity_only', objectKey: cred.fixture_key })
      return NONE
    }
    if (!manage.length) notes.push({ code: 'scope_read_only', objectKey: cred.fixture_key })
    return {
      ...NONE,
      cap: manage.length ? 'admin' : 'read',
      tenantRoles: true,
      takeover: manage.some(s => s.startsWith('okta.users.') || s.startsWith('okta.factors.')),
    }
  }

  if (c.provider === 'gws') {
    const short = scopes.map(s => s.replace('https://www.googleapis.com/auth/', ''))
    const directory = short.filter(s => s.startsWith('admin.directory.'))
    const drive = short.filter(s => s === 'drive' || s === 'drive.readonly' || s.startsWith('drive.metadata'))
    const outside = short.filter(s => /^(gmail|mail\.|calendar|script\.external_request|contacts)/.test(s) || s === 'https://mail.google.com/')
    if (outside.length) notes.push({ code: 'scope_outside_graph', objectKey: cred.fixture_key, detail: outside.join(', ') })
    const writes = [...directory, ...drive].some(s => !s.endsWith('.readonly') && !s.includes('metadata'))
    if (!directory.length && !drive.length) {
      if (!outside.length) notes.push({ code: 'scope_identity_only', objectKey: cred.fixture_key })
      return NONE
    }
    if (!writes) notes.push({ code: 'scope_read_only', objectKey: cred.fixture_key })
    return {
      ...NONE,
      cap: writes ? 'admin' : 'read',
      tenantRoles: directory.length > 0,
      resourceRoles: drive.length > 0,
      takeover: directory.some(s => s === 'admin.directory.user' || s === 'admin.directory.user.security'),
    }
  }

  if (c.provider === 'slack') {
    const read = scopes.some(s => /:(history|read)$/.test(s) && /^(channels|groups|im|mpim)/.test(s))
    const write = scopes.some(s => s === 'chat:write' || s === 'chat:write.public')
    const admin = scopes.some(s => s.startsWith('admin'))
    if (!read && !write && !admin) {
      notes.push({ code: 'scope_identity_only', objectKey: cred.fixture_key })
      return NONE
    }
    if (!write && !admin) notes.push({ code: 'scope_read_only', objectKey: cred.fixture_key })
    return {
      ...NONE,
      cap: admin ? 'admin' : write ? 'write' : 'read',
      tenantRoles: admin,
      channelLevel: write ? 'write' : 'read',
    }
  }

  return { ...FULL, sso: false, takeover: false, effectiveAccess: false }
}

/* ───────────── 역할 해석 ───────────── */

interface RoleReading {
  level: BlastLevel
  roleName?: string
  /** 권한 목록을 몰라 수준을 짐작했다 */
  guessed: boolean
  /** 다른 계정을 차지할 수 있는 범위 */
  takeover?: 'all' | 'non_admin'
  /** 로그인 · 동의만 주는 부여(사전 능력 목록이 authenticate 뿐). 그 사람으로 로그인할 수 있을 때(sso)만 쓴다 */
  signIn?: boolean
}

function roleObjectName(obj: FixtureObject | undefined): string | undefined {
  const p = obj?.canonical.properties ?? {}
  const value = p.role_name ?? p.roleName ?? p.name ?? p.label
  return typeof value === 'string' && value ? value : undefined
}

export function readRole(rel: ResolvedRelation, graph: GraphStoreV2): RoleReading | null {
  const roleObject = rel.roleKey ? graph.objectsByKey.get(rel.roleKey) : undefined
  const name = rel.roleName ?? roleObjectName(roleObject)
  const target = graph.objectsByKey.get(rel.targetKey)

  if (target?.canonical.provider === 'okta' && target.canonical.object_type === 'Application') {
    return { level: 'use', roleName: name, guessed: false }
  }

  // 사전(capabilities.yaml capability_names)이 능력을 인증뿐으로 정한 부여: 연결 앱 OAuth 승인 같은 것. 수준은 사용이다
  const caps = roleCaps({ provider: rel.provider, roleName: rel.roleName, roleKey: rel.roleKey, roleObject }).caps
  if (caps?.length && caps.every(c => c === 'authenticate')) return { level: 'use', roleName: name, guessed: false, signIn: true }

  if (roleObject && roleObject.canonical.properties.definition_kind !== 'vendor_named_role') {
    const p = roleObject.canonical.properties
    if (p.isSuperAdminRole === true) return { level: 'admin', roleName: name, guessed: false, takeover: rel.provider === 'gws' ? 'all' : undefined }
    if (Array.isArray(p.privileges)) {
      const privileges = p.privileges.map(String)
      const readOnly = privileges.length > 0 && privileges.every(v => /(_RETRIEVE|_READ|_READONLY)$/.test(v))
      return { level: readOnly ? 'read' : 'write', roleName: name, guessed: false }
    }
    // 사용자 정의 역할인데 권한 목록이 없다 (Okta IamRole 의 permissions 는 따로 수집해야 한다)
    return { level: 'write', roleName: name, guessed: true }
  }

  if (!name) return { level: 'write', guessed: true }
  const lower = name.trim().toLowerCase()
  const rank = roleRank(lower)
  if (rank !== undefined) {
    if (rank === 0) return null
    return { level: rank >= 5 ? 'admin' : rank >= 3 ? 'write' : 'read', roleName: name, guessed: false }
  }
  if (ADMIN_ROLE_NAMES.has(lower)) {
    const takeover = rel.provider === 'okta' ? (OKTA_TAKEOVER_ALL.has(lower) ? 'all' : OKTA_TAKEOVER_NON_ADMIN.has(lower) ? 'non_admin' : undefined) : rel.provider === 'gws' && lower === '_seed_admin_role' ? 'all' : undefined
    return { level: 'admin', roleName: name, guessed: false, takeover }
  }
  return { level: 'write', roleName: name, guessed: true }
}

/* ───────────── 계산 ───────────── */

export interface BlastInput {
  graph: GraphStoreV2
  /** Effective Access 행 (denied 는 쓰지 않는다) */
  eaRows?: readonly EffectiveAccessRow[]
  /** 앱마다 위임 쓰기(delegatedWrites). 앱이 다른 SaaS 신원으로 도는 쓰기를 잇는다 */
  delegated?: (app: string) => readonly DelegatedWrite[]
  /** 노드 수 한도 */
  maxNodes?: number
}

interface State {
  key: string
  cap: Capability
  certainty: BlastCertainty
  /** 약한 Link 를 이미 거쳤다 */
  weak: boolean
  depth: number
}

/**
 * 펼칠 차례 큐. 확인 경로 먼저, 깊이가 얕은 것 먼저, 같으면 넣은 차례(매번 안정 정렬해 앞에서 꺼내는 것과 같은 순서). 힙이라 꺼내는 비용이 로그다
 */
export class PopQueue<T extends { certainty: BlastCertainty; depth: number }> {
  private heap: Array<{ item: T; seq: number }> = []
  private seq = 0

  get length(): number { return this.heap.length }

  private before(a: { item: T; seq: number }, b: { item: T; seq: number }): boolean {
    if (a.item.certainty !== b.item.certainty) return a.item.certainty === 'confirmed'
    if (a.item.depth !== b.item.depth) return a.item.depth < b.item.depth
    return a.seq < b.seq
  }

  push(item: T): void {
    const h = this.heap
    const node = { item, seq: this.seq++ }
    let i = h.length
    h.push(node)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!this.before(node, h[p])) break
      h[i] = h[p]
      i = p
    }
    h[i] = node
  }

  pop(): T | undefined {
    const h = this.heap
    if (!h.length) return undefined
    const top = h[0]
    const last = h.pop()!
    if (h.length) {
      let i = 0
      while (true) {
        let c = 2 * i + 1
        if (c >= h.length) break
        if (c + 1 < h.length && this.before(h[c + 1], h[c])) c++
        if (!this.before(h[c], last)) break
        h[i] = h[c]
        i = c
      }
      h[i] = last
    }
    return top.item
  }
}

/**
 * 객체 하나의 간선 목록(그래프마다 객체당 한 번). 순서는 outgoingRelationsByObject 그대로이고, 건너뛸 간선만 미리 뺀다.
 * visitRun, visits 와 SsoEntry 의 doneRun, done 은 계산 한 번(run)마다 비우는 작업 기록이다. 계산은 동기라 겹치지 않는다
 */
interface MemberInfo { rel: ResolvedRelation; target: FixtureObject; kind: 'channel' | 'tenant' | 'group'; targetInfo?: KeyInfo }
interface GrantInfo { rel: ResolvedRelation; target: FixtureObject; reading: RoleReading; tenant: boolean; app: boolean; /** 앱이 로그인시키는 SaaS 와 그 번호. 없으면 null, -1 */ provider: Provider | null; pidx: number }
interface GroupVisit { cap: Capability; certainty: BlastCertainty; depth: number }
interface KeyInfo {
  holderProvider: Provider | undefined
  isGroup: boolean
  acts: ResolvedRelation[]
  members: MemberInfo[]
  grants: GrantInfo[]
  /** grants 중 SSO 로 다른 SaaS 계정에 닿는 앱 부여 */
  ssoGrants: GrantInfo[]
  /** 조직 관리자 차지로 이어지는 부여가 있다 */
  hasTakeover: boolean
  /** 이 사람이 SaaS(번호)마다 가진 계정. undefined 는 아직 안 만듦 */
  sso: Array<SsoEntry | null | undefined>
  visitRun: number
  visits: GroupVisit[]
}
const keyInfoCache = new WeakMap<GraphStoreV2, Map<string, KeyInfo>>()
const providerIndex = new Map<string, number>()
const indexOfProvider = (p: string): number => {
  let i = providerIndex.get(p)
  if (i === undefined) providerIndex.set(p, i = providerIndex.size)
  return i
}
function keyInfo(graph: GraphStoreV2, key: string): KeyInfo {
  let byKey = keyInfoCache.get(graph)
  if (!byKey) keyInfoCache.set(graph, byKey = new Map())
  let info = byKey.get(key)
  if (info) return info
  const obj = graph.objectsByKey.get(key)
  info = { holderProvider: obj?.canonical.provider, isGroup: obj?.canonical.object_type === 'Group', acts: [], members: [], grants: [], ssoGrants: [], hasTakeover: false, sso: [], visitRun: 0, visits: [] }
  for (const rel of graph.outgoingRelationsByObject.get(key) ?? []) {
    if (rel.relationType === 'acts_as') {
      info.acts.push(rel)
    } else if (rel.relationType === 'member_of') {
      const target = graph.objectsByKey.get(rel.targetKey)
      if (!target) continue
      const kind = target.canonical.provider === 'slack' && target.canonical.object_type.toLowerCase() === 'conversation' ? 'channel' : isTenant(target) ? 'tenant' : 'group'
      info.members.push({ rel, target, kind })
    } else if (rel.relationType === 'has_role_on') {
      const target = graph.objectsByKey.get(rel.targetKey)
      if (!target) continue
      const reading = readRole(rel, graph)
      if (!reading) continue
      const tenant = isTenant(target)
      const app = target.canonical.provider === 'okta' && target.canonical.object_type === 'Application'
      const provider = app ? ssoProviderOf(graph, target) : null
      const grant: GrantInfo = { rel, target, reading, tenant, app, provider, pidx: provider ? indexOfProvider(provider) : -1 }
      info.grants.push(grant)
      if (provider) info.ssoGrants.push(grant)
      if (tenant && reading.takeover) info.hasTakeover = true
    }
  }
  byKey.set(key, info)
  return info
}

/** Okta 앱이 로그인시키는 SaaS(로그인 방식이 SSO 가 아니거나 SaaS 를 못 찾으면 null). 그래프마다 앱당 한 번 */
const ssoProviderCache = new WeakMap<GraphStoreV2, Map<string, Provider | null>>()
function ssoProviderOf(graph: GraphStoreV2, app: FixtureObject): Provider | null {
  let byApp = ssoProviderCache.get(graph)
  if (!byApp) ssoProviderCache.set(graph, byApp = new Map())
  let provider = byApp.get(app.fixture_key)
  if (provider === undefined) {
    const found = oktaAppProvider(app, graph)
    provider = found && SSO_SIGN_ON.has(String(app.canonical.properties.signOnMode ?? '')) ? found : null
    byApp.set(app.fixture_key, provider)
  }
  return provider
}

/** 사람 하나가 앱 SaaS 에 가진 계정과 연결 세기. 사람·SaaS 마다 한 번 만든다 */
interface SsoAccount { key: string; grade: ReturnType<typeof linkPairGrade>; level: string }
interface SsoDone { weak: boolean; certainty: BlastCertainty; depth: number }
interface SsoEntry { link: IdentityLink; accounts: SsoAccount[]; doneRun: number; done: SsoDone[] }
function buildSsoEntry(graph: GraphStoreV2, person: string, provider: Provider): SsoEntry | null {
  const link = identityLinkOf(person, graph)
  const members = link ? link.set.filter(m => m.provider === provider && m.object_key !== person) : []
  if (!link || !members.length) return null
  return { link, accounts: members.map(m => ({ key: m.object_key, grade: linkPairGrade(link, person, m.object_key), level: pairLevelOf(link, person, m.object_key) })), doneRun: 0, done: [] }
}

let runSeq = 0

/** 같은 능력·확실성으로 더 얕거나 같은 깊이에 이미 펼친 기록이 있나 */
function visitedBefore(visits: GroupVisit[], cap: Capability, certainty: BlastCertainty, depth: number): boolean {
  for (let i = 0; i < visits.length; i++) {
    const v = visits[i]
    if (v.cap === cap && v.certainty === certainty && v.depth <= depth) return true
  }
  return false
}

function ssoDoneBefore(done: SsoDone[], weak: boolean, certainty: BlastCertainty, depth: number): boolean {
  for (let i = 0; i < done.length; i++) {
    const d = done[i]
    if (d.weak === weak && d.certainty === certainty && d.depth <= depth) return true
  }
  return false
}

function pairLevelOf(link: IdentityLink, a: string, b: string): string {
  const edges = Array.isArray(link.meta?.edges) ? (link.meta!.edges as Array<{ a: string; b: string; level: string }>) : []
  const edge = edges.find(e => (e.a === a && e.b === b) || (e.a === b && e.b === a))
  return edge?.level ?? link.level
}

/** 컨테이너 아래로 내려가는 contained_in 걷기 결과(그래프마다 컨테이너당 한 번). 깊이는 컨테이너 기준 상대값 */
interface ContentStep { from: string; to: string; relationKey: string; offset: number }
const contentStepCache = new WeakMap<GraphStoreV2, Map<string, ContentStep[]>>()
function contentSteps(graph: GraphStoreV2, containerKey: string): ContentStep[] {
  let byContainer = contentStepCache.get(graph)
  if (!byContainer) contentStepCache.set(graph, byContainer = new Map())
  let steps = byContainer.get(containerKey)
  if (steps) return steps
  steps = []
  const stack: Array<[string, number]> = [[containerKey, 0]]
  const seen = new Set<string>([containerKey])
  while (stack.length) {
    const [cur, d] = stack.pop()!
    for (const rel of graph.incomingRelationsByObject.get(cur) ?? []) {
      if (rel.relationType !== 'contained_in' || seen.has(rel.sourceKey)) continue
      const child = graph.objectsByKey.get(rel.sourceKey)
      if (!child?.canonical.interfaces.includes('Resource')) continue
      // 메시지는 채널 열람에 포함된다. 하나씩 노드로 만들지 않는다
      if (child.canonical.object_type === 'Message') continue
      seen.add(rel.sourceKey)
      steps.push({ from: cur, to: rel.sourceKey, relationKey: rel.relationKey, offset: d + 1 })
      stack.push([rel.sourceKey, d + 1])
    }
  }
  byContainer.set(containerKey, steps)
  return steps
}

/**
 * 컨테이너 걷기 결과에서 대상 키 → 차례(at)와, 대상이 자격증명인 차례(credentials). 걷기는 대상마다 한 번만 지나니(seen) 대상이 겹치지 않는다.
 * 노드 상한이 찬 뒤에만 만든다
 */
interface ContentStepIndex { at: Map<string, number>; credentials: number[] }
const contentStepIndexCache = new WeakMap<ContentStep[], ContentStepIndex>()
function contentStepIndex(graph: GraphStoreV2, steps: ContentStep[]): ContentStepIndex {
  let index = contentStepIndexCache.get(steps)
  if (!index) {
    index = { at: new Map(), credentials: [] }
    for (let i = 0; i < steps.length; i++) {
      index.at.set(steps[i].to, i)
      if (graph.objectsByKey.get(steps[i].to)?.canonical.interfaces.includes('Credential')) index.credentials.push(i)
    }
    contentStepIndexCache.set(steps, index)
  }
  return index
}

const isTenant = (obj: FixtureObject | undefined) => !!obj?.canonical.interfaces.includes('Tenant')

function tenantOf(obj: FixtureObject): string | undefined {
  const target = obj.canonical.references?.tenant?.targets?.[0]
  return target ? String(target.value) : undefined
}

/** 조직 관리 역할이 있는 계정인가. 그룹으로 받은 역할도 본다 */
function hasAdminRole(key: string, graph: GraphStoreV2): boolean {
  const holders = [key, ...(graph.outgoingRelationsByObject.get(key) ?? []).filter(r => r.relationType === 'member_of').map(r => r.targetKey)]
  return holders.some(holder => (graph.outgoingRelationsByObject.get(holder) ?? []).some(rel => {
    if (rel.relationType !== 'has_role_on') return false
    if (!isTenant(graph.objectsByKey.get(rel.targetKey))) return false
    const level = readRole(rel, graph)?.level
    return level === 'admin' || level === 'write'
  }))
}

interface HumanPrincipal { obj: FixtureObject; tenant: string | undefined; admin: () => boolean }
const humanPrincipalCache = new WeakMap<GraphStoreV2, Map<string, HumanPrincipal[]>>()

/**
 * SaaS 하나의 사람 계정 목록(순서는 objectsByProvider 그대로). 그래프마다 한 번만 만든다.
 * 관리자 차지(expandTakeover)가 자격증명·역할마다 객체 전체를 다시 훑으면 큰 테넌트에서 관리자 자격증명 하나에 수십 초가 걸린다
 */
function humanPrincipals(graph: GraphStoreV2, provider: Provider): HumanPrincipal[] {
  let byProvider = humanPrincipalCache.get(graph)
  if (!byProvider) humanPrincipalCache.set(graph, byProvider = new Map())
  let list = byProvider.get(provider)
  if (!list) {
    list = []
    for (const obj of graph.objectsByProvider.get(provider) ?? []) {
      if (!obj.canonical.interfaces.includes('Principal')) continue
      if (principalKind(obj) !== 'human') continue
      let admin: boolean | undefined
      list.push({ obj, tenant: tenantOf(obj), admin: () => admin ??= hasAdminRole(obj.fixture_key, graph) })
    }
    byProvider.set(provider, list)
  }
  return list
}

/** 자격증명의 주인. 계정(authenticates_with) → 앱(owned_by) 순으로 본다 */
export function credentialOwner(credKey: string, graph: GraphStoreV2): { key: string; kind: 'holder' | 'owner_app'; relationKey?: string } | null {
  const holder = (graph.incomingRelationsByObject.get(credKey) ?? []).find(r => r.relationType === 'authenticates_with')
  if (holder) return { key: holder.sourceKey, kind: 'holder', relationKey: holder.relationKey }
  const owner = (graph.outgoingRelationsByObject.get(credKey) ?? []).find(r => r.relationType === 'owned_by')
  if (owner) {
    const target = graph.objectsByKey.get(owner.targetKey)
    // Okta 리프레시 토큰의 owned_by 는 토큰을 받은 클라이언트 앱이다. 주인 계정은 위에서 찾는다
    if (target?.canonical.interfaces.includes('Principal') || target?.canonical.interfaces.includes('Integration')) {
      return { key: owner.targetKey, kind: 'owner_app', relationKey: owner.relationKey }
    }
  }
  const parent = graph.objectsByKey.get(credKey)?.canonical.references?.parent?.targets?.[0]
  if (parent && graph.objectsByKey.has(String(parent.value))) return { key: String(parent.value), kind: 'holder' }
  return null
}

export function isActiveCredential(obj: FixtureObject): boolean {
  const status = String(obj.canonical.properties.status ?? '').toUpperCase()
  if (status && !['ACTIVE', 'ENABLED', 'VALID'].includes(status)) return false
  return obj.canonical.judged?.operational_state !== 'inactive' && obj.canonical.judged?.operational_state !== 'suspended'
}

export function listCredentials(graph: GraphStoreV2): FixtureObject[] {
  return [...(graph.objectsByInterface.get('Credential') ?? [])]
}

/** 앱이 다른 SaaS 신원으로 하는 쓰기 하나(위임 쓰기) */
export interface DelegatedWrite {
  target: string
  level: 'write' | 'admin'
  /** 거친 신원(다른 SaaS 계정, 자격증명) */
  through: string
  relationKeys: string[]
  /** 근거 간선에 불확실 사유가 없다 */
  certain: boolean
}

/**
 * 위협 판정 그래프에서 읽는 위임 쓰기. 앱(자동화)의 고정 실행 신원 가운데 다른 SaaS 신원과, 그 신원이 직접 또는 소속으로 받은 쓰기 이상 권한 간선.
 */
export function delegatedWrites(g: Pick<JudgeGraph, 'nodes' | 'edges'>): (app: string) => readonly DelegatedWrite[] {
  const out = new Map<string, JudgeEdge[]>()
  for (const e of g.edges) {
    const k = `${e.kind}\u0001${e.from}`
    const l = out.get(k)
    if (l) l.push(e); else out.set(k, [e])
  }
  const of = (kind: string, from: string) => out.get(`${kind}\u0001${from}`) ?? []
  const relKeys = (es: JudgeEdge[]) => [...new Set(es.flatMap(e => (e.refs ?? []).filter(r => r.type === 'relation').map(r => r.id)))].sort()
  const memo = new Map<string, DelegatedWrite[]>()
  return app => {
    let res = memo.get(app)
    if (res) return res
    res = []
    const provider = g.nodes[app]?.provider
    for (const run of of('실행 신원', app)) {
      if ((run.mode ?? 'fixed') !== 'fixed' || run.to === app || !provider || g.nodes[run.to]?.provider === provider) continue
      // 신원과 그 신원이 든 그룹(소속을 따라). 그룹까지 온 소속 간선도 근거
      const via = new Map<string, JudgeEdge[]>([[run.to, []]])
      const st = [run.to]
      while (st.length) {
        const x = st.pop()!
        for (const m of of('소속', x)) if (!via.has(m.to)) { via.set(m.to, [...via.get(x)!, m]); st.push(m.to) }
      }
      for (const [holder, chain] of via) for (const gr of of('권한', holder)) {
        if (gr.level !== 'write' && gr.level !== 'admin') continue
        const basis = [run, ...chain, gr]
        // 확실: 사슬이 확실한 간선으로 닿고(약한 자동화 연결 아님), 권한이 불확실 사유 없이 수준을 앎
        const certain = !run.chainUnsure?.length && basis.every(e => !e.uncertain?.length) && !gr.grantUnsure?.length && gr.known !== false
        res.push({ target: gr.to, level: gr.level, through: run.to, relationKeys: relKeys(basis), certain })
      }
    }
    // 같은 대상, 같은 신원이 여럿이면 피해 범위는 앞의 것을 쓴다. 입력 차례와 상관없게 센 것, 확실한 것, 근거 순
    const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
    const rank = (d: DelegatedWrite) => (d.level === 'admin' ? 0 : 1) * 2 + (d.certain ? 0 : 1)
    res.sort((a, b) => cmp(a.target, b.target) || cmp(a.through, b.through) || rank(a) - rank(b) || cmp(a.relationKeys.join('\u0001'), b.relationKeys.join('\u0001')))
    memo.set(app, res)
    return res
  }
}

// EA 행을 출발 신원별로 묶는다(행 배열마다 한 번만, 묶음 안 차례는 입력 차례 그대로)
const eaBySource = new WeakMap<readonly EffectiveAccessRow[], Map<string, EffectiveAccessRow[]>>()
function eaSourceIndex(rows: readonly EffectiveAccessRow[]): Map<string, EffectiveAccessRow[]> {
  let m = eaBySource.get(rows)
  if (!m) {
    m = new Map()
    for (const r of rows) addTo(m, r.references.source, r)
    eaBySource.set(rows, m)
  }
  return m
}

/** EA 행 하나가 홉이 될 때의 값. 행과 그래프만으로 정해져 탐색마다 다시 만들지 않는다 */
interface EaStep { rowWeak: boolean; level: BlastLevel; roleName: string | undefined; relationKeys: string[]; linkId: string | undefined; linkLevel: string | undefined }
const eaStepCache = new WeakMap<GraphStoreV2, WeakMap<EffectiveAccessRow, EaStep>>()
function eaStep(graph: GraphStoreV2, row: EffectiveAccessRow): EaStep {
  let byRow = eaStepCache.get(graph)
  if (!byRow) eaStepCache.set(graph, byRow = new WeakMap())
  let step = byRow.get(row)
  if (step) return step
  const linkVias = row.via.filter(v => v.kind === 'link')
  const lastRole = [...row.via].reverse().find(v => v.kind === 'relation' && v.relation_type === 'has_role_on')
  const roleRel = lastRole?.kind === 'relation' ? graph.relationsByKey.get(lastRole.ref) : undefined
  const reading = roleRel ? readRole(roleRel, graph) : null
  step = {
    rowWeak: linkVias.some(v => v.kind === 'link' && levelGrade(v.level) !== 'strong'),
    level: reading?.level ?? 'use',
    roleName: reading?.roleName,
    relationKeys: row.via.filter(v => v.kind === 'relation').map(v => v.ref),
    linkId: linkVias[0]?.ref,
    linkLevel: linkVias[0]?.kind === 'link' ? linkVias[0].level : undefined,
  }
  byRow.set(row, step)
  return step
}

type CredentialOwner = NonNullable<ReturnType<typeof credentialOwner>>

/** 탐색 결과(요약 전). notes 는 중복 제거 전, 잘림 안내까지 든 것 */
interface BlastRaw {
  nodes: Map<string, BlastNode>
  hops: Map<string, BlastHop>
  notes: BlastNote[]
  owner: CredentialOwner | null
}

/** 같은 주인을 나눠 쓰는 탐색의 견본 실행. 자격증명 자리에 가짜 키를 두고, 노드 수 한도에 막힌 대상을 기록한다 */
interface TemplateRun { owner: CredentialOwner; provider: Provider; rejected: Set<string> }
const TEMPLATE_KEY = '\u0000blast-template'

export function computeBlastRadius(credKey: string, mode: BlastMode, input: BlastInput): BlastRadius {
  const { graph } = input
  const maxNodes = input.maxNodes ?? 400
  const cred = graph.objectsByKey.get(credKey)
  if (!cred) throw new Error(`자격증명을 찾지 못했다: ${credKey}`)
  const shared = mode === 'account' ? sharedAccountRun(credKey, cred, input, maxNodes) : null
  if (shared) return shared
  return computeBlastRadiusUnshared(credKey, mode, input)
}

/** 같은 주인 나눠 쓰기 없이 자격증명 하나를 직접 계산한다. computeBlastRadius 와 결과가 같다(시험의 기준) */
export function computeBlastRadiusUnshared(credKey: string, mode: BlastMode, input: BlastInput): BlastRadius {
  const maxNodes = input.maxNodes ?? 400
  const cred = input.graph.objectsByKey.get(credKey)
  if (!cred) throw new Error(`자격증명을 찾지 못했다: ${credKey}`)
  const raw = runBlast(credKey, cred, mode, input, maxNodes)
  return summarize(credKey, cred.canonical.provider, mode, raw.owner?.key ?? null, [...raw.nodes.values()], [...raw.hops.values()], raw.notes)
}

/* ───────────── 같은 주인의 계정 장악 탐색 나눠 쓰기 ─────────────
 * account 모드는 주인(owner)에서 출발해 퍼지므로 같은 주인의 자격증명은 탐색 결과가 같다. 다른 것은 시작 노드, 주인으로 가는 첫 홉, 비활성 안내뿐이다.
 * 주인의 자격증명 하나를 처음 부르면 자격증명 자리에 가짜 키를 둔 견본을 한 번 돌리고, 같은 주인의 자격증명 결과를 그 견본에서 위 셋만 바꿔 미리 만들어 두었다가
 * 부를 때 내준다. 노드와 홉 객체는 같은 주인의 결과끼리 나눠 쓴다(결과를 읽기만 하는 곳에서 쓴다. 얼려 두어 고쳐 쓰면 던진다).
 * 자격증명이 탐색 중 대상이 된 적이 있으면(노드에 들었거나 노드 수 한도에 막혔으면) 시작 노드가 미리 있는 것과 결과가 갈릴 수 있어 부를 때 직접 돌린다.
 * 웹훅(receives_into)은 시작 때 노드를 먼저 더하고, 사람 계정(Principal)은 관리자 차지가 훑어서 나누지 않는다 */
/** 아직 부르지 않은 자격증명의 결과를 미리 만들어 둘 수 있는 최대 수(그 이상은 부를 때 만든다) */
const PENDING_MAX = 50_000

/** 견본: 주인 한 명의 탐색 결과 */
interface Template {
  /** 견본의 노드 목록(첫 칸은 가짜 시작 노드)과 쓰이는 홉 */
  nodes: BlastNode[]; hops: BlastHop[]; notes: BlastNote[]
  /** 주인으로 가는 첫 홉을 노드(via)와 홉 목록에서 찾은 칸. 없으면 -1 */
  ownerNode: number; holderHop: number
  /** 자격증명의 SaaS 마다 한 번만 만드는 요약 */
  summaries: Map<Provider, BlastSummary>
}
/** 만들어 두고 아직 안 부른 결과. 인자(eaRows, delegated, maxNodes)가 같을 때만 쓴다 */
interface Pending { eaRows: BlastInput['eaRows']; delegated: BlastInput['delegated']; maxNodes: number; result: BlastRadius | null }
interface ShareState { groups: Map<string, FixtureObject[]>; pending: Map<string, Pending> }
const shareCache = new WeakMap<GraphStoreV2, ShareState>()

function shareable(graph: GraphStoreV2, cred: FixtureObject): boolean {
  if (cred.canonical.interfaces.includes('Principal')) return false
  return !(graph.outgoingRelationsByObject.get(cred.fixture_key) ?? []).some(r => r.relationType === 'receives_into')
}

function shareState(graph: GraphStoreV2): ShareState {
  let st = shareCache.get(graph)
  if (st) return st
  st = { groups: new Map(), pending: new Map() }
  // 주인별로 나눌 수 있는 자격증명. 둘 미만이면 나눌 것이 없다
  for (const cred of listCredentials(graph)) {
    if (!shareable(graph, cred)) continue
    const owner = credentialOwner(cred.fixture_key, graph)
    if (!owner || owner.key === cred.fixture_key) continue
    const group = st.groups.get(owner.key)
    if (group) group.push(cred); else st.groups.set(owner.key, [cred])
  }
  shareCache.set(graph, st)
  return st
}

function sharedAccountRun(credKey: string, cred: FixtureObject, input: BlastInput, maxNodes: number): BlastRadius | null {
  const { graph } = input
  if (!shareable(graph, cred)) return null
  const owner = credentialOwner(credKey, graph)
  if (!owner || owner.key === credKey) return null
  const st = shareState(graph)
  const group = st.groups.get(owner.key)
  if (!group || group.length < 2) return null
  const ready = st.pending.get(credKey)
  if (ready) {
    st.pending.delete(credKey)
    if (ready.eaRows === input.eaRows && ready.delegated === input.delegated && ready.maxNodes === maxNodes) return ready.result
  }
  // 탐색 중 대상이 된 적이 있는 키: 노드 수 한도에 막힌 것(rejected)과 노드에 든 것
  const touched = new Set<string>()
  const raw = runBlast(TEMPLATE_KEY, cred, 'account', input, maxNodes, { owner: { key: owner.key, kind: 'holder' }, provider: cred.canonical.provider, rejected: touched })
  for (const key of raw.nodes.keys()) touched.add(key)
  const nodes = [...raw.nodes.values()]
  const hops = usedHopsOf(nodes, [...raw.hops.values()])
  // 같은 주인의 결과끼리 나눠 쓰는 객체라 얼린다. 고쳐 쓰는 코드가 생기면 남의 결과를 말없이 바꾸지 않고 바로 던진다
  for (const n of nodes) Object.freeze(n)
  for (const h of hops) { Object.freeze(h.relationKeys); Object.freeze(h) }
  const holderId = `holder:${TEMPLATE_KEY}>${owner.key}`
  const t: Template = { nodes, hops, notes: raw.notes, ownerNode: nodes.findIndex(n => n.via === holderId), holderHop: hops.findIndex(h => h.id === holderId), summaries: new Map() }
  let mine: BlastRadius | null = null
  for (const member of group) {
    // 대상이 된 적 있는 자격증명은 시작 노드가 미리 있는 것과 결과가 갈릴 수 있어 부를 때 직접 돌린다
    const own = member.fixture_key === credKey
    if (!own && st.pending.size >= PENDING_MAX && !st.pending.has(member.fixture_key)) continue
    // 주인으로 가는 첫 홉 종류와 관계 키는 자격증명마다 다르다
    const result = touched.has(member.fixture_key) ? null : fromTemplate(member.fixture_key, member, own ? owner : credentialOwner(member.fixture_key, graph)!, t)
    if (own) mine = result
    else st.pending.set(member.fixture_key, { eaRows: input.eaRows, delegated: input.delegated, maxNodes, result })
  }
  return mine
}

/**
 * 견본에서 이 자격증명의 결과를 만든다. 시작 노드, 주인 노드의 들어온 홉, 첫 홉, 비활성 안내만 이 자격증명 것이고 나머지 노드와 홉 객체는 같은 주인의 결과끼리 나눠 쓴다
 * (결과를 읽기만 하는 곳에서 쓴다. 얼려 두어 고쳐 쓰면 던진다)
 */
function fromTemplate(credKey: string, cred: FixtureObject, owner: CredentialOwner, t: Template): BlastRadius {
  const provider = cred.canonical.provider
  const id = `${owner.kind}:${credKey}>${owner.key}`
  const nodes = t.nodes.slice()
  nodes[0] = { key: credKey, provider, depth: 0, certainty: 'confirmed', tenantWide: false, controlled: false, via: null }
  if (t.ownerNode >= 0) nodes[t.ownerNode] = { ...t.nodes[t.ownerNode], via: id }
  const hops = t.hops.slice()
  if (t.holderHop >= 0) hops[t.holderHop] = { from: credKey, to: owner.key, kind: owner.kind, certainty: 'confirmed', level: 'use', relationKeys: owner.relationKey ? [owner.relationKey] : [], id }
  let sum = t.summaries.get(provider)
  if (!sum) t.summaries.set(provider, sum = summaryOf(TEMPLATE_KEY, provider, owner.key, t.nodes, t.notes))
  const notes = isActiveCredential(cred) ? sum.notes.map(n => ({ ...n })) : [{ code: 'credential_inactive' as const, objectKey: credKey }, ...sum.notes.map(n => ({ ...n }))]
  return {
    credentialKey: credKey,
    mode: 'account',
    ownerKey: owner.key,
    nodes,
    hops,
    providers: sum.providers.map(p => ({ ...p })),
    crossProvider: sum.crossProvider,
    highest: sum.highest,
    tenantAdmins: [...sum.tenantAdmins],
    certainty: sum.certainty,
    incomplete: sum.incomplete,
    notes,
  }
}

function runBlast(credKey: string, cred: FixtureObject, mode: BlastMode, input: BlastInput, maxNodes: number, template?: TemplateRun): BlastRaw {
  const { graph, eaRows, delegated } = input
  const rejected = template?.rejected

  const runId = ++runSeq
  const notes: BlastNote[] = []
  const nodes = new Map<string, BlastNode>()
  const hops = new Map<string, BlastHop>()
  /** 계정별로 가장 센 능력으로 한 번씩만 펼친다 */
  const expanded = new Map<string, State>()
  const queue = new PopQueue<State>()
  let truncated = false
  // 같은 컨테이너를 같은 확실성·수준·깊이로 다시 펼쳐도 더 나은 경로가 나오지 않아 노드가 바뀌지 않는다(reach 의 better).
  // 차지한 계정 수백 개가 같은 앱·조직을 받았을 때 그 아래 전체를 계정마다 다시 걷지 않게 한다
  // 컨테이너마다 지금까지 펼친 가장 나은 (확실성, 수준, 깊이). 그보다 낫지 않은 호출은 어느 노드도 바꾸지 못한다
  const expandedContents = new Map<string, { certainty: BlastCertainty; level: BlastLevel; depth: number }>()

  // 견본은 자격증명이 없어 안내는 만들 때 붙인다
  if (!template && !isActiveCredential(cred)) notes.push({ code: 'credential_inactive', objectKey: credKey })

  nodes.set(credKey, {
    key: credKey, provider: template?.provider ?? cred.canonical.provider, depth: 0, certainty: 'confirmed',
    tenantWide: false, controlled: false, via: null,
  })

  const better = (a: { certainty: BlastCertainty; level?: BlastLevel; depth: number }, b: { certainty: BlastCertainty; level?: BlastLevel; depth: number }) => {
    if (a.certainty !== b.certainty) return a.certainty === 'confirmed'
    if (blastLevelRank(a.level) !== blastLevelRank(b.level)) return blastLevelRank(a.level) > blastLevelRank(b.level)
    return a.depth < b.depth
  }

  /** reach 를 불러도 아무것도 바뀌지 않을 때 true. 홉 객체를 만들기 전에 거른다 */
  const settled = (to: string, certainty: BlastCertainty, level: BlastLevel | undefined, depth: number, controlled: boolean): boolean => {
    const prev = nodes.get(to)
    if (!prev) {
      // 노드 상한이 차면 새 노드는 더하지 못한다(reach 와 같이 객체가 있을 때만 잘림 표시)
      if (nodes.size >= maxNodes && graph.objectsByKey.has(to)) {
        truncated = true
        rejected?.add(to)
        return true
      }
      return false
    }
    if (controlled && !prev.controlled) return false
    if (certainty !== prev.certainty) return certainty !== 'confirmed'
    const a = blastLevelRank(level)
    const b = blastLevelRank(prev.level)
    if (a !== b) return a < b
    return depth >= prev.depth
  }

  // 같은 안내를 한 번만 남긴다(끝에서 dedupeNotes 가 어차피 첫 번째만 남긴다)
  const notedGuess = new Set<ResolvedRelation>()
  const notedOther = new Set<ResolvedRelation>()
  const notedWeak = new Set<string>()
  const notedSsoUnknown = new Set<string>()

  /** 노드를 더하거나 더 나은 경로로 바꾼다. 바뀌었으면 true */
  const reach = (hop: Omit<BlastHop, 'id'>, depth: number, controlled: boolean): boolean => {
    const obj = graph.objectsByKey.get(hop.to)
    if (!obj) return false
    const prev = nodes.get(hop.to)
    const candidate = { certainty: hop.certainty, level: hop.level, depth }
    if (prev && !better(candidate, prev)) {
      // 경로는 그대로 두고, 이 계정으로 행동할 수 있다는 사실만 더한다
      if (controlled && !prev.controlled) {
        prev.controlled = true
        return true
      }
      return false
    }
    if (!prev && nodes.size >= maxNodes) {
      truncated = true
      rejected?.add(hop.to)
      return false
    }
    const id = `${hop.kind}:${hop.from}>${hop.to}${hop.eaRowId ? `#${hop.eaRowId}` : ''}`
    // 호출한 쪽이 방금 만든 객체라 그대로 쓴다(키 순서도 복사와 같다: 마지막이 id)
    hops.set(id, { ...hop, id })
    nodes.set(hop.to, {
      key: hop.to,
      provider: obj.canonical.provider,
      depth,
      certainty: hop.certainty,
      level: hop.level,
      roleName: hop.roleName,
      tenantWide: isTenant(obj) && hop.level !== undefined && hop.level !== 'use',
      controlled: controlled || !!prev?.controlled,
      via: id,
    })
    return true
  }

  const control = (state: State) => {
    const prev = expanded.get(state.key)
    if (prev) {
      const prevScore = (prev.certainty === 'confirmed' ? 2 : 0) + (prev.cap.cap ? 0 : 1)
      const score = (state.certainty === 'confirmed' ? 2 : 0) + (state.cap.cap ? 0 : 1)
      if (score <= prevScore) return
    }
    expanded.set(state.key, state)
    queue.push(state)
  }

  /* 시작: 자격증명 → 주인 */
  const owner = template ? template.owner : credentialOwner(credKey, graph)
  // 계정 장악 가정에서는 인증 요소와 함께 비밀번호까지, 웹훅이면 웹훅을 만든 앱까지 새었다고 본다
  const tokenCap = mode === 'account' ? FULL : tokenCapability(cred, notes)
  const startCap = mode === 'account' || tokenCap === NONE ? tokenCap : { ...tokenCap, tokenProvider: cred.canonical.provider }

  // 웹훅은 주인 앱과 별개로 바로 채널에 글을 쓴다
  for (const rel of graph.outgoingRelationsByObject.get(credKey) ?? []) {
    if (rel.relationType !== 'receives_into') continue
    reach({ from: credKey, to: rel.targetKey, kind: 'delivers_to', certainty: 'confirmed', level: 'write', relationKeys: [rel.relationKey] }, 1, false)
  }

  if (owner) {
    const usable = startCap !== NONE
    reach({
      from: credKey, to: owner.key, kind: owner.kind, certainty: 'confirmed',
      level: usable ? 'use' : undefined,
      relationKeys: owner.relationKey ? [owner.relationKey] : [],
    }, 1, usable)
    if (usable) control({ key: owner.key, cap: startCap, certainty: 'confirmed', weak: false, depth: 1 })
  }

  /* 넓게 펼친다. 확인 경로를 먼저 */
  while (queue.length) {
    const state = queue.pop()!
    if (expanded.get(state.key) !== state) continue
    const { key, cap, certainty, weak, depth } = state
    const self = graph.objectsByKey.get(key)
    if (!self) continue
    const next = depth + 1

    const info = keyInfo(graph, key)
    // 앱 → 봇 계정
    for (const rel of info.acts) {
      if (reach({ from: key, to: rel.targetKey, kind: 'acts_as', certainty, level: 'use', relationKeys: [rel.relationKey] }, next, true)) {
        // 앱은 API 로 그 계정으로 동작할 뿐 그 계정으로 다른 앱에 로그인하지 못한다
        control({ key: rel.targetKey, cap: { ...cap, sso: false }, certainty, weak, depth: next })
      }
    }

    expandGrants(key, info, state, depth)

    // 소속
    for (const m of info.members) {
      const { rel, kind } = m
      if (kind === 'channel') {
        const level = cap.channelLevel
        if (!level) continue
        if (settled(rel.targetKey, certainty, level, next, false)) continue
        reach({ from: key, to: rel.targetKey, kind: 'member_of', certainty, level, relationKeys: [rel.relationKey] }, next, false)
        continue
      }
      if (kind === 'tenant') {
        if (cap !== NONE && !settled(rel.targetKey, certainty, 'use', next, false)) reach({ from: key, to: rel.targetKey, kind: 'member_of', certainty, level: 'use', relationKeys: [rel.relationKey] }, next, false)
        continue
      }
      // 그룹, 팀: 그룹이 가진 역할을 물려받는다. 그룹이 이미 닿았어도 SSO 계정은 사람마다 다르니 다시 펼친다.
      // 같은 능력, 확실성으로 더 얕거나 같은 깊이에 이미 펼쳤으면(조직 차지가 없는 그룹) 소속 홉과 역할 펼침은 아무것도 못 바꾼다. SSO 만 사람마다 본다
      const group = rel.targetKey
      const gi = m.targetInfo ?? (m.targetInfo = keyInfo(graph, group))
      if (!gi.hasTakeover && gi.visitRun === runId && visitedBefore(gi.visits, cap, certainty, next)) {
        if (cap.sso) for (const g of gi.ssoGrants) expandSso(group, gi, info, g, state, next)
        continue
      }
      if (!settled(group, certainty, undefined, next, false)) reach({ from: key, to: group, kind: 'member_of', certainty, relationKeys: [rel.relationKey] }, next, false)
      expandGrants(group, info, state, next)
      if (!gi.hasTakeover) {
        if (gi.visitRun !== runId) { gi.visitRun = runId; gi.visits = [] }
        gi.visits.push({ cap, certainty, depth: next })
      }
    }

    // 이 계정 권한으로 도는 자동화
    if (cap.automations) {
      for (const rel of graph.incomingRelationsByObject.get(key) ?? []) {
        if (rel.relationType !== 'runs_as') continue
        reach({ from: key, to: rel.sourceKey, kind: 'runs_as', certainty, level: 'write', relationKeys: [rel.relationKey] }, next, false)
      }
    }

    // 같은 자동화가 다른 SaaS 에 가진 신원
    if (cap.automations && principalKind(self) === 'service') {
      const link = identityLinkOf(key, graph)
      if (link && link.meta?.kind === 'automation') {
        for (const member of link.set) {
          if (member.object_key === key) continue
          const grade = linkPairGrade(link, key, member.object_key)
          if (!grade) continue
          if (weak && grade === 'weak') {
            notes.push({ code: 'weak_link_stopped', objectKey: member.object_key })
            continue
          }
          const c: BlastCertainty = certainty === 'confirmed' && grade === 'strong' ? 'confirmed' : 'inferred'
          if (reach({ from: key, to: member.object_key, kind: 'automation_link', certainty: c, level: 'use', relationKeys: [], linkId: link.link_id, linkLevel: pairLevelOf(link, key, member.object_key) }, next, true)) {
            control({ key: member.object_key, cap: FULL, certainty: c, weak: weak || grade === 'weak', depth: next })
          }
        }
      }
    }

    // 앱이 다른 SaaS 신원(개인 토큰 등)으로 하는 쓰기.
    // 근거 간선(실행 신원, 소속, 권한)에 불확실 사유가 없으면 확정, 있으면 추정이다
    if (mode === 'account' && delegated && self.canonical.interfaces.includes('Integration')) {
      for (const d of delegated(key)) {
        const c: BlastCertainty = certainty === 'confirmed' && d.certain ? 'confirmed' : 'inferred'
        reach({ from: key, to: d.target, kind: 'delegated_write', certainty: c, level: d.level, throughKey: d.through, relationKeys: d.relationKeys }, next, false)
      }
    }

    // Effective Access 행 (탐지 룰이 계산한 교차 경로)
    if (cap.effectiveAccess && eaRows) {
      for (const row of eaSourceIndex(eaRows).get(key) ?? []) {
        if (row.level === 'denied') continue
        const step = eaStep(graph, row)
        if (weak && step.rowWeak) {
          notes.push({ code: 'weak_link_stopped', objectKey: row.references.target })
          continue
        }
        const c: BlastCertainty = certainty === 'confirmed' && !step.rowWeak && row.level !== 'indeterminate' ? 'confirmed' : 'inferred'
        // reach 를 불러도 바뀌는 것이 없으면 홉 객체를 만들지 않는다
        if (settled(row.references.target, c, step.level, next, false)) continue
        reach({
          from: key, to: row.references.target, kind: 'effective_access', certainty: c,
          level: step.level, roleName: step.roleName,
          relationKeys: [...step.relationKeys],
          linkId: step.linkId, linkLevel: step.linkLevel,
          eaRowId: row.id,
        }, next, false)
      }
    }
  }

  /** key(계정이나 그룹)가 가진 역할을 펼친다. depth 는 key 에 닿은 깊이(그룹이면 소속으로 한 칸 더 내려온 값). personInfo 는 펼치는 계정(state.key)의 정보로, expandSso 가 그 사람의 SaaS 계정을 찾을 때 쓴다 */
  function expandGrants(key: string, personInfo: KeyInfo, state: State, depth: number) {
    const { cap, certainty } = state
    const next = depth + 1
    const holder = keyInfo(graph, key)
    for (const g of holder.grants) {
      const { rel, target, reading, tenant, app } = g
      if ((app || reading.signIn) && !cap.sso) continue
      if (!app && tenant && !cap.tenantRoles) continue
      if (!app && !tenant && !cap.resourceRoles) continue
      if (reading.guessed && !notedGuess.has(rel)) {
        notedGuess.add(rel)
        notes.push({ code: 'role_permissions_unknown', objectKey: rel.roleKey ?? rel.targetKey, detail: reading.roleName })
      }
      const level = minLevel(reading.level, cap.cap)
      // 역할을 받은 주체(key: 계정이나 소속 그룹)가 토큰과 다른 SaaS 면, 다른 SaaS 그룹에 소속돼 생긴 권한이다
      const holderProvider = holder.holderProvider
      const otherProvider = !!cap.tokenProvider && !!holderProvider && holderProvider !== cap.tokenProvider
      if (otherProvider && !notedOther.has(rel)) {
        notedOther.add(rel)
        notes.push({ code: 'scope_unknown', objectKey: rel.targetKey, detail: target.canonical.provider })
      }
      const c: BlastCertainty = reading.guessed || otherProvider ? 'inferred' : certainty
      if (!settled(rel.targetKey, c, level, next, false)) {
        reach({ from: key, to: rel.targetKey, kind: 'role', certainty: c, level, roleName: reading.roleName, relationKeys: [rel.relationKey] }, next, false)
      }

      if (app) expandSso(key, holder, personInfo, g, state, depth)
      // 로그인 · 동의만 주는 부여는 그 앱 안의 것으로 내려가지 않는다
      if (!tenant && !reading.signIn) expandContents(rel.targetKey, level, c, next, rel.relationKey)
      if (tenant && reading.takeover && cap.takeover && (!cap.cap || cap.cap === 'admin')) {
        expandTakeover(key, target, reading.takeover, rel, state, depth, c)
      }
    }
  }

  /** 폴더 권한은 안의 파일로 내려간다 */
  function expandContents(containerKey: string, level: BlastLevel, certainty: BlastCertainty, depth: number, viaRelation: string) {
    const prev = expandedContents.get(containerKey)
    if (prev && !better({ certainty, level, depth }, prev)) return
    expandedContents.set(containerKey, { certainty, level, depth })
    const steps = contentSteps(graph, containerKey)
    const visit = (step: ContentStep) => {
      if (settled(step.to, certainty, level, depth + step.offset, false)) return
      reach({ from: step.from, to: step.to, kind: 'contains', certainty, level, relationKeys: [step.relationKey, viaRelation] }, depth + step.offset, false)
    }
    for (let i = 0; i < steps.length; i++) {
      if (nodes.size >= maxNodes) {
        // 노드 상한이 차면 새 노드는 더 생기지 않는다(노드는 지우지 않는다). 남은 걷기를 끝까지 돌지 않고,
        // 이미 닿은 노드로 가는 단계만 걷기 차례대로 본다(더 나은 경로로 바뀔 수 있다).
        // 닿지 않은 대상이 하나라도 남았으면 settled 가 하던 대로 잘림만 표시한다(걷기 대상은 모두 그래프에 있는 객체다).
        // 대상이 자격증명이면 닿지 않았어도 settled 를 거친다. 상한에 막힌 자격증명을 기록해 쓰는 쪽(같은 주인 나눠 쓰기, #175)이 그것을 본다
        const index = contentStepIndex(graph, steps)
        // 남은 단계와 닿은 노드 중 적은 쪽을 훑는다(작은 폴더에서 노드 전체를 보지 않게)
        const rest: number[] = []
        if (steps.length - i <= nodes.size) {
          for (let at = i; at < steps.length; at++) if (nodes.has(steps[at].to)) rest.push(at)
        } else {
          for (const key of nodes.keys()) {
            const at = index.at.get(key)
            if (at !== undefined && at >= i) rest.push(at)
          }
        }
        if (rest.length < steps.length - i) truncated = true
        for (const at of index.credentials) if (at >= i && !nodes.has(steps[at].to)) rest.push(at)
        rest.sort((a, b) => a - b)
        for (const at of rest) visit(steps[at])
        return
      }
      visit(steps[i])
    }
  }

  /** Okta 앱 할당 → 그 앱으로 로그인하는 SaaS 의 계정 */
  function expandSso(principalKey: string, principal: KeyInfo, personInfo: KeyInfo, g: GrantInfo, state: State, depth: number) {
    const provider = g.provider
    if (!provider) return
    // 그룹이 앱을 받았으면 그 그룹을 통해 들어온 계정이 로그인한다
    const person = principal.isGroup ? state.key : principalKey
    const ssoInfo = principal.isGroup ? personInfo : principal
    let entry = ssoInfo.sso[g.pidx]
    if (entry === undefined) entry = ssoInfo.sso[g.pidx] = buildSsoEntry(graph, person, provider)
    if (!entry) {
      if (!notedSsoUnknown.has(g.target.fixture_key)) {
        notedSsoUnknown.add(g.target.fixture_key)
        notes.push({ code: 'sso_account_unknown', objectKey: g.target.fixture_key, detail: provider })
      }
      return
    }
    // 같은 사람, SaaS 를 같은 약함·확실성으로 더 얕거나 같은 깊이에 이미 펼쳤으면 노드는 바뀌지 않는다(앱이 여럿이어도 계정은 같다)
    if (entry.doneRun !== runId) { entry.doneRun = runId; entry.done = [] }
    else if (ssoDoneBefore(entry.done, state.weak, state.certainty, depth)) return
    entry.done.push({ weak: state.weak, certainty: state.certainty, depth })
    for (const member of entry.accounts) {
      const grade = member.grade
      if (!grade) continue
      if (state.weak && grade === 'weak') {
        if (!notedWeak.has(member.key)) {
          notedWeak.add(member.key)
          notes.push({ code: 'weak_link_stopped', objectKey: member.key })
        }
        continue
      }
      const c: BlastCertainty = state.certainty === 'confirmed' && grade === 'strong' ? 'confirmed' : 'inferred'
      if (settled(member.key, c, 'use', depth + 2, true)) continue
      if (reach({
        from: principalKey, to: member.key, kind: 'sso', certainty: c, level: 'use', throughKey: g.target.fixture_key,
        relationKeys: [g.rel.relationKey], linkId: entry.link.link_id, linkLevel: member.level,
      }, depth + 2, true)) {
        control({ key: member.key, cap: FULL, certainty: c, weak: state.weak || grade === 'weak', depth: depth + 2 })
      }
    }
  }

  /** 조직 관리자 역할로 다른 계정을 초기화해 차지한다 */
  function expandTakeover(adminKey: string, tenant: FixtureObject, scope: 'all' | 'non_admin', viaRel: ResolvedRelation, state: State, depth: number, certainty: BlastCertainty) {
    const provider = tenant.canonical.provider
    for (const h of humanPrincipals(graph, provider)) {
      const key = h.obj.fixture_key
      // 노드 상한이 찬 뒤에는 새 노드를 더하지 못한다. 이미 닿은 노드만 본다
      if (truncated && !nodes.has(key)) continue
      if (key === adminKey || key === state.key) continue
      if (h.tenant && h.tenant !== tenant.fixture_key) continue
      if (scope === 'non_admin' && h.admin()) continue
      if (settled(key, certainty, 'use', depth + 2, true)) continue
      if (reach({ from: adminKey, to: key, kind: 'takeover', certainty, level: 'use', throughKey: tenant.fixture_key, relationKeys: [viaRel.relationKey] }, depth + 2, true)) {
        control({ key, cap: FULL, certainty, weak: state.weak, depth: depth + 2 })
      }
    }
  }

  if (truncated) notes.push({ code: 'truncated', detail: String(maxNodes) })
  return { nodes, hops, notes, owner }
}

/** 노드가 실제로 쓰는 홉만 */
function usedHopsOf(nodeList: BlastNode[], allHops: BlastHop[]): BlastHop[] {
  const used = new Set(nodeList.map(n => n.via).filter((v): v is string => !!v))
  return allHops.filter(h => used.has(h.id))
}

type BlastSummary = Pick<BlastRadius, 'providers' | 'crossProvider' | 'highest' | 'tenantAdmins' | 'certainty' | 'incomplete' | 'notes'>

/** 노드 목록에서 요약 칸을 만든다. 시작 자격증명과 주인 키, 자격증명의 SaaS 만 결과에 영향을 준다 */
function summaryOf(credKey: string, credProvider: Provider, ownerKey: string | null, nodeList: BlastNode[], notes: BlastNote[]): BlastSummary {
  const reached = nodeList.filter(n => n.key !== credKey && (n.controlled || n.level !== undefined))
  const byProvider = new Map<Provider, BlastProviderSummary>()
  for (const n of reached) {
    const row = byProvider.get(n.provider) ?? { provider: n.provider, count: 0 }
    row.count += 1
    if (blastLevelRank(n.level) > blastLevelRank(row.highest)) row.highest = n.level
    byProvider.set(n.provider, row)
  }

  const scored = reached.filter(n => n.level && n.level !== 'use' && !(n.key === ownerKey))
  // 정렬해서 맨 앞을 고르는 것과 같다(안정 정렬이라 같으면 앞의 것). 한 번 훑어 고른다
  const compareHighest = (a: BlastNode, b: BlastNode) =>
    blastLevelRank(b.level) - blastLevelRank(a.level) ||
    Number(b.tenantWide) - Number(a.tenantWide) ||
    (a.certainty === b.certainty ? 0 : a.certainty === 'confirmed' ? -1 : 1) ||
    Number(b.provider !== credProvider) - Number(a.provider !== credProvider) ||
    a.depth - b.depth
  let highest: BlastNode | null = null
  for (const n of scored) if (!highest || compareHighest(n, highest) < 0) highest = n

  const tenantAdmins = new Map<Provider, BlastNode>()
  for (const n of reached) {
    if (!n.tenantWide || n.level !== 'admin') continue
    const prev = tenantAdmins.get(n.provider)
    if (!prev || (prev.certainty !== n.certainty ? n.certainty === 'confirmed' : n.depth < prev.depth)) tenantAdmins.set(n.provider, n)
  }

  const uniqueNotes = dedupeNotes(notes)
  const incompleteCodes = new Set<BlastNoteCode>(['scope_unknown', 'role_permissions_unknown', 'sso_account_unknown', 'weak_link_stopped', 'truncated'])

  return {
    providers: [...byProvider.values()].sort((a, b) => b.count - a.count),
    crossProvider: reached.some(n => n.provider !== credProvider),
    highest,
    tenantAdmins: [...tenantAdmins.values()],
    certainty: highest?.certainty ?? 'confirmed',
    incomplete: uniqueNotes.some(n => incompleteCodes.has(n.code)),
    notes: uniqueNotes,
  }
}

/** 탐색 결과를 피해 범위로 요약한다 */
function summarize(credKey: string, credProvider: Provider, mode: BlastMode, ownerKey: string | null, nodeList: BlastNode[], allHops: BlastHop[], notes: BlastNote[]): BlastRadius {
  const hopList = usedHopsOf(nodeList, allHops)
  const sum = summaryOf(credKey, credProvider, ownerKey, nodeList, notes)
  return {
    credentialKey: credKey,
    mode,
    ownerKey,
    nodes: nodeList,
    hops: hopList,
    providers: sum.providers,
    crossProvider: sum.crossProvider,
    highest: sum.highest,
    tenantAdmins: sum.tenantAdmins,
    certainty: sum.certainty,
    incomplete: sum.incomplete,
    notes: sum.notes,
  }
}

function dedupeNotes(notes: BlastNote[]): BlastNote[] {
  const seen = new Set<string>()
  return notes.filter(n => {
    const id = `${n.code}|${n.objectKey ?? ''}|${n.detail ?? ''}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
