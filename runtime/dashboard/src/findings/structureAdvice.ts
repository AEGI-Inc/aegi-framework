// 위협 상세 AI 조치 칸 맨 위의 구조 개선 한 줄(2026-12-06 이슈 #591, 시안 A). AI 없이 코드가 위협이 생긴 길로 고른다.
// 길은 엔진 게시 경로(path.hops), 사람이 연동 지점에 닿는 진입 간선(subjects[].lead), 추적성 상실(trace), 판정 사유(checks)로 가른다.
// 위협 유형으로 고르지 않는다. 같은 비인가 접근이라도 링크 공유로 생긴 위협에는 자동화가 없다
import type { FindingV2 } from '../model/findingV2'
import type { GraphStoreV2 } from '../model/graph'
import { objectKeyOf, threatKeyName } from './threatV2'

export type StructureKind = 'trace' | 'credential' | 'condition' | 'edit' | 'destination' | 'caller' | 'flowOut' | 'flowIn' | 'account' | 'share'

export interface StructureAdvice {
  kind: StructureKind
  /** 짧은 조치 이름 */
  action: string
  /** 이 위협의 이름을 넣은 한 줄 */
  text: string
}

/** 이 위협의 구조 개선. 길을 가르지 못하면 없다 */
export function structureAdvice(f: FindingV2, graph: GraphStoreV2): StructureAdvice | null {
  const name = threatKeyName(graph, f.threatTargets ?? [], f.threatEveryone)
  const isAutomation = (k: string) => k.startsWith('obs:') || !!graph.objectsByKey.get(objectKeyOf(k) ?? '')?.canonical.interfaces?.includes('Automation')
  const point = f.threatPointLabel ?? (f.threatPath ? name(f.threatPath.point) : '')

  const trace = f.threatTrace
  if (trace) {
    const automation = trace.people[0]?.automation ?? point
    return { kind: 'trace', action: '호출자 기록', text: `${automation} 실행 기록에 호출한 사람 계정 기록, 또는 호출한 사람 계정으로 실행` }
  }
  const hops = f.threatPath?.hops ?? []
  if (!hops.length) return null
  const leads = (f.threatSubjects ?? []).map(s => s.lead ?? [])
  const target = f.threatPath ? name(f.threatPath.target) : ''

  if (hops.some(h => h.kind === '자격 보관')) return { kind: 'credential', action: '자격증명 분리', text: `${point}에 둔 자격증명을 읽기 권한과 분리된 보관소로 이동` }
  if (hops.some(h => h.kind === '조건')) return { kind: 'condition', action: '접근 조건 정비', text: `${point} 접근 조건에서 본인이 바꿀 수 있는 값 제외` }
  // 자동화 객체에 직접 권한이 있는 사람이 코드를 고쳐 실행 신원의 권한을 빌린다
  if (leads.some(l => { const last = l[l.length - 1]; return !!last && last.kind === '권한' && isAutomation(last.to) })) {
    return { kind: 'edit', action: '역할 분리', text: `${point}의 코드 수정, 데이터 접근, 실행 권한을 역할별로 분리` }
  }
  const runAs = hops.find(h => h.kind === '실행 신원')
  if (runAs && leads.some(l => l.some(h => h.kind === '호출'))) {
    // 실행 신원이 게시만 하면(웹훅 등) 호출한 사람의 권한이라는 것이 없다. 보내는 곳과 내용을 고정한다
    if (f.checks?.some(c => c.key === '게시 전용')) return { kind: 'destination', action: '목적지 고정', text: `${point}의 보내는 곳과 메시지 형식 고정` }
    return { kind: 'caller', action: '호출자 권한 실행', text: `${point}의 실행 권한을 ${name(runAs.to)} 권한 대신 호출한 사람 권한 범위로 한정` }
  }
  if (hops[0]!.kind === '데이터 흐름') {
    // 데이터가 조직 외부 주소로 나갈 때만 조직 외부다. 사람이 조직 외부인 것(outside)과 다르다. 연동 지점이 받는 주소라 보내는 쪽 이름을 쓴다
    const out = hops.find(h => h.to.startsWith('outside'))
    return out
      ? { kind: 'flowOut', action: '목적지 승인', text: `${name(out.from)}의 보내는 곳을 승인된 목적지로 고정, 외부 전송은 승인 절차 거침` }
      : { kind: 'flowIn', action: '사본 권한 일치', text: `${point}의 ${target} 사본 열람 범위를 원본 권한자로 한정` }
  }
  if (hops.length === 1 && hops[0]!.kind === '소속') return { kind: 'account', action: '계정 회수 연동', text: `계정 회수 절차에 ${name(hops[0]!.from)} 포함` }
  if (leads.every(l => !l.length)) return { kind: 'share', action: '공유 범위 한정', text: `${target} 공유를 승인된 조직과 그룹 단위로 한정` }
  return null
}
