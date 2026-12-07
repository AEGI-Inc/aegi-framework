export type AwsServiceBundle =
  | 'identity'
  | 'network'
  | 'database'
  | 'storage'
  | 'serverless'
  | 'identity_center'
  | 'secrets_kms'
  | 'chatbot'
  | 'appflow'
  | 'eventbridge'
  | 'sns'
  | 'codebuild'

// 출처: AWS Service Authorization Reference (SAR, 2026-12-06)
// 키는 실제 호출하는 AWS 작업(<서비스 접두>:<작업 이름>), 값은 SAR Operations[].AuthorizedActions 목록
export const AWS_OPERATION_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  'sts:GetCallerIdentity': ['sts:GetCallerIdentity'],
  'iam:ListUsers': ['iam:ListUsers'],
  'iam:ListAccessKeys': ['iam:ListAccessKeys'],
  'iam:ListAttachedUserPolicies': ['iam:ListAttachedUserPolicies'],
  'iam:ListUserPolicies': ['iam:ListUserPolicies'],
  'iam:GetUserPolicy': ['iam:GetUserPolicy'],
  'iam:ListGroupsForUser': ['iam:ListGroupsForUser'],
  'iam:ListRoles': ['iam:ListRoles'],
  'iam:ListAttachedRolePolicies': ['iam:ListAttachedRolePolicies'],
  'iam:ListRolePolicies': ['iam:ListRolePolicies'],
  'iam:GetRolePolicy': ['iam:GetRolePolicy'],
  'iam:ListGroups': ['iam:ListGroups'],
  'iam:ListAttachedGroupPolicies': ['iam:ListAttachedGroupPolicies'],
  'iam:ListGroupPolicies': ['iam:ListGroupPolicies'],
  'iam:GetGroupPolicy': ['iam:GetGroupPolicy'],
  'iam:GetPolicy': ['iam:GetPolicy'],
  'iam:GetPolicyVersion': ['iam:GetPolicyVersion'],
  'iam:ListSAMLProviders': ['iam:ListSAMLProviders'],
  'iam:GetSAMLProvider': ['iam:GetSAMLProvider'],
  'iam:ListOpenIDConnectProviders': ['iam:ListOpenIDConnectProviders'],
  'iam:GetOpenIDConnectProvider': ['iam:GetOpenIDConnectProvider'],
  'ec2:DescribeRegions': ['ec2:DescribeRegions'],
  'ec2:DescribeVpcs': ['ec2:DescribeVpcs'],
  'ec2:DescribeSubnets': ['ec2:DescribeSubnets'],
  'ec2:DescribeSecurityGroups': ['ec2:DescribeSecurityGroups'],
  'ec2:DescribeInstances': ['ec2:DescribeInstances'],
  'iam:ListInstanceProfiles': ['iam:ListInstanceProfiles'],
  'rds:DescribeDBInstances': ['rds:DescribeDBInstances'],
  's3:ListBuckets': ['s3:ListAllMyBuckets'],
  's3:GetBucketLocation': ['s3:GetBucketLocation'],
  's3:GetPublicAccessBlock': ['s3:GetBucketPublicAccessBlock'],
  's3:GetBucketPolicy': ['s3:GetBucketPolicy'],
  'lambda:ListFunctions': ['lambda:ListFunctions'],
  'lambda:ListFunctionUrlConfigs': ['lambda:ListFunctionUrlConfigs'],
  'sso:ListInstances': ['sso:ListInstances'],
  'sso:ListPermissionSets': ['sso:ListPermissionSets'],
  'sso:DescribePermissionSet': ['sso:DescribePermissionSet', 'sso:GetPermissionSet'],
  'sso:ListAccountsForProvisionedPermissionSet': [
    'sso:GetApplicationInstance',
    'sso:ListAccountsForProvisionedPermissionSet',
    'sso:ListApplicationInstances',
  ],
  'sso:ListAccountAssignments': ['sso:ListAccountAssignments', 'sso:ListProfileAssociations'],
  'identitystore:ListUsers': ['identitystore:ListUsers', 'sso-directory:ListUsers', 'sso-directory:SearchUsers'],
  'identitystore:ListGroups': ['identitystore:ListGroups', 'sso-directory:ListGroups', 'sso-directory:SearchGroups'],
  'identitystore:ListGroupMemberships': ['identitystore:ListGroupMemberships', 'sso-directory:ListMembersInGroup'],
  'kms:ListKeys': ['kms:ListKeys'],
  'kms:DescribeKey': ['kms:DescribeKey'],
  'kms:ListAliases': ['kms:ListAliases'],
  'secretsmanager:ListSecrets': ['secretsmanager:ListSecrets'],
  'chatbot:DescribeSlackWorkspaces': ['chatbot:DescribeSlackWorkspaces'],
  'chatbot:DescribeSlackChannelConfigurations': ['chatbot:DescribeSlackChannelConfigurations'],
  'chatbot:ListMicrosoftTeamsConfiguredTeams': ['chatbot:ListMicrosoftTeamsConfiguredTeams'],
  'chatbot:ListMicrosoftTeamsChannelConfigurations': ['chatbot:ListMicrosoftTeamsChannelConfigurations'],
  'appflow:DescribeConnectorProfiles': ['appflow:DescribeConnectorProfiles'],
  'appflow:ListFlows': ['appflow:ListFlows'],
  'events:ListEventSources': ['events:ListEventSources'],
  'events:ListEventBuses': ['events:ListEventBuses'],
  'events:ListApiDestinations': ['events:ListApiDestinations'],
  'events:ListConnections': ['events:ListConnections'],
  'sns:ListTopics': ['sns:ListTopics'],
  'sns:ListSubscriptions': ['sns:ListSubscriptions'],
  'codebuild:ListProjects': ['codebuild:ListProjects'],
  'codebuild:BatchGetProjects': ['codebuild:BatchGetProjects'],
} as const

