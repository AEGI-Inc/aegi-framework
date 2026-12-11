// 조직 경계 표 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 규칙 5, 6)
//
// 벤더가 계정 속성으로 「조직 밖」이라고 밝힌 계정만 조직 밖으로 둔다. 메일 도메인만으로는 정하지 않는다(규칙 6).
// 판정(judge.ts)은 SaaS 이름 없이 ThreatInputs.outside 만 읽는다. 표는 aegi-knowledge ontology 로 옮길 대상이다.
//
// 근거 (2026-11-12 확인)
//   Slack user is_restricted 「whether or not the user is a guest user」, is_stranger 「belongs to a different workspace」,
//     team_id 「Workspace ID the user belongs to」, enterprise_user.enterprise_id(Enterprise Grid 조직 ID)  https://docs.slack.dev/reference/objects/user-object
//     team enterprise_id(그 워크스페이스가 속한 Enterprise Grid 조직)  https://docs.slack.dev/reference/methods/team.info
//   Google Workspace User isGuestUser 「Indicates if the inserted user is a guest」
//     https://developers.google.com/workspace/admin/directory/reference/rest/v1/users
//   Atlassian accountType customer 「Jira Service Desk account representing an external service」
//     https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-users/
//   Salesforce User UserType PowerPartner, CspLitePortal, CustomerSuccess, PowerCustomerSuccess, Guest 는 파트너, 고객, 비인증 사용자
//     https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-user.html
import type { GraphStoreV2 } from '../../model/graph'
import type { FixtureObject } from '../../model/object'
import { linkPairGrade } from '../v2/identity'

type Props = Record<string, unknown>

const IDP_PROVIDERS = new Set(['okta', 'gws'])
const INACTIVE_ACCOUNT_STATES = new Set(['suspended', 'deprovisioned', 'inactive', 'disabled', 'deleted', 'locked'])

/** 퇴사 뒤 남은 활성 계정의 사유. 위협 묶음과 계정 비활성화 조치가 이 사유로 계정을 고른다(engine.ts, assemble.ts mergeLeftover) */
export const LEFTOVER_REASON = 'IdP 비활성화 뒤 남은 활성 계정'
/** 인사 자료(Salesforce 인사 개체, 수집 호출 SF-13)에서 퇴사인 사람의 계정 사유. 퇴사 표시와 계정 비활성화 조치는 LEFTOVER_REASON 과 같다 */
export const HR_LEFT_REASON = '인사 자료 퇴사자의 계정'
/** 퇴사 표시 사유(판정이 조직 밖으로 보고 관리자 신뢰에서 빼는 계정) */
export const LEFT_REASONS: ReadonlySet<string> = new Set([LEFTOVER_REASON, HR_LEFT_REASON])
export const isLeftReason = (why: string | undefined): boolean => why !== undefined && LEFT_REASONS.has(why)

/** 데이터셋 hr_records.json 한 줄에서 퇴사 판정이 읽는 칸(scripts/collect/shared/hr.ts HrRecord) */
export interface HrLeaver {
  email: string | null
  left: boolean
  terminated_at: string | null
}

export function isIdpAccountInactive(o: FixtureObject): boolean {
  const p = (o.canonical.properties ?? {}) as Props
  const state = String(p.account_state ?? p.status ?? '').toLowerCase()
  if (state && INACTIVE_ACCOUNT_STATES.has(state)) return true
  if (p.suspended === true || p.disabled === true || p.accountEnabled === false || p.active === false || p.isActive === false || p.IsActive === false) return true
  return false
}

/**
 * 꺼진 계정(정지, 해지, 삭제). 로그인할 수 없어 판정에서 접근의 출발점이 아니다(judge.ts liveOf).
 * Okta LOCKED_OUT 은 로그인 실패로 잠깐 잠긴 재직자 계정이라 넣지 않는다 https://developer.okta.com/docs/api/openapi/okta-management/management/tag/User/
 */
