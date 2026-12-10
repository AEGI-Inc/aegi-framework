import type { CallApi, CallDef } from '../lib/runner'
import { bearerAuth } from '../lib/auth'
import { missingCredential } from '../config'
import type { ProviderContext } from './common'

const DEFAULT_BASE_URL = 'https://api.vercel.com'
const PAGE_LIMIT = 1000
const DETAIL_LIMIT = 1000

const KNOWN_PROTECTION_MODES = new Set([
  'all',
  'all_except_custom_domains',
  'preview',
  'prod_deployment_urls_and_all_previews',
])

const COVERS_PRODUCTION = new Set([
  'all',
  'all_except_custom_domains',
  'prod_deployment_urls_and_all_previews',
])

const COVERS_PREVIEW = new Set([
  'all',
  'all_except_custom_domains',
  'preview',
  'prod_deployment_urls_and_all_previews',
])

const KNOWN_NON_READY_STATES = new Set([
  'BUILDING',
  'ERROR',
  'CANCELED',
  'QUEUED',
  'INITIALIZING',
])

function pick(row: any, names: string): Record<string, unknown> {
  if (!row || typeof row !== 'object') return {}
  const out: Record<string, unknown> = {}
  for (const name of names.split(' ')) {
    const value = row[name]
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[name] = value
    }
  }
  return out
}

function words(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((v): v is string => typeof v === 'string' && /^[\w.:-]{1,200}$/.test(v))
}

export function safeHost(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.port) {
      return bareHostname(url.hostname)
    }
  } catch {
    return undefined
  }
  return undefined
}

export function parseSafePositiveInt(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined
  }
  if (typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value.trim())) {
    const n = Number(value.trim())
    return Number.isSafeInteger(n) && n > 0 ? String(n) : undefined
  }
  return undefined
}

function projectProtectionField(raw: any, key: 'ssoProtection' | 'passwordProtection' | 'passport'): {
  present: boolean
  mode: string | null | 'missing' | 'unrecognized'
  sanitized: { deploymentType: string } | null | undefined
} {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(raw, key)) {
    return { present: false, mode: 'missing', sanitized: undefined }
  }
  const val = raw[key]
  if (val === null) {
    return { present: true, mode: null, sanitized: null }
  }
  if (typeof val === 'object' && typeof val.deploymentType === 'string') {
    const dt = val.deploymentType
    if (KNOWN_PROTECTION_MODES.has(dt)) {
      return { present: true, mode: dt, sanitized: { deploymentType: dt } }
    }
    return { present: true, mode: 'unrecognized', sanitized: { deploymentType: dt } }
  }
  return { present: true, mode: 'missing', sanitized: undefined }
}

function sanitizeTrustedIps(raw: any): Record<string, unknown> | null | undefined {
  if (raw === null) return null
  if (!raw || typeof raw !== 'object') return undefined
  const addresses = Array.isArray(raw.addresses)
    ? raw.addresses.filter((a: any) => a && typeof a.value === 'string').map((a: any) => ({
      value: String(a.value),
      type: typeof a.type === 'string' ? a.type : undefined,
    }))
    : undefined
  return {
    ...pick(raw, 'deploymentType protectionMode'),
    ...(addresses ? { addressCount: addresses.length, addresses } : {}),
  }
}

export function sanitizeTeam(r: any): Record<string, unknown> {
  const ddp = r?.defaultDeploymentProtection
  const defaultDeploymentProtection = ddp && typeof ddp === 'object'
    ? {
        ssoProtection: ddp.ssoProtection === null
          ? null
          : typeof ddp.ssoProtection?.deploymentType === 'string'
            ? { deploymentType: ddp.ssoProtection.deploymentType }
            : undefined,
        passwordProtection: ddp.passwordProtection === null
          ? null
          : typeof ddp.passwordProtection?.deploymentType === 'string'
            ? { deploymentType: ddp.passwordProtection.deploymentType }
            : undefined,
      }
    : undefined
  return {
    ...pick(r, 'id slug name createdAt updatedAt parentId orgRootTeamId directorySyncType requireVerifiedCommits'),
    plan: pick(r?.billing, 'plan').plan,
    sso: pick(r?.saml, 'enforced connectionState'),
    ...(defaultDeploymentProtection ? { defaultDeploymentProtection } : {}),
  }
}

