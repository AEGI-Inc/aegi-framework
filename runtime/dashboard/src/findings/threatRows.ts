import type { FindingV2 } from '../model/findingV2'
import type { Provider } from '../model/object'
import type { Item, StandardResults } from '../config-findings/standardResultsStore'
import { fingerprintOf } from '../exceptions/applyExceptions'
import { classificationSearchTerms, findingGroupKey, findingTagKey, scenarioTag, type ThreatGroupKey } from './scenarioTags'
import { providerName } from './providers'

/**
 * 통합 위협 목록의 한 줄(#222). 엔진이 찾은 위협(접근 격차)과 Config Findings 기준별 판정의 위반(설정)을
 * 같은 모양으로 바꿔 한 목록에서 정렬하고 거른다. 한쪽에만 있는 값(경로, 증적, 예외, 위반 항목)은 engine, config 에 둔다.
 */
export type ThreatSource = 'engine' | 'config'
/** 관측됨(발생), 추정(발생 가능)은 엔진 판정의 occurrence, 설정값은 설정 판정 */
export type ThreatBasis = 'observed' | 'structural' | 'config'
export const SOURCE_LABEL: Record<ThreatSource, string> = { engine: '접근 격차', config: '설정' }

export interface ConfigThreat {
  findingId: string
  provider: Provider
  /** 이 finding 에서 위반(fail)으로 판정된 기준 항목 */
  failItems: Item[]
}

export interface ThreatRow {
  /** 행 식별자. 엔진 행은 위협 id, 설정 행은 cfg|<SaaS>|<finding id> */
  key: string
  source: ThreatSource
  title: string
  group: ThreatGroupKey | 'other'
  providers: Provider[]
  targetKeys: string[]
  basis?: ThreatBasis
  /** 처리 상태 저장 키(threat_handling.fingerprint) */
  fingerprint: string
  /** 검색어와 견주는 소문자 글 */
  searchText: string
  engine?: FindingV2
  config?: ConfigThreat
}

export function engineRow(finding: FindingV2): ThreatRow {
  return {
    key: finding.id,
    source: 'engine',
    title: finding.title,
    group: findingGroupKey(finding) ?? 'other',
    providers: finding.providerSet,
    targetKeys: finding.involvedObjectKeys,
    // 위협 판정 V2 는 발생(실행 기록으로 확인)과 발생 가능(구성)을 같은 칩에 싣는다
    basis: finding.occurrence === '발생' ? 'observed' : finding.occurrence === '발생 가능' ? 'structural' : undefined,
    fingerprint: fingerprintOf(finding),
    searchText: [
      finding.title, finding.summary, finding.id, finding.ruleId,
      ...classificationSearchTerms(findingTagKey(finding)),
      ...finding.providerSet.map(providerName), ...finding.providerSet,
      SOURCE_LABEL.engine,
    ].join(' ').toLowerCase(),
    engine: finding,
  }
}

/** 기준별 판정에서 위반(fail) 항목이 하나라도 있는 finding 을 한 줄씩. 판정 이력이 없으면 빈 목록 */
export function configRows(results: StandardResults | undefined): ThreatRow[] {
  if (!results) return []
  return results.findings.flatMap(f => {
    const failItems = f.items.filter(i => i.status === 'fail')
    if (failItems.length === 0) return []
    const standards = [...new Set(failItems.map(i => i.standard))]
    const key = `cfg|${f.provider}|${f.id}`
    const row: ThreatRow = {
      key,
      source: 'config',
      title: f.text,
      group: 'config_gap',
      providers: [f.provider],
      targetKeys: [...new Set(failItems.flatMap(i => i.targets.map(t => t.key)))],
      basis: 'config',
      fingerprint: key,
      searchText: [f.text, f.id, ...standards, scenarioTag('config_gap').label, providerName(f.provider), f.provider, SOURCE_LABEL.config].join(' ').toLowerCase(),
      config: { findingId: f.id, provider: f.provider, failItems },
    }
    return [row]
  })
}