export function inactiveAccounts(graph: GraphStoreV2): Set<string> {
  const out = new Set<string>()
  for (const o of graph.objectsByKey.values()) {
    if (!o.canonical.interfaces?.includes('Principal') || !isIdpAccountInactive(o)) continue
    if (String((o.canonical.properties as Props | undefined)?.status ?? '').toUpperCase() !== 'LOCKED_OUT') out.add(o.fixture_key)
  }
  return out
}

function isSaasAccountActive(o: FixtureObject): boolean {
  const p = (o.canonical.properties ?? {}) as Props
  const state = String(p.account_state ?? p.status ?? '').toLowerCase()
  if (state) return state === 'active'
  if (p.accountEnabled === true || p.active === true || p.isActive === true || p.IsActive === true) return true
  if (p.disabled === false || p.suspended === false) return true
  return false
}

export const BOUNDARY_TABLE = {
  /** 속성 값이 이 중 하나면 조직 밖 */
  flags: [
    { provider: 'slack', objectType: '200.members[*]', path: 'is_restricted', values: [true], reason: '게스트' },
    { provider: 'slack', objectType: '200.members[*]', path: 'is_ultra_restricted', values: [true], reason: '단일 채널 게스트' },
    { provider: 'slack', objectType: '200.members[*]', path: 'is_stranger', values: [true], reason: '다른 워크스페이스' },
    { provider: 'gws', objectType: 'User', path: 'isGuestUser', values: [true], reason: '게스트' },
    { provider: 'microsoft', objectType: 'User', path: 'userType', values: ['Guest'], reason: '게스트' },
    { provider: 'microsoft', objectType: 'User', path: 'user_type', values: ['Guest'], reason: '게스트' },
    { provider: 'atlassian', objectType: 'User', path: 'accountType', values: ['customer'], reason: '고객 계정' },
    {
      provider: 'salesforce', objectType: 'User', path: 'UserType',
      values: ['PowerPartner', 'CspLitePortal', 'CustomerSuccess', 'PowerCustomerSuccess', 'Guest'], reason: '파트너, 고객, 비인증 사용자',
    },
  ],
  /**
   * 계정의 워크스페이스가 수집한 워크스페이스와 다르면 조직 밖(Slack Connect 외부 구성원).
   * 같은 Enterprise Grid 조직의 다른 워크스페이스 계정은 조직 안(orgPath 와 tenantOrgPath 가 같으면)
   */
  homeTenant: [
    {
      provider: 'slack', objectType: '200.members[*]', path: 'team_id', tenantTypes: ['200.team', '200.team_2'], tenantPath: 'id',
      orgPath: 'enterprise_user.enterprise_id', tenantOrgPath: 'enterprise_id', reason: '외부 워크스페이스',
    },
  ],
} as const

const objectsOf = (graph: GraphStoreV2, provider: string, type: string): FixtureObject[] =>
  (graph.objectsByProvider.get(provider) ?? []).filter(o => o.canonical.object_type === type)

/** 점으로 이은 경로(a.b)도 읽는다 */
const prop = (o: FixtureObject, path: string): unknown =>
  path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Props)[k] : undefined), o.canonical.properties)

