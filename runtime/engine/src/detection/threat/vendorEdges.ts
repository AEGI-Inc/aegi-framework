// 벤더 속성에서 판정 간선을 만드는 표 (2026-11-11 결정: 정규화와 relation 규칙은 고치지 않고 엔진 어휘 쪽 표로 둔다)
//
// 관계 행이 없는 두 구성을 표의 속성 경로로 읽어 간선으로 바꾼다. 판정(judge.ts)은 SaaS 이름 없이 간선만 읽는다.
// 표는 aegi-knowledge ontology 로 옮길 대상이다(문서 단계).
// 회수 가능(revocable): 표가 읽은 값이 관리자가 바꾸는 설정이면 그 간선만 붙인다(전달 설정, 실행 방식).
// 본인 메일함, 받는 쪽 메일함, 작성자처럼 소유에서 나온 간선은 설정으로 회수하지 못해 붙이지 않는다
//   조직 밖 자동 전달: 계정 속성의 전달 주소가 조직 도메인 밖이면 내용에서 조직 밖 수신자로 데이터 흐름
//   접속자 권한 실행: 접속자 권한으로 도는 자동화에 관리 범위가 있으면 작성자가 호출자의 관리 권한을 빌림.
//     작성자 관리 권한은 정규화 owned_by 관계가 내고, 표는 그 관계가 없는 옛 데이터셋에만 덧붙인다. scope 표는 aegi-knowledge#306 결정 뒤 개념 사전으로 옮긴다
import type { GraphStoreV2 } from '../../model/graph'
import type { FixtureObject } from '../../model/object'
import type { EvidenceObservation } from '../../model/evidence'
import type { BorrowCap, JudgeGraph } from './judge'
import { addCrossSaasVendorEdges } from './crossSaasVendorEdges'
import { edgesFrom, hasEdge } from './edgeIndex'
import { addTo } from '../../utils/multimap'

type Props = Record<string, unknown>

