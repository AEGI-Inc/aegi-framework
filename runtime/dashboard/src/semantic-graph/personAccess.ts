import type { GraphStoreV2 } from '../model/graph'
import type { Provider } from '../model/object'
import { personOf, rowsOfPerson, type AccessLevel, type AccessTableRow } from '../data/accessTableStore'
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

const GAINED_ORDER: readonly AccessLevel[] = ['관리', '쓰기', '읽기']

/** 이 계정들의 직접 권한 관계, 그룹 경유 권한(member_of → has_role_on), 파생 신규 권한(access_v2 gained)을 리소스별로 모은다. */
export function personAccessRows(
  graph: GraphStoreV2,
  accountKeys: string[],
  extraAccessRows?: ReadonlyArray<{ target: string; row: AccessTableRow }>,
): PersonAccessRow[] {
  const accounts = new Set(accountKeys)
  const rows: PersonAccessRow[] = []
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
      if (relation.relationType === 'member_of' && !accounts.has(relation.targetKey)) {
        const list = groupKeysByAccount.get(accountKey) ?? []
        list.push(relation.targetKey)
        groupKeysByAccount.set(accountKey, list)
      }
      const grant = OUTGOING[relation.relationType]
      if (!grant || accounts.has(relation.targetKey)) continue
      const role = relation.roleName ?? (relation.roleKey ? objectName(graph, relation.roleKey) : '')
      add(accountKey, relation.targetKey, grant(role), '직접', basisOf(relation.properties.basis))
    }
    for (const relation of graph.incomingRelationsByObject.get(accountKey) ?? []) {
      const grant = INCOMING[relation.relationType]
      if (!grant || accounts.has(relation.sourceKey)) continue
      add(accountKey, relation.sourceKey, grant(), '직접', basisOf(relation.properties.basis))
    }
  }

  // 그룹 경유 권한: 계정 --member_of--> 그룹 --has_role_on--> 리소스
  // 직접 권한이 있는 리소스라도 그룹으로 다른 역할을 받을 수 있으므로 같은 (계정, 그룹, 대상, 역할)만 합친다.
  const seenGroupGrant = new Set<string>()
  for (const [accountKey, groupKeys] of groupKeysByAccount) {
    for (const groupKey of groupKeys) {
      for (const rel of graph.outgoingRelationsByObject.get(groupKey) ?? []) {
        if (rel.relationType !== 'has_role_on') continue
        const target = rel.targetKey
        if (accounts.has(target) || target === groupKey) continue
        const rawRole = rel.roleName ?? (rel.roleKey ? objectName(graph, rel.roleKey) : '')
        const role = /^\d+$/.test(rawRole.trim()) ? '' : rawRole
        const dedupeKey = `${accountKey}\0${groupKey}\0${target}\0${role}`
        if (seenGroupGrant.has(dedupeKey)) continue
        seenGroupGrant.add(dedupeKey)
        add(accountKey, target, role ? `${role} 역할` : '역할 보유', `${objectName(graph, groupKey)} 그룹`, '계산한 접근')
      }
    }
  }

  // access_v2(person)에서는 직접 권한보다 새로 높아진 파생 접근(gained)만 보완한다.
  // derived 는 직접 권한과 겹칠 수 있어 쓰지 않으며, 조직 밖 직접 공유(share: true)도 직접 줄과 겹치므로 제외한다.
  const accessEntries: Array<{ target: string; row: AccessTableRow }> = []
  if (extraAccessRows) {
    for (const entry of extraAccessRows) accessEntries.push(entry)
  } else {
    const people = [...new Set(accountKeys.map(personOf))]
    for (const person of people) {
      for (const entry of rowsOfPerson(person)) accessEntries.push(entry)
    }
  }
  const seenGained = new Set<string>()
  for (const { target, row } of accessEntries) {
    if (accounts.has(target) || seenGained.has(target) || !row.gained) continue
    const topLevel = GAINED_ORDER.find(lv => {
      const g = row.gained?.[lv]
      return g && !g.share
    })
    if (!topLevel) continue
    seenGained.add(target)
    const matchedAccount = accountKeys.find(k => graph.objectsByKey.get(k)?.canonical.provider === graph.objectsByKey.get(target)?.canonical.provider) ?? accountKeys[0] ?? ''
    const pointKey = topLevel === '읽기'
      ? (row.points?.rs ?? row.points?.r ?? row.points?.ws ?? row.points?.w)
      : (row.points?.ws ?? row.points?.w ?? row.points?.rs ?? row.points?.r)
    const viaText = pointKey ? `${objectName(graph, pointKey)} 경유` : '파생 접근'
    add(matchedAccount, target, `${topLevel} 획득`, viaText, '계산한 접근')
  }

  return rows.sort((a, b) => a.providerLabel.localeCompare(b.providerLabel) || a.resource.localeCompare(b.resource) || a.grant.localeCompare(b.grant))
}

const CSV_HEAD = ['SaaS', '리소스', '유형', '유효 권한', '경유', '근거', '계정']

/** 표를 CSV 글로 */
export function personAccessCsv(rows: PersonAccessRow[]): string {
  return toCsv([CSV_HEAD, ...rows.map(r => [r.providerLabel, r.resource, r.resourceType, r.grant, r.via, r.basis, r.account])])
}