/** 조직 밖 계정 키와 사유. hr 는 데이터셋 hr_records.json, asOf 는 데이터셋 만든 시각(manifest created_at) */
export function outsideAccounts(graph: GraphStoreV2, opts: { hr?: readonly HrLeaver[]; asOf?: string } = {}): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of BOUNDARY_TABLE.flags) {
    for (const o of objectsOf(graph, f.provider, f.objectType)) {
      if ((f.values as readonly unknown[]).includes(prop(o, f.path)) && !out.has(o.fixture_key)) out.set(o.fixture_key, f.reason)
    }
  }
  for (const h of BOUNDARY_TABLE.homeTenant) {
    const tenants = h.tenantTypes.flatMap(t => objectsOf(graph, h.provider, t))
    const home = new Set(tenants.map(o => String(prop(o, h.tenantPath) ?? '')).filter(Boolean))
    const homeOrg = new Set(tenants.map(o => String(prop(o, h.tenantOrgPath) ?? '')).filter(Boolean))
    // 수집한 워크스페이스를 모르면 정하지 않는다
    if (!home.size) continue
    for (const o of objectsOf(graph, h.provider, h.objectType)) {
      const team = prop(o, h.path)
      const org = prop(o, h.orgPath)
      if (typeof org === 'string' && homeOrg.has(org)) continue
      if (typeof team === 'string' && team && !home.has(team) && !out.has(o.fixture_key)) out.set(o.fixture_key, h.reason)
    }
  }
  // Cross-SaaS Shadow IAM (SC-M365-04, SC-SF-03, SC-SF-04, SC-SNOW-03):
  // 권위 IdP(okta, gws) 계정이 비활성화·퇴사 상태인데 강하게 연결된 다른 SaaS 계정이 활성으로 남아 있으면
  // 그 사람 묶음을 조직 밖으로 두어 남은 직접 권한을 ThreatV2 비인가 접근과 데이터 반출로 판정한다(조직 밖 사람, 2026-12-07 결정).
  for (const link of graph.linksById?.values() ?? []) {
    const members = (link.set ?? [])
      .map(m => graph.objectsByKey.get(m.object_key))
      .filter((o): o is FixtureObject => Boolean(o))
    const inactiveIdps = members.filter(o => IDP_PROVIDERS.has(o.canonical.provider) && isIdpAccountInactive(o))
    if (!inactiveIdps.length) continue
    const activeOthers = members.filter(o =>
      isSaasAccountActive(o)
      && inactiveIdps.some(idp => idp.fixture_key !== o.fixture_key && idp.canonical.provider !== o.canonical.provider && linkPairGrade(link, idp.fixture_key, o.fixture_key) === 'strong'),
    )
    if (!activeOthers.length) continue
    const reason = LEFTOVER_REASON
    for (const o of [...inactiveIdps, ...activeOthers]) {
      if (!out.has(o.fixture_key)) out.set(o.fixture_key, reason)
    }
  }
  // 인사 자료 퇴사자: 퇴사 시각이 기준 시각(asOf) 이전이거나 시각이 없는 퇴사 레코드의 메일과 같은 사람 계정,
  // 그 계정과 강하게 이어진 다른 SaaS 계정. IdP 가 아직 활성이어도 퇴사자다(IdP 비활성화를 빠뜨린 경우)
  const leavers = new Set((opts.hr ?? [])
    .filter(r => r.left && r.email && (!r.terminated_at || !opts.asOf || Date.parse(r.terminated_at) <= Date.parse(opts.asOf)))
    .map(r => r.email!.toLowerCase()))
  if (leavers.size) {
    const hit = new Set<string>()
    for (const o of graph.objectsByKey.values()) {
      if (o.canonical.interfaces?.includes('Principal') && accountEmails(o).some(e => leavers.has(e))) hit.add(o.fixture_key)
    }
    for (const link of graph.linksById?.values() ?? []) {
      const keys = (link.set ?? []).map(m => m.object_key)
      for (const k of keys.filter(k => hit.has(k))) {
        for (const other of keys) if (other !== k && linkPairGrade(link, k, other) === 'strong') hit.add(other)
      }
    }
    // 이미 비활성인 계정은 표시하지 않는다(제때 회수된 계정). 상태를 모르는 계정은 남은 계정으로 본다
    for (const k of hit) {
      const o = graph.objectsByKey.get(k)
      if (o && !isIdpAccountInactive(o) && !out.has(k)) out.set(k, HR_LEFT_REASON)
    }
  }
  return out
}

/** 계정에 적힌 메일(소문자). 벤더마다 칸이 달라 로그인 이름, 메일, 별칭 칸을 모두 본다 */
function accountEmails(o: FixtureObject): string[] {
  const p = (o.canonical.properties ?? {}) as Props
  const ids = (o.canonical.identifiers ?? {}) as Props
  const values: unknown[] = [p.login, p.email, p.primaryEmail, p.userName, p.mail, ...(Array.isArray(p.aliases) ? p.aliases : []),
    (ids.email as Props | undefined)?.value, (p.profile as Props | undefined)?.email]
  return values.filter((v): v is string => typeof v === 'string' && v.includes('@')).map(v => v.trim().toLowerCase())
}