export const VENDOR_EDGES = {
  orgDomains: [
    { provider: 'gws', objectType: 'Customer', path: 'customerDomain', emailDomain: false },
    { provider: 'gws', objectType: 'User', path: 'primaryEmail', emailDomain: true },
    { provider: 'microsoft', objectType: 'Domain', path: 'domain_name', emailDomain: false },
  ],
  outsideForward: [
    // mailboxType: 수집기가 메일함을 객체로 만들고 전달을 관계로 이었으면 그 흐름을 쓰고 표는 덧붙이지 않는다
    { provider: 'gws', objectType: 'User', path: 'gmail_forwarding', enabled: 'enabled', address: 'emailAddress', mailboxType: 'mailbox' },
  ],
  callerRunAs: [
    {
      provider: 'gws', objectType: 'Project',
      deployments: { path: 'deployments', field: 'executeAs', value: 'USER_ACCESSING', kindField: 'entryPointType', kind: 'WEB_APP' },
      manifest: { path: 'manifest.webapp.executeAs', value: 'USER_ACCESSING' },
      // 호출자 토큰은 매니페스트 scope 안에서만 쓰인다. scope 마다 빌릴 수 있는 객체 종류와 수준(.readonly 면 읽기, 아니면 관리)을 정한다.
      // types 가 없으면 같은 SaaS 의 객체 전부. 표에 없는 scope 는 관리 범위가 아니라 차용 간선을 만들지 않는다.
      // 근거: Google OAuth 2.0 Scopes for Google APIs (https://developers.google.com/identity/protocols/oauth2/scopes)
      scopes: {
        path: 'manifest.oauthScopes', prefix: 'https://www.googleapis.com/auth/', readonlySuffix: '.readonly',
        rules: [
          { scope: 'admin.directory.user', types: ['User'] },
          { scope: 'admin.directory.group', types: ['Group', 'Member'] },
          { scope: 'admin.directory.orgunit', types: ['OrgUnit'] },
          { scope: 'admin.directory.rolemanagement', types: ['Role', 'RoleAssignment'] },
          { scope: 'admin.directory.domain', types: ['Domains'] },
          { scope: 'admin.directory.customer', types: ['Customer'] },
          { scope: 'admin.directory.device', types: ['GoogleAppsCloudidentityDevicesV1Device', 'GoogleAppsCloudidentityDevicesV1DeviceUser'] },
          { scope: 'admin.' },
          { scope: 'cloud-platform' },
          { scope: 'apps.groups', types: ['Group', 'Member'] },
          { scope: 'apps.licensing' },
          { scope: 'ediscovery' },
          { scope: 'gmail.settings.sharing', types: ['User', 'SendAs'] },
        ],
      },
      author: { path: 'creator', userObjectType: 'User', userEmail: 'primaryEmail' },
    },
  ],
  // 고정 실행 신원으로 도는 자동화의 동작 범위. 신원 권한 가운데 자동화 토큰 scope 가 닿는 대상만 남긴다(engine#608, 2026-12-01).
  // scope 출처: 매니페스트 oauthScopes. 없으면 실행 신원 계정이 그 프로젝트 이름으로 승인한 OAuth 토큰(계정과 이름이 맞는 토큰이 하나일 때만).
  // 표에 없는 scope 나 종류를 정하지 못하는 scope 가 하나라도 있으면 동작 범위를 모름으로 둔다(지금처럼 「능력 범위 모름」).
  // .readonly 는 읽기. drive 는 공유 설정까지 바꿔 관리, 편집기 scope 는 내용만 바꿔 쓰기.
  // currentonly 는 스크립트가 붙은 파일 하나. 붙은 파일을 모르면 모름.
  // 근거: Google OAuth 2.0 Scopes for Google APIs (https://developers.google.com/identity/protocols/oauth2/scopes),
  //   Apps Script 승인 범위 (https://developers.google.com/apps-script/concepts/scopes)
  ownerRunAs: [
    {
      provider: 'gws', objectType: 'Project', title: 'title',
      manifestScopes: 'manifest.oauthScopes',
      token: { objectType: 'Token', grantee: 'grantee', name: 'displayText', scopes: 'scopes' },
      container: { paths: ['parentId', 'inferred_parent_file'], keyPrefix: 'GWS-FILE-', objectType: 'File' },
      mimePath: 'mimeType',
      prefix: 'https://www.googleapis.com/auth/', readonlySuffix: '.readonly', currentSuffix: '.currentonly',
      // Google 객체를 읽거나 바꾸지 않는 scope(로그인 정보, 외부 요청, 트리거 관리, 화면, 메일 보내기)
      none: ['openid', 'userinfo.email', 'userinfo.profile', 'script.external_request', 'script.scriptapp', 'script.container.ui', 'script.locale', 'script.send_mail'],
      rules: [
        { scope: 'drive', types: ['File', 'Drive'], level: 'admin' },
        { scope: 'spreadsheets', types: ['File'], mime: 'application/vnd.google-apps.spreadsheet', level: 'write' },
        { scope: 'documents', types: ['File'], mime: 'application/vnd.google-apps.document', level: 'write' },
        { scope: 'presentations', types: ['File'], mime: 'application/vnd.google-apps.presentation', level: 'write' },
        { scope: 'forms', types: ['File'], mime: 'application/vnd.google-apps.form', level: 'write' },
      ],
    },
  ],
  // 자동화를 부른 사람이 그 SaaS 기록에 남는 트리거(engine#609, 2026-12-01 결정). 트리거 사건을 만든 사람이 기록에 남고,
  // 수집 기간 안에 규칙 범위에서 규칙 실행 계정이 아닌 사람이 만든 그 사건이 실제로 기록에 있으면 호출자가 남는 것으로 본다(audit caller_recorded).
  // 사람: 계정 종류가 app(봇, 연동 앱)이 아닌 것. 범위 프로젝트가 없는 규칙은 모든 프로젝트.
  // 예약, webhook, 연동 앱 트리거는 부른 사람이 사건으로 남지 않아 표에 없다
  callerLogs: [
    {
      provider: 'atlassian', objectType: 'AutomationRule', trigger: 'trigger_type', scope: 'scope_project_ids', actor: 'actor_account_id',
      events: {
        'jira.issue.event.trigger:created': 'jira:issue_created',
        'jira.issue.event.trigger:commented': 'jira:issue_commented',
        'jira.issue.event.trigger:transitioned': 'jira:issue_transitioned',
      } as Record<string, string>,
      observation: { kind: 'audit_event', type: 'event_type', actorId: 'actor_id', actorType: 'actor_type', project: 'project_id', notPerson: ['app'] },
    },
  ],
  // Microsoft Graph / Exchange 권한 이름 -> M365 테넌트 투영 수준 및 대상 객체 종류
  // AppRoleAssignment / OAuth2PermissionGrant 가 Microsoft Graph ServicePrincipal(말단 노드)에서 멈추는 사각지대를
  // 테넌트 권한 간선으로 투영한다. 근거: Microsoft Graph permissions reference
  m365Permissions: [
    { match: 'application.readwrite', level: 'admin' as const },
    { match: 'approleassignment.readwrite', level: 'admin' as const },
    { match: 'directory.readwrite', level: 'admin' as const },
    { match: 'rolemanagement.readwrite', level: 'admin' as const },
    { match: 'organization.readwrite', level: 'admin' as const },
    { match: 'policy.readwrite', level: 'admin' as const },
    { match: 'domain.readwrite', level: 'admin' as const },
    { match: 'privilegedaccess.readwrite', level: 'admin' as const },
    { match: 'sites.fullcontrol', level: 'admin' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'full_access_as_app', level: 'admin' as const },
    { match: 'exchange.manageasapp', level: 'admin' as const },
    { match: 'mail.readwrite', level: 'admin' as const },
    { match: 'mailboxsettings.readwrite', level: 'admin' as const },
    { match: 'files.readwrite', level: 'write' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'sites.readwrite', level: 'write' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'sites.selected', level: 'write' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'user.readwrite', level: 'write' as const, types: ['user'] },
    { match: 'group.readwrite', level: 'write' as const, types: ['group', 'team'] },
    { match: 'groupmember.readwrite', level: 'write' as const, types: ['group', 'user'] },
    { match: 'mail.send', level: 'write' as const },
    { match: 'calendars.readwrite', level: 'write' as const },
    { match: 'contacts.readwrite', level: 'write' as const },
    { match: 'channelmessage.send', level: 'write' as const, types: ['channel', 'team'] },
    { match: 'team.readwrite', level: 'write' as const, types: ['team', 'channel'] },
    { match: 'chat.readwrite', level: 'write' as const },
    { match: 'tasks.readwrite', level: 'write' as const },
    { match: 'dataset.readwrite', level: 'write' as const },
    { match: 'workspace.readwrite', level: 'write' as const },
    { match: 'files.read', level: 'read' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'sites.read', level: 'read' as const, types: ['site', 'drive', 'driveitem'] },
    { match: 'mail.read', level: 'read' as const },
    { match: 'calendars.read', level: 'read' as const },
    { match: 'contacts.read', level: 'read' as const },
    { match: 'user.read.all', level: 'read' as const, types: ['user'] },
    { match: 'group.read.all', level: 'read' as const, types: ['group', 'team'] },
    { match: 'directory.read.all', level: 'read' as const },
    { match: 'channelmessage.read', level: 'read' as const, types: ['channel', 'team'] },
    { match: 'chat.read', level: 'read' as const },
    { match: 'auditlog.read', level: 'read' as const },
    { match: 'securityevents.read', level: 'read' as const },
    { match: 'reports.read', level: 'read' as const },
    { match: 'dataset.read', level: 'read' as const },
  ],
  // 실행 신원이 사람이 아닌 자동화의 주인 계정(담당 판별만 쓴다, judge.ts 담당). 권한 간선은 만들지 않는다:
  // 소유만으로 자동화를 고칠 수 있는지 공식 문서로 확인하지 못했다(2026-12-04 결정).
  // Salesforce 는 실행 신원이 붙는 FlowDefinitionView 와 소유자가 있는 FlowRecord 가 같은 조직, 같은 ApiName 으로만 이어진다.
  // FlowRecord 「Represents the details of a flow.」, OwnerId 는 User 참조
  //   (https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-flowrecord.html)
  automationOwner: [
    { provider: 'salesforce', objectType: 'FlowDefinitionView', join: 'ApiName', record: { objectType: 'FlowRecord', join: 'ApiName', owner: 'OwnerId' }, user: { objectType: 'User', id: 'Id' } },
  ],
} as const

