import type { FindingV2 } from '../model/findingV2'
import type { GraphStoreV2 } from '../model/graph'
import { keyName } from '../findings/accessGapNames'
import { typeNoun } from '../utils/objectPhrase'
import type { ObjectSensitivity, SensitivityKind } from '../model/objectSensitivity'
import { sensitivityKinds } from '../model/objectSensitivity'

/**
 * 위협 하나에서 개인정보를 표시할 객체. 2026-12-04 결정:
 * - 탐지 경로의 대상과, 경로에서 데이터를 담는 경유 자원(interface Resource: 파일, 시트, 채널, 개체 등)
 * - 데이터 반출 대상인 메일함(가상 키 mail:<계정 키>)
 * - 사람, 그룹(Principal), 자동화(Automation), 자격증명, 연동 앱, 조직 외부 주소(outside), 사용자 속성(attr:)은 뺀다
 * - 대상이 폴더여도 그 아래 객체(threatTargets)는 넣지 않는다
 * 2026-12-07 추가: 추적성 상실은 경로가 자동화와 실행 계정뿐이라, 사람이 자동화를 부를 수 있게 하는 호출 자리(threatTrace via) 중
 * 같은 기준의 자원(Jira 프로젝트 등)을 실행 근거로 넣는다. 웹훅, 그룹, 다른 자동화, 자격증명은 빠진다.
 * 대상이 먼저, 경유는 경로 순서, 실행 근거는 그 뒤다.
 */
export interface SensitivityTarget {
  key: string
  role: '대상' | '경유' | '실행 근거'
  name: string
  provider?: string
}

export function sensitivityTargets(finding: FindingV2, graph: GraphStoreV2): SensitivityTarget[] {
  const path = finding.threatPath
  if (!path) return []
  const out: SensitivityTarget[] = []
  const seen = new Set<string>()
  const add = (key: string, role: SensitivityTarget['role']) => {
    if (seen.has(key)) return
    seen.add(key)
    if (key.startsWith('mail:')) {
      const owner = graph.objectsByKey.get(key.slice('mail:'.length))
      out.push({ key, role, name: keyName(key, graph), provider: owner?.canonical.provider })
      return
    }
    const o = graph.objectsByKey.get(key)
    const interfaces = o?.canonical.interfaces ?? []
    if (!o || !interfaces.includes('Resource') || interfaces.includes('Principal') || interfaces.includes('Automation')) return
    const name = keyName(key, graph)
    const noun = typeNoun(o)
    out.push({ key, role, name: noun && !name.endsWith(noun) ? `${name} ${noun}` : name, provider: o.canonical.provider })
  }
  add(path.target, '대상')
  for (const key of path.hops.flatMap(h => [h.from, h.to])) add(key, '경유')
  for (const p of finding.threatTrace?.people ?? []) if (p.viaKey && !p.viaKey.startsWith('mail:')) add(p.viaKey, '실행 근거')
  return out
}

/** 위협의 경로 객체에 표시된 종류를 모은 것. 목록 배지, CSV, AI 가 쓴다 */
export function findingSensitivityKinds(targets: SensitivityTarget[], byKey: Map<string, ObjectSensitivity>): SensitivityKind[] {
  const kinds = new Set<SensitivityKind>()
  for (const t of targets) for (const kind of sensitivityKinds(byKey.get(t.key))) kinds.add(kind)
  return (['personal', 'sensitive', 'uniqueId'] as SensitivityKind[]).filter(kind => kinds.has(kind))
}