/** 설정 위반 상세가 보일 finding. 같은 id 가 SaaS 마다 있을 수 있어 SaaS 도 맞춘다. 없거나 위반 항목이 없으면 undefined */
export function findConfigFinding(results: StandardResults | undefined, ref: { provider: string; findingId: string }): StandardResults['findings'][number] | undefined {
  const finding = results?.findings.find(f => f.provider === ref.provider && f.id === ref.findingId)
  return finding?.items.some(i => i.status === 'fail') ? finding : undefined
}

/** 새로 접근하는 사람이 많은 것부터, 같으면 key 순으로 고정한다 */
export function sortRows(rows: ThreatRow[]): ThreatRow[] {
  const people = (r: ThreatRow) => r.engine?.threatHeadline?.people ?? 0
  return [...rows].sort((a, b) => people(b) - people(a) || a.key.localeCompare(b.key))
}

/** 연동 지점 묶음 하나. types 는 유형(분류 키)별 위협 수, 많은 것부터 */
export interface PointGroup {
  /** 연동 지점 키(threatPath.point). 경로가 없는 옛 위협은 위협 key */
  key: string
  label: string
  rows: ThreatRow[]
  providers: Provider[]
  types: Array<[ThreatGroupKey | 'other', number]>
}

/**
 * 같은 연동 지점을 지나는 위협을 한 묶음으로. 원인 하나(연동 지점)가 여러 건으로 흩어져 보이지 않게 한다.
 * 묶음은 위협이 많은 것부터, 같으면 이름 순. 묶음 안 줄 순서는 받은 순서(sortRows) 그대로다
 */
export function groupRowsByPoint(rows: ThreatRow[]): PointGroup[] {
  const byKey = new Map<string, PointGroup>()
  for (const row of rows) {
    const key = row.engine?.threatPath?.point ?? row.key
    let group = byKey.get(key)
    if (!group) {
      group = { key, label: row.engine?.threatPointLabel ?? row.title, rows: [], providers: [], types: [] }
      byKey.set(key, group)
    }
    group.rows.push(row)
    for (const p of row.providers) if (!group.providers.includes(p)) group.providers.push(p)
  }
  const groups = [...byKey.values()]
  for (const g of groups) {
    const counts = new Map<ThreatGroupKey | 'other', number>()
    for (const r of g.rows) counts.set(r.group, (counts.get(r.group) ?? 0) + 1)
    g.types = [...counts.entries()].sort((a, b) => b[1] - a[1])
  }
  return groups.sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label, 'ko'))
}

type Orderable = Pick<FindingV2, 'id' | 'threatPath' | 'threatPointLabel' | 'title' | 'threatHeadline'>

/**
 * 위협을 보는 순서. Threat 목록(threatRows.groupRowsByPoint)과 같다.
 * 같은 연동 지점을 지나는 위협끼리 모으고 위협이 많은 연동 지점부터, 같으면 연동 지점 이름 순.
 * 연동 지점 안에서는 새로 접근하는 사람이 많은 것부터, 그다음 id 순으로 고정한다
 */
export function sortThreats<T extends Orderable>(findings: T[]): T[] {
  const pointOf = (f: T) => f.threatPath?.point ?? f.id
  const size = new Map<string, number>()
  for (const f of findings) size.set(pointOf(f), (size.get(pointOf(f)) ?? 0) + 1)
  const label = (f: T) => f.threatPointLabel ?? f.title
  const people = (f: T) => f.threatHeadline?.people ?? 0
  return [...findings].sort((a, b) =>
    (size.get(pointOf(b)) ?? 0) - (size.get(pointOf(a)) ?? 0)
    || label(a).localeCompare(label(b), 'ko')
    || pointOf(a).localeCompare(pointOf(b))
    || people(b) - people(a)
    || a.id.localeCompare(b.id))
}