function at(o: unknown, path: string): unknown {
  let x = o
  for (const k of path.split('.')) x = x && typeof x === 'object' ? (x as Props)[k] : undefined
  return x
}

const objectsOf = (graph: GraphStoreV2, provider: string, type: string): FixtureObject[] =>
  (graph.objectsByProvider.get(provider) ?? []).filter(o => o.canonical.object_type === type)

const props = (o: FixtureObject): Props => (o.canonical.properties ?? {}) as Props

/**
 * 매니페스트 scope 를 차용 상한으로 바꾼다. scope 하나는 표의 가장 앞에 맞는 규칙 하나로 정한다.
 * `.readonly` 로 끝나면 읽기, 아니면 관리. 표에 없는 scope 는 버린다
 */
export function callerScopeCap(
  scopes: readonly string[],
  table: { prefix: string; readonlySuffix: string; rules: readonly { scope: string; types?: readonly string[] }[] },
): BorrowCap[] {
  const out: BorrowCap[] = []
  for (const s of scopes) {
    if (!s.startsWith(table.prefix)) continue
    const name = s.slice(table.prefix.length)
    const rule = table.rules.find(r => (r.scope.endsWith('.') ? name.startsWith(r.scope) : name === r.scope || name.startsWith(`${r.scope}.`)))
    if (!rule) continue
    out.push({ level: name.endsWith(table.readonlySuffix) ? 'read' : 'admin', ...(rule.types ? { types: rule.types.map(t => t.toLowerCase()) } : {}) })
  }
  return out
}