function actionsForOperations(ops: readonly string[]): readonly string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const op of ops) {
    const acts = AWS_OPERATION_ACTIONS[op]
    if (!acts) throw new Error(`Unknown AWS operation in AWS_OPERATION_ACTIONS: ${op}`)
    for (const a of acts) {
      if (!seen.has(a)) {
        seen.add(a)
        out.push(a)
      }
    }
  }
  return out
}

export interface AwsScopeBundleDef {
  id: AwsServiceBundle
  defaultEnabled: boolean
  calls: readonly string[]
  actions: readonly string[]
}

export const AWS_SCOPE_BUNDLES: readonly AwsScopeBundleDef[] = [
  {
    id: 'identity',
    defaultEnabled: true,
    calls: ['AWS-01', 'AWS-02', 'AWS-07', 'AWS-08'],
    actions: actionsForOperations([
      'sts:GetCallerIdentity',
      'ec2:DescribeRegions',
      'iam:ListUsers',
      'iam:ListAccessKeys',
      'iam:ListAttachedUserPolicies',
      'iam:ListUserPolicies',
      'iam:GetUserPolicy',
      'iam:ListGroupsForUser',
      'iam:ListRoles',
      'iam:ListAttachedRolePolicies',
      'iam:ListRolePolicies',
      'iam:GetRolePolicy',
      'iam:ListGroups',
      'iam:ListAttachedGroupPolicies',
      'iam:ListGroupPolicies',
      'iam:GetGroupPolicy',
      'iam:GetPolicy',
      'iam:GetPolicyVersion',
      'iam:ListSAMLProviders',
      'iam:GetSAMLProvider',
      'iam:ListOpenIDConnectProviders',
      'iam:GetOpenIDConnectProvider',
    ]),
  },
  {
    id: 'network',
    defaultEnabled: true,
    calls: ['AWS-03'],
    actions: actionsForOperations([
      'ec2:DescribeRegions',
      'ec2:DescribeVpcs',
      'ec2:DescribeSubnets',
      'ec2:DescribeSecurityGroups',
      'ec2:DescribeInstances',
      'iam:ListInstanceProfiles',
    ]),
  },
  {
    id: 'database',
    defaultEnabled: true,
    calls: ['AWS-04'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'rds:DescribeDBInstances']),
  },
  {
    id: 'storage',
    defaultEnabled: true,
    calls: ['AWS-05'],
    actions: actionsForOperations([
      's3:ListBuckets',
      's3:GetBucketLocation',
      's3:GetPublicAccessBlock',
      's3:GetBucketPolicy',
    ]),
  },
  {
    id: 'serverless',
    defaultEnabled: true,
    calls: ['AWS-06'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'lambda:ListFunctions', 'lambda:ListFunctionUrlConfigs']),
  },
  {
    id: 'identity_center',
    defaultEnabled: false,
    calls: ['AWS-09'],
    actions: actionsForOperations([
      'ec2:DescribeRegions',
      'sso:ListInstances',
      'sso:ListPermissionSets',
      'sso:DescribePermissionSet',
      'sso:ListAccountsForProvisionedPermissionSet',
      'sso:ListAccountAssignments',
      'identitystore:ListUsers',
      'identitystore:ListGroups',
      'identitystore:ListGroupMemberships',
    ]),
  },
  {
    id: 'secrets_kms',
    defaultEnabled: false,
    calls: ['AWS-10'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'kms:ListKeys', 'kms:DescribeKey', 'kms:ListAliases', 'secretsmanager:ListSecrets']),
  },
  {
    id: 'chatbot',
    defaultEnabled: false,
    calls: ['AWS-11'],
    actions: actionsForOperations([
      'chatbot:DescribeSlackWorkspaces',
      'chatbot:DescribeSlackChannelConfigurations',
      'chatbot:ListMicrosoftTeamsConfiguredTeams',
      'chatbot:ListMicrosoftTeamsChannelConfigurations',
    ]),
  },
  {
    id: 'appflow',
    defaultEnabled: false,
    calls: ['AWS-12'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'appflow:DescribeConnectorProfiles', 'appflow:ListFlows']),
  },
  {
    id: 'eventbridge',
    defaultEnabled: false,
    calls: ['AWS-13', 'AWS-15'],
    actions: actionsForOperations([
      'ec2:DescribeRegions',
      'events:ListEventSources',
      'events:ListEventBuses',
      'events:ListApiDestinations',
      'events:ListConnections',
    ]),
  },
  {
    id: 'sns',
    defaultEnabled: false,
    calls: ['AWS-14'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'sns:ListTopics', 'sns:ListSubscriptions']),
  },
  {
    id: 'codebuild',
    defaultEnabled: false,
    calls: ['AWS-16'],
    actions: actionsForOperations(['ec2:DescribeRegions', 'codebuild:ListProjects', 'codebuild:BatchGetProjects']),
  },
] as const

