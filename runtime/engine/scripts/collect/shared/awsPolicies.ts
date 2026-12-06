import type { DatasetV2, SourceObs } from './dataset'
import type { RawSet } from './raw'

interface PolicyStatement {
  Effect?: string
  Action?: string | string[]
  NotAction?: unknown
  Resource?: string | string[]
  NotResource?: unknown
  Condition?: unknown
  Principal?: unknown
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`)
}

function wildcardMatch(pattern: string, value: string): boolean {
  if (pattern === value) return true
  if (!pattern.includes('*') && !pattern.includes('?')) return false
  return wildcardToRegExp(pattern).test(value)
}

function matchesResourceArn(pattern: string, targetType: string, targetArn: string): boolean {
  if (wildcardMatch(pattern, targetArn)) return true
  if (targetType === 'S3Bucket') {
    const slash = pattern.indexOf('/')
    if (slash > 0) {
      const bucketPart = pattern.slice(0, slash)
      if (wildcardMatch(bucketPart, targetArn)) return true
    }
  }
  return false
}

function isUnevaluatedStatement(stmt: PolicyStatement): boolean {
  if (stmt.Effect === 'Deny') return true
  if (stmt.Condition !== undefined && stmt.Condition !== null) return true
  if (stmt.NotResource !== undefined && stmt.NotResource !== null) return true
  if (stmt.NotAction !== undefined && stmt.NotAction !== null) return true
  return false
}

function appendUnique(arr: unknown, items: string[]): string[] {
  const set = new Set<string>(Array.isArray(arr) ? arr.map(String) : [])
  for (const item of items) {
    if (item) set.add(item)
  }
  return [...set]
}

function obsFromEnv(env: { call_id: string; request_params?: Record<string, unknown>; collected_at?: string }): SourceObs {
  return {
    api: `aws:${env.call_id}`,
    params: env.request_params ?? {},
    record: 'measured',
    collected_at: env.collected_at ?? '',
  }
}

function extractAwsPrincipals(principal: unknown): string[] {
  if (principal === '*') return ['*']
  if (!principal || typeof principal !== 'object') return []
  const p = principal as Record<string, unknown>
  const out: string[] = []
  for (const entry of asArray(p.AWS as string | string[] | undefined)) {
    if (typeof entry === 'string' && entry) out.push(entry)
  }
  return out
}

/**
 * Evaluates collected AWS IAM inline/managed policy documents and S3 bucket policies
 * against normalized AWS resource objects (S3Bucket, LambdaFunction, EC2Instance, RDSInstance)
 * and emits `has_role_on` relations plus `wildcard_resource_actions` / `unevaluated` / `external_principals`.
 */
export function buildAwsResourcePermissions(ds: DatasetV2, raw: RawSet): void {
  const allAws = [...ds.objects.values()].filter(o => o.canonical.provider === 'aws')
  if (!allAws.length) return

  const accountObj = allAws.find(o => o.canonical.object_type === 'Account')
  const accountId = accountObj?.canonical.properties.account_id ? String(accountObj.canonical.properties.account_id) : undefined
  const region = accountObj?.canonical.properties.region ? String(accountObj.canonical.properties.region) : undefined

  // Index principals by type+name and by ARN
  const roleByName = new Map<string, string>()
  const userByName = new Map<string, string>()
  const groupByName = new Map<string, string>()
  const principalByArn = new Map<string, string>()

  for (const o of allAws) {
    const t = o.canonical.object_type
    const props = o.canonical.properties
    if (typeof props.arn === 'string' && props.arn) {
      if (t === 'IAMRole' || t === 'IAMUser' || t === 'IAMGroup') {
        principalByArn.set(props.arn, o.fixture_key)
      }
    }
    if (t === 'IAMRole' && typeof props.role_name === 'string') roleByName.set(props.role_name, o.fixture_key)
    if (t === 'IAMUser' && typeof props.user_name === 'string') userByName.set(props.user_name, o.fixture_key)
    if (t === 'IAMGroup' && typeof props.group_name === 'string') groupByName.set(props.group_name, o.fixture_key)
  }

  // Index target resources with ARNs
  const resources: Array<{ key: string; type: string; arn: string }> = []
  const bucketByName = new Map<string, string>()
  for (const o of allAws) {
    const t = o.canonical.object_type
    const props = o.canonical.properties
    if (t === 'S3Bucket' && typeof props.bucket_name === 'string' && props.bucket_name) {
      bucketByName.set(props.bucket_name, o.fixture_key)
      resources.push({ key: o.fixture_key, type: t, arn: `arn:aws:s3:::${props.bucket_name}` })
    } else if ((t === 'LambdaFunction' || t === 'RDSInstance' || t === 'KMSKey' || t === 'Secret') && typeof props.arn === 'string' && props.arn) {
      resources.push({ key: o.fixture_key, type: t, arn: props.arn })
    } else if (t === 'EC2Instance') {
      const arn =
        typeof props.arn === 'string' && props.arn
          ? props.arn
          : accountId && region && typeof props.instance_id === 'string' && props.instance_id
            ? `arn:aws:ec2:${region}:${accountId}:instance/${props.instance_id}`
            : ''
      if (arn) resources.push({ key: o.fixture_key, type: t, arn })
    }
  }

  const applyPolicyDoc = (
    principalKey: string,
    policyName: string,
    doc: any,
    extraProps: Record<string, unknown>,
    obs: SourceObs,
  ) => {
    if (!doc || typeof doc !== 'object') return
    const principalObj = ds.get(principalKey)
    if (!principalObj) return
    const stmts = asArray(doc.Statement as PolicyStatement | PolicyStatement[] | undefined)
    for (const stmt of stmts) {
      if (!stmt || typeof stmt !== 'object') continue
      if (isUnevaluatedStatement(stmt)) {
        principalObj.canonical.properties.unevaluated = true
        continue
      }
      if (stmt.Effect !== 'Allow') continue
      const actions = asArray(stmt.Action).map(String).filter(Boolean)
      const resPatterns = asArray(stmt.Resource).map(String).filter(Boolean)
      for (const pat of resPatterns) {
        if (pat === '*') {
          principalObj.canonical.properties.wildcard_resource_actions = appendUnique(
            principalObj.canonical.properties.wildcard_resource_actions,
            actions,
          )
          continue
        }
        for (const res of resources) {
          if (matchesResourceArn(pat, res.type, res.arn)) {
            ds.addRelation({
              provider: 'aws',
              type: 'has_role_on',
              source: principalKey,
              target: res.key,
              role: { name: policyName },
              basis: 'stated',
              properties: {
                actions,
                ...extraProps,
              },
              obs,
            })
          }
        }
      }
    }
  }

  const aws02Envs = raw.pages('aws', 'AWS-02')
  // Index customer-managed policy documents by PolicyArn
  const managedDocs = new Map<string, { policyName: string; doc: any; obs: SourceObs }>()
  for (const env of aws02Envs) {
    if ((env.request_params as any)?.kind !== 'managed_policy_version') continue
    const p = env.payload as any
    const arn = p?.PolicyArn ?? (env.request_params as any)?.policy_arn
    if (typeof arn === 'string' && arn && p?.Document) {
      managedDocs.set(arn, {
        policyName: String(p.PolicyName ?? (env.request_params as any)?.policy_name ?? arn.split('/').pop() ?? arn),
        doc: p.Document,
        obs: obsFromEnv(env),
      })
    }
  }

  for (const env of aws02Envs) {
    const kind = (env.request_params as any)?.kind
    const p = env.payload as any
    if (!p) continue

    if (kind === 'role_inline_policy') {
      const rKey = roleByName.get(String(p.RoleName ?? (env.request_params as any)?.role_name ?? ''))
      const pName = String(p.PolicyName ?? (env.request_params as any)?.policy_name ?? '')
      if (rKey && pName) applyPolicyDoc(rKey, pName, p.Document, { inline: true }, obsFromEnv(env))
    } else if (kind === 'user_inline_policy') {
      const uKey = userByName.get(String(p.UserName ?? (env.request_params as any)?.user_name ?? ''))
      const pName = String(p.PolicyName ?? (env.request_params as any)?.policy_name ?? '')
      if (uKey && pName) applyPolicyDoc(uKey, pName, p.Document, { inline: true }, obsFromEnv(env))
    } else if (kind === 'group_inline_policy') {
      const gKey = groupByName.get(String(p.GroupName ?? (env.request_params as any)?.group_name ?? ''))
      const pName = String(p.PolicyName ?? (env.request_params as any)?.policy_name ?? '')
      if (gKey && pName) applyPolicyDoc(gKey, pName, p.Document, { inline: true }, obsFromEnv(env))
    } else if (kind === 'role_attached_policies' || kind === 'user_attached_policies' || kind === 'group_attached_policies') {
      const principalKey =
        kind === 'role_attached_policies'
          ? roleByName.get(String((env.request_params as any)?.role_name ?? ''))
          : kind === 'user_attached_policies'
            ? userByName.get(String((env.request_params as any)?.user_name ?? ''))
            : groupByName.get(String((env.request_params as any)?.group_name ?? ''))
      if (!principalKey) continue
      for (const att of asArray(p.AttachedPolicies)) {
        const policyArn = typeof att?.PolicyArn === 'string' ? att.PolicyArn : ''
        const m = policyArn ? managedDocs.get(policyArn) : undefined
        if (m) {
          applyPolicyDoc(principalKey, att.PolicyName ?? m.policyName, m.doc, { policy_arn: policyArn }, m.obs)
        }
      }
    }
  }

  // S3 Bucket Policies (AWS-05 bucket_policy)
  for (const env of raw.pages('aws', 'AWS-05')) {
    if ((env.request_params as any)?.kind !== 'bucket_policy') continue
    const p = env.payload as any
    if (!p?.configured || !p?.Policy) continue
    const bName = String((env.request_params as any)?.bucket ?? '')
    const bKey = bucketByName.get(bName)
    const bucketObj = bKey ? ds.get(bKey) : undefined
    if (!bKey || !bucketObj) continue

    const stmts = asArray(p.Policy.Statement as PolicyStatement | PolicyStatement[] | undefined)
    for (const stmt of stmts) {
      if (!stmt || typeof stmt !== 'object') continue
      if (isUnevaluatedStatement(stmt)) {
        bucketObj.canonical.properties.unevaluated = true
        continue
      }
      if (stmt.Effect !== 'Allow') continue
      const actions = asArray(stmt.Action).map(String).filter(Boolean)
      const principals = extractAwsPrincipals(stmt.Principal)
      for (const principalArn of principals) {
        const principalKey = principalByArn.get(principalArn)
        if (principalKey) {
          ds.addRelation({
            provider: 'aws',
            type: 'has_role_on',
            source: principalKey,
            target: bKey,
            role: { name: 'bucket_policy' },
            basis: 'stated',
            properties: {
              actions,
            },
            obs: obsFromEnv(env),
          })
        } else {
          bucketObj.canonical.properties.external_principals = appendUnique(
            bucketObj.canonical.properties.external_principals,
            [principalArn],
          )
        }
      }
    }
  }
}