type OwnerTable = (typeof VENDOR_EDGES.ownerRunAs)[number]
type Lv = 'read' | 'write' | 'admin'
const LV = { read: 1, write: 2, admin: 3 } as const

/**
 * 고정 실행 신원 자동화의 scope 를 대상별 동작 범위로 바꾼다. 모르는 scope 가 있으면 undefined(동작 범위 모름).
 * nodes: 판정 그래프 노드. mime: 파일 노드의 종류. container: 스크립트가 붙은 파일 노드
 */
export function ownerScopeCap(
  scopes: readonly string[],
  table: Pick<OwnerTable, 'prefix' | 'readonlySuffix' | 'currentSuffix' | 'none' | 'rules'>,
  callerTable: Parameters<typeof callerScopeCap>[1],
  nodes: JudgeGraph['nodes'],
  mime: ReadonlyMap<string, string>,
  provider: string,
  container?: string,
): Record<string, Lv> | undefined {
  const cap: Record<string, Lv> = {}
  const put = (k: string, l: Lv) => { if (!cap[k] || LV[cap[k]] < LV[l]) cap[k] = l }
  const each = (types: readonly string[], mt: string | undefined, l: Lv) => {
    const ts = new Set(types.map(t => t.toLowerCase()))
    for (const [k, n] of Object.entries(nodes)) {
      if (n.provider !== provider || !n.type || !ts.has(n.type)) continue
      if (mt && mime.get(k) !== mt) continue
      put(k, l)
    }
  }
  for (const s of scopes) {
    if (!s.startsWith(table.prefix)) return undefined
    const name = s.slice(table.prefix.length)
    if ((table.none as readonly string[]).includes(name)) continue
    const ro = name.endsWith(table.readonlySuffix)
    const cur = name.endsWith(table.currentSuffix)
    const base = ro ? name.slice(0, -table.readonlySuffix.length) : cur ? name.slice(0, -table.currentSuffix.length) : name
    const rule = table.rules.find(r => r.scope === base)
    if (rule) {
      if (cur) {
        if (!container || !nodes[container]) return undefined
        put(container, rule.level)
      } else each(rule.types, 'mime' in rule ? rule.mime : undefined, ro ? 'read' : rule.level)
      continue
    }
    // 관리 scope 는 접속자 권한 표의 종류를 쓴다. 종류가 없는 scope(SaaS 전체, 다른 SaaS 까지)는 범위를 정하지 못한다
    const admin = callerScopeCap([s], callerTable)
    if (admin.length !== 1 || !admin[0].types) return undefined
    each(admin[0].types, undefined, admin[0].level === 'read' ? 'read' : 'admin')
  }
  return cap
}

/** 표가 읽은 속성을 간선 근거로. 엔진 EdgeRef model 과 같은 모양(provider.objectType.property) */
const model = (provider: string, objectType: string, ...paths: string[]) => paths.map(p => ({ type: 'model', id: `${provider}.${objectType}.${p}` }))

const LEVEL_WEIGHT = { read: 1, write: 2, admin: 3 } as const

function matchM365Permission(raw: string): { level: 'read' | 'write' | 'admin'; types?: readonly string[] } | undefined {
  const norm = raw.trim().toLowerCase()
  if (!norm) return undefined
  for (const r of VENDOR_EDGES.m365Permissions) {
    if (norm === r.match || norm.startsWith(`${r.match}.`)) {
      return { level: r.level, ...('types' in r && r.types ? { types: r.types } : {}) }
    }
  }
  return undefined
}

function buildObjectIdIndex(objs: FixtureObject[], extraPropKeys: string[]): Map<string, FixtureObject> {
  const m = new Map<string, FixtureObject>()
  for (const o of objs) {
    m.set(o.fixture_key, o)
    const id = (o.canonical.identifiers as Props | undefined)?.id
    if (typeof id === 'string' && id) m.set(id, o)
    const p = props(o)
    for (const k of extraPropKeys) {
      const v = p[k]
      if (typeof v === 'string' && v) m.set(v, o)
    }
  }
  return m
}

function extractMessageRuleForwards(p: Props): string[] {
  const out: string[] = []
  if (Array.isArray(p.forwards)) {
    for (const f of p.forwards) if (typeof f === 'string' && f.includes('@')) out.push(f.trim().toLowerCase())
  }
  const actions = p.actions as Props | undefined
  if (actions && typeof actions === 'object') {
    for (const field of ['forwardTo', 'redirectTo', 'forwardAsAttachmentTo']) {
      const list = actions[field]
      if (!Array.isArray(list)) continue
      for (const item of list) {
        const addr = typeof item === 'string'
          ? item
          : String((item as Props)?.emailAddress && typeof (item as Props).emailAddress === 'object'
            ? ((item as Props).emailAddress as Props).address ?? ''
            : (item as Props)?.address ?? '')
        if (addr.includes('@')) out.push(addr.trim().toLowerCase())
      }
    }
  }
  return [...new Set(out)]
}