const BUNDLE_BY_ID = new Map<string, AwsScopeBundleDef>(AWS_SCOPE_BUNDLES.map(b => [b.id, b]))
const CALL_TO_BUNDLE = new Map<string, AwsServiceBundle>(
  AWS_SCOPE_BUNDLES.flatMap(b => b.calls.map(c => [c, b.id] as const)),
)

export function defaultAwsServices(): AwsServiceBundle[] {
  return AWS_SCOPE_BUNDLES.filter(b => b.defaultEnabled).map(b => b.id)
}

export function allAwsServices(): AwsServiceBundle[] {
  return AWS_SCOPE_BUNDLES.map(b => b.id)
}

export function resolveAwsServices(services?: readonly string[]): Set<AwsServiceBundle> {
  const list = services === undefined ? defaultAwsServices() : services
  const out = new Set<AwsServiceBundle>()
  for (const s of list) {
    if (BUNDLE_BY_ID.has(s)) out.add(s as AwsServiceBundle)
  }
  return out
}

export function awsCallBundle(callId: string): AwsServiceBundle | undefined {
  return CALL_TO_BUNDLE.get(callId)
}

export function awsPolicyFor(services?: readonly string[]): object {
  const enabled = resolveAwsServices(services)
  const actions: string[] = []
  const seen = new Set<string>()
  for (const b of AWS_SCOPE_BUNDLES) {
    if (!enabled.has(b.id)) continue
    for (const act of b.actions) {
      if (!seen.has(act)) {
        seen.add(act)
        actions.push(act)
      }
    }
  }
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'AegiReadOnlyCollect',
        Effect: 'Allow',
        Action: actions,
        Resource: '*',
      },
    ],
  }
}

export function awsTrustPolicyFor(principalArn: string, externalId?: string): object {
  const statement: Record<string, unknown> = {
    Effect: 'Allow',
    Principal: { AWS: principalArn },
    Action: 'sts:AssumeRole',
  }
  if (externalId) {
    statement.Condition = {
      StringEquals: { 'sts:ExternalId': externalId },
    }
  }
  return {
    Version: '2012-10-17',
    Statement: [statement],
  }
}