export function sanitizeProject(r: any): Record<string, unknown> {
  const sso = projectProtectionField(r, 'ssoProtection')
  const password = projectProtectionField(r, 'passwordProtection')
  const passport = projectProtectionField(r, 'passport')
  const rawLink = r?.link
  const git: Record<string, unknown> = pick(rawLink, 'type projectId uuid org repo repoOwner repoSlug productionBranch')
  const safeRepoId = parseSafePositiveInt(rawLink?.repoId)
  if (safeRepoId !== undefined) git.repoId = safeRepoId

  const connectConfigurations = Array.isArray(r?.connectConfigurations)
    ? r.connectConfigurations
        .filter((c: any) => c && typeof c.connectConfigurationId === 'string')
        .map((c: any) => pick(c, 'connectConfigurationId envId passive buildsEnabled'))
    : undefined

  return {
    ...pick(r, 'id accountId name framework createdAt updatedAt paused gitForkProtection directoryListing productionBranch'),
    git,
    ...(sso.present ? { ssoProtection: sso.sanitized } : {}),
    ...(password.present ? { passwordProtection: password.sanitized } : {}),
    ...(passport.present ? { passport: passport.sanitized } : {}),
    ...(Object.hasOwn(r ?? {}, 'trustedIps') ? { trustedIps: sanitizeTrustedIps(r.trustedIps) } : {}),
    ...(Object.hasOwn(r ?? {}, 'ipBlocking') ? { projectIpBlockingConfigured: r.ipBlocking !== null && r.ipBlocking !== false } : {}),
    oidc: pick(r?.oidcTokenConfig, 'enabled issuerMode'),
    ...(connectConfigurations ? { connectConfigurations } : {}),
  }
}

/**
 * Derive generated-URL exposure (`true` | `false` | `'unknown'`) strictly from
 * known deployment state, generated hostname, project protection scopes, and team defaults.
 * Never infers exposure from existence, missing protection fields, unrecognized mode,
 * missing project, or non-READY/unrelated deployments.
 */
export function deriveGeneratedUrlExposure(
  deployment: any,
  project: any,
  team: any,
): boolean | 'unknown' {
  if (!deployment || typeof deployment !== 'object') return 'unknown'
  const state = deployment.readyState ?? deployment.state
  if (typeof state === 'string' && KNOWN_NON_READY_STATES.has(state)) {
    return false
  }
  if (state !== 'READY') return 'unknown'
  if (!bareHostname(deployment.url)) return 'unknown'
  if (!project || typeof project !== 'object') return 'unknown'
  if (deployment.projectId && deployment.projectId !== project.id) return 'unknown'

  const target = deployment.target
  if (![null, 'production', 'staging', 'preview'].includes(target)) return 'unknown'
  const covers = target === 'production' ? COVERS_PRODUCTION : COVERS_PREVIEW

  const sso = projectProtectionField(project, 'ssoProtection')
  const password = projectProtectionField(project, 'passwordProtection')
  const passport = projectProtectionField(project, 'passport')
  const protections = [sso.mode, password.mode, passport.mode]
  if (protections.some(mode => mode && covers.has(mode))) return false
  if ([sso.mode, password.mode].some(mode => mode === 'missing' || mode === 'unrecognized')) return 'unknown'
  if (!['hobby', 'pro', 'enterprise'].includes(team?.plan)) return 'unknown'
  if (passport.mode === 'unrecognized' || project.trustedIps || project.projectIpBlockingConfigured) return 'unknown'
  // Passport and Trusted IPs are Enterprise features. Missing Enterprise settings are inconclusive.
  if (team.plan === 'enterprise' && (passport.mode === 'missing' || project.trustedIps !== null)) return 'unknown'

  return true
}