function addM365VendorEdges(
  graph: GraphStoreV2,
  g: JudgeGraph,
  domains: Set<string>,
  node: (k: string, n: JudgeGraph['nodes'][string]) => void,
): void {
  const tenants = objectsOf(graph, 'microsoft', 'Tenant')
  const tenantKey = tenants[0]?.fixture_key
  const sps = objectsOf(graph, 'microsoft', 'ServicePrincipal')
  const apps = objectsOf(graph, 'microsoft', 'Application')
  const users = objectsOf(graph, 'microsoft', 'User')

  const spById = buildObjectIdIndex(sps, ['sp_id', 'appId'])
  const spByAppId = new Map<string, FixtureObject>()
  for (const sp of sps) {
    const appId = props(sp).appId
    if (typeof appId === 'string' && appId) spByAppId.set(appId, sp)
  }
  const appById = buildObjectIdIndex(apps, ['application_id', 'appId'])
  const userById = buildObjectIdIndex(users, ['user_id', 'userPrincipalName'])

  // 1) M365 MessageRule 외부 자동 전달 -> 데이터 흐름 간선 (내부 검증 도메인은 제외)
  for (const rule of objectsOf(graph, 'microsoft', 'MessageRule')) {
    const p = props(rule)
    const enabled = p.isEnabled === true || p.is_enabled === true
    if (!enabled) continue
    const forwards = extractMessageRuleForwards(p)
    if (!forwards.length) continue
    let ownerKey: string | undefined
    if (typeof p.user_id === 'string') ownerKey = userById.get(p.user_id)?.fixture_key
    if (!ownerKey) {
      for (const rel of graph.outgoingRelationsByObject.get(rule.fixture_key) ?? []) {
        if (rel.relationType === 'contained_in' || rel.relationType === 'runs_as') {
          const tgt = rel.targetKey
          if (tgt && userById.has(tgt)) { ownerKey = userById.get(tgt)!.fixture_key; break }
        }
      }
    }
    if (!ownerKey) continue
    const refs = model('microsoft', 'MessageRule', 'forwards')
    for (const address of forwards) {
      const domain = address.split('@')[1] ?? ''
      if (!domain || domains.has(domain)) continue
      const content = `mail:${ownerKey}`
      const receiver = `outside:${address}`
      const box = `outside-box:${address}`
      node(content, { kind: 'res', cls: 'content', org: 'in', provider: 'microsoft', holds: true })
      node(receiver, { kind: 'person', org: 'unknown' })
      node(box, { kind: 'res', cls: 'content', org: 'out' })
      g.edges.push({ kind: '권한', from: ownerKey, to: content, level: 'admin', refs })
      g.edges.push({ kind: '권한', from: receiver, to: box, level: 'admin', refs })
      g.edges.push({ kind: '데이터 흐름', from: content, to: box, via: rule.fixture_key, refs, revocable: true })
    }
  }

  // 2) AppRoleAssignment / OAuth2PermissionGrant -> M365 Tenant 권한 투영
  if (tenantKey) {
    type ProjKey = string
    const projected = new Map<ProjKey, { from: string; level: 'read' | 'write' | 'admin'; appliesTo?: string[]; refs: { type: string; id: string }[] }>()
    const recordPerm = (spKey: string, permName: string, ref: { type: string; id: string }) => {
      const matched = matchM365Permission(permName)
      if (!matched) return
      const scopeKey = matched.types ? [...matched.types].sort().join(',') : '*'
      const k = `${spKey}|${scopeKey}`
      const prev = projected.get(k)
      if (!prev) {
        projected.set(k, {
          from: spKey,
          level: matched.level,
          ...(matched.types ? { appliesTo: [...matched.types] } : {}),
          refs: [ref],
        })
      } else {
        if (LEVEL_WEIGHT[matched.level] > LEVEL_WEIGHT[prev.level]) prev.level = matched.level
        if (!prev.refs.some(r => r.type === ref.type && r.id === ref.id)) prev.refs.push(ref)
      }
    }

    for (const ara of objectsOf(graph, 'microsoft', 'AppRoleAssignment')) {
      const p = props(ara)
      if (p.principal_type && p.principal_type !== 'ServicePrincipal') continue
      const sp = typeof p.principal_id === 'string' ? spById.get(p.principal_id) : undefined
      const roleVal = typeof p.app_role_value === 'string' ? p.app_role_value : ''
      if (!sp || !roleVal) continue
      recordPerm(sp.fixture_key, roleVal, { type: 'model', id: `microsoft.AppRoleAssignment.${roleVal}` })
    }

    for (const grant of objectsOf(graph, 'microsoft', 'OAuth2PermissionGrant')) {
      const p = props(grant)
      const consent = String(p.consent_type ?? p.consentType ?? '')
      if (consent && consent !== 'AllPrincipals') continue
      const cid = typeof p.client_id === 'string' ? p.client_id : typeof p.clientId === 'string' ? p.clientId : undefined
      const sp = cid ? spById.get(cid) : undefined
      const scopeStr = typeof p.scope === 'string' ? p.scope : ''
      if (!sp || !scopeStr) continue
      for (const token of scopeStr.split(/\s+/)) {
        if (token) recordPerm(sp.fixture_key, token, { type: 'model', id: `microsoft.OAuth2PermissionGrant.${token}` })
      }
    }

    for (const entry of projected.values()) {
      g.edges.push({
        kind: '권한',
        from: entry.from,
        to: tenantKey,
        level: entry.level,
        ...(entry.appliesTo ? { appliesTo: entry.appliesTo } : {}),
        known: true,
        source: 'config',
        refs: entry.refs,
        revocable: true,
      })
    }
  }

  // 3) Cross-SaaS 진입 간선: GitHub Repository -> M365 FederatedIdentityCredential -> ServicePrincipal
  const ghRepos = objectsOf(graph, 'github', 'Repository')
  const repoByFullName = new Map<string, FixtureObject>()
  for (const r of ghRepos) {
    const fn = String(props(r).full_name ?? props(r).fullName ?? '').toLowerCase()
    if (fn) repoByFullName.set(fn, r)
  }

  const resolveSpForApp = (appObj: FixtureObject): FixtureObject | undefined => {
    for (const rel of graph.outgoingRelationsByObject.get(appObj.fixture_key) ?? []) {
      if (rel.relationType === 'acts_as') {
        const tgt = rel.targetKey
        if (tgt && spById.has(tgt)) return spById.get(tgt)
      }
    }
    const appId = props(appObj).appId
    return typeof appId === 'string' ? spByAppId.get(appId) : undefined
  }

  for (const fic of objectsOf(graph, 'microsoft', 'FederatedIdentityCredential')) {
    const p = props(fic)
    const issuer = String(p.issuer ?? '').toLowerCase()
    const subject = String(p.subject ?? '')
    if (!issuer.includes('token.actions.githubusercontent.com')) continue
    const m = /^repo:([^:]+):/i.exec(subject)
    if (!m) continue
    const repo = repoByFullName.get(m[1].toLowerCase())
    if (!repo) continue

    let appObj = typeof p.app_id === 'string' ? appById.get(p.app_id) : undefined
    if (!appObj) {
      for (const rel of graph.outgoingRelationsByObject.get(fic.fixture_key) ?? []) {
        if (rel.relationType === 'contained_in') {
          const tgt = rel.targetKey
          if (tgt && appById.has(tgt)) { appObj = appById.get(tgt); break }
        }
      }
    }
    const sp = appObj ? resolveSpForApp(appObj) : undefined
    const targetIdentity = sp?.fixture_key ?? appObj?.fixture_key
    if (!targetIdentity) continue
    if (hasEdge(g, '실행 신원', repo.fixture_key, targetIdentity)) continue

    g.edges.push({
      kind: '실행 신원',
      from: repo.fixture_key,
      to: targetIdentity,
      refs: model('microsoft', 'FederatedIdentityCredential', 'issuer', 'subject'),
      revocable: true,
    })
  }
}

