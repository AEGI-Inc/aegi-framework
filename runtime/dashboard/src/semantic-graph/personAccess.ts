import type { GraphStoreV2 } from '../model/graph'
import type { Provider } from '../model/object'
import { levelName, personOf, rowsOfPerson, type AccessTableRow } from '../data/accessTableStore'
import { providerName } from '../findings/providers'
import { objectName, typeNoun } from '../utils/objectPhrase'
import { toCsv } from '../utils/csv'

/**
 * 사람 한 명의 접근 가능 리소스 표.
 *
 * 침해 대응의 첫 질문은 「이 사람 계정이 탈취되면 어디까지 닿나」다. 전에는 그 사람의 Slack, Okta, GitHub
 * 계정 상세를 하나씩 열어 머릿속으로 합쳐야 했다. 동일인 연결로 묶인 계정들의 수집한 권한 관계(역할, 소속,
 * 소유, 공유)와 게시된 접근 표(access_v2: 그룹 경유·파생 접근)를 리소스 하나에 한 줄로 모아 SaaS별로 나눈다.
 */
export interface PersonAccessRow {
  provider: Provider | string
  providerLabel: string
  /** 이 권한을 가진 그 사람의 계정 */
  account: string
  resourceKey: string
  resource: string
  resourceType: string
  /** 유효 권한: 역할 이름, 구성원, 소유, 공유받음 */
  grant: string
  /** 경유. 직접 받은 권한이면 「직접」 */
  via: string
  /** 근거: 수집한 관계, 계산한 관계 */
  basis: string
}

/** 계정에서 나가는 관계 중 리소스 권한인 것 */
const OUTGOING: Record<string, (role: string) => string> = {
  has_role_on: role => (role ? `${role} 역할` : '역할 보유'),
  member_of: () => '구성원',
}
/** 리소스에서 계정으로 들어오는 관계 중 권한인 것 */
const INCOMING: Record<string, () => string> = {
  owned_by: () => '소유',
  shared_with: () => '공유 대상',
}

/** 이 계정들의 수집한 권한 관계와 access_v2(그룹 경유·파생 접근)를 리소스별로 모은다. */
export function personAccessRows(
  graph: GraphStoreV2,
  accountKeys: string[],
  extraAccessRows?: ReadonlyArray<{ target: string; row: AccessTableRow }>,
): PersonAccessRow[] {
  const accounts = new Set(accountKeys)
  const rows: PersonAccessRow[] = []
  const directResources = new Set<string>()
  const groupKeysByAccount = new Map<string, string[]>()
  const add = (accountKey: string, resourceKey: string, grant: string, via: string, basis: string) => {
    const resource = graph.objectsByKey.get(resourceKey)
    const provider = resource?.canonical.provider ?? ''
    rows.push({
      provider,
      providerLabel: provider ? providerName(provider as Provider) : '',
      account: accountKey ? objectName(graph, accountKey) : '',
      resourceKey,
      resource: objectName(graph, resourceKey),
      resourceType: typeNoun(resource) || String(resource?.catalog_ref?.provider_term ?? resource?.canonical.object_type ?? ''),
      grant,
      via,
      basis,
    })
  }
  const basisOf = (basis: string) => (basis === 'computed' ? '계산한 관계' : '수집한 관계')

  for (const accountKey of accountKeys) {
    for (const relation of graph.outgoingRelationsByObject.get(accountKey) ?? []) {
      if (relation.relationType === 'member_of') {
        const list = groupKeysByAccount.get(accountKey) ?? []
        list.push(relation.targetKey)
        groupKeysByAccount.set(accountKey, list)
      }
      const grant = OUTGOING[relation.relationType]
      if (!grant || accounts.has(relation.targetKey)) continue
      const role = relation.roleName ?? (relation.roleKey ? objectName(graph, relation.roleKey) : '')
      directResources.add(relation.targetKey)
      add(accountKey, relation.targetKey, grant(role), '직접', basisOf(relation.properties.basis))
    }
    for (const relation of graph.incomingRelationsByObject.get(accountKey) ?? []) {
      const grant = INCOMING[relation.relationType]
      if (!grant || accounts.has(relation.sourceKey)) continue
      directResources.add(relation.sourceKey)
      add(accountKey, relation.sourceKey, grant(), '직접', basisOf(relation.properties.basis))
    }
  }

  // access_v2(person)에서 직접 관계에 없는 그룹 경유·파생 접근 리소스를 보완한다
  const accessEntries: Array<{ target: string; row: AccessTableRow }> = []
  if (extraAccessRows) {
    for (const entry of extraAccessRows) accessEntries.push(entry)
  } else {
    const people = [...new Set(accountKeys.map(personOf))]
    for (const person of people) {
      for (const entry of rowsOfPerson(person)) accessEntries.push(entry)
    }
  }
  const seenAccess = new Set<string>()
  for (const { target, row } of accessEntries) {
    if (accounts.has(target) || directResources.has(target) || seenAccess.has(target)) continue
    seenAccess.add(target)
    const directLvl = levelName(row.direct)
    const derivedLvl = levelName(row.derived)
    if (!directLvl && !derivedLvl) continue

    // 계정이 속한 그룹 중 이 대상에 직접 권한을 가진 그룹을 찾는다
    let matchedAccount = accountKeys.find(k => graph.objectsByKey.get(k)?.canonical.provider === graph.objectsByKey.get(target)?.canonical.provider) ?? accountKeys[0] ?? ''
    let viaGroup: { groupKey: string; role: string } | undefined
    if (directLvl) {
      outer: for (const [acct, groups] of groupKeysByAccount) {
        for (const groupKey of groups) {
          for (const rel of graph.outgoingRelationsByObject.get(groupKey) ?? []) {
            if (rel.relationType === 'has_role_on' && rel.targetKey === target) {
              matchedAccount = acct
              viaGroup = { groupKey, role: rel.roleName ?? (rel.roleKey ? objectName(graph, rel.roleKey) : '') }
              break outer
            }
          }
        }
      }
    }

    if (directLvl) {
      const grantText = viaGroup?.role ? `${viaGroup.role} 역할` : `${directLvl} 권한`
      const viaText = viaGroup ? `${objectName(graph, viaGroup.groupKey)} 그룹` : '그룹·상속'
      add(matchedAccount, target, grantText, viaText, '계산한 접근')
    } else if (derivedLvl) {
      const pointKey = row.points?.ws ?? row.points?.w ?? row.points?.rs ?? row.points?.r
      const viaText = pointKey ? `${objectName(graph, pointKey)} 경유` : '파생 접근'
      add(matchedAccount, target, `${derivedLvl} 권한`, viaText, '계산한 접근')
    }
  }

  return rows.sort((a, b) => a.providerLabel.localeCompare(b.providerLabel) || a.resource.localeCompare(b.resource) || a.grant.localeCompare(b.grant))
}

const CSV_HEAD = ['SaaS', '리소스', '유형', '유효 권한', '경유', '근거', '계정']

/** 표를 CSV 글로 */
export function personAccessCsv(rows: PersonAccessRow[]): string {
  return toCsv([CSV_HEAD, ...rows.map(r => [r.providerLabel, r.resource, r.resourceType, r.grant, r.via, r.basis, r.account])])
}