function bareHostname(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 253) return undefined
  const normalized = value.toLowerCase()
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized) ? normalized : undefined
}

export function sanitizeDeployment(r: any, project?: any, team?: any): Record<string, unknown> {
  const gitSource = r?.gitSource
  const git: Record<string, unknown> = pick(gitSource, 'type projectId ref sha')
  const safeRepoId = parseSafePositiveInt(gitSource?.repoId)
  if (safeRepoId !== undefined) git.repoId = safeRepoId
  const exposure = deriveGeneratedUrlExposure(r, project, team)
  return {
    ...pick(r, 'uid id name projectId target source createdAt ready readyState state type'),
    url: bareHostname(r?.url),
    creatorId: pick(r?.creator, 'uid').uid,
    git,
    customEnvironmentId: pick(r?.customEnvironment, 'id').id,
    generatedUrlExposure: exposure,
  }
}

function sanitizeAlias(row: any) {
  const alias = bareHostname(row.alias)
  return {
    ...pick(row, 'uid projectId createdAt updatedAt redirectStatusCode'),
    name: alias,
    alias,
    deploymentId: !row.deletedAt && !row.redirect ? pick(row, 'deploymentId').deploymentId : undefined,
    ...(Object.hasOwn(row, 'redirect') ? { redirectConfigured: Boolean(row.redirect) } : {}),
  }
}

function historyWindow(api: CallApi) {
  const since = Date.parse(api.period.since)
  const until = Date.parse(api.period.until)
  if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until) {
    api.partial('invalid_collection_period')
    return
  }
  return { since, until }
}

