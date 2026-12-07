/**
 * 객체를 그 SaaS 화면에서 여는 링크.
 *
 * 링크는 SaaS 에 로그인하고 권한 확인을 거치는 관리 화면만 만든다. 권한이 없는 사람에게는 SaaS 가 열어 주지 않으므로
 * (비공개 채널, 남의 파일) 링크를 걸어도 된다. 주소 자체가 열쇠인 것(웹훅 주소, 설문 응답 주소, 앱스 스크립트 웹앱 실행 주소,
 * Okta Workflows 호출 주소), 누르면 로그인이 일어나는 주소(Okta 앱 실행 링크), SaaS 밖 주소는 만들지 않는다.
 *
 * 주소는 수집된 주소 값을 그대로 쓰지 않고, 스냅샷에 저장된 식별자를 정해진 틀에 채워 만든다. 예외는 GitHub html_url 과
 * Slack 웹훅 설정 화면 주소처럼 그 SaaS 의 화면 주소임을 모양으로 확인할 수 있는 값뿐이다. 만든 주소는 마지막에 SaaS 마다 정한
 * 호스트 목록에 맞는지 한 번 더 본다.
 *
 * 화면은 데이터를 읽기만 한다(WORKRULE). 여기서는 저장된 식별자로 주소 글자를 만들 뿐 객체나 관계를 새로 만들지 않는다.
 */
import type { FixtureObject } from '../model/object'
import { isPublicDemo } from '../publicDemo'

export interface SaasOpenLink {
  url: string
  /** 화면에 쓰는 SaaS 이름 (예: Slack, Google Workspace) */
  service: string
  /** 무엇을 여는지 (예: 메시지, 채널, 스크립트) */
  what: string
  /** object: 이 객체 화면, list: 이 객체가 든 목록이나 설정 화면 */
  depth: 'object' | 'list'
}

interface TenantContext {
  slackDomainByTeam: Map<string, string>
  slackTeamByChannel: Map<string, string>
  slackDomains: Set<string>
  oktaAdminHost: string | null
  atlassianBase: string | null
  /** 스냅샷의 Atlassian 조직 ID. 하나일 때만 사이트(서버 정보) 링크에 쓴다 */
  atlassianOrgIds: Set<string>
  salesforceHost: string | null
}

/** SaaS 마다 링크가 갈 수 있는 호스트. 만든 주소가 여기 맞지 않으면 링크를 내지 않는다 */
const ALLOWED_HOSTS: Record<string, RegExp[]> = {
  slack: [/^[a-z0-9][a-z0-9-]*\.slack\.com$/],
  gws: [/^drive\.google\.com$/, /^docs\.google\.com$/, /^script\.google\.com$/, /^admin\.google\.com$/],
  github: [/^github\.com$/],
  salesforce: [/^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)?\.my\.salesforce\.com$/],
  atlassian: [/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/, /^admin\.atlassian\.com$/],
  okta: [/^[a-z0-9][a-z0-9-]*-admin\.(okta|oktapreview|okta-emea)\.com$/],
}

const SERVICE_NAMES: Record<string, string> = {
  slack: 'Slack',
  gws: 'Google Workspace',
  github: 'GitHub',
  salesforce: 'Salesforce',
  atlassian: 'Atlassian',
  okta: 'Okta',
}

const SLACK_DOMAIN = /^[a-z0-9][a-z0-9-]*$/
const SLACK_ID = /^[A-Z][A-Z0-9]{6,}$/
const SLACK_TS = /^\d{9,11}\.\d{6}$/
const GOOGLE_FILE_ID = /^[A-Za-z0-9_-]{10,}$/
const GOOGLE_NUMERIC_ID = /^\d{6,}$/
const GOOGLE_GROUP_ID = /^[a-z0-9]{6,}$/
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/
const OKTA_ID = /^[A-Za-z0-9]{10,}$/
const OKTA_APP_NAME = /^[a-z0-9_]+$/
const ATLASSIAN_KEY = /^[A-Za-z0-9_~-]+$/
const ATLASSIAN_ACCOUNT_ID = /^[A-Za-z0-9:_-]+$/
const ATLASSIAN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const GITHUB_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,59}$/
/** 자동화 규칙 화면. Atlassian 조직 감사 로그가 규칙마다 남기는 주소(flowUrl)와 같은 모양이다 */
const ATLASSIAN_AUTOMATION_PATH = new Map([
  ['jira', '/plugins/servlet/ac/com.codebarrel.addons.automation/cb-jira-automation-rules#/rule/'],
  ['confluence', '/wiki/admin/automation#/rule/'],
])