/**
 * 자동화 노드에 호출자 기록 표시(audit caller_recorded)를 단다. 표 callerLogs 의 트리거이고 기록에 사람이 만든 트리거 사건이 있을 때만.
 * 판정은 이 표시가 있는 자동화와 그 실행 신원을 추적성 상실로 내지 않는다(명세 6절)
 */
export function addCallerLogs(graph: GraphStoreV2, observations: Iterable<EvidenceObservation>, g: JudgeGraph): void {
  const obs = [...observations]
  for (const c of VENDOR_EDGES.callerLogs) {
    const o = c.observation
    for (const rule of objectsOf(graph, c.provider, c.objectType)) {
      const n = g.nodes[rule.fixture_key]
      if (n?.kind !== 'auto' || n.audit) continue
      const p = props(rule)
      const type = c.events[String(at(p, c.trigger) ?? '')]
      if (!type) continue
      const scope = ((at(p, c.scope) as unknown[] | undefined) ?? []).map(String)
      const actor = String(at(p, c.actor) ?? '')
      const hit = obs.some(x => x.kind === o.kind && x.attributes[o.type] === type
        && typeof x.attributes[o.actorId] === 'string' && x.attributes[o.actorId] !== actor
        && !(o.notPerson as readonly string[]).includes(String(x.attributes[o.actorType] ?? ''))
        && (!scope.length || scope.includes(String(x.attributes[o.project] ?? ''))))
      if (hit) g.nodes[rule.fixture_key] = { ...n, audit: 'caller_recorded' }
    }
  }
}

