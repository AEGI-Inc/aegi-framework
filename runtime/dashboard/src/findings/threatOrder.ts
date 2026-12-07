import type { FindingV2 } from '../model/findingV2'
import { pathGroupKeyOf, pathGroupLabel } from './threatPathGroup'
import { findingGroupKey, groupRank } from './scenarioTags'

type Orderable = Pick<FindingV2, 'id' | 'title' | 'primaryType' | 'pathGroupKey' | 'pathGroupName' | 'threatPointKind' | 'threatHeadline'>

/**
 * 위협을 보는 순서. Threat 목록(threatRows.groupRowsByPath)과 같다.
 * 탐지 경로 묶음(threatPathGroup.ts)끼리 모으고 분류 순(groupRank, 유형이 섞인 묶음은 가장 앞 분류), 같은 분류 안은 위협이 많은 묶음부터, 같으면 묶음 이름 순, 그다음 묶음 키 순.
 * 묶음 안에서는 분류 순, rankOf 순위(Threat 목록의 위험도, 작을수록 위), 새로 접근하는 사람이 많은 것, id 순으로 고정한다
 */
export function sortThreats<T extends Orderable>(findings: T[], rankOf?: (finding: T) => number): T[] {
  const size = new Map<string, number>()
  const best = new Map<string, number>()
  for (const f of findings) {
    const key = pathGroupKeyOf(f)
    size.set(key, (size.get(key) ?? 0) + 1)
    best.set(key, Math.min(best.get(key) ?? Infinity, groupRank(findingGroupKey(f))))
  }
  const people = (f: T) => f.threatHeadline?.people ?? 0
  const rank = rankOf ?? (() => 0)
  return [...findings].sort((a, b) =>
    (best.get(pathGroupKeyOf(a)) ?? 0) - (best.get(pathGroupKeyOf(b)) ?? 0)
    || (size.get(pathGroupKeyOf(b)) ?? 0) - (size.get(pathGroupKeyOf(a)) ?? 0)
    || pathGroupLabel(a).localeCompare(pathGroupLabel(b), 'ko')
    || pathGroupKeyOf(a).localeCompare(pathGroupKeyOf(b))
    || groupRank(findingGroupKey(a)) - groupRank(findingGroupKey(b))
    || rank(a) - rank(b)
    || people(b) - people(a)
    || a.id.localeCompare(b.id))
}