function str(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function ident(obj: FixtureObject, key: string): string | null {
  const raw = (obj.canonical.identifiers as Record<string, unknown> | undefined)?.[key]
  if (raw && typeof raw === 'object' && 'value' in raw) return str((raw as { value: unknown }).value)
  return str(raw)
}

function prop(obj: FixtureObject, key: string): string | null {
  return str(obj.canonical.properties?.[key])
}

/** 합성 기록에서만 온 객체는 실제 SaaS 에 없으므로 링크를 내지 않는다 */
function isSyntheticOnly(obj: FixtureObject): boolean {
  const source = obj.canonical.source
  if (!source) return false
  const records = [...(source.observations ?? []).map(o => o.record), ...(source.record ? [source.record] : [])]
  return records.length > 0 && records.every(r => r === 'synthetic')
}

function allowed(provider: string, url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false
  return (ALLOWED_HOSTS[provider] ?? []).some(re => re.test(parsed.hostname))
}

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

const contextCache = new WeakMap<Map<string, FixtureObject>, TenantContext>()

/** 스냅샷 안의 테넌트 객체(Slack 팀, Okta 인가 서버, Jira 서버 정보, Salesforce 조직)에서 주소 앞부분을 모은다 */
export function tenantContext(objects: Map<string, FixtureObject>): TenantContext {
  const hit = contextCache.get(objects)
  if (hit) return hit
  const ctx: TenantContext = {
    slackDomainByTeam: new Map(),
    slackTeamByChannel: new Map(),
    slackDomains: new Set(),
    oktaAdminHost: null,
    atlassianBase: null,
    atlassianOrgIds: new Set(),
    salesforceHost: null,
  }
  for (const obj of objects.values()) {
    const c = obj.canonical
    if (c.provider === 'slack') {
      const id = prop(obj, 'id') ?? ident(obj, 'id')
      const domain = prop(obj, 'domain')
      if (id?.startsWith('T') && domain && SLACK_DOMAIN.test(domain)) {
        ctx.slackDomainByTeam.set(id, domain)
        ctx.slackDomains.add(domain)
      }
      if (c.object_type === 'conversation' && id) {
        const team = prop(obj, 'context_team_id') ?? str((c.properties?.internal_team_ids as unknown[] | undefined)?.[0])
        if (team) ctx.slackTeamByChannel.set(id, team)
      }
    } else if (c.provider === 'okta' && !ctx.oktaAdminHost) {
      // Okta 조직 주소는 인가 서버 issuer 나 사용자 스키마 주소에 있다. 사용자 지정 도메인이면 관리 화면 주소를 알 수 없어 만들지 않는다
      for (const key of ['issuer', 'profile_schema']) {
        const host = hostOf(prop(obj, key))
        const m = host?.match(/^([a-z0-9][a-z0-9-]*)\.(okta|oktapreview|okta-emea)\.com$/)
        if (m && !m[1].endsWith('-admin')) {
          ctx.oktaAdminHost = `${m[1]}-admin.${m[2]}.com`
          break
        }
      }
    } else if (c.provider === 'atlassian' && c.object_type === 'Org') {
      const org = ident(obj, 'id')
      if (org && ATLASSIAN_UUID.test(org)) ctx.atlassianOrgIds.add(org)
    } else if (c.provider === 'atlassian' && c.object_type === 'ServerInformation' && !ctx.atlassianBase) {
      const base = prop(obj, 'baseUrl') ?? prop(obj, 'base_url')
      const host = hostOf(base)
      if (host && /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/.test(host)) ctx.atlassianBase = `https://${host}`
    } else if (c.provider === 'salesforce' && c.object_type === 'Organization' && !ctx.salesforceHost) {
      const host = prop(obj, 'api_instance_host')
      if (host && ALLOWED_HOSTS.salesforce.some(re => re.test(host))) ctx.salesforceHost = host
    }
  }
  contextCache.set(objects, ctx)
  return ctx
}

function slackDomain(ctx: TenantContext, team: string | null): string | null {
  if (team && ctx.slackDomainByTeam.has(team)) return ctx.slackDomainByTeam.get(team)!
  // 팀을 모르면 워크스페이스가 하나일 때만 그 주소를 쓴다
  return ctx.slackDomains.size === 1 ? [...ctx.slackDomains][0] : null
}

type Rule = (obj: FixtureObject, ctx: TenantContext) => Omit<SaasOpenLink, 'service'> | null

const slackRule: Rule = (obj, ctx) => {
  const type = obj.canonical.object_type
  if (type === 'Message') {
    const ch = prop(obj, 'channel_id') ?? ident(obj, 'ch')
    const ts = prop(obj, 'ts') ?? ident(obj, 'ts')
    if (!ch || !ts || !SLACK_ID.test(ch) || !SLACK_TS.test(ts)) return null
    const domain = slackDomain(ctx, ctx.slackTeamByChannel.get(ch) ?? null)
    return domain ? { url: `https://${domain}.slack.com/archives/${ch}/p${ts.replace('.', '')}`, what: '메시지', depth: 'object' } : null
  }
  if (type === 'conversation') {
    const id = prop(obj, 'id') ?? ident(obj, 'id')
    if (!id || !SLACK_ID.test(id)) return null
    const domain = slackDomain(ctx, ctx.slackTeamByChannel.get(id) ?? null)
    return domain ? { url: `https://${domain}.slack.com/archives/${id}`, what: '채널', depth: 'object' } : null
  }
  if (/members/.test(type)) {
    const id = prop(obj, 'id') ?? ident(obj, 'id')
    if (!id || !SLACK_ID.test(id)) return null
    const domain = slackDomain(ctx, prop(obj, 'team_id'))
    return domain ? { url: `https://${domain}.slack.com/team/${id}`, what: '사용자', depth: 'object' } : null
  }
  if (/\.team(_\d+)?$/.test(type)) {
    const id = prop(obj, 'id') ?? ident(obj, 'id')
    const domain = id ? ctx.slackDomainByTeam.get(id) : null
    return domain ? { url: `https://${domain}.slack.com/`, what: '워크스페이스', depth: 'object' } : null
  }
  if (type === 'credential-row:oauth:url') {
    // 웹훅 주소는 해시로만 남는다. 여기서 여는 것은 로그인해야 보이는 웹훅 설정 화면이다
    const url = prop(obj, 'configuration_url')
    const m = url?.match(/^https:\/\/([a-z0-9-]+)\.slack\.com\/services\/[A-Z0-9]+$/)
    return m && ctx.slackDomains.has(m[1]) ? { url: url!, what: '웹훅 설정', depth: 'object' } : null
  }
  return null
}

const gwsRule: Rule = obj => {
  const type = obj.canonical.object_type
  const id = ident(obj, 'id')
  if (type === 'File') return id && GOOGLE_FILE_ID.test(id) ? { url: `https://drive.google.com/open?id=${id}`, what: '파일', depth: 'object' } : null
  if (type === 'Drive') return id && GOOGLE_FILE_ID.test(id) ? { url: `https://drive.google.com/drive/folders/${id}`, what: '공유 드라이브', depth: 'object' } : null
  if (type === 'Form') {
    // 응답 주소(responderUri)는 링크를 아는 누구나 제출할 수 있어 쓰지 않는다. 편집 권한이 있어야 열리는 편집 화면으로 간다
    const formId = prop(obj, 'formId') ?? id
    return formId && GOOGLE_FILE_ID.test(formId) ? { url: `https://docs.google.com/forms/d/${formId}/edit`, what: '설문지', depth: 'object' } : null
  }
  if (type === 'Project') {
    // 웹앱 실행 주소(/macros/s/.../exec)는 쓰지 않는다. 편집 권한이 있어야 열리는 스크립트 편집기로 간다
    const scriptId = prop(obj, 'scriptId') ?? id
    return scriptId && GOOGLE_FILE_ID.test(scriptId) ? { url: `https://script.google.com/d/${scriptId}/edit`, what: 'Apps Script', depth: 'object' } : null
  }
  if (type === 'User') return id && GOOGLE_NUMERIC_ID.test(id) ? { url: `https://admin.google.com/ac/users/${id}`, what: '사용자', depth: 'object' } : null
  if (type === 'Group') return id && GOOGLE_GROUP_ID.test(id) ? { url: `https://admin.google.com/ac/groups/${id}`, what: '그룹', depth: 'object' } : null
  if (type === 'Customer') return { url: 'https://admin.google.com/', what: '관리 콘솔', depth: 'list' }
  return null
}

const githubRule: Rule = obj => {
  const type = obj.canonical.object_type
  // 조직과 엔터프라이즈는 수집된 주소가 API 주소뿐이라 이름으로 멤버 화면 주소를 만든다
  if (type === 'organization-full') {
    const login = ident(obj, 'login') ?? prop(obj, 'login')
    return login && GITHUB_NAME.test(login) ? { url: `https://github.com/orgs/${login}/people`, what: '조직 멤버', depth: 'list' } : null
  }
  if (type === 'Enterprise') {
    const slug = ident(obj, 'slug') ?? prop(obj, 'slug')
    return slug && GITHUB_NAME.test(slug) ? { url: `https://github.com/enterprises/${slug}/people`, what: '엔터프라이즈 멤버', depth: 'list' } : null
  }
  const url = prop(obj, 'html_url')
  if (!url) return null
  const what: Record<string, string> = {
    Repository: '저장소',
    'pull-request': 'PR',
    'pull-request-review': 'PR 리뷰',
    commit: '커밋',
    workflow: '워크플로',
    environment: '배포 환경',
    'team-full': '팀',
    'enterprise-team-with-member-count': '팀',
    installation: '앱 설치',
    integration: '앱',
    'simple-user': '사용자',
    'public-user': '사용자',
    'code-security-configuration': '보안 설정',
  }
  const label = what[obj.canonical.object_type]
  // PR 리뷰 주소는 PR 화면 안 위치(#pullrequestreview-…)까지 붙는다. 질의 문자열은 받지 않는다
  return label && /^https:\/\/github\.com\/[^?#\s]+(#[A-Za-z0-9_-]+)?$/.test(url) ? { url, what: label, depth: 'object' } : null
}

/**
 * Salesforce 는 레코드 ID 주소(/<ID>)로 그 레코드의 상세 화면을 연다. 배정, 멤버 같은 연결 행과 보기(View) 객체는 자기 화면이 없어 뺀다.
 * 모든 자리가 0 인 ID(000000000000000AAA)는 빈 값이다
 */
const SALESFORCE_PAGES: Record<string, string> = {
  User: '사용자',
  Profile: '프로필',
  PermissionSet: '권한 집합',
  PermissionSetGroup: '권한 집합 그룹',
  Group: '그룹',
  ApexClass: 'Apex 클래스',
  ConnectedApplication: '연결된 앱',
  NamedCredential: '명명된 자격 증명',
  AuthProvider: '인증 공급자',
}

const salesforceRule: Rule = (obj, ctx) => {
  if (!ctx.salesforceHost) return null
  const type = obj.canonical.object_type
  if (type === 'Organization') return { url: `https://${ctx.salesforceHost}/`, what: '조직', depth: 'object' }
  const what = SALESFORCE_PAGES[type]
  const id = prop(obj, 'Id') ?? ident(obj, 'id')
  if (!what || !id || !SALESFORCE_ID.test(id) || /^0{15}/.test(id)) return null
  return { url: `https://${ctx.salesforceHost}/${id}`, what, depth: 'object' }
}

const atlassianRule: Rule = (obj, ctx) => {
  const type = obj.canonical.object_type
  // 조직과 사이트(서버 정보)는 자기 화면 하나가 없어, 그 조직에 누가 있는지 보이는 관리 화면 사용자 목록을 연다.
  // 사이트는 스냅샷의 조직이 하나일 때만 그 조직으로 본다
  if (type === 'Org' || type === 'ServerInformation') {
    const own = type === 'Org' ? ident(obj, 'id') : null
    const org = own ?? (ctx.atlassianOrgIds.size === 1 ? [...ctx.atlassianOrgIds][0] : null)
    return org && ATLASSIAN_UUID.test(org) ? { url: `https://admin.atlassian.com/o/${org}/users`, what: '조직 사용자', depth: 'list' } : null
  }
  if (!ctx.atlassianBase) return null
  const key = ident(obj, 'key') ?? prop(obj, 'key')
  if (type === 'Project') return key && ATLASSIAN_KEY.test(key) ? { url: `${ctx.atlassianBase}/browse/${key}`, what: 'Jira 프로젝트', depth: 'object' } : null
  if (type === 'spaces') return key && ATLASSIAN_KEY.test(key) ? { url: `${ctx.atlassianBase}/wiki/spaces/${key}`, what: 'Confluence 스페이스', depth: 'object' } : null
  if (type === 'User') {
    const id = ident(obj, 'id') ?? prop(obj, 'accountId')
    return id && ATLASSIAN_ACCOUNT_ID.test(id) ? { url: `${ctx.atlassianBase}/jira/people/${id}`, what: '사용자', depth: 'object' } : null
  }
  // 웹 요청 대상(AutomationRequestEndpoint)은 대상 주소가 열쇠일 수 있어 그 주소 대신 자기를 담은 규칙 화면을 연다
  if (type === 'AutomationRule' || type === 'AutomationRequestEndpoint') {
    const product = ident(obj, 'product') ?? prop(obj, 'product')
    const rule = type === 'AutomationRule' ? (ident(obj, 'id') ?? prop(obj, 'rule_uuid')) : ident(obj, 'rule')
    const path = product ? ATLASSIAN_AUTOMATION_PATH.get(product) : undefined
    return path && rule && ATLASSIAN_UUID.test(rule) ? { url: `${ctx.atlassianBase}${path}${rule}`, what: '자동화 규칙', depth: 'object' } : null
  }
  return null
}

const oktaRule: Rule = (obj, ctx) => {
  if (!ctx.oktaAdminHost) return null
  const type = obj.canonical.object_type
  const id = ident(obj, 'id')
  if (!id || !OKTA_ID.test(id)) return null
  if (type === 'User') return { url: `https://${ctx.oktaAdminHost}/admin/user/profile/view/${id}`, what: '사용자', depth: 'object' }
  if (type === 'Group') return { url: `https://${ctx.oktaAdminHost}/admin/group/${id}`, what: '그룹', depth: 'object' }
  if (type === 'OrgSetting') {
    // 조직 설정은 관리 화면 첫 화면으로 간다. 조직의 하위 도메인이 관리 화면 주소와 다르면 다른 조직이라 내지 않는다
    const sub = ident(obj, 'subdomain') ?? prop(obj, 'subdomain')
    return !sub || ctx.oktaAdminHost.startsWith(`${sub}-admin.`) ? { url: `https://${ctx.oktaAdminHost}/admin/dashboard`, what: '관리 화면', depth: 'list' } : null
  }
  if (type === 'Application') {
    // 앱 실행 링크(linkUrl)는 누른 사람으로 로그인이 일어나 쓰지 않는다. 관리 화면의 앱 설정으로 간다
    const name = ident(obj, 'name') ?? prop(obj, 'name')
    return name && OKTA_APP_NAME.test(name) ? { url: `https://${ctx.oktaAdminHost}/admin/app/${name}/instance/${id}/`, what: '앱', depth: 'object' } : null
  }
  return null
}

const RULES: Record<string, Rule> = {
  slack: slackRule,
  gws: gwsRule,
  github: githubRule,
  salesforce: salesforceRule,
  atlassian: atlassianRule,
  okta: oktaRule,
}

/** 객체를 그 SaaS 에서 여는 링크. 만들 수 없거나 만들면 안 되는 객체는 null */
export function openInSaasLink(obj: FixtureObject, objects: Map<string, FixtureObject>): SaasOpenLink | null {
  if (isPublicDemo() || isSyntheticOnly(obj)) return null
  const provider = obj.canonical.provider
  const rule = RULES[provider]
  if (!rule) return null
  const link = rule(obj, tenantContext(objects))
  if (!link || !allowed(provider, link.url)) return null
  return { ...link, service: SERVICE_NAMES[provider] ?? provider }
}

/** 단추 글자 (예: Slack에서 메시지 열기) */
export function openInSaasLabel(link: SaasOpenLink): string {
  return `${link.service}에서 ${link.what} 열기`
}
