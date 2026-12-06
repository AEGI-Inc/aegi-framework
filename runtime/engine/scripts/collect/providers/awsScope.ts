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
    actions: [
      'sts:GetCallerIdentity',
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
    ],
  },
  {
    id: 'network',
    defaultEnabled: true,
    calls: ['AWS-03'],
    actions: [
      'ec2:DescribeVpcs',
      'ec2:DescribeSubnets',
      'ec2:DescribeSecurityGroups',
      'ec2:DescribeInstances',
      'iam:ListInstanceProfiles',
    ],
  },
  {
    id: 'database',
    defaultEnabled: true,
    calls: ['AWS-04'],
    actions: ['rds:DescribeDBInstances'],
  },
  {
    id: 'storage',
    defaultEnabled: true,
    calls: ['AWS-05'],
    actions: [
      's3:ListAllMyBuckets',
      's3:GetBucketLocation',
      's3:GetBucketPublicAccessBlock',
      's3:GetBucketPolicy',
    ],
  },
  {
    id: 'serverless',
    defaultEnabled: true,
    calls: ['AWS-06'],
    actions: ['lambda:ListFunctions', 'lambda:ListFunctionUrlConfigs'],
  },
  {
    id: 'identity_center',
    defaultEnabled: false,
    calls: ['AWS-09'],
    actions: [
      'sso:ListInstances',
      'sso:ListPermissionSets',
      'sso:DescribePermissionSet',
      'sso:ListAccountsForProvisionedPermissionSet',
      'sso:ListAccountAssignments',
      'identitystore:ListUsers',
      'identitystore:ListGroups',
      'identitystore:ListGroupMemberships',
    ],
  },
  {
    id: 'secrets_kms',
    defaultEnabled: false,
    calls: ['AWS-10'],
    actions: ['kms:ListKeys', 'kms:DescribeKey', 'kms:ListAliases', 'secretsmanager:ListSecrets'],
  },
  {
    id: 'chatbot',
    defaultEnabled: false,
    calls: ['AWS-11'],
    actions: [
      'chatbot:DescribeSlackWorkspaces',
      'chatbot:DescribeSlackChannelConfigurations',
      'chatbot:ListMicrosoftTeamsConfiguredTeams',
      'chatbot:ListMicrosoftTeamsChannelConfigurations',
    ],
  },
  {
    id: 'appflow',
    defaultEnabled: false,
    calls: ['AWS-12'],
    actions: ['appflow:DescribeConnectorProfiles', 'appflow:ListFlows'],
  },
  {
    id: 'eventbridge',
    defaultEnabled: false,
    calls: ['AWS-13', 'AWS-15'],
    actions: [
      'events:ListEventSources',
      'events:ListEventBuses',
      'events:ListApiDestinations',
      'events:ListConnections',
    ],
  },
  {
    id: 'sns',
    defaultEnabled: false,
    calls: ['AWS-14'],
    actions: ['sns:ListTopics', 'sns:ListSubscriptions'],
  },
  {
    id: 'codebuild',
    defaultEnabled: false,
    calls: ['AWS-16'],
    actions: ['codebuild:ListProjects', 'codebuild:BatchGetProjects'],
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