export function vercelCalls(ctx: ProviderContext): CallDef[] {
  const { config, creds } = ctx
  const teamId = config.vercel?.teamId?.trim() ?? ''
  const base = DEFAULT_BASE_URL
  const auth = () => bearerAuth('CRED-VC-01', creds.get('VERCEL_ACCESS_TOKEN') ?? '')
  const baseUnavailable = () =>
    missingCredential(creds, 'CRED-VC-01') ?? (!/^team_[A-Za-z0-9_-]+$/.test(teamId) ? 'config_invalid:vercel.teamId' : null)

  let teamVerified = false
  let teamObj: Record<string, unknown> | undefined
  const projectMap = new Map<string, Record<string, unknown>>()
  // Runner의 순차 실행에서 VC-projectDomains → VC-aliases → VC-deployments 순으로 값을 넘긴다.
  // 일부 호출만 다시 돌릴 때 선행 호출을 빠뜨리면 기간 밖 별칭과 배포 보충이 생략된다.
  // 호출을 병렬화할 때도 이 순서를 보장해야 한다.
  const domainProjects = new Map<string, string | null>()
  const aliasDeployments = new Map<string, string | null>()
  const groupIds: string[] = []

  const unavailable = () => baseUnavailable() ?? (teamVerified ? null : 'team_not_verified')
  const call = (
    id: string,
    title: string,
    run: (api: CallApi) => Promise<void>,
    opts: { requireTeam?: boolean; fanoutFrom?: string } = {},
  ): CallDef => ({
    id,
    provider: 'vercel',
    title,
    credential: 'CRED-VC-01',
    unavailable: opts.requireTeam === false ? baseUnavailable : unavailable,
    ...(opts.fanoutFrom ? { fanoutFrom: opts.fanoutFrom } : {}),
    run,
  })

  const withTeamQuery = (path: string, query: Record<string, string | number | undefined> = {}) => {
    const sp = new URLSearchParams()
    if (!path.startsWith('/v3/teams/')) sp.set('teamId', teamId)
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') sp.set(k, String(v))
    }
    const qs = sp.toString()
    return `${base}${path}${qs ? `?${qs}` : ''}`
  }

  async function listCursor(
    api: CallApi,
    path: string,
    listKey: string,
    cursorParam: 'until' | 'next' | 'offset' | null,
    mapRow: (row: any) => any,
    params: Record<string, unknown> = {},
    extraQuery: Record<string, string | number | undefined> = {},
  ): Promise<any[]> {
    const all: any[] = []
    const seen = new Set<string>()
    let cursor: string | number | undefined
    while (true) {
      const url = withTeamQuery(path, {
        ...(cursorParam ? { limit: 100 } : {}),
        ...extraQuery,
        ...(cursorParam && cursor !== undefined ? { [cursorParam]: cursor } : {}),
      })
      const rowsOf = (body: any) => Array.isArray(body) ? body : body?.[listKey]
      const page = await api.get<any>({
        url,
        auth: auth(),
        params,
        verify: body => Array.isArray(rowsOf(body)) && rowsOf(body).some((row: any) =>
          (row?.teamId && row.teamId !== teamId) ||
          (listKey === 'projects' && row?.accountId && row.accountId !== teamId) ||
          (params.projectId && row?.ProjectId && row.ProjectId !== params.projectId) ||
          (params.projectId && row?.projectId && row.projectId !== params.projectId)
        ) ? 'Vercel list row mismatches requested team or project' : null,
        transform: body => {
          const rows = rowsOf(body)
          const next = cursorParam === 'offset' ? body?.pagination?.Id : body?.pagination?.next
          return {
            items: Array.isArray(rows) && rows.every(row => row && typeof row === 'object' && !Array.isArray(row)) ? rows.map(mapRow) : null,
            continuation: typeof next === 'number' || (typeof next === 'string' && /^[\w.:-]{1,512}$/.test(next)) ? next : null,
            hasNext: body?.pagination?.hasNext === true || (next !== null && next !== undefined && next !== ''),
          }
        },
      })
      if (!page) {
        if (cursor !== undefined) api.partial('next_page_unavailable')
        break
      }
      if (!Array.isArray(page.items)) {
        api.partial('items_not_array')
        break
      }
      for (const item of page.items) all.push(item)
      if (!page.hasNext) break
      const next = page.continuation
      if (!cursorParam || next === null || next === undefined) {
        api.partial('missing_or_unsupported_cursor')
        break
      }
      if (seen.size + 1 >= PAGE_LIMIT) {
        api.partial(`limit:max_pages=${PAGE_LIMIT}`)
        break
      }
      const nextStr = String(next)
      if (seen.has(nextStr)) {
        api.partial('page_token_repeated')
        break
      }
      seen.add(nextStr)
      cursor = next
    }
    return all
  }

  return [
    call(
      'VC-team',
      'Team',
      async api => {
        const body = await api.get<any>({
          url: `${base}/v2/teams/${encodeURIComponent(teamId)}`,
          auth: auth(),
          params: { teamId },
          verify: raw => raw?.id !== teamId ? 'Vercel team ID missing or mismatched' : null,
          transform: sanitizeTeam,
        })
        if (body && body.id === teamId) {
          teamVerified = true
          teamObj = body
        }
      },
      { requireTeam: false },
    ),
    call('VC-members', 'Team members', async api => {
      await listCursor(
        api,
        `/v3/teams/${encodeURIComponent(teamId)}/members`,
        'members',
        'until',
        r => ({
          ...pick(r, 'uid username name email role confirmed createdAt membershipSource isEnterpriseManaged'),
          teamRoles: words(r?.teamRoles),
        }),
        { teamId },
      )
    }),
    call('VC-projects', 'Projects', async api => {
      const items = await listCursor(
        api,
        '/v10/projects',
        'projects',
        'until',
        r => {
          const proj = sanitizeProject(r)
          if (typeof proj.id === 'string') projectMap.set(proj.id, proj)
          return proj
        },
        { teamId },
      )
      void items
    }),
    call(
      'VC-project',
      'Project details',
      async api => {
        for (const projectId of [...projectMap.keys()]) {
          await api.optional(`project:${projectId}`, async () => {
            const detail = await api.get<any>({
              url: withTeamQuery(`/v9/projects/${encodeURIComponent(projectId)}`),
              auth: auth(),
              params: { teamId, projectId },
              verify: raw => raw?.id !== projectId || (raw?.accountId && raw.accountId !== teamId) ? 'Vercel project or team ID mismatched' : null,
              transform: sanitizeProject,
            })
            if (detail) projectMap.set(projectId, { ...projectMap.get(projectId), ...detail })
          })
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call(
      'VC-environments',
      'Custom environments',
      async api => {
        for (const projectId of projectMap.keys()) {
          await api.optional(`environments:${projectId}`, () =>
            listCursor(
              api,
              `/v9/projects/${encodeURIComponent(projectId)}/custom-environments`,
              'environments',
              null,
              r => ({ ...pick(r, 'id slug type createdAt updatedAt'), name: pick(r, 'slug').slug, projectId }),
              { teamId, projectId },
            ),
          )
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call(
      'VC-projectMembers',
      'Project members',
      async api => {
        for (const projectId of projectMap.keys()) {
          await api.optional(`projectMembers:${projectId}`, () =>
            listCursor(
              api,
              `/v1/projects/${encodeURIComponent(projectId)}/members`,
              'members',
              'until',
              r => ({ ...pick(r, 'uid role teamRole computedProjectRole createdAt'), projectId }),
              { teamId, projectId },
            ),
          )
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call('VC-groups', 'Access groups', async api => {
      await api.optional('accessGroups', async () => {
        const items = await listCursor(
          api,
          '/v1/access-groups',
          'accessGroups',
          'next',
          r => ({
            ...pick(r, 'accessGroupId name isDsyncManaged membersCount projectsCount createdAt updatedAt'),
            teamRoles: words(r?.teamRoles),
            teamPermissions: words(r?.teamPermissions),
          }),
          { teamId },
        )
        for (const g of items) {
          if (typeof g?.accessGroupId === 'string') groupIds.push(g.accessGroupId)
        }
      })
    }),
    call('VC-groupMembers', 'Access group members', async api => {
      for (const groupId of groupIds) {
        await api.optional(`groupMembers:${groupId}`, () =>
          listCursor(
            api,
            `/v1/access-groups/${encodeURIComponent(groupId)}/members`,
            'members',
            'next',
            r => ({ ...pick(r, 'uid teamRole createdAt'), groupId }),
            { teamId, groupId },
          ),
        )
      }
    }),
    call('VC-groupProjects', 'Access group projects', async api => {
      for (const groupId of groupIds) {
        await api.optional(`groupProjects:${groupId}`, () =>
          listCursor(
            api,
            `/v1/access-groups/${encodeURIComponent(groupId)}/projects`,
            'projects',
            'next',
            r => ({ ...pick(r, 'projectId role createdAt updatedAt'), groupId }),
            { teamId, groupId },
          ),
        )
      }
    }),
    call('VC-domains', 'Team domains', async api => {
      await listCursor(
        api,
        '/v5/domains',
        'domains',
        'until',
        r => pick(r, 'id name verified serviceType createdAt updatedAt'),
        { teamId },
      )
    }),
    call(
      'VC-projectDomains',
      'Project domains',
      async api => {
        for (const projectId of projectMap.keys()) {
          const domains = await listCursor(
            api,
            `/v9/projects/${encodeURIComponent(projectId)}/domains`,
            'domains',
            'until',
            r => ({
              ...pick(r, 'apexName verified gitBranch customEnvironmentId redirectStatusCode createdAt updatedAt'),
              name: bareHostname(r?.name),
              bindsProject: r?.verified === true && r?.redirect == null,
              projectId,
            }),
            { teamId, projectId },
          )
          for (const domain of domains) {
            if (!domain.bindsProject || typeof domain.name !== 'string') continue
            const previous = domainProjects.get(domain.name)
            domainProjects.set(domain.name, previous === undefined || previous === projectId ? projectId : null)
          }
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call('VC-aliases', 'Deployment aliases', async api => {
      const period = historyWindow(api)
      const aliases = period ? await listCursor(
        api, '/v4/aliases', 'aliases', 'until', sanitizeAlias, { teamId, ...period }, period,
      ) as ReturnType<typeof sanitizeAlias>[] : []
      const recentDomains = new Set(aliases.filter(alias =>
        alias.alias && domainProjects.get(alias.alias) === alias.projectId && alias.deploymentId,
      ).map(alias => alias.alias))

      // Older project domains can still serve the current deployment even when their alias was created before `since`.
      const currentAliases: ReturnType<typeof sanitizeAlias>[] = []
      let lookups = 0
      for (const [domain, projectId] of domainProjects) {
        if (!projectId) {
          api.partial('ambiguous_project_domain')
          continue
        }
        if (recentDomains.has(domain)) continue
        if (lookups++ >= DETAIL_LIMIT) {
          api.partial(`limit:current_alias_details=${DETAIL_LIMIT}`)
          break
        }
        await api.optional(`alias:${domain}`, async () => {
          const page = await api.get<{ items: ReturnType<typeof sanitizeAlias>[] }>({
            url: withTeamQuery(`/v4/aliases/${encodeURIComponent(domain)}`, { projectId }),
            auth: auth(),
            params: { teamId, projectId, domain },
            verify: row => bareHostname(row?.alias) !== domain || row?.projectId !== projectId
              ? 'Vercel alias mismatches requested domain or project' : null,
            transform: row => ({ items: [sanitizeAlias(row)] }),
          })
          for (const alias of page?.items ?? []) currentAliases.push(alias)
        })
      }
      // Direct lookups take priority if the deployment-detail budget is reached.
      for (const alias of [...currentAliases, ...aliases]) {
        const { deploymentId, projectId } = alias
        if (typeof deploymentId !== 'string' || !/^dpl_[A-Za-z0-9_-]+$/.test(deploymentId) ||
            typeof projectId !== 'string' || !projectMap.has(projectId)) continue
        const previous = aliasDeployments.get(deploymentId)
        aliasDeployments.set(deploymentId, previous === undefined || previous === projectId ? projectId : null)
      }
    }),
    call('VC-deployments', 'Deployments', async api => {
      const period = historyWindow(api)
      const projectDeployment = (row: any) => sanitizeDeployment(row, projectMap.get(String(row?.projectId ?? '')), teamObj)
      const recent = period ? await listCursor(
        api, '/v7/deployments', 'deployments', 'until', projectDeployment, { teamId, ...period }, period,
      ) : []
      const seen = new Set(recent.map(row => row.uid ?? row.id))
      let lookups = 0
      for (const [deploymentId, projectId] of aliasDeployments) {
        if (!projectId) {
          api.partial('ambiguous_alias_deployment')
          continue
        }
        if (seen.has(deploymentId)) continue
        if (lookups++ >= DETAIL_LIMIT) {
          api.partial(`limit:alias_deployment_details=${DETAIL_LIMIT}`)
          break
        }
        await api.optional(`deployment:${deploymentId}`, async () => {
          const page = await api.get({
            url: withTeamQuery(`/v13/deployments/${encodeURIComponent(deploymentId)}`),
            auth: auth(),
            params: { teamId, projectId, deploymentId },
            verify: row => (row?.uid ?? row?.id) !== deploymentId || row?.projectId !== projectId ||
              (row.teamId && row.teamId !== teamId) || (row.team?.id && row.team.id !== teamId) ||
              (row.ownerId && row.ownerId !== teamId)
              ? 'Vercel deployment mismatches requested ID, project or team' : null,
            transform: row => ({ items: [projectDeployment(row)] }),
          })
          if (!page) api.partial('alias_deployment_unavailable')
        })
      }
    }),
    call(
      'VC-firewall',
      'Firewall config',
      async api => {
        for (const projectId of projectMap.keys()) {
          await api.optional(`firewall:${projectId}`, () =>
            api.get({
              url: withTeamQuery('/v1/security/firewall/config', { projectId }),
              auth: auth(),
              params: { teamId, projectId },
              transform: (body: any) => ({
                items: body?.active
                  ? [
                      {
                        ...pick(body.active, 'id version firewallEnabled botIdEnabled updatedAt'),
                        projectId,
                        rules: Array.isArray(body.active.rules)
                          ? body.active.rules
                              .map((rule: any) => pick(rule, 'id name active'))
                              .filter((rule: Record<string, unknown>) => Object.keys(rule).length > 0)
                          : undefined,
                      },
                    ]
                  : [],
              }),
            }),
          )
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call(
      'VC-firewallBypass',
      'Firewall bypass rules',
      async api => {
        for (const projectId of projectMap.keys()) {
          await api.optional(`firewallBypass:${projectId}`, () =>
            listCursor(
              api,
              '/v1/security/firewall/bypass',
              'result',
              'offset',
              r => ({
                ...pick(r, 'Id Domain Ip Action CreatedAt ActorId ProjectId IsProjectRule'),
                projectId: typeof r?.ProjectId === 'string' ? r.ProjectId : projectId,
              }),
              { teamId, projectId },
              { projectId },
            ),
          )
        }
      },
      { fanoutFrom: 'VC-projects' },
    ),
    call('VC-connectNetworks', 'Secure Compute networks', async api => {
      await api.optional('connectNetworks', () =>
        listCursor(
          api,
          '/v1/connect/networks',
          'networks',
          null,
          r => ({
            ...pick(r, 'id name region status createdAt awsRegion awsAccountId vpcId cidr'),
            projectIds: words(r?.projects),
            teamId,
          }),
          { teamId },
          { includeProjects: 'true' },
        ),
      )
    }),
    call('VC-integrations', 'Integrations', async api => {
      await api.optional('integrations', () =>
        listCursor(
          api,
          '/v1/integrations/configurations',
          'configurations',
          null,
          r => ({
            ...pick(r, 'id integrationId slug status installationType createdAt updatedAt disabledAt'),
            projectIds: words(r?.projects),
            scopes: words(r?.scopes),
          }),
          { teamId },
          { view: 'account' },
        ),
      )
    }),
    call('VC-webhooks', 'Webhooks', async api => {
      await api.optional('webhooks', () =>
        listCursor(
          api,
          '/v1/webhooks',
          'webhooks',
          null,
          r => ({
            ...pick(r, 'id createdAt updatedAt'),
            host: safeHost(r?.url),
            projectIds: words(r?.projectIds),
            events: words(r?.events),
          }),
          { teamId },
        ),
      )
    }),
    call('VC-drains', 'Log drains', async api => {
      await api.optional('drains', () =>
        listCursor(
          api,
          '/v1/drains',
          'drains',
          null,
          r => ({
            ...pick(r, 'id name status createdAt updatedAt'),
            host: safeHost(r?.delivery?.endpoint?.traces) ?? safeHost(r?.delivery?.endpoint?.logs) ??
              safeHost(r?.delivery?.endpoint) ?? safeHost(r?.url),
            projectIds: words(r?.projectIds),
            deliveryType: pick(r?.delivery, 'type').type,
            schemas: words(Object.keys(r?.schemas ?? {})),
          }),
          { teamId },
        ),
      )
    }),
    call(
      'VC-token',
      'Collector token',
      async api => {
        await api.optional('token', () =>
          api.get({
            url: `${base}/v5/user/tokens/current`,
            auth: auth(),
            params: { tokenId: 'current' },
            transform: (body: any) => ({
              items: body?.token ? [pick(body.token, 'id name type createdAt activeAt expiresAt')] : [],
            }),
          }),
        )
      },
      { requireTeam: false },
    ),
  ]
}
