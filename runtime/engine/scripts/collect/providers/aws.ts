import { type CallApi, type CallDef, type Classifier, CallError, SkipCallError, TenantMismatchError, httpClassifier } from '../lib/runner'
import { isNetworkError } from '../lib/http'
import { awsSigV4Auth, createAwsRoleSession } from '../lib/auth'
import { missingCredential, type CollectorConfig } from '../config'
import type { ProviderContext } from './common'
import { awsCallBundle, resolveAwsServices } from './awsScope'

export { TenantMismatchError }

export function assertSameTenant(provider: string, expected: string, actual: string, field = 'Account'): void {
  if (expected && actual && expected !== actual) {
    throw new TenantMismatchError(`${provider} ${field} ${actual} != 설정 ${expected}`)
  }
}

function createAuth(ctx: ProviderContext, opts?: { region?: string; service?: string }, roleSession?: ReturnType<typeof createAwsRoleSession>) {
  const region = opts?.region ?? ctx.config.aws?.region ?? 'us-east-1'
  if (roleSession) {
    return roleSession.forService(region, opts?.service)
  }
  return awsSigV4Auth({
    ref: 'CRED-AWS-01',
    accessKeyId: ctx.creds.require('AWS_ACCESS_KEY_ID'),
    secretAccessKey: ctx.creds.require('AWS_SECRET_ACCESS_KEY'),
    sessionToken: ctx.creds.get('AWS_SESSION_TOKEN'),
    region,
    service: opts?.service,
  })
}

const awsClassifier: Classifier = res => {
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const b = (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>
    const bodyStr = typeof res.body === 'string' ? res.body : ''
    // SNS 등 쿼리 API 의 JSON 오류는 {"Error":{"Code","Message"}} 로 한 단계 안에 있다
    const inner = (b.Error && typeof b.Error === 'object' ? b.Error : {}) as Record<string, unknown>
    const code = String(b.__type ?? b.Code ?? b.code ?? inner.Code ?? '')
    const msg = String(b.message ?? b.Message ?? inner.Message ?? '')
    const combined = `${code} ${msg} ${bodyStr}`
    if (/RequestExpired/i.test(combined) || /Signature expired|Signature not yet current/i.test(combined)) {
      return { kind: 'auth' as const, code: 'clock_skew' }
    }
    if (/ExpiredToken|ExpiredTokenException/i.test(combined)) {
      return { kind: 'auth' as const, code: 'credential_expired' }
    }
    if (/UnrecognizedClient|OptInRequired|SubscriptionRequired|Unsupported|InvalidAction/i.test(combined)) {
      return { kind: 'forbidden' as const, code: 'aws_service_unavailable' }
    }
    if (res.status === 401 && /AuthFailure/i.test(combined)) {
      return { kind: 'auth' as const, code: 'aws_auth_failure' }
    }
    if (res.status === 403 && /AccessDenied|AuthorizationError|UnauthorizedOperation|not authorized to perform/i.test(combined)) {
      return { kind: 'forbidden' as const, code: 'aws_access_denied' }
    }
    if (res.status === 400) {
      if (/AccessDenied|Unauthorized|Forbidden/i.test(combined)) return { kind: 'forbidden' as const, code: 'aws_access_denied' }
      if (/ResourceNotFound|NotFound|NoSuch/i.test(combined)) return { kind: 'not_found' as const, code: 'aws_not_found' }
    }
  }
  return httpClassifier(res)
}

// 자동 탐색으로 더한 리전(기본 리전 제외)만 담는다. 이 리전의 접근 거부는 note 로, 기본 리전이나 사용자가 고른 리전의 거부는 partial 로 남긴다
const discoveredByApi = new WeakMap<CallApi, Set<string>>()

function isRegionUnavailableError(err: unknown): boolean {
  return err instanceof CallError && (err.code === 'aws_service_unavailable' || err.code === 'aws_auth_failure')
}

function isRegionAccessDeniedError(err: unknown): boolean {
  return err instanceof CallError && err.kind === 'forbidden' && err.code !== 'aws_service_unavailable'
}

/**
 * 리전 하나의 목록 호출. 자동 탐색으로 더한 리전에서 권한 거부(SCP 리전 제한)나 서비스 없음이면 note 만 남기고 넘어간다.
 * 기본 리전이나 사용자가 고른 리전이면 api.optional 과 같다(partial)
 */
async function regionalOptional<T>(api: CallApi, region: string, label: string, fn: () => Promise<T>): Promise<T | null> {
  if (!discoveredByApi.get(api)?.has(region)) return api.optional(label, fn)
  try {
    return await fn()
  } catch (err) {
    if (isRegionAccessDeniedError(err)) {
      api.note(`region_access_denied:${region}`)
      return null
    }
    if (isRegionUnavailableError(err) || isNetworkError(err)) {
      api.note(`region_unavailable:${region}`)
      return null
    }
    return api.optional(label, () => Promise.reject(err))
  }
}

async function runRegion(api: CallApi, region: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (err) {
    if (isRegionUnavailableError(err) || isNetworkError(err)) {
      api.partial(`region_unavailable:${region}`)
      return
    }
    if (isRegionAccessDeniedError(err)) {
      if (discoveredByApi.get(api)?.has(region)) {
        api.note(`region_access_denied:${region}`)
      } else {
        api.partial(`region_access_denied:${region}`)
      }
      return
    }
    throw err
  }
}

function sanitizeUrlKeepHostPath(raw: string): string {
  try {
    const u = new URL(raw)
    return `${u.protocol}//${u.host}${u.pathname}`
  } catch {
    return raw
  }
}

function dedupeItems<T>(items: T[], seen: Set<string>, keyFn: (item: T) => string | undefined): T[] {
  const out: T[] = []
  for (const item of items) {
    const k = keyFn(item)
    if (k) {
      if (seen.has(k)) continue
      seen.add(k)
    }
    out.push(item)
  }
  return out
}

const MAX_AWS_PAGES = 10_000

async function awsPaginatedPost(
  api: CallApi,
  opts: {
    url: string
    headers: Record<string, string>
    auth: ReturnType<typeof awsSigV4Auth>
    body?: Record<string, unknown>
    params: Record<string, unknown>
    tokenKey: string
    itemsKey?: string
    transform?: (body: any) => any
  },
): Promise<any[]> {
  const out: any[] = []
  let token: string | undefined
  const seenTokens = new Set<string>()
  for (let page = 0; page < MAX_AWS_PAGES; page++) {
    const reqBody = JSON.stringify(token ? { ...(opts.body ?? {}), [opts.tokenKey]: token } : (opts.body ?? {}))
    const payload = (await api.get({
      url: opts.url,
      method: 'POST',
      readOnlyPost: 'aws',
      headers: opts.headers,
      body: reqBody,
      auth: opts.auth,
      params: page === 0 ? opts.params : { ...opts.params, page: page + 1 },
      classify: awsClassifier,
      transform: opts.transform,
    })) as any
    if (!payload) break
    const items = opts.itemsKey ? (payload?.[opts.itemsKey] ?? []) : []
    if (Array.isArray(items)) for (const item of items) out.push(item)
    const next = payload?.[opts.tokenKey] ?? payload?.nextToken ?? payload?.NextToken ?? payload?.NextMarker
    if (typeof next !== 'string' || !next) break
    if (seenTokens.has(next)) {
      api.partial('page_token_repeated')
      break
    }
    if (page === MAX_AWS_PAGES - 1) {
      api.partial('page_limit')
      break
    }
    seenTokens.add(next)
    token = next
  }
  return out
}

async function awsJsonPost(
  api: CallApi,
  opts: {
    url: string
    target: string
    auth: ReturnType<typeof awsSigV4Auth>
    body?: Record<string, unknown>
    params: Record<string, unknown>
    tokenKey?: string
    itemsKey?: string
    transform?: (body: any) => any
  },
): Promise<any[]> {
  return awsPaginatedPost(api, {
    ...opts,
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': opts.target },
    tokenKey: opts.tokenKey ?? 'NextToken',
  })
}

async function awsRestPost(
  api: CallApi,
  opts: {
    url: string
    auth: ReturnType<typeof awsSigV4Auth>
    body?: Record<string, unknown>
    params: Record<string, unknown>
    tokenKey?: string
    itemsKey: string
    transform?: (body: any) => any
  },
): Promise<any[]> {
  return awsPaginatedPost(api, {
    ...opts,
    headers: { 'Content-Type': 'application/json' },
    tokenKey: opts.tokenKey ?? 'nextToken',
  })
}

function xmlTag(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)
  return m ? m[1].trim() : undefined
}

function xmlBlocks(xml: string, tag: string): string[] {
  const out: string[] = []
  const openRe = new RegExp(`<${tag}(?:\\s[^>/]*)?>`, 'g')
  const closeTag = `</${tag}>`
  let pos = 0
  while (pos < xml.length) {
    openRe.lastIndex = pos
    const m = openRe.exec(xml)
    if (!m) break
    const startContent = m.index + m[0].length
    let depth = 1
    let cursor = startContent
    while (depth > 0 && cursor < xml.length) {
      openRe.lastIndex = cursor
      const nextOpen = openRe.exec(xml)
      const nextClose = xml.indexOf(closeTag, cursor)
      if (nextClose === -1) break
      if (nextOpen && nextOpen.index < nextClose) {
        depth++
        cursor = nextOpen.index + nextOpen[0].length
      } else {
        depth--
        if (depth === 0) {
          out.push(xml.slice(startContent, nextClose))
          pos = nextClose + closeTag.length
          break
        }
        cursor = nextClose + closeTag.length
      }
    }
    if (depth > 0) break
  }
  return out
}

function xmlItems(xml: string, containerTag: string, itemTag = 'item'): string[] {
  const out: string[] = []
  for (const inner of xmlBlocks(xml, containerTag)) {
    for (const blk of xmlBlocks(inner, itemTag)) out.push(blk)
  }
  return out
}