export function addVendorEdges(graph: GraphStoreV2, g: JudgeGraph): void {
  const node = (k: string, n: JudgeGraph['nodes'][string]) => { if (!g.nodes[k]) g.nodes[k] = n }

  const domains = new Set<string>()
  for (const d of VENDOR_EDGES.orgDomains) {
    for (const o of objectsOf(graph, d.provider, d.objectType)) {
      const v = String(at(props(o), d.path) ?? '').toLowerCase()
      const domain = d.emailDomain ? v.split('@')[1] : v
      if (domain) domains.add(domain)
    }
  }

  // 정규화가 이미 메일함 객체에서 조직 밖 노드까지 닿는 데이터 흐름을 만들었으면 표는 덧붙이지 않는다(같은 전달을 두 번 판정하지 않는다).
  // 메일함에서 아무 자동화로나 흐르는 것만으로는 빼지 않는다. 그 흐름이 밖에 닿는지 모르면 표 간선을 둔다
  const flowNext = new Map<string, string[]>()
  for (const e of g.edges) if (e.kind === '데이터 흐름') addTo(flowNext, e.from, e.to)
  const reachesOutside = (start: string) => {
    const seen = new Set([start])
    const st = [start]
    while (st.length) for (const y of flowNext.get(st.pop()!) ?? []) {
      if (g.nodes[y]?.org === 'out') return true
      if (!seen.has(y)) { seen.add(y); st.push(y) }
    }
    return false
  }
  const modeledFlow = (account: string, mailboxType: string) =>
    edgesFrom(g, '권한', account).some(e => g.nodes[e.to]?.type === mailboxType && reachesOutside(e.to))

  for (const f of VENDOR_EDGES.outsideForward) {
    for (const o of objectsOf(graph, f.provider, f.objectType)) {
      const fw = at(props(o), f.path) as Props | undefined
      const address = String(fw?.[f.address] ?? '').toLowerCase()
      if (!fw?.[f.enabled] || !address) continue
      if (modeledFlow(o.fixture_key, f.mailboxType)) continue
      const domain = address.split('@')[1] ?? ''
      if (!domain || domains.has(domain)) continue
      const content = `mail:${o.fixture_key}`
      const receiver = `outside:${address}`
      const box = `outside-box:${address}`
      // 메일 내용은 그 계정의 SaaS 안에 있다(침입 탐지가 감사 로그 수집을 SaaS 로 본다)
      node(content, { kind: 'res', cls: 'content', org: 'in', provider: f.provider, holds: true })
      // 메일 도메인만으로 조직 밖이라 정하지 않는다(규칙 6). 조직 경계 입력이 생기기 전에는 모름
      node(receiver, { kind: 'person', org: 'unknown' })
      node(box, { kind: 'res', cls: 'content', org: 'out' })
      const refs = model(f.provider, f.objectType, f.path)
      g.edges.push({ kind: '권한', from: o.fixture_key, to: content, level: 'admin', refs })
      g.edges.push({ kind: '권한', from: receiver, to: box, level: 'admin', refs })
      g.edges.push({ kind: '데이터 흐름', from: content, to: box, refs, revocable: true })
    }
  }

  for (const c of VENDOR_EDGES.callerRunAs) {
    const users = objectsOf(graph, c.provider, c.author.userObjectType)
    // 이메일(소문자)로 찾는다. 같은 이메일이 여럿이면 처음 사용자
    const userByEmail = new Map<string, FixtureObject>()
    for (const u of users) {
      const em = String(at(props(u), c.author.userEmail) ?? '').toLowerCase()
      if (!userByEmail.has(em)) userByEmail.set(em, u)
    }
    for (const o of objectsOf(graph, c.provider, c.objectType)) {
      const p = props(o)
      const deployments = ((at(p, c.deployments.path) as Props[] | undefined) ?? [])
        .filter(d => d[c.deployments.kindField] === c.deployments.kind && d[c.deployments.field] === c.deployments.value)
      if (!deployments.length && at(p, c.manifest.path) !== c.manifest.value) continue
      const scopes = (at(p, c.scopes.path) as string[] | undefined) ?? []
      const borrowCap = callerScopeCap(scopes, c.scopes)
      if (!borrowCap.length) continue
      const creator = String(at(p, c.author.path) ?? '').toLowerCase()
      if (!creator) continue
      const author = userByEmail.get(creator)
      if (!author) continue
      if (g.nodes[o.fixture_key]) g.nodes[o.fixture_key] = { ...g.nodes[o.fixture_key], kind: 'auto', cls: undefined, author: author.fixture_key }
      // 작성자 관리 권한은 정규화가 owned_by 관계로 낸다(2026-11-15). 그 관계가 없는 옛 데이터셋(measured_v2, model_v1)에만 표가 덧붙인다
      const ownerEdge = edgesFrom(g, '권한', author.fixture_key).some(e => e.to === o.fixture_key && e.level === 'admin')
      if (!ownerEdge) g.edges.push({ kind: '권한', from: author.fixture_key, to: o.fixture_key, level: 'admin', refs: model(c.provider, c.objectType, c.author.path) })
      g.edges.push({ kind: '실행 신원', from: o.fixture_key, to: o.fixture_key, mode: 'caller', borrowAdminOnly: true, borrowCap,
        refs: model(c.provider, c.objectType, deployments.length ? c.deployments.path : c.manifest.path, c.scopes.path), revocable: true })
    }
  }

  for (const c of VENDOR_EDGES.ownerRunAs) {
    const tokens = objectsOf(graph, c.provider, c.token.objectType)
    const files = objectsOf(graph, c.provider, c.container.objectType)
    const mime = new Map(files.map(f => [f.fixture_key, String(at(props(f), c.mimePath) ?? '')]))
    const fileById = new Map(files.map(f => [String(at(f.canonical.identifiers, 'id.value') ?? ''), f.fixture_key]))
    const runAs = new Map<string, JudgeGraph['edges']>()
    for (const e of g.edges) if (e.kind === '실행 신원' && (e.mode ?? 'fixed') === 'fixed' && !e.cap) addTo(runAs, e.from, e)
    for (const o of objectsOf(graph, c.provider, c.objectType)) {
      const edges = runAs.get(o.fixture_key)
      if (!edges) continue
      const p = props(o)
      const raw = String(c.container.paths.map(k => at(p, k)).find(v => v) ?? '')
      const container = raw.startsWith(c.container.keyPrefix) ? fileById.get(raw.slice(c.container.keyPrefix.length)) : raw ? fileById.get(raw) : undefined
      const title = String(at(p, c.title) ?? '')
      for (const e of edges) {
        let scopes = at(p, c.manifestScopes) as string[] | undefined
        let refs = model(c.provider, c.objectType, c.manifestScopes)
        if (!Array.isArray(scopes)) {
          const hits = tokens.filter(t => String(at(props(t), c.token.name) ?? '') === title
            && ((at(t.canonical.references, `${c.token.grantee}.targets`) as Props[] | undefined) ?? []).some(x => x.value === e.to))
          if (hits.length !== 1) continue
          scopes = (at(props(hits[0]), c.token.scopes) as string[] | undefined) ?? []
          refs = [...model(c.provider, c.token.objectType, c.token.name, c.token.scopes), { type: 'object', id: hits[0].fixture_key }]
        }
        const cap = ownerScopeCap(scopes, c, VENDOR_EDGES.callerRunAs[0].scopes, g.nodes, mime, c.provider, container)
        if (!cap) continue
        e.cap = cap
        e.refs = [...(e.refs ?? []), ...refs]
      }
    }
  }

  const tenantOf = (o: FixtureObject) => String(at(o.canonical, 'references.tenant.targets.0.value') ?? '')
  for (const c of VENDOR_EDGES.automationOwner) {
    const userKey = new Map(objectsOf(graph, c.provider, c.user.objectType).map(u => [`${tenantOf(u)}|${String(at(props(u), c.user.id) ?? '')}`, u.fixture_key]))
    const owners = new Map<string, Set<string>>()
    for (const r of objectsOf(graph, c.provider, c.record.objectType)) {
      const name = String(at(props(r), c.record.join) ?? '')
      const user = userKey.get(`${tenantOf(r)}|${String(at(props(r), c.record.owner) ?? '')}`)
      if (!name || !user || g.nodes[user]?.kind !== 'person') continue
      const k = `${tenantOf(r)}|${name}`
      owners.set(k, (owners.get(k) ?? new Set<string>()).add(user))
    }
    for (const o of objectsOf(graph, c.provider, c.objectType)) {
      const found = owners.get(`${tenantOf(o)}|${String(at(props(o), c.join) ?? '')}`)
      const n = g.nodes[o.fixture_key]
      if (found && n?.kind === 'auto') g.nodes[o.fixture_key] = { ...n, owners: [...found].sort() }
    }
  }

  addM365VendorEdges(graph, g, domains, node)
  addCrossSaasVendorEdges(graph, g)
}
