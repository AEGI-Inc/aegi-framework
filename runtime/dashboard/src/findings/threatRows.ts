import type { FindingV2 } from '../model/findingV2'
import type { Provider } from '../model/object'
import type { Item, StandardResults } from '../config-findings/standardResultsStore'
import { fingerprintOf } from '../exceptions/applyExceptions'
import { classificationSearchTerms, findingGroupKey, findingTagKey, groupRank, scenarioTag, type ThreatGroupKey } from './scenarioTags'
import { providerName } from './providers'
import { pathGroupKeyOf, pathGroupLabel } from './threatPathGroup'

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

/**
 * 줄 순서. rankOf 가 있으면 그 순위(위험도, 작을수록 위)가 먼저다.
 * 그다음 새로 접근하는 사람이 많은 것부터, 같으면 key 순으로 고정한다
 */
export function sortRows(rows: ThreatRow[], rankOf?: (row: ThreatRow) => number): ThreatRow[] {
  const people = (r: ThreatRow) => r.engine?.threatHeadline?.people ?? 0
  const rank = rankOf ?? (() => 0)
  return [...rows].sort((a, b) => rank(a) - rank(b) || people(b) - people(a) || a.key.localeCompare(b.key))
}

/**
 * 탐지 경로 모양 묶음 하나(src/findings/threatPathGroup.ts). types 는 유형(분류 키)별 위협 수, 많은 것부터.
 * 머리 글은 「연동 지점 대표 이름 + 유형」이다. 키가 없는 위협은 제목이 머리 글이다
 */
export interface ThreatPathGroup {
  /** 묶음 키(pathGroupKey). 키가 없는 위협은 위협 key */
  key: string
  /** 머리 글이자 순서를 정하는 이름(pathGroupLabel). 위협 상세 이전, 다음과 같은 순서가 된다 */
  label: string
  rows: ThreatRow[]
  providers: Provider[]
  types: Array<[ThreatGroupKey | 'other', number]>
}

/**
 * 탐지 경로 모양이 같은 위협을 한 묶음으로(2026-12-05 결정, threatPathGroup.ts).
 * 묶음은 분류 순(groupRank, 유형이 섞인 묶음은 가장 앞 분류), 같은 분류 안은 위협이 많은 것부터, 같으면 이름 순, 그다음 키 순.
 * 묶음 안 줄은 분류 순, 같은 분류는 받은 순서(sortRows) 그대로다
 */
export function groupRowsByPath(rows: ThreatRow[]): ThreatPathGroup[] {
  const byKey = new Map<string, ThreatPathGroup>()
  for (const row of rows) {
    const f = row.engine
    const key = f ? pathGroupKeyOf(f) : row.key
    let group = byKey.get(key)
    if (!group) {
      group = { key, label: f ? pathGroupLabel(f) : row.title, rows: [], providers: [], types: [] }
      byKey.set(key, group)
    }
    group.rows.push(row)
    for (const p of row.providers) if (!group.providers.includes(p)) group.providers.push(p)
  }
  const groups = [...byKey.values()]
  const best = (g: ThreatPathGroup) => g.rows.map(r => groupRank(r.group)).reduce((m, v) => Math.min(m, v), Infinity)
  for (const g of groups) {
    g.rows = g.rows.map((r, i) => [r, i] as const).sort((a, b) => groupRank(a[0].group) - groupRank(b[0].group) || a[1] - b[1]).map(([r]) => r)
    const counts = new Map<ThreatGroupKey | 'other', number>()
    for (const r of g.rows) counts.set(r.group, (counts.get(r.group) ?? 0) + 1)
    g.types = [...counts.entries()].sort((a, b) => b[1] - a[1])
  }
  return groups.sort((a, b) => best(a) - best(b) || b.rows.length - a.rows.length || a.label.localeCompare(b.label, 'ko') || a.key.localeCompare(b.key))
}