export function parseAwsXml(xml: string, action?: string): any {
  const s = xml.trim()
  if (!s.startsWith('<')) return xml
  const nextToken = xmlTag(s, 'NextToken') ?? xmlTag(s, 'nextToken')
  const marker = xmlTag(s, 'Marker') ?? xmlTag(s, 'marker')
  const isTruncated = xmlTag(s, 'IsTruncated') === 'true'

  if (action === 'GetCallerIdentity' || s.includes('<GetCallerIdentityResponse')) {
    return {
      Account: xmlTag(s, 'Account'),
      Arn: xmlTag(s, 'Arn'),
      UserId: xmlTag(s, 'UserId'),
    }
  }

  if (action === 'DescribeRegions' || s.includes('<DescribeRegionsResponse')) {
    return {
      Regions: xmlItems(s, 'regionInfo').map(r => ({
        RegionName: xmlTag(r, 'regionName'),
        Endpoint: xmlTag(r, 'regionEndpoint'),
        OptInStatus: xmlTag(r, 'optInStatus'),
      })),
    }
  }

  if (action === 'DescribeVpcs' || s.includes('<DescribeVpcsResponse')) {
    const cleanVpcXml = s
      .replace(/<cidrBlockAssociationSet>[\s\S]*?<\/cidrBlockAssociationSet>/g, '')
      .replace(/<ipv6CidrBlockAssociationSet>[\s\S]*?<\/ipv6CidrBlockAssociationSet>/g, '')
      .replace(/<tagSet>[\s\S]*?<\/tagSet>/g, '')
    return {
      nextToken,
      Vpcs: xmlItems(cleanVpcXml, 'vpcSet').map(v => ({
        VpcId: xmlTag(v, 'vpcId'),
        OwnerId: xmlTag(v, 'ownerId'),
        State: xmlTag(v, 'state'),
        CidrBlock: xmlTag(v, 'cidrBlock'),
        IsDefault: xmlTag(v, 'isDefault') === 'true',
      })),
    }
  }
  if (action === 'DescribeSubnets' || s.includes('<DescribeSubnetsResponse')) {
    const cleanSubXml = s
      .replace(/<ipv6CidrBlockAssociationSet>[\s\S]*?<\/ipv6CidrBlockAssociationSet>/g, '')
      .replace(/<tagSet>[\s\S]*?<\/tagSet>/g, '')
    return {
      nextToken,
      Subnets: xmlItems(cleanSubXml, 'subnetSet').map(sub => ({
        SubnetId: xmlTag(sub, 'subnetId'),
        VpcId: xmlTag(sub, 'vpcId'),
        OwnerId: xmlTag(sub, 'ownerId'),
        CidrBlock: xmlTag(sub, 'cidrBlock'),
        AvailabilityZone: xmlTag(sub, 'availabilityZone'),
        MapPublicIpOnLaunch: xmlTag(sub, 'mapPublicIpOnLaunch') === 'true',
      })),
    }
  }
  if (action === 'DescribeSecurityGroups' || s.includes('<DescribeSecurityGroupsResponse')) {
    const cleanSgXml = s
      .replace(/<ipPermissionsEgress>[\s\S]*?<\/ipPermissionsEgress>/g, '')
      .replace(/<tagSet>[\s\S]*?<\/tagSet>/g, '')
    return {
      nextToken,
      SecurityGroups: xmlItems(cleanSgXml, 'securityGroupInfo').map(sg => ({
        GroupId: xmlTag(sg, 'groupId'),
        GroupName: xmlTag(sg, 'groupName'),
        Description: xmlTag(sg, 'groupDescription'),
        VpcId: xmlTag(sg, 'vpcId'),
        OwnerId: xmlTag(sg, 'ownerId'),
        IpPermissions: xmlItems(sg, 'ipPermissions').map(perm => {
          const cleanPerm = perm.replace(/<groups>[\s\S]*?<\/groups>/g, '').replace(/<prefixListIds>[\s\S]*?<\/prefixListIds>/g, '')
          return {
            IpProtocol: xmlTag(cleanPerm, 'ipProtocol'),
            FromPort: xmlTag(cleanPerm, 'fromPort') ? Number(xmlTag(cleanPerm, 'fromPort')) : undefined,
            ToPort: xmlTag(cleanPerm, 'toPort') ? Number(xmlTag(cleanPerm, 'toPort')) : undefined,
            IpRanges: xmlItems(cleanPerm, 'ipRanges').map(r => ({ CidrIp: xmlTag(r, 'cidrIp') })),
            Ipv6Ranges: xmlItems(cleanPerm, 'ipv6Ranges').map(r => ({ CidrIpv6: xmlTag(r, 'cidrIpv6') })),
          }
        }),
      })),
    }
  }
  if (action === 'DescribeInstances' || s.includes('<DescribeInstancesResponse')) {
    const cleanInstXml = s
      .replace(/<networkInterfaceSet>[\s\S]*?<\/networkInterfaceSet>/g, '')
      .replace(/<blockDeviceMapping>[\s\S]*?<\/blockDeviceMapping>/g, '')
      .replace(/<tagSet>[\s\S]*?<\/tagSet>/g, '')
      .replace(/<productCodes>[\s\S]*?<\/productCodes>/g, '')
      .replace(/<groupSet\s*\/>/g, '')
    return {
      nextToken,
      Reservations: [
        {
          Instances: xmlItems(cleanInstXml, 'instancesSet').map(inst => {
            const stateXml = xmlTag(inst, 'instanceState') ?? ''
            const iamXml = xmlTag(inst, 'iamInstanceProfile')
            return {
              InstanceId: xmlTag(inst, 'instanceId'),
              InstanceType: xmlTag(inst, 'instanceType'),
              State: { Name: xmlTag(stateXml, 'name') },
              VpcId: xmlTag(inst, 'vpcId'),
              SubnetId: xmlTag(inst, 'subnetId'),
              PublicIpAddress: xmlTag(inst, 'ipAddress'),
              PrivateIpAddress: xmlTag(inst, 'privateIpAddress'),
              IamInstanceProfile: iamXml ? { Arn: xmlTag(iamXml, 'arn'), Id: xmlTag(iamXml, 'id') } : undefined,
              SecurityGroups: xmlItems(inst, 'groupSet').map(g => ({
                GroupId: xmlTag(g, 'groupId'),
                GroupName: xmlTag(g, 'groupName'),
              })),
            }
          }),
        },
      ],
    }
  }
  if (action === 'DescribeDBInstances' || s.includes('<DescribeDBInstancesResponse')) {
    return {
      Marker: marker,
      DBInstances: xmlItems(s, 'DBInstances', 'DBInstance').map(db => {
        const subGroup = xmlTag(db, 'DBSubnetGroup')
        const ep = xmlTag(db, 'Endpoint')
        return {
          DBInstanceIdentifier: xmlTag(db, 'DBInstanceIdentifier'),
          DBInstanceArn: xmlTag(db, 'DBInstanceArn'),
          DBInstanceClass: xmlTag(db, 'DBInstanceClass'),
          Engine: xmlTag(db, 'Engine'),
          EngineVersion: xmlTag(db, 'EngineVersion'),
          DBInstanceStatus: xmlTag(db, 'DBInstanceStatus'),
          PubliclyAccessible: xmlTag(db, 'PubliclyAccessible') === 'true',
          StorageEncrypted: xmlTag(db, 'StorageEncrypted') === 'true',
          DBSubnetGroup: subGroup ? { VpcId: xmlTag(subGroup, 'VpcId') } : undefined,
          Endpoint: ep ? { Address: xmlTag(ep, 'Address'), Port: xmlTag(ep, 'Port') ? Number(xmlTag(ep, 'Port')) : undefined } : undefined,
          VpcSecurityGroups: xmlItems(db, 'VpcSecurityGroups', 'VpcSecurityGroupMembership').map(vsg => ({
            VpcSecurityGroupId: xmlTag(vsg, 'VpcSecurityGroupId'),
            Status: xmlTag(vsg, 'Status'),
          })),
        }
      }),
    }
  }
  if (action === 'ListTopics' || s.includes('<ListTopicsResponse')) {
    return {
      NextToken: nextToken,
      Topics: xmlItems(s, 'Topics', 'member').map(t => ({
        TopicArn: xmlTag(t, 'TopicArn'),
      })),
    }
  }
  if (action === 'ListSubscriptions' || s.includes('<ListSubscriptionsResponse')) {
    return {
      NextToken: nextToken,
      Subscriptions: xmlItems(s, 'Subscriptions', 'member').map(sub => ({
        SubscriptionArn: xmlTag(sub, 'SubscriptionArn'),
        Owner: xmlTag(sub, 'Owner'),
        Protocol: xmlTag(sub, 'Protocol'),
        Endpoint: xmlTag(sub, 'Endpoint'),
        TopicArn: xmlTag(sub, 'TopicArn'),
      })),
    }
  }
  if (action === 'ListUsers' || s.includes('<ListUsersResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      Users: xmlItems(s, 'Users', 'member').map(u => ({
        UserName: xmlTag(u, 'UserName'),
        UserId: xmlTag(u, 'UserId'),
        Arn: xmlTag(u, 'Arn'),
        Path: xmlTag(u, 'Path'),
        CreateDate: xmlTag(u, 'CreateDate'),
      })),
    }
  }
  if (action === 'ListRoles' || s.includes('<ListRolesResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      Roles: xmlItems(s, 'Roles', 'member').map(r => ({
        RoleName: xmlTag(r, 'RoleName'),
        RoleId: xmlTag(r, 'RoleId'),
        Arn: xmlTag(r, 'Arn'),
        Path: xmlTag(r, 'Path'),
        CreateDate: xmlTag(r, 'CreateDate'),
        AssumeRolePolicyDocument: xmlTag(r, 'AssumeRolePolicyDocument'),
      })),
    }
  }
  if (action === 'ListAccessKeys' || s.includes('<ListAccessKeysResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      AccessKeyMetadata: xmlItems(s, 'AccessKeyMetadata', 'member').map(k => ({
        UserName: xmlTag(k, 'UserName'),
        AccessKeyId: xmlTag(k, 'AccessKeyId'),
        Status: xmlTag(k, 'Status'),
        CreateDate: xmlTag(k, 'CreateDate'),
      })),
    }
  }
  if (
    action === 'ListAttachedRolePolicies' ||
    s.includes('<ListAttachedRolePoliciesResponse') ||
    action === 'ListAttachedUserPolicies' ||
    s.includes('<ListAttachedUserPoliciesResponse') ||
    action === 'ListAttachedGroupPolicies' ||
    s.includes('<ListAttachedGroupPoliciesResponse')
  ) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      AttachedPolicies: xmlItems(s, 'AttachedPolicies', 'member').map(p => ({
        PolicyName: xmlTag(p, 'PolicyName'),
        PolicyArn: xmlTag(p, 'PolicyArn'),
      })),
    }
  }
  if (
    action === 'ListUserPolicies' ||
    s.includes('<ListUserPoliciesResponse') ||
    action === 'ListRolePolicies' ||
    s.includes('<ListRolePoliciesResponse') ||
    action === 'ListGroupPolicies' ||
    s.includes('<ListGroupPoliciesResponse')
  ) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      PolicyNames: xmlItems(s, 'PolicyNames', 'member').map(p => p.trim()),
    }
  }
  if (action === 'ListGroups' || s.includes('<ListGroupsResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      Groups: xmlItems(s, 'Groups', 'member').map(g => ({
        GroupId: xmlTag(g, 'GroupId'),
        GroupName: xmlTag(g, 'GroupName'),
        Arn: xmlTag(g, 'Arn'),
        Path: xmlTag(g, 'Path'),
        CreateDate: xmlTag(g, 'CreateDate'),
      })),
    }
  }
  if (action === 'GetRolePolicy' || s.includes('<GetRolePolicyResponse')) {
    return {
      RoleName: xmlTag(s, 'RoleName'),
      PolicyName: xmlTag(s, 'PolicyName'),
      PolicyDocument: xmlTag(s, 'PolicyDocument'),
    }
  }
  if (action === 'GetUserPolicy' || s.includes('<GetUserPolicyResponse')) {
    return {
      UserName: xmlTag(s, 'UserName'),
      PolicyName: xmlTag(s, 'PolicyName'),
      PolicyDocument: xmlTag(s, 'PolicyDocument'),
    }
  }
  if (action === 'GetGroupPolicy' || s.includes('<GetGroupPolicyResponse')) {
    return {
      GroupName: xmlTag(s, 'GroupName'),
      PolicyName: xmlTag(s, 'PolicyName'),
      PolicyDocument: xmlTag(s, 'PolicyDocument'),
    }
  }
  if (action === 'GetPolicy' || s.includes('<GetPolicyResponse')) {
    const p = xmlTag(s, 'Policy') ?? s
    return {
      Policy: {
        PolicyName: xmlTag(p, 'PolicyName'),
        PolicyId: xmlTag(p, 'PolicyId'),
        Arn: xmlTag(p, 'Arn'),
        DefaultVersionId: xmlTag(p, 'DefaultVersionId'),
      },
    }
  }
  if (action === 'GetPolicyVersion' || s.includes('<GetPolicyVersionResponse')) {
    const pv = xmlTag(s, 'PolicyVersion') ?? s
    return {
      PolicyVersion: {
        Document: xmlTag(pv, 'Document'),
        VersionId: xmlTag(pv, 'VersionId'),
        IsDefaultVersion: xmlTag(pv, 'IsDefaultVersion') === 'true',
        CreateDate: xmlTag(pv, 'CreateDate'),
      },
    }
  }
  if (action === 'ListGroupsForUser' || s.includes('<ListGroupsForUserResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      Groups: xmlItems(s, 'Groups', 'member').map(g => ({
        GroupId: xmlTag(g, 'GroupId'),
        GroupName: xmlTag(g, 'GroupName'),
        Arn: xmlTag(g, 'Arn'),
        Path: xmlTag(g, 'Path'),
        CreateDate: xmlTag(g, 'CreateDate'),
      })),
    }
  }
  if (action === 'ListInstanceProfiles' || s.includes('<ListInstanceProfilesResponse')) {
    return {
      IsTruncated: isTruncated,
      Marker: marker,
      InstanceProfiles: xmlItems(s, 'InstanceProfiles', 'member').map(ip => ({
        InstanceProfileId: xmlTag(ip, 'InstanceProfileId'),
        InstanceProfileName: xmlTag(ip, 'InstanceProfileName'),
        Arn: xmlTag(ip, 'Arn'),
        Path: xmlTag(ip, 'Path'),
        CreateDate: xmlTag(ip, 'CreateDate'),
        Roles: xmlItems(ip, 'Roles', 'member').map(r => ({
          RoleId: xmlTag(r, 'RoleId'),
          RoleName: xmlTag(r, 'RoleName'),
          Arn: xmlTag(r, 'Arn'),
        })),
      })),
    }
  }
  if (s.includes('<ListAllMyBucketsResult')) {
    return {
      Buckets: xmlItems(s, 'Buckets', 'Bucket').map(b => ({
        Name: xmlTag(b, 'Name'),
        CreationDate: xmlTag(b, 'CreationDate'),
      })),
      ContinuationToken: xmlTag(s, 'ContinuationToken'),
    }
  }
  if (s.includes('<PublicAccessBlockConfiguration')) {
    return {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: xmlTag(s, 'BlockPublicAcls') === 'true',
        IgnorePublicAcls: xmlTag(s, 'IgnorePublicAcls') === 'true',
        BlockPublicPolicy: xmlTag(s, 'BlockPublicPolicy') === 'true',
        RestrictPublicBuckets: xmlTag(s, 'RestrictPublicBuckets') === 'true',
      },
    }
  }
  if (action === 'ListSAMLProviders' || s.includes('<ListSAMLProvidersResponse')) {
    return {
      SAMLProviderList: xmlItems(s, 'SAMLProviderList', 'member').map(p => ({
        Arn: xmlTag(p, 'Arn'),
        ValidUntil: xmlTag(p, 'ValidUntil'),
        CreateDate: xmlTag(p, 'CreateDate'),
      })),
    }
  }
  if (action === 'GetSAMLProvider' || s.includes('<GetSAMLProviderResponse')) {
    return {
      SAMLMetadataDocument: xmlTag(s, 'SAMLMetadataDocument'),
      CreateDate: xmlTag(s, 'CreateDate'),
      ValidUntil: xmlTag(s, 'ValidUntil'),
    }
  }
  if (action === 'ListOpenIDConnectProviders' || s.includes('<ListOpenIDConnectProvidersResponse')) {
    return {
      OpenIDConnectProviderList: xmlItems(s, 'OpenIDConnectProviderList', 'member').map(p => ({
        Arn: xmlTag(p, 'Arn'),
      })),
    }
  }
  if (action === 'GetOpenIDConnectProvider' || s.includes('<GetOpenIDConnectProviderResponse')) {
    return {
      Url: xmlTag(s, 'Url'),
      ClientIDList: xmlItems(s, 'ClientIDList', 'member').map(c => c.trim()).filter(Boolean),
      CreateDate: xmlTag(s, 'CreateDate'),
    }
  }
  return xml
}

function decodePolicyDocument(raw: unknown): any {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || !raw.trim()) return null
  let s = raw.trim()
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s)
    } catch {}
  }
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function isAwsManagedPolicyArn(arn: string): boolean {
  return /^arn:[^:]+:iam::aws:policy\//.test(arn)
}

function parseSamlMetadata(xml: unknown): { entityId?: string; ssoUrlHost?: string } {
  if (typeof xml !== 'string' || !xml) return {}
  const entityMatch = /\bentityID=["']([^"']+)["']/.exec(xml)
  const ssoMatch = /<(?:[\w.-]+:)?SingleSignOnService\b[^>]*\bLocation=["']([^"']+)["']/.exec(xml)
  let ssoUrlHost: string | undefined
  if (ssoMatch?.[1]) {
    try {
      ssoUrlHost = new URL(ssoMatch[1]).hostname.toLowerCase()
    } catch {
      ssoUrlHost = undefined
    }
  }
  return { entityId: entityMatch?.[1], ssoUrlHost }
}

export function unwrapAws(data: any, action?: string): any {
  if (typeof data === 'string') {
    data = parseAwsXml(data, action)
  }
  if (!data || typeof data !== 'object') return data
  if (action) {
    const respKey = `${action}Response`
    const resKey = `${action}Result`
    if (data[respKey]?.[resKey] !== undefined) return data[respKey][resKey]
    if (data[respKey] !== undefined) return data[respKey]
    if (data[resKey] !== undefined) return data[resKey]
  }
  for (const k of Object.keys(data)) {
    if (k.endsWith('Response') && data[k] && typeof data[k] === 'object') {
      for (const rk of Object.keys(data[k])) {
        if (rk.endsWith('Result')) return data[k][rk]
      }
      return data[k]
    }
  }
  return data
}

function getAccountId(api: CallApi, config: CollectorConfig): string | undefined {
  if (config.aws?.accountId) return config.aws.accountId
  const stsPages = api.collected('aws', 'AWS-01')
  const account = (stsPages[0]?.payload as any)?.Account
  return account ? String(account) : undefined
}

export function awsCalls(ctx: ProviderContext): CallDef[] {
  const { config, creds } = ctx
  const unavailable = () =>
    missingCredential(creds, 'CRED-AWS-01') ??
    (!config.aws ? 'config_missing:aws' : !config.aws.region ? 'config_missing:aws.region' : null)
  const enabledServices = resolveAwsServices(config.aws?.services)
  const unavailableFor = (callId: string) => () => {
    const base = unavailable()
    if (base) return base
    const bundle = awsCallBundle(callId)
    if (bundle && !enabledServices.has(bundle)) return `scope_disabled:${bundle}`
    return null
  }

  const region = config.aws?.region!
  const roleArn = creds.get('AWS_ROLE_ARN')
  const roleSession = roleArn && creds.get('AWS_ACCESS_KEY_ID') && creds.get('AWS_SECRET_ACCESS_KEY')
    ? createAwsRoleSession({
        ref: 'CRED-AWS-01',
        accessKeyId: creds.require('AWS_ACCESS_KEY_ID'),
        secretAccessKey: creds.require('AWS_SECRET_ACCESS_KEY'),
        sessionToken: creds.get('AWS_SESSION_TOKEN'),
        roleArn,
        externalId: creds.get('AWS_EXTERNAL_ID'),
        stsRegion: config.aws?.region ?? 'us-east-1',
        transport: ctx.transport,
      })
    : undefined
  const auth = (c: ProviderContext, opts?: { region?: string; service?: string }) => createAuth(c, opts, roleSession)
  let inferredAccountId: string | undefined
  const resolveAccountId = (api: CallApi) => getAccountId(api, config) ?? inferredAccountId
  type ResolvedRegions = { regions: string[]; discovered: boolean; discoveryFailedCode?: string }
  let regionPromise: Promise<ResolvedRegions> | null = null
  const resolveRegions = (api: CallApi, recordDiscoveryNote = false): Promise<ResolvedRegions> => {
    const explicit = config.aws?.regions?.filter(Boolean) ?? []
    if (explicit.length > 0) {
      return Promise.resolve({ regions: [...new Set(explicit)], discovered: false })
    }
    if (!regionPromise) {
      regionPromise = (async () => {
        const baseRegion = config.aws?.region ?? 'us-east-1'
        try {
          const payload = await api.get({
            url: `https://ec2.${baseRegion}.amazonaws.com/?Action=DescribeRegions&Version=2016-11-15`,
            auth: auth(ctx, { region: baseRegion, service: 'ec2' }),
            headers: { Accept: 'application/json' },
            params: { kind: 'ec2_regions', region: baseRegion },
            classify: awsClassifier,
            transform: body => {
              const parsed = typeof body === 'string' ? parseAwsXml(body, 'DescribeRegions') : body
              const unwrapped = unwrapAws(parsed, 'DescribeRegions')
              const rawList = unwrapped?.Regions ?? unwrapped?.regionInfo?.item ?? []
              const arr = Array.isArray(rawList) ? rawList : rawList ? [rawList] : []
              const names = arr
                .map((r: any) => r?.RegionName ?? r?.regionName)
                .filter((n: unknown): n is string => typeof n === 'string' && n.length > 0)
              return { Regions: [...new Set(names)] }
            },
          })
          const discoveredList = Array.isArray(payload?.Regions) && payload.Regions.length > 0 ? payload.Regions : [baseRegion]
          return { regions: discoveredList, discovered: true }
        } catch (err) {
          if (
            err instanceof CallError &&
            (err.code === 'credential_expired' || err.code === 'clock_skew' || err.code === 'credential_invalid')
          ) {
            throw err
          }
          const code = err instanceof CallError ? err.code : 'error'
          return { regions: [baseRegion], discovered: false, discoveryFailedCode: code }
        }
      })()
    }
    return regionPromise.then(res => {
      const base = config.aws?.region ?? 'us-east-1'
      discoveredByApi.set(api, new Set(res.discovered ? res.regions.filter(r => r !== base) : []))
      if (res.discoveryFailedCode) {
        if (recordDiscoveryNote) api.note(`regions_discovery_failed:${res.discoveryFailedCode}`)
        else api.partial('regions_not_discovered')
      }
      return res
    })
  }

  return [
    {
      id: 'AWS-01',
      provider: 'aws',
      title: 'STS GetCallerIdentity',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-01'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const identityUrl = `https://sts.${region}.amazonaws.com/?Action=GetCallerIdentity&Version=2011-06-15`
        await api.get({
          url: identityUrl,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          classify: res => {
            const base = awsClassifier(res)
            if (base?.code === 'clock_skew' || base?.code === 'credential_expired') return base
            if (res.status === 400 || res.status === 401 || res.status === 403) {
              const b = (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>
              const bodyStr = typeof res.body === 'string' ? res.body : ''
              const combined = `${b.__type ?? b.Code ?? b.code ?? ''} ${b.message ?? b.Message ?? ''} ${bodyStr}`
              if (/InvalidClientTokenId|SignatureDoesNotMatch|UnrecognizedClientException|InvalidAccessKeyId/i.test(combined)) {
                return { kind: 'auth' as const, code: 'credential_invalid' }
              }
            }
            return base
          },
          transform: body => {
            const unwrapped = unwrapAws(body, 'GetCallerIdentity')
            const account = unwrapped?.Account ?? unwrapped?.account
            if (account) inferredAccountId = String(account)
            const arn = unwrapped?.Arn ?? unwrapped?.arn
            const userId = unwrapped?.UserId ?? unwrapped?.userId
            if (typeof arn === 'string' && arn.startsWith('arn:')) {
              const partition = arn.split(':')[1]
              if (partition && partition !== 'aws') {
                throw new TenantMismatchError(`unsupported_partition:${partition}`)
              }
            }
            if (config.aws?.accountId) {
              assertSameTenant('aws', config.aws.accountId, String(account ?? ''), 'GetCallerIdentity.Account')
            }
            return { Account: account, Arn: arn, UserId: userId, Region: region }
          },
        })
        await resolveRegions(api, true)
      },
    },
    {
      id: 'AWS-02',
      provider: 'aws',
      title: 'IAM Users, Roles, Attached Policies, Access Keys',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-02'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const managedPolicyArns = new Map<string, string>()
        const recordManagedPolicies = (attached: any[]) => {
          for (const p of attached ?? []) {
            const arn = typeof p?.PolicyArn === 'string' ? p.PolicyArn : ''
            if (arn && !isAwsManagedPolicyArn(arn) && !managedPolicyArns.has(arn)) {
              managedPolicyArns.set(arn, typeof p?.PolicyName === 'string' ? p.PolicyName : '')
            }
          }
        }

        // 1. ListUsers
        const listUsersUrl = 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08'
        const users = await api.list({
          url: listUsersUrl,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          params: { kind: 'users' },
          paginate: { kind: 'aws', style: 'iam' },
          transform: body => {
            const unwrapped = unwrapAws(body, 'ListUsers')
            const raw = unwrapped?.Users ?? []
            const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
            if (accountId) {
              for (const u of list) u.AccountId = accountId
            }
            return { ...unwrapped, Users: list }
          },
          items: body => body?.Users ?? [],
        })

        // Sub-calls for each user
        for (const u of users) {
          const uName = u.UserName
          // access_keys
          await api.optional(`access_keys:${uName}`, async () => {
            const keysUrl = `https://iam.amazonaws.com/?Action=ListAccessKeys&UserName=${encodeURIComponent(uName)}&Version=2010-05-08`
            return await api.list({
              url: keysUrl,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'access_keys', user_name: uName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => {
                const unwrapped = unwrapAws(body, 'ListAccessKeys')
                const raw = unwrapped?.AccessKeyMetadata ?? unwrapped?.AccessKeys ?? []
                const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
                for (const k of list) {
                  if (!k.UserName) k.UserName = uName
                  if (accountId) k.AccountId = accountId
                }
                return {
                  ...unwrapped,
                  AccessKeyMetadata: list,
                  AccessKeys: list,
                  IsTruncated: unwrapped?.IsTruncated,
                  Marker: unwrapped?.Marker,
                }
              },
              items: body => body?.AccessKeyMetadata ?? [],
            })
          })

          // user_attached_policies
          await api.optional(`user_attached_policies:${uName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListAttachedUserPolicies&UserName=${encodeURIComponent(uName)}&Version=2010-05-08`
            const res = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'user_attached_policies', user_name: uName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListAttachedUserPolicies'),
              items: body => body?.AttachedPolicies ?? [],
            })
            recordManagedPolicies(res)
            return res
          })

          // user_inline_policies
          await api.optional(`user_inline_policies:${uName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListUserPolicies&UserName=${encodeURIComponent(uName)}&Version=2010-05-08`
            const policyNames = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'user_inline_policies', user_name: uName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListUserPolicies'),
              items: body => body?.PolicyNames ?? [],
            })
            for (const pName of policyNames) {
              if (typeof pName !== 'string' || !pName) continue
              await api.optional(`user_inline_policy:${uName}:${pName}`, async () => {
                const docUrl = `https://iam.amazonaws.com/?Action=GetUserPolicy&UserName=${encodeURIComponent(uName)}&PolicyName=${encodeURIComponent(pName)}&Version=2010-05-08`
                return await api.get({
                  url: docUrl,
                  auth: auth(ctx),
                  headers: { Accept: 'application/json' },
                  params: { kind: 'user_inline_policy', user_name: uName, policy_name: pName },
                  transform: body => {
                    const unwrapped = unwrapAws(body, 'GetUserPolicy')
                    return {
                      UserName: unwrapped?.UserName ?? uName,
                      PolicyName: unwrapped?.PolicyName ?? pName,
                      Document: decodePolicyDocument(unwrapped?.PolicyDocument),
                    }
                  },
                })
              })
            }
            return policyNames
          })

          // user_groups
          await api.optional(`user_groups:${uName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListGroupsForUser&UserName=${encodeURIComponent(uName)}&Version=2010-05-08`
            return await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'user_groups', user_name: uName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListGroupsForUser'),
              items: body => body?.Groups ?? [],
            })
          })
        }

        // 2. ListRoles
        const listRolesUrl = 'https://iam.amazonaws.com/?Action=ListRoles&Version=2010-05-08'
        const roles = await api.list({
          url: listRolesUrl,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          params: { kind: 'roles' },
          paginate: { kind: 'aws', style: 'iam' },
          transform: body => {
            const unwrapped = unwrapAws(body, 'ListRoles')
            const raw = unwrapped?.Roles ?? []
            const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
            for (const r of list) {
              if (accountId) r.AccountId = accountId
              let doc = r.AssumeRolePolicyDocument
              if (typeof doc === 'string') {
                try {
                  if (doc.includes('%')) doc = decodeURIComponent(doc)
                  doc = JSON.parse(doc)
                } catch {
                  doc = null
                }
              }
              const statements = doc && Array.isArray(doc.Statement) ? doc.Statement : (doc?.Statement ? [doc.Statement] : [])
              const trustedServices: string[] = []
              const trustedAwsPrincipals: string[] = []
              const trustedFederated: string[] = []
              const trustedOidcRepos: string[] = []
              const trustedOidcGithubOrgs: string[] = []
              const trustedOidcSubjects: Array<{ issuer: string; sub: string }> = []
              const seenOidcSubjects = new Set<string>()

              for (const stmt of statements) {
                if (stmt?.Effect === 'Allow') {
                  const p = stmt.Principal
                  if (p) {
                    if (p.Service) {
                      const arr = Array.isArray(p.Service) ? p.Service : [p.Service]
                      // large-data-ok: 단일 IAM 신뢰 정책 Statement의 Principal 목록으로 크기가 작게 고정
                      trustedServices.push(...arr)
                    }
                    if (p.AWS) {
                      const arr = Array.isArray(p.AWS) ? p.AWS : [p.AWS]
                      // large-data-ok: 단일 IAM 신뢰 정책 Statement의 Principal 목록으로 크기가 작게 고정
                      trustedAwsPrincipals.push(...arr)
                    }
                    if (p.Federated) {
                      const arr = Array.isArray(p.Federated) ? p.Federated : [p.Federated]
                      // large-data-ok: 단일 IAM 신뢰 정책 Statement의 Principal 목록으로 크기가 작게 고정
                      trustedFederated.push(...arr)
                    }
                  }
                  const cond = stmt.Condition
                  if (cond && typeof cond === 'object') {
                    for (const opObj of Object.values(cond)) {
                      if (!opObj || typeof opObj !== 'object') continue
                      for (const [condKey, condVal] of Object.entries(opObj as Record<string, unknown>)) {
                        if (!condKey.endsWith(':sub')) continue
                        const issuer = condKey.slice(0, -4)
                        const subs = Array.isArray(condVal) ? condVal : [condVal]
                        for (const s of subs) {
                          if (typeof s !== 'string' || !s) continue
                          const key = `${issuer}\0${s}`
                          if (!seenOidcSubjects.has(key)) {
                            seenOidcSubjects.add(key)
                            trustedOidcSubjects.push({ issuer, sub: s })
                          }
                          if (issuer === 'token.actions.githubusercontent.com' && s.startsWith('repo:')) {
                            const parts = s.slice(5).split(':')
                            if (parts[0]) {
                              const slash = parts[0].indexOf('/')
                              const org = slash > 0 ? parts[0].slice(0, slash) : ''
                              const repo = slash > 0 ? parts[0].slice(slash + 1) : ''
                              if (org && repo === '*') trustedOidcGithubOrgs.push(org)
                              else if (repo) trustedOidcRepos.push(parts[0])
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
              r.TrustedServices = [...new Set(trustedServices)]
              r.TrustedAwsPrincipals = [...new Set(trustedAwsPrincipals)]
              r.TrustedFederated = [...new Set(trustedFederated)]
              r.TrustedOidcRepos = [...new Set(trustedOidcRepos)]
              r.TrustedOidcGithubOrgs = [...new Set(trustedOidcGithubOrgs)]
              r.TrustedOidcSubjects = trustedOidcSubjects
              const accForKey = r.AccountId ?? (r.Arn ? String(r.Arn).split(':')[4] : undefined)
              if (accForKey && /^\d{12}$/.test(String(accForKey)) && r.RoleName) {
                r.AccountRoleKey = `${accForKey}:${r.RoleName}`
              }
            }
            return {
              ...unwrapped,
              Roles: list,
              IsTruncated: unwrapped?.IsTruncated,
              Marker: unwrapped?.Marker,
            }
          },
          items: body => body?.Roles ?? [],
        })

        // Sub-calls for each role
        for (const r of roles) {
          const rName = r.RoleName
          // role_attached_policies
          await api.optional(`role_attached_policies:${rName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListAttachedRolePolicies&RoleName=${encodeURIComponent(rName)}&Version=2010-05-08`
            const res = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'role_attached_policies', role_name: rName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListAttachedRolePolicies'),
              items: body => body?.AttachedPolicies ?? [],
            })
            recordManagedPolicies(res)
            return res
          })

          // role_inline_policies
          await api.optional(`role_inline_policies:${rName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListRolePolicies&RoleName=${encodeURIComponent(rName)}&Version=2010-05-08`
            const policyNames = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'role_inline_policies', role_name: rName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListRolePolicies'),
              items: body => body?.PolicyNames ?? [],
            })
            for (const pName of policyNames) {
              if (typeof pName !== 'string' || !pName) continue
              await api.optional(`role_inline_policy:${rName}:${pName}`, async () => {
                const docUrl = `https://iam.amazonaws.com/?Action=GetRolePolicy&RoleName=${encodeURIComponent(rName)}&PolicyName=${encodeURIComponent(pName)}&Version=2010-05-08`
                return await api.get({
                  url: docUrl,
                  auth: auth(ctx),
                  headers: { Accept: 'application/json' },
                  params: { kind: 'role_inline_policy', role_name: rName, policy_name: pName },
                  transform: body => {
                    const unwrapped = unwrapAws(body, 'GetRolePolicy')
                    return {
                      RoleName: unwrapped?.RoleName ?? rName,
                      PolicyName: unwrapped?.PolicyName ?? pName,
                      Document: decodePolicyDocument(unwrapped?.PolicyDocument),
                    }
                  },
                })
              })
            }
            return policyNames
          })
        }

        // 3. ListGroups + group policies
        const groups = await api.optional('groups', async () => {
          const listGroupsUrl = 'https://iam.amazonaws.com/?Action=ListGroups&Version=2010-05-08'
          return await api.list({
            url: listGroupsUrl,
            auth: auth(ctx),
            headers: { Accept: 'application/json' },
            params: { kind: 'groups' },
            paginate: { kind: 'aws', style: 'iam' },
            transform: body => {
              const unwrapped = unwrapAws(body, 'ListGroups')
              const raw = unwrapped?.Groups ?? []
              const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
              if (accountId) {
                for (const g of list) g.AccountId = accountId
              }
              return { ...unwrapped, Groups: list }
            },
            items: body => body?.Groups ?? [],
          })
        })
        for (const g of groups ?? []) {
          const gName = g?.GroupName
          if (!gName) continue
          await api.optional(`group_attached_policies:${gName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListAttachedGroupPolicies&GroupName=${encodeURIComponent(gName)}&Version=2010-05-08`
            const res = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'group_attached_policies', group_name: gName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListAttachedGroupPolicies'),
              items: body => body?.AttachedPolicies ?? [],
            })
            recordManagedPolicies(res)
            return res
          })
          await api.optional(`group_inline_policies:${gName}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=ListGroupPolicies&GroupName=${encodeURIComponent(gName)}&Version=2010-05-08`
            const policyNames = await api.list({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'group_inline_policies', group_name: gName },
              paginate: { kind: 'aws', style: 'iam' },
              transform: body => unwrapAws(body, 'ListGroupPolicies'),
              items: body => body?.PolicyNames ?? [],
            })
            for (const pName of policyNames) {
              if (typeof pName !== 'string' || !pName) continue
              await api.optional(`group_inline_policy:${gName}:${pName}`, async () => {
                const docUrl = `https://iam.amazonaws.com/?Action=GetGroupPolicy&GroupName=${encodeURIComponent(gName)}&PolicyName=${encodeURIComponent(pName)}&Version=2010-05-08`
                return await api.get({
                  url: docUrl,
                  auth: auth(ctx),
                  headers: { Accept: 'application/json' },
                  params: { kind: 'group_inline_policy', group_name: gName, policy_name: pName },
                  transform: body => {
                    const unwrapped = unwrapAws(body, 'GetGroupPolicy')
                    return {
                      GroupName: unwrapped?.GroupName ?? gName,
                      PolicyName: unwrapped?.PolicyName ?? pName,
                      Document: decodePolicyDocument(unwrapped?.PolicyDocument),
                    }
                  },
                })
              })
            }
            return policyNames
          })
        }

        // 4. Customer-managed policy default versions (AWS managed policies skipped)
        for (const [policyArn, knownName] of managedPolicyArns) {
          await api.optional(`managed_policy:${policyArn}`, async () => {
            const getPolicyUrl = `https://iam.amazonaws.com/?Action=GetPolicy&PolicyArn=${encodeURIComponent(policyArn)}&Version=2010-05-08`
            const policyRes = await api.get({
              url: getPolicyUrl,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'managed_policy', policy_arn: policyArn },
              transform: body => unwrapAws(body, 'GetPolicy'),
            })
            const policyObj = policyRes?.Policy ?? policyRes
            const versionId = policyObj?.DefaultVersionId
            const policyName = policyObj?.PolicyName ?? knownName
            if (!versionId) return policyRes
            const getVerUrl = `https://iam.amazonaws.com/?Action=GetPolicyVersion&PolicyArn=${encodeURIComponent(policyArn)}&VersionId=${encodeURIComponent(versionId)}&Version=2010-05-08`
            return await api.get({
              url: getVerUrl,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'managed_policy_version', policy_arn: policyArn, version_id: versionId, policy_name: policyName },
              transform: body => {
                const unwrapped = unwrapAws(body, 'GetPolicyVersion')
                const pv = unwrapped?.PolicyVersion ?? unwrapped
                return {
                  PolicyArn: policyArn,
                  PolicyName: policyName,
                  VersionId: versionId,
                  Document: decodePolicyDocument(pv?.Document),
                }
              },
            })
          })
        }
      },
    },
    {
      id: 'AWS-03',
      provider: 'aws',
      title: 'EC2 VPCs, Subnets, SecurityGroups, Instances',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-03'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const seenVpcs = new Set<string>()
        const seenSubnets = new Set<string>()
        const seenSgs = new Set<string>()
        const seenInsts = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const regAuth = auth(ctx, { region: r, service: 'ec2' })

            // 1. vpcs
            const vpcUrl = `https://ec2.${r}.amazonaws.com/?Action=DescribeVpcs&Version=2016-11-15`
            await api.list({
              url: vpcUrl,
              auth: regAuth,
              headers: { Accept: 'application/json' },
              params: { kind: 'vpcs', region: r },
              paginate: { kind: 'aws', style: 'ec2' },
              classify: awsClassifier,
              transform: body => {
                const unwrapped = unwrapAws(body, 'DescribeVpcs')
                const raw = unwrapped?.Vpcs ?? unwrapped?.vpcSet?.item ?? []
                const arr = Array.isArray(raw) ? raw : [raw].filter(Boolean)
                const list = dedupeItems(arr, seenVpcs, (v: any) => v?.VpcId ?? v?.vpcId).map((v: any) => ({ ...v, Region: r }))
                return {
                  ...unwrapped,
                  Vpcs: list,
                  NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                  nextToken: unwrapped?.nextToken ?? unwrapped?.NextToken,
                }
              },
              items: body => body?.Vpcs ?? body?.vpcSet?.item ?? [],
            })

            // 2. subnets
            const subnetUrl = `https://ec2.${r}.amazonaws.com/?Action=DescribeSubnets&Version=2016-11-15`
            await api.list({
              url: subnetUrl,
              auth: regAuth,
              headers: { Accept: 'application/json' },
              params: { kind: 'subnets', region: r },
              paginate: { kind: 'aws', style: 'ec2' },
              classify: awsClassifier,
              transform: body => {
                const unwrapped = unwrapAws(body, 'DescribeSubnets')
                const raw = unwrapped?.Subnets ?? unwrapped?.subnetSet?.item ?? []
                const arr = Array.isArray(raw) ? raw : [raw].filter(Boolean)
                const list = dedupeItems(arr, seenSubnets, (s: any) => s?.SubnetId ?? s?.subnetId).map((s: any) => ({ ...s, Region: r }))
                return {
                  ...unwrapped,
                  Subnets: list,
                  NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                  nextToken: unwrapped?.nextToken ?? unwrapped?.NextToken,
                }
              },
              items: body => body?.Subnets ?? body?.subnetSet?.item ?? [],
            })

            // 3. security_groups
            const sgUrl = `https://ec2.${r}.amazonaws.com/?Action=DescribeSecurityGroups&Version=2016-11-15`
            await api.list({
              url: sgUrl,
              auth: regAuth,
              headers: { Accept: 'application/json' },
              params: { kind: 'security_groups', region: r },
              paginate: { kind: 'aws', style: 'ec2' },
              classify: awsClassifier,
              transform: body => {
                const unwrapped = unwrapAws(body, 'DescribeSecurityGroups')
                const raw = unwrapped?.SecurityGroups ?? unwrapped?.securityGroupInfo?.item ?? []
                const arr = Array.isArray(raw) ? raw : [raw].filter(Boolean)
                const list = dedupeItems(arr, seenSgs, (sg: any) => sg?.GroupId ?? sg?.groupId).map((sg: any) => {
                  const permissions = sg.IpPermissions ?? []
                  return {
                    ...sg,
                    Region: r,
                    OpenToInternet: permissions.some((perm: any) =>
                      (perm.IpRanges ?? []).some((ip: any) => ip.CidrIp === '0.0.0.0/0') ||
                      (perm.Ipv6Ranges ?? []).some((ip: any) => ip.CidrIpv6 === '::/0')
                    ),
                  }
                })
                return {
                  ...unwrapped,
                  SecurityGroups: list,
                  NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                  nextToken: unwrapped?.nextToken ?? unwrapped?.NextToken,
                }
              },
              items: body => body?.SecurityGroups ?? body?.securityGroupInfo?.item ?? [],
            })

            // 4. instances
            const instUrl = `https://ec2.${r}.amazonaws.com/?Action=DescribeInstances&Version=2016-11-15`
            await api.list({
              url: instUrl,
              auth: regAuth,
              headers: { Accept: 'application/json' },
              params: { kind: 'instances', region: r },
              paginate: { kind: 'aws', style: 'ec2' },
              classify: awsClassifier,
              transform: body => {
                const unwrapped = unwrapAws(body, 'DescribeInstances')
                const resListRaw = unwrapped?.Reservations ?? unwrapped?.reservationSet?.item ?? []
                const reservations = Array.isArray(resListRaw) ? resListRaw : [resListRaw].filter(Boolean)
                const rawInstances = reservations.flatMap((res: any) => {
                  const list = res.Instances ?? res.instancesSet?.item ?? []
                  return Array.isArray(list) ? list : [list].filter(Boolean)
                })
                const instances = dedupeItems(rawInstances, seenInsts, (i: any) => i?.InstanceId ?? i?.instanceId).map((inst: any) => {
                  const out = { ...inst, Region: r }
                  if (out.IamInstanceProfile?.Arn && !out.IamInstanceProfileArn) {
                    out.IamInstanceProfileArn = out.IamInstanceProfile.Arn
                  }
                  if (out.SecurityGroups && !out.SecurityGroupIds) {
                    out.SecurityGroupIds = (out.SecurityGroups ?? []).map((g: any) => g.GroupId)
                  }
                  return out
                })
                return {
                  ...unwrapped,
                  Instances: instances,
                  NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                  nextToken: unwrapped?.nextToken ?? unwrapped?.NextToken,
                }
              },
              items: body => body?.Instances ?? [],
            })
          })
        }

        // 5. instance_profiles (global IAM, once)
        await api.optional('instance_profiles', async () => {
          const ipUrl = 'https://iam.amazonaws.com/?Action=ListInstanceProfiles&Version=2010-05-08'
          return await api.list({
            url: ipUrl,
            auth: auth(ctx),
            headers: { Accept: 'application/json' },
            params: { kind: 'instance_profiles' },
            paginate: { kind: 'aws', style: 'iam' },
            classify: awsClassifier,
            transform: body => unwrapAws(body, 'ListInstanceProfiles'),
            items: body => body?.InstanceProfiles ?? [],
          })
        })
      },
    },
    {
      id: 'AWS-04',
      provider: 'aws',
      title: 'RDS DBInstances',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-04'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const seenDbs = new Set<string>()
        for (const r of regions) {
          await runRegion(api, r, async () => {
            const rdsUrl = `https://rds.${r}.amazonaws.com/?Action=DescribeDBInstances&Version=2014-10-31`
            await api.list({
              url: rdsUrl,
              auth: auth(ctx, { region: r, service: 'rds' }),
              headers: { Accept: 'application/json' },
              params: { kind: 'db_instances', region: r },
              paginate: { kind: 'aws', style: 'rds' },
              classify: awsClassifier,
              transform: body => {
                const unwrapped = unwrapAws(body, 'DescribeDBInstances')
                const rdsRaw = unwrapped?.DBInstances ?? []
                const arr = Array.isArray(rdsRaw) ? rdsRaw : [rdsRaw].filter(Boolean)
                const dbInstances = dedupeItems(arr, seenDbs, (d: any) => d?.DBInstanceArn ?? (d?.DBInstanceIdentifier ? `${r}:${d.DBInstanceIdentifier}` : undefined)).map((db: any) => ({
                  ...db,
                  Region: r,
                  VpcId: db.DBSubnetGroup?.VpcId ?? db.VpcId,
                  EndpointAddress: db.Endpoint?.Address ?? db.EndpointAddress,
                  EndpointPort: db.Endpoint?.Port ?? db.EndpointPort,
                  SecurityGroupIds: (db.VpcSecurityGroups ?? []).map((g: any) => g.VpcSecurityGroupId),
                }))
                return {
                  ...unwrapped,
                  DBInstances: dbInstances,
                  Marker: unwrapped?.Marker ?? unwrapped?.marker,
                }
              },
              items: body => body?.DBInstances ?? [],
            })
          })
        }
      },
    },
    {
      id: 'AWS-05',
      provider: 'aws',
      title: 'S3 Buckets & Public Access',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-05'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const managedPolicyArns = new Map<string, string>()
        const recordManagedPolicies = (attached: any[]) => {
          for (const p of attached ?? []) {
            const arn = typeof p?.PolicyArn === 'string' ? p.PolicyArn : ''
            if (arn && !isAwsManagedPolicyArn(arn) && !managedPolicyArns.has(arn)) {
              managedPolicyArns.set(arn, typeof p?.PolicyName === 'string' ? p.PolicyName : '')
            }
          }
        }
        const s3Url = `https://s3.${region}.amazonaws.com/`
        const buckets = await api.list({
          url: s3Url,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          params: { kind: 'buckets' },
          paginate: { kind: 'aws', style: 's3' },
          items: body => body?.Buckets ?? [],
          transform: body => {
            const unwrapped = unwrapAws(body)
            const raw = unwrapped?.Buckets ?? unwrapped?.ListAllMyBucketsResult?.Buckets?.Bucket ?? []
            const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
            for (const b of list) {
              if (accountId) b.AccountId = accountId
            }
            return { ...unwrapped, Buckets: list }
          },
        })

        for (const b of buckets) {
          const bName = b.Name
          let bucketRegion = region
          const locRes = await api.optional(`bucket_location:${bName}`, async () => {
            const locUrl = `https://s3.${region}.amazonaws.com/${encodeURIComponent(bName)}?location`
            return await api.get({
              url: locUrl,
              auth: auth(ctx, { region, service: 's3' }),
              headers: { Accept: 'application/json' },
              params: { kind: 'bucket_location', bucket: bName },
              classify: res => {
                if (res.status === 404) return null
                return awsClassifier(res)
              },
              transform: body => {
                if (typeof body === 'string') {
                  const s = (xmlTag(body, 'LocationConstraint') ?? '').trim()
                  const resolved = s === '' ? 'us-east-1' : s === 'EU' ? 'eu-west-1' : s
                  return { Bucket: bName, LocationConstraint: s, Region: resolved }
                }
                const unwrapped = unwrapAws(body)
                let rawLoc: unknown = unwrapped?.LocationConstraint ?? unwrapped?.GetBucketLocationResult?.LocationConstraint
                if (rawLoc && typeof rawLoc === 'object') {
                  rawLoc = (rawLoc as Record<string, unknown>)['#text'] ?? ''
                }
                const s = typeof rawLoc === 'string' ? rawLoc.trim() : ''
                const resolved = s === '' ? 'us-east-1' : s === 'EU' ? 'eu-west-1' : s
                return { Bucket: bName, LocationConstraint: s, Region: resolved }
              },
            })
          })
          if (locRes && typeof (locRes as any).Region === 'string' && (locRes as any).Region) {
            bucketRegion = (locRes as any).Region
          }
          b.Region = bucketRegion

          const s3BucketGet = async (
            suffix: 'publicAccessBlock' | 'policy',
            kind: string,
            transform: (body: any) => any,
          ) => {
            const attempt = async (targetRegion: string): Promise<{ res: any; redirectRegion?: string }> => {
              let redirectRegion: string | undefined
              const res = await api.get({
                url: `https://s3.${targetRegion}.amazonaws.com/${encodeURIComponent(bName)}?${suffix}`,
                auth: auth(ctx, { region: targetRegion, service: 's3' }),
                headers: { Accept: 'application/json' },
                params: { kind, bucket: bName, region: targetRegion },
                classify: res => {
                  if ((res.status === 301 || res.status === 400) && res.headers['x-amz-bucket-region']) {
                    redirectRegion = res.headers['x-amz-bucket-region']
                    return { kind: 'not_found', code: 's3_region_redirect' }
                  }
                  if (res.status === 404) return null
                  return awsClassifier(res)
                },
                transform,
              })
              return { res, redirectRegion }
            }
            const first = await attempt(bucketRegion)
            if (first.redirectRegion && first.redirectRegion !== bucketRegion) {
              bucketRegion = first.redirectRegion
              b.Region = bucketRegion
              const second = await attempt(bucketRegion)
              return second.res
            }
            return first.res
          }

          await api.optional(`bucket_public_access_block:${bName}`, () =>
            s3BucketGet('publicAccessBlock', 'bucket_public_access_block', body => {
              if (
                typeof body === 'string' &&
                (body.includes('NoSuchPublicAccessBlockConfiguration') ||
                  body.includes('404 Not Found') ||
                  body.includes('<Error><Code>NoSuchPublicAccessBlockConfiguration</Code>'))
              ) {
                return { configured: false }
              }
              const unwrapped = unwrapAws(body)
              if (unwrapped?.PublicAccessBlockConfiguration) {
                return { configured: true, Region: bucketRegion, ...unwrapped.PublicAccessBlockConfiguration }
              }
              return { configured: false }
            }),
          )
          await api.optional(`bucket_policy:${bName}`, () =>
            s3BucketGet('policy', 'bucket_policy', body => {
              if (
                typeof body === 'string' &&
                (body.includes('NoSuchBucketPolicy') ||
                  body.includes('404 Not Found') ||
                  body.includes('<Error><Code>NoSuchBucketPolicy</Code>'))
              ) {
                return { configured: false }
              }
              const rawDoc = body && typeof body === 'object' && 'Policy' in body ? (body as any).Policy : body
              const doc = decodePolicyDocument(rawDoc)
              if (doc && typeof doc === 'object') {
                return { configured: true, Region: bucketRegion, Policy: doc }
              }
              return { configured: false }
            }),
          )
        }
      },
    },
    {
      id: 'AWS-06',
      provider: 'aws',
      title: 'Lambda Functions',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-06'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const { regions, discovered } = await resolveRegions(api)
        const seenFunctions = new Set<string>()
        for (const r of regions) {
          await runRegion(api, r, async () => {
            const regAuth = auth(ctx, { region: r, service: 'lambda' })
            const lambdaUrl = `https://lambda.${r}.amazonaws.com/2015-03-31/functions`
            const functions = await api.list({
              url: lambdaUrl,
              auth: regAuth,
              headers: { Accept: 'application/json' },
              params: { kind: 'functions', region: r },
              paginate: { kind: 'aws', style: 'lambda' },
              classify: awsClassifier,
              transform: body => {
                const fnsRaw = body?.Functions ?? []
                const arr = Array.isArray(fnsRaw) ? fnsRaw : [fnsRaw].filter(Boolean)
                const list = dedupeItems(arr, seenFunctions, (fn: any) => fn?.FunctionArn ?? (fn?.FunctionName ? `${r}:${fn.FunctionName}` : undefined)).map((fn: any) => {
                  const out = { ...fn, Region: r }
                  if (accountId) out.AccountId = accountId
                  if (out.Environment && out.Environment.Variables) {
                    out.EnvironmentVariableKeys = Object.keys(out.Environment.Variables)
                  } else {
                    out.EnvironmentVariableKeys = []
                  }
                  delete out.Environment
                  out.RoleName = out.Role ? out.Role.split('/').pop() : undefined
                  return out
                })
                return {
                  ...body,
                  Functions: list,
                  NextMarker: body?.NextMarker,
                }
              },
              items: body => body?.Functions ?? [],
            })
            for (const fn of functions) {
              const fnName = fn?.FunctionName
              if (!fnName) continue
              await api.optional(`function_url_configs:${fnName}`, async () => {
                const url = `https://lambda.${r}.amazonaws.com/2021-10-31/functions/${encodeURIComponent(fnName)}/urls`
                return await api.list({
                  url,
                  auth: regAuth,
                  headers: { Accept: 'application/json' },
                  params: { kind: 'function_url_configs', function_name: fnName, region: r },
                  paginate: { kind: 'aws', style: 'lambda' },
                  items: body => body?.FunctionUrlConfigs ?? [],
                  classify: res => {
                    if (res.status === 404) return null
                    return awsClassifier(res)
                  },
                  transform: body => {
                    const configs = Array.isArray(body?.FunctionUrlConfigs) ? body.FunctionUrlConfigs : []
                    const firstUrl = configs[0]?.FunctionUrl
                    let functionUrlHost: string | undefined
                    if (typeof firstUrl === 'string' && firstUrl) {
                      try {
                        functionUrlHost = new URL(firstUrl).hostname.toLowerCase()
                      } catch {
                        functionUrlHost = undefined
                      }
                    }
                    return {
                      FunctionName: fnName,
                      Region: r,
                      FunctionUrlConfigs: configs,
                      FunctionUrlHost: functionUrlHost,
                    }
                  },
                })
              })
            }
          })
        }
      },
    },
    {
      id: 'AWS-07',
      provider: 'aws',
      title: 'IAM SAML Providers',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-07'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const managedPolicyArns = new Map<string, string>()
        const recordManagedPolicies = (attached: any[]) => {
          for (const p of attached ?? []) {
            const arn = typeof p?.PolicyArn === 'string' ? p.PolicyArn : ''
            if (arn && !isAwsManagedPolicyArn(arn) && !managedPolicyArns.has(arn)) {
              managedPolicyArns.set(arn, typeof p?.PolicyName === 'string' ? p.PolicyName : '')
            }
          }
        }
        const listUrl = 'https://iam.amazonaws.com/?Action=ListSAMLProviders&Version=2010-05-08'
        const providers = await api.list({
          url: listUrl,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          params: { kind: 'saml_providers' },
          paginate: { kind: 'aws', style: 'iam' },
          transform: body => {
            const unwrapped = unwrapAws(body, 'ListSAMLProviders')
            const raw = unwrapped?.SAMLProviderList ?? []
            const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
            return { ...unwrapped, SAMLProviderList: list }
          },
          items: body => body?.SAMLProviderList ?? [],
        })
        for (const p of providers) {
          const arn = p?.Arn
          if (!arn) continue
          await api.optional(`saml_provider:${arn}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=GetSAMLProvider&SAMLProviderArn=${encodeURIComponent(arn)}&Version=2010-05-08`
            return await api.get({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'saml_provider', arn },
              transform: body => {
                const unwrapped = unwrapAws(body, 'GetSAMLProvider')
                const { entityId, ssoUrlHost } = parseSamlMetadata(unwrapped?.SAMLMetadataDocument)
                const name = String(arn).includes(':saml-provider/')
                  ? String(arn).split(':saml-provider/')[1]
                  : String(arn).split('/').slice(1).join('/')
                return {
                  Arn: arn,
                  Name: name,
                  EntityId: entityId,
                  SsoUrlHost: ssoUrlHost,
                  CreateDate: unwrapped?.CreateDate ?? p.CreateDate,
                  ValidUntil: unwrapped?.ValidUntil ?? p.ValidUntil,
                  AccountId: accountId ?? String(arn).split(':')[4],
                }
              },
            })
          })
        }
      },
    },
    {
      id: 'AWS-08',
      provider: 'aws',
      title: 'IAM OIDC Providers',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-08'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const managedPolicyArns = new Map<string, string>()
        const recordManagedPolicies = (attached: any[]) => {
          for (const p of attached ?? []) {
            const arn = typeof p?.PolicyArn === 'string' ? p.PolicyArn : ''
            if (arn && !isAwsManagedPolicyArn(arn) && !managedPolicyArns.has(arn)) {
              managedPolicyArns.set(arn, typeof p?.PolicyName === 'string' ? p.PolicyName : '')
            }
          }
        }
        const listUrl = 'https://iam.amazonaws.com/?Action=ListOpenIDConnectProviders&Version=2010-05-08'
        const providers = await api.list({
          url: listUrl,
          auth: auth(ctx),
          headers: { Accept: 'application/json' },
          params: { kind: 'oidc_providers' },
          paginate: { kind: 'aws', style: 'iam' },
          transform: body => {
            const unwrapped = unwrapAws(body, 'ListOpenIDConnectProviders')
            const raw = unwrapped?.OpenIDConnectProviderList ?? []
            const list = Array.isArray(raw) ? raw : [raw].filter(Boolean)
            return { ...unwrapped, OpenIDConnectProviderList: list }
          },
          items: body => body?.OpenIDConnectProviderList ?? [],
        })
        for (const p of providers) {
          const arn = p?.Arn
          if (!arn) continue
          await api.optional(`oidc_provider:${arn}`, async () => {
            const url = `https://iam.amazonaws.com/?Action=GetOpenIDConnectProvider&OpenIDConnectProviderArn=${encodeURIComponent(arn)}&Version=2010-05-08`
            return await api.get({
              url,
              auth: auth(ctx),
              headers: { Accept: 'application/json' },
              params: { kind: 'oidc_provider', arn },
              transform: body => {
                const unwrapped = unwrapAws(body, 'GetOpenIDConnectProvider')
                const rawClients = unwrapped?.ClientIDList ?? []
                const clientIds = Array.isArray(rawClients) ? rawClients : [rawClients].filter(Boolean)
                return {
                  Arn: arn,
                  Url: unwrapped?.Url,
                  ClientIDList: clientIds,
                  CreateDate: unwrapped?.CreateDate,
                  AccountId: accountId ?? String(arn).split(':')[4],
                }
              },
            })
          })
        }
      },
    },
    {
      id: 'AWS-09',
      provider: 'aws',
      title: 'IAM Identity Center (SSO Admin & Identity Store)',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-09'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const defaultCommercialRegions = [
          'us-east-1',
          'us-east-2',
          'us-west-1',
          'us-west-2',
          'ca-central-1',
          'eu-west-1',
          'eu-west-2',
          'eu-west-3',
          'eu-central-1',
          'eu-north-1',
          'ap-northeast-1',
          'ap-northeast-2',
          'ap-northeast-3',
          'ap-southeast-1',
          'ap-southeast-2',
          'ap-south-1',
          'sa-east-1',
        ]
        const candidateRegions = config.aws.identityCenterRegion
          ? [config.aws.identityCenterRegion]
          : [...new Set([...(await resolveRegions(api)).regions, ...defaultCommercialRegions])]

        let icRegion: string | undefined
        let instances: any[] = []
        let ssoUrl = ''
        let idStoreUrl = ''
        let ssoAuth = auth(ctx)
        let idStoreAuth = auth(ctx)
        let anyRegionResponded = false
        let lastError: unknown

        for (const r of candidateRegions) {
          const trySsoUrl = `https://sso.${r}.amazonaws.com/`
          const trySsoAuth = auth(ctx, { region: r, service: 'sso' })
          try {
            const found = await regionalOptional(api, r, `sso_instances:${r}`, () =>
              awsJsonPost(api, {
                url: trySsoUrl,
                target: 'SWBExternalService.ListInstances',
                auth: trySsoAuth,
                params: { kind: 'sso_instances', region: r },
                itemsKey: 'Instances',
              }),
            )
            if (found !== null) anyRegionResponded = true
            if (found && found.length > 0) {
              icRegion = r
              instances = found
              ssoUrl = trySsoUrl
              idStoreUrl = `https://identitystore.${r}.amazonaws.com/`
              ssoAuth = trySsoAuth
              idStoreAuth = auth(ctx, { region: r, service: 'identitystore' })
              break
            }
          } catch (err) {
            if (
              err instanceof CallError &&
              (err.code === 'credential_expired' || err.code === 'clock_skew' || err.code === 'credential_invalid')
            ) {
              throw err
            }
            if (isNetworkError(err) || isRegionUnavailableError(err)) {
              lastError = err
              continue
            }
            throw err
          }
        }

        if (!icRegion || instances.length === 0) {
          if (!anyRegionResponded && lastError !== undefined) throw lastError
          if (anyRegionResponded) throw new SkipCallError('not_found:identity_center')
          return
        }

        for (const inst of instances) {
          const instanceArn = inst?.InstanceArn
          const identityStoreId = inst?.IdentityStoreId
          if (!instanceArn) continue

          const permSetNames = new Map<string, string>()
          const permSets = (await api.optional(`sso_permission_sets:${instanceArn}`, () =>
            awsJsonPost(api, {
              url: ssoUrl,
              target: 'SWBExternalService.ListPermissionSets',
              auth: ssoAuth,
              body: { InstanceArn: instanceArn },
              params: { kind: 'sso_permission_sets', instance_arn: instanceArn },
              itemsKey: 'PermissionSets',
            }),
          )) ?? []

          for (const psArn of permSets) {
            if (typeof psArn !== 'string' || !psArn) continue
            await api.optional(`sso_permission_set:${psArn}`, async () => {
              const payload = (await api.get({
                url: ssoUrl,
                method: 'POST',
                readOnlyPost: 'aws',
                headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'SWBExternalService.DescribePermissionSet' },
                body: JSON.stringify({ InstanceArn: instanceArn, PermissionSetArn: psArn }),
                auth: ssoAuth,
                params: { kind: 'sso_permission_set', instance_arn: instanceArn, permission_set_arn: psArn },
                classify: awsClassifier,
                transform: (b: any) => b?.PermissionSet ?? b,
              })) as any
              const psName = payload?.Name
              if (typeof psName === 'string' && psName) permSetNames.set(psArn, psName)
              return payload
            })

            const provisionedAccounts = (await api.optional(`sso_provisioned_accounts:${psArn}`, () =>
              awsJsonPost(api, {
                url: ssoUrl,
                target: 'SWBExternalService.ListAccountsForProvisionedPermissionSet',
                auth: ssoAuth,
                body: { InstanceArn: instanceArn, PermissionSetArn: psArn },
                params: { kind: 'sso_provisioned_accounts', instance_arn: instanceArn, permission_set_arn: psArn },
                itemsKey: 'AccountIds',
              }),
            )) ?? []

            for (const targetAccId of provisionedAccounts) {
              if (typeof targetAccId !== 'string' || !targetAccId) continue
              await api.optional(`sso_account_assignments:${targetAccId}:${psArn}`, () =>
                awsJsonPost(api, {
                  url: ssoUrl,
                  target: 'SWBExternalService.ListAccountAssignments',
                  auth: ssoAuth,
                  body: { InstanceArn: instanceArn, AccountId: targetAccId, PermissionSetArn: psArn },
                  params: { kind: 'sso_account_assignments', instance_arn: instanceArn, account_id: targetAccId, permission_set_arn: psArn },
                  itemsKey: 'AccountAssignments',
                  transform: (b: any) => ({
                    ...b,
                    AccountAssignments: (b?.AccountAssignments ?? []).map((a: any) => ({
                      ...a,
                      PermissionSetName: permSetNames.get(a?.PermissionSetArn ?? psArn) ?? psArn,
                    })),
                  }),
                }),
              )
            }
          }

          if (identityStoreId) {
            await api.optional(`sso_users:${identityStoreId}`, () =>
              awsJsonPost(api, {
                url: idStoreUrl,
                target: 'AWSIdentityStore.ListUsers',
                auth: idStoreAuth,
                body: { IdentityStoreId: identityStoreId },
                params: { kind: 'sso_users', identity_store_id: identityStoreId, account_id: accountId },
                itemsKey: 'Users',
                transform: (b: any) => ({
                  ...b,
                  Users: (b?.Users ?? []).map((u: any) => ({
                    UserId: u.UserId,
                    IdentityStoreId: u.IdentityStoreId ?? identityStoreId,
                    UserName: u.UserName,
                    DisplayName: u.DisplayName,
                    Emails: (Array.isArray(u.Emails) ? u.Emails : [])
                      .map((e: any) => (typeof e === 'string' ? e : e?.Value))
                      .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0),
                    ExternalIds: (Array.isArray(u.ExternalIds) ? u.ExternalIds : [])
                      .map((e: any) => ({ issuer: e?.Issuer ?? e?.issuer, id: e?.Id ?? e?.id }))
                      .filter((e: any) => typeof e.id === 'string' && e.id.length > 0),
                  })),
                }),
              }),
            )

            const groups = (await api.optional(`sso_groups:${identityStoreId}`, () =>
              awsJsonPost(api, {
                url: idStoreUrl,
                target: 'AWSIdentityStore.ListGroups',
                auth: idStoreAuth,
                body: { IdentityStoreId: identityStoreId },
                params: { kind: 'sso_groups', identity_store_id: identityStoreId, account_id: accountId },
                itemsKey: 'Groups',
                transform: (b: any) => ({
                  ...b,
                  Groups: (b?.Groups ?? []).map((g: any) => ({
                    GroupId: g.GroupId,
                    IdentityStoreId: g.IdentityStoreId ?? identityStoreId,
                    DisplayName: g.DisplayName,
                    Description: g.Description,
                    ExternalIds: (Array.isArray(g.ExternalIds) ? g.ExternalIds : [])
                      .map((e: any) => ({ issuer: e?.Issuer ?? e?.issuer, id: e?.Id ?? e?.id }))
                      .filter((e: any) => typeof e.id === 'string' && e.id.length > 0),
                  })),
                }),
              }),
            )) ?? []

            for (const g of groups) {
              const groupId = g?.GroupId
              if (!groupId) continue
              await api.optional(`sso_group_memberships:${groupId}`, () =>
                awsJsonPost(api, {
                  url: idStoreUrl,
                  target: 'AWSIdentityStore.ListGroupMemberships',
                  auth: idStoreAuth,
                  body: { IdentityStoreId: identityStoreId, GroupId: groupId },
                  params: { kind: 'sso_group_memberships', identity_store_id: identityStoreId, group_id: groupId },
                  itemsKey: 'GroupMemberships',
                }),
              )
            }
          }
        }
      },
    },
    {
      id: 'AWS-10',
      provider: 'aws',
      title: 'KMS Keys, Aliases, and Secrets Manager Metadata',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-10'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const accountId = resolveAccountId(api)
        const { regions, discovered } = await resolveRegions(api)
        const seenKeys = new Set<string>()
        const seenAliases = new Set<string>()
        const seenSecrets = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const kmsUrl = `https://kms.${r}.amazonaws.com/`
            const kmsAuth = auth(ctx, { region: r, service: 'kms' })
            const smUrl = `https://secretsmanager.${r}.amazonaws.com/`
            const smAuth = auth(ctx, { region: r, service: 'secretsmanager' })

            const keys = (await regionalOptional(api, r, `kms_keys:${r}`, () =>
              awsJsonPost(api, {
                url: kmsUrl,
                target: 'TrentService.ListKeys',
                auth: kmsAuth,
                body: { Limit: 100 },
                params: { kind: 'kms_keys', region: r },
                tokenKey: 'Marker',
                itemsKey: 'Keys',
                transform: (b: any) => ({
                  ...b,
                  Keys: dedupeItems(b?.Keys ?? [], seenKeys, (k: any) => k?.KeyArn ?? (k?.KeyId ? `${r}:${k.KeyId}` : undefined)).map((k: any) => ({ ...k, Region: r })),
                }),
              }),
            )) ?? []

            for (const k of keys) {
              const keyId = k?.KeyId
              if (!keyId) continue
              await api.optional(`kms_key:${r}:${keyId}`, () =>
                api.get({
                  url: kmsUrl,
                  method: 'POST',
                  readOnlyPost: 'aws',
                  headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'TrentService.DescribeKey' },
                  body: JSON.stringify({ KeyId: keyId }),
                  auth: kmsAuth,
                  params: { kind: 'kms_key', key_id: keyId, region: r },
                  classify: awsClassifier,
                  transform: (b: any) => {
                    const m = b?.KeyMetadata ?? b ?? {}
                    return {
                      KeyId: m.KeyId ?? keyId,
                      Arn: m.Arn ?? k.KeyArn,
                      Description: m.Description,
                      KeyUsage: m.KeyUsage,
                      KeyState: m.KeyState,
                      Origin: m.Origin,
                      KeyManager: m.KeyManager,
                      CreationDate: m.CreationDate,
                      Region: r,
                      AccountId: accountId ?? (m.Arn ? String(m.Arn).split(':')[4] : undefined),
                    }
                  },
                }),
              )
            }

            await regionalOptional(api, r, `kms_aliases:${r}`, () =>
              awsJsonPost(api, {
                url: kmsUrl,
                target: 'TrentService.ListAliases',
                auth: kmsAuth,
                body: { Limit: 100 },
                params: { kind: 'kms_aliases', region: r },
                tokenKey: 'Marker',
                itemsKey: 'Aliases',
                transform: (b: any) => ({
                  ...b,
                  Aliases: dedupeItems(b?.Aliases ?? [], seenAliases, (a: any) => a?.AliasArn ?? (a?.AliasName ? `${r}:${a.AliasName}` : undefined)).map((a: any) => ({ ...a, Region: r })),
                }),
              }),
            )

            await regionalOptional(api, r, `secrets:${r}`, () =>
              awsJsonPost(api, {
                url: smUrl,
                target: 'secretsmanager.ListSecrets',
                auth: smAuth,
                body: { MaxResults: 100 },
                params: { kind: 'secrets', region: r },
                itemsKey: 'SecretList',
                transform: (b: any) => ({
                  ...b,
                  SecretList: dedupeItems(b?.SecretList ?? [], seenSecrets, (s: any) => s?.ARN ?? (s?.Name ? `${r}:${s.Name}` : undefined)).map((s: any) => ({
                    ARN: s.ARN,
                    Name: s.Name,
                    Description: s.Description,
                    KmsKeyId: s.KmsKeyId,
                    CreatedDate: s.CreatedDate,
                    LastChangedDate: s.LastChangedDate,
                    LastAccessedDate: s.LastAccessedDate,
                    Region: r,
                    AccountId: accountId ?? (s.ARN ? String(s.ARN).split(':')[4] : undefined),
                  })),
                }),
              }),
            )
          })
        }
      },
    },
    {
      id: 'AWS-11',
      provider: 'aws',
      title: 'AWS Chatbot (Amazon Q Developer in chat) Slack & Teams Configurations',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-11'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const explicit = config.aws.chatbotRegion
        const candidateRegions = explicit ? [explicit] : ['us-east-2', 'us-west-2', 'eu-west-1', 'ap-southeast-1']
        let foundAny = false
        let anyRegionResponded = false
        let lastError: unknown

        for (const cbRegion of candidateRegions) {
          const cbBase = `https://chatbot.${cbRegion}.amazonaws.com`
          const cbAuth = auth(ctx, { region: cbRegion, service: 'chatbot' })
          try {
            const sw = await api.optional(`chatbot_slack_workspaces:${cbRegion}`, () =>
              awsRestPost(api, {
                url: `${cbBase}/describe-slack-workspaces`,
                auth: cbAuth,
                params: { kind: 'chatbot_slack_workspaces', region: cbRegion },
                tokenKey: 'NextToken',
                itemsKey: 'slackWorkspaces',
              }),
            )
            const sc = await api.optional(`chatbot_slack_channels:${cbRegion}`, () =>
              awsRestPost(api, {
                url: `${cbBase}/describe-slack-channel-configurations`,
                auth: cbAuth,
                params: { kind: 'chatbot_slack_channels', region: cbRegion },
                tokenKey: 'NextToken',
                itemsKey: 'slackChannelConfigurations',
              }),
            )
            const tc = await api.optional(`chatbot_teams_configured:${cbRegion}`, () =>
              awsRestPost(api, {
                url: `${cbBase}/list-ms-teams-configured-teams`,
                auth: cbAuth,
                params: { kind: 'chatbot_teams_configured', region: cbRegion },
                tokenKey: 'NextToken',
                itemsKey: 'configuredTeams',
              }),
            )
            const tch = await api.optional(`chatbot_teams_channels:${cbRegion}`, () =>
              awsRestPost(api, {
                url: `${cbBase}/list-ms-teams-channel-configurations`,
                auth: cbAuth,
                params: { kind: 'chatbot_teams_channels', region: cbRegion },
                tokenKey: 'NextToken',
                itemsKey: 'teamChannelConfigurations',
              }),
            )
            if (sw !== null || sc !== null || tc !== null || tch !== null) {
              anyRegionResponded = true
            }
            const count = (sw?.length ?? 0) + (sc?.length ?? 0) + (tc?.length ?? 0) + (tch?.length ?? 0)
            if (count > 0) {
              foundAny = true
              if (!explicit) break
            }
          } catch (err) {
            if (
              err instanceof CallError &&
              (err.code === 'credential_expired' || err.code === 'clock_skew' || err.code === 'credential_invalid')
            ) {
              throw err
            }
            if (isNetworkError(err) || isRegionUnavailableError(err)) {
              lastError = err
              continue
            }
            throw err
          }
        }
        if (!anyRegionResponded && lastError !== undefined) {
          throw lastError
        }
        if (!explicit && !foundAny && anyRegionResponded) {
          throw new SkipCallError('not_found:chatbot')
        }
      },
    },
    {
      id: 'AWS-12',
      provider: 'aws',
      title: 'AWS AppFlow Connector Profiles and Flows',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-12'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const seenProfiles = new Set<string>()
        const seenFlows = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const afBase = `https://appflow.${r}.amazonaws.com`
            const afAuth = auth(ctx, { region: r, service: 'appflow' })

            await regionalOptional(api, r, `appflow_connector_profiles:${r}`, () =>
              awsRestPost(api, {
                url: `${afBase}/describe-connector-profiles`,
                auth: afAuth,
                body: { maxResults: 100 },
                params: { kind: 'appflow_connector_profiles', region: r },
                itemsKey: 'connectorProfileDetails',
                transform: (b: any) => ({
                  ...b,
                  connectorProfileDetails: dedupeItems(b?.connectorProfileDetails ?? [], seenProfiles, (p: any) => p?.connectorProfileArn ?? (p?.connectorProfileName ? `${r}:${p.connectorProfileName}` : undefined)).map((p: any) => {
                    const propsMap = p?.connectorProfileProperties && typeof p.connectorProfileProperties === 'object' ? p.connectorProfileProperties : {}
                    const firstProp = Object.values(propsMap).find(v => v && typeof v === 'object') as Record<string, unknown> | undefined
                    return {
                      connectorType: p.connectorType,
                      connectorLabel: p.connectorLabel,
                      connectorProfileName: p.connectorProfileName,
                      connectorProfileArn: p.connectorProfileArn,
                      connectionMode: p.connectionMode,
                      createdAt: p.createdAt,
                      lastUpdatedAt: p.lastUpdatedAt,
                      InstanceUrl: typeof firstProp?.instanceUrl === 'string' ? firstProp.instanceUrl : undefined,
                      BucketName: typeof firstProp?.bucketName === 'string' ? firstProp.bucketName : undefined,
                      Stage: typeof firstProp?.stage === 'string' ? firstProp.stage : undefined,
                      AccountName: typeof firstProp?.accountName === 'string' ? firstProp.accountName : undefined,
                      Region: typeof firstProp?.region === 'string' ? firstProp.region : r,
                      RoleArn: typeof firstProp?.roleArn === 'string' ? firstProp.roleArn : undefined,
                    }
                  }),
                }),
              }),
            )

            await regionalOptional(api, r, `appflow_flows:${r}`, () =>
              awsRestPost(api, {
                url: `${afBase}/list-flows`,
                auth: afAuth,
                body: { maxResults: 100 },
                params: { kind: 'appflow_flows', region: r },
                itemsKey: 'flows',
                transform: (b: any) => ({
                  ...b,
                  flows: dedupeItems(b?.flows ?? [], seenFlows, (f: any) => f?.flowArn ?? (f?.flowName ? `${r}:${f.flowName}` : undefined)).map((f: any) => ({ ...f, Region: r })),
                }),
              }),
            )
          })
        }
      },
    },
    {
      id: 'AWS-13',
      provider: 'aws',
      title: 'EventBridge Partner Event Sources and Event Buses',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-13'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const seenSources = new Set<string>()
        const seenBuses = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const evUrl = `https://events.${r}.amazonaws.com/`
            const evAuth = auth(ctx, { region: r, service: 'events' })

            await regionalOptional(api, r, `eventbridge_partner_sources:${r}`, () =>
              awsJsonPost(api, {
                url: evUrl,
                target: 'AWSEvents.ListEventSources',
                auth: evAuth,
                body: { Limit: 100 },
                params: { kind: 'eventbridge_partner_sources', region: r },
                itemsKey: 'EventSources',
                transform: (b: any) => ({
                  ...b,
                  EventSources: dedupeItems(b?.EventSources ?? [], seenSources, (s: any) => s?.Arn ?? (s?.Name ? `${r}:${s.Name}` : undefined)).map((s: any) => {
                    const name = String(s?.Name ?? '')
                    const parts = name.split('/')
                    const isPartner = parts[0] === 'aws.partner' && parts.length >= 3
                    return {
                      Arn: s.Arn,
                      Name: s.Name,
                      CreatedBy: s.CreatedBy,
                      CreationTime: s.CreationTime,
                      ExpirationTime: s.ExpirationTime,
                      State: s.State,
                      Region: r,
                      PartnerDomain: isPartner ? parts[1] : undefined,
                      PartnerTenant: isPartner ? parts[2] : undefined,
                    }
                  }),
                }),
              }),
            )

            await regionalOptional(api, r, `eventbridge_buses:${r}`, () =>
              awsJsonPost(api, {
                url: evUrl,
                target: 'AWSEvents.ListEventBuses',
                auth: evAuth,
                body: { Limit: 100 },
                params: { kind: 'eventbridge_buses', region: r },
                itemsKey: 'EventBuses',
                transform: (b: any) => ({
                  ...b,
                  EventBuses: dedupeItems(b?.EventBuses ?? [], seenBuses, (eb: any) => eb?.Arn ?? (eb?.Name ? `${r}:${eb.Name}` : undefined)).map((eb: any) => ({ ...eb, Region: r })),
                }),
              }),
            )
          })
        }
      },
    },
    {
      id: 'AWS-14',
      provider: 'aws',
      title: 'SNS Topics and Subscriptions',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-14'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const accountId = resolveAccountId(api)
        const seenTopics = new Set<string>()
        const seenSubs = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const snsAuth = auth(ctx, { region: r, service: 'sns' })
            await regionalOptional(api, r, `sns_topics:${r}`, () =>
              api.list({
                url: `https://sns.${r}.amazonaws.com/?Action=ListTopics&Version=2010-03-31`,
                auth: snsAuth,
                headers: { Accept: 'application/json' },
                params: { kind: 'sns_topics', region: r },
                paginate: { kind: 'aws', style: 'ec2' },
                classify: awsClassifier,
                items: (body: any) => body?.Topics ?? [],
                transform: body => {
                  const unwrapped = unwrapAws(body, 'ListTopics')
                  return {
                    NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                    Topics: dedupeItems(unwrapped?.Topics ?? [], seenTopics, (t: any) => t?.TopicArn).map((t: any) => ({
                      TopicArn: t?.TopicArn,
                      AccountId: accountId,
                      Region: r,
                    })),
                  }
                },
              }),
            )
            await regionalOptional(api, r, `sns_subscriptions:${r}`, () =>
              api.list({
                url: `https://sns.${r}.amazonaws.com/?Action=ListSubscriptions&Version=2010-03-31`,
                auth: snsAuth,
                headers: { Accept: 'application/json' },
                params: { kind: 'sns_subscriptions', region: r },
                paginate: { kind: 'aws', style: 'ec2' },
                classify: awsClassifier,
                items: (body: any) => body?.Subscriptions ?? [],
                transform: body => {
                  const unwrapped = unwrapAws(body, 'ListSubscriptions')
                  return {
                    NextToken: unwrapped?.NextToken ?? unwrapped?.nextToken,
                    Subscriptions: dedupeItems(unwrapped?.Subscriptions ?? [], seenSubs, (sub: any) => sub?.SubscriptionArn).map((sub: any) => {
                      const protocol = typeof sub?.Protocol === 'string' ? sub.Protocol : undefined
                      const keepEndpoint = protocol !== undefined && /^https?$/i.test(protocol)
                      const ep = keepEndpoint && typeof sub?.Endpoint === 'string' ? sanitizeUrlKeepHostPath(sub.Endpoint) : undefined
                      const slackTeam = ep ? /^https?:\/\/hooks\.slack\.com\/services\/(T[A-Z0-9]+)(?:\/|$)/i.exec(ep)?.[1] : undefined
                      return {
                        SubscriptionArn: sub?.SubscriptionArn,
                        Owner: sub?.Owner,
                        Protocol: protocol,
                        ...(ep !== undefined ? { Endpoint: ep } : {}),
                        ...(slackTeam ? { SlackTeamId: slackTeam } : {}),
                        TopicArn: sub?.TopicArn,
                        AccountId: accountId,
                        Region: r,
                      }
                    }),
                  }
                },
              }),
            )
          })
        }
      },
    },
    {
      id: 'AWS-15',
      provider: 'aws',
      title: 'EventBridge API Destinations and Connections',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-15'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const accountId = resolveAccountId(api)
        const seenDests = new Set<string>()
        const seenConns = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const evUrl = `https://events.${r}.amazonaws.com/`
            const evAuth = auth(ctx, { region: r, service: 'events' })
            await regionalOptional(api, r, `eventbridge_api_destinations:${r}`, () =>
              awsJsonPost(api, {
                url: evUrl,
                target: 'AWSEvents.ListApiDestinations',
                auth: evAuth,
                body: { Limit: 100 },
                params: { kind: 'eventbridge_api_destinations', region: r },
                itemsKey: 'ApiDestinations',
                transform: (b: any) => ({
                  ...b,
                  ApiDestinations: dedupeItems(b?.ApiDestinations ?? [], seenDests, (d: any) => d?.ApiDestinationArn ?? (d?.Name ? `${r}:${d.Name}` : undefined)).map((d: any) => {
                    const slackTeam = typeof d?.InvocationEndpoint === 'string'
                      ? /^https?:\/\/hooks\.slack\.com\/services\/(T[A-Z0-9]+)(?:\/|$)/i.exec(d.InvocationEndpoint)?.[1]
                      : undefined
                    const InvocationEndpoint = typeof d?.InvocationEndpoint === 'string'
                      ? sanitizeUrlKeepHostPath(d.InvocationEndpoint)
                      : d?.InvocationEndpoint
                    return { ...d, InvocationEndpoint, ...(slackTeam ? { SlackTeamId: slackTeam } : {}), AccountId: accountId, Region: r }
                  }),
                }),
              }),
            )
            await regionalOptional(api, r, `eventbridge_connections:${r}`, () =>
              awsJsonPost(api, {
                url: evUrl,
                target: 'AWSEvents.ListConnections',
                auth: evAuth,
                body: { Limit: 100 },
                params: { kind: 'eventbridge_connections', region: r },
                itemsKey: 'Connections',
                transform: (b: any) => ({
                  ...b,
                  Connections: dedupeItems(b?.Connections ?? [], seenConns, (c: any) => c?.ConnectionArn ?? (c?.Name ? `${r}:${c.Name}` : undefined)).map((c: any) => {
                    const { AuthParameters: _auth, ...rest } = c ?? {}
                    return { ...rest, AccountId: accountId, Region: r }
                  }),
                }),
              }),
            )
          })
        }
      },
    },
    {
      id: 'AWS-16',
      provider: 'aws',
      title: 'CodeBuild Projects',
      credential: 'CRED-AWS-01',
      unavailable: unavailableFor('AWS-16'),
      run: async (api: CallApi) => {
        if (!config.aws) return
        const { regions, discovered } = await resolveRegions(api)
        const accountId = resolveAccountId(api)
        const seenProjects = new Set<string>()

        for (const r of regions) {
          await runRegion(api, r, async () => {
            const cbUrl = `https://codebuild.${r}.amazonaws.com/`
            const cbAuth = auth(ctx, { region: r, service: 'codebuild' })
            const projectNames = (await regionalOptional(api, r, `codebuild_project_names:${r}`, () =>
              awsJsonPost(api, {
                url: cbUrl,
                target: 'CodeBuild_20161006.ListProjects',
                auth: cbAuth,
                body: {},
                params: { kind: 'codebuild_project_names', region: r },
                itemsKey: 'projects',
                tokenKey: 'nextToken',
              }),
            )) ?? []
            const names = projectNames.filter((n: unknown): n is string => typeof n === 'string' && n.length > 0)
            for (let i = 0; i < names.length; i += 100) {
              const batch = names.slice(i, i + 100)
              await api.optional(`codebuild_projects:${r}:${i}`, () =>
                awsJsonPost(api, {
                  url: cbUrl,
                  target: 'CodeBuild_20161006.BatchGetProjects',
                  auth: cbAuth,
                  body: { names: batch },
                  params: { kind: 'codebuild_projects', region: r },
                  itemsKey: 'projects',
                  transform: (b: any) => ({
                    ...b,
                    projects: dedupeItems(b?.projects ?? [], seenProjects, (p: any) => p?.arn ?? (p?.name ? `${r}:${p.name}` : undefined)).map((p: any) => {
                      const stripSource = (src: any) => {
                        if (!src || typeof src !== 'object') return src
                        const { buildspec: _bs, ...rest } = src
                        if (typeof rest.location === 'string' && /^https?:\/\//i.test(rest.location)) {
                          rest.location = sanitizeUrlKeepHostPath(rest.location)
                        }
                        return rest
                      }
                      const env = p?.environment && typeof p.environment === 'object'
                        ? {
                            ...p.environment,
                            ...(Array.isArray(p.environment.environmentVariables)
                              ? {
                                  environmentVariables: p.environment.environmentVariables.map((v: any) => ({
                                    name: v?.name,
                                    type: v?.type,
                                  })),
                                }
                              : {}),
                          }
                        : p?.environment
                      return {
                        ...p,
                        source: stripSource(p?.source),
                        ...(Array.isArray(p?.secondarySources) ? { secondarySources: p.secondarySources.map(stripSource) } : {}),
                        environment: env,
                        AccountId: accountId,
                        Region: r,
                      }
                    }),
                  }),
                }),
              )
            }
          })
        }
      },
    },
  ]
}
