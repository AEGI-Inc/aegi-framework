import { useCallback, useState } from 'react'
import type { ScenarioDef } from './scenarioDef'

/**
 * 만든 시나리오 (PoC). 지금은 이 브라우저에만 둔다.
 * 처리 상태는 여기 두지 않는다: 위협 목록의 처리 상태(threat_handling)를 그대로 읽는다.
 * 운영으로 가려면 시나리오도 처리 상태처럼 D1 표와 API로 옮겨야 한다.
 */

/** 검사 한 번의 결과(엔진 위협 목록 기준). groups = 그때 맞은 엔진 위협(이름으로 남김: 다음 수집에서 사라져도 읽힘) */
export interface CheckNow {
  at: string
  kind: 'yes' | 'no' | 'unknown'
  starts?: number
  targets?: number
  /** 출발 단위(명, 개) */
  unit?: string
  /** 경로 없음일 때 끊긴 단계 앞에 남은 것 */
  near?: { stage: string; what: string; bySaas: Array<{ saas: string; n: number }>; rows: Array<{ point: string; to: string }> }
  /** 판단 불가 이유 */
  why?: string
  /** 맞은 엔진 위협 수 */
  threats?: number
  /** 맞은 엔진 위협: name, type = 연동 지점, sample = 위협 제목, id, fp = 위협 목록 연결과 처리 상태용 */
  /** occ = 엔진 발생 여부(발생, 발생 가능), cut = 첫 조치 지점 글, objs = 이벤트 조회용 객체(연동 지점, 대상), pn, tn = 대상자, 대상 이름(상세 그림용, 앞쪽 일부) */
  groups?: Array<{ name: string; type: string; starts: number; targets: number; sample: string; id?: string; fp?: string; occ?: string; cut?: string; objs?: string[]; pn?: string[]; tn?: string[] }>
  /** 검사 과정: 칸 → 무엇을 통해 → 누가 → 어디에 단계별 남은 위협 수(null = 그 단계 안 봄) */
  funnel?: { cell: number; via: number; who: number | null; target: number | null }
  /** 관련 기준 항목(객체 → 설정 점검 → 기준 항목). loaded = 판정 이력이 있었는지 */
  comp?: { loaded: boolean; items: Array<{ framework: string; label: string; controlId: string; title: string; status: string; check: string; checkText: string; object: string }> }
  /** 확인 불가일 때 무엇이 없는지 */
  need?: { slot: string; text: string; saas?: string }
  more?: number
}
/** 마지막 검사 + 바로 앞 검사(달라진 점 표시용) */
export interface CheckRec extends CheckNow { prev?: Pick<CheckNow, 'at' | 'kind' | 'threats' | 'starts' | 'targets' | 'unit' | 'why'> }

/** notes = 시나리오별 메모(우리 시나리오 id, AEGI 시나리오 id 공통). checks = 시나리오별 마지막 검사 */
interface Stored { scenarios: ScenarioDef[]; notes: Record<string, string>; checks: Record<string, CheckRec> }

const KEY = 'aegi.playground.v2'

function load(): Stored {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw) {
      const p = JSON.parse(raw) as Partial<Stored> | null
      const obj = <T,>(v: unknown): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, T> : {})
      // 모양이 어긋난 값은 버림(화면이 못 그려지지 않게): 목록이 아닌 scenarios, 출발, 대상이 없는 항목
      const scenarios = Array.isArray(p?.scenarios) ? p.scenarios.filter(d => d && typeof d.id === 'string' && d.start && d.target && Array.isArray(d.via)) : []
      return { scenarios, notes: obj<string>(p?.notes), checks: obj<CheckRec>(p?.checks) }
    }
  } catch { /* 저장소를 못 읽으면 빈 상태로 시작 */ }
  return { scenarios: [], notes: {}, checks: {} }
}

function save(s: Stored): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* 저장 실패해도 화면은 그대로 */ }
}

const without = <T,>(m: Record<string, T>, id: string): Record<string, T> => { const n = { ...m }; delete n[id]; return n }
/** 검사에 쓰이는 부분(경로)만 비교. 제목, 설명, 조건만 고치면 검사 기록 유지 */
const pathOf = (d: ScenarioDef) => JSON.stringify([d.slots ? { ...d.slots, condition: '' } : null, d.start, d.via, d.target, d.result])

export function usePlaygroundStore() {
  const [state, setState] = useState<Stored>(load)
  const update = useCallback((f: (s: Stored) => Stored) => setState(prev => { const next = f(prev); save(next); return next }), [])
  return {
    scenarios: state.scenarios,
    /** 경로를 고치면 검사 기록을 지움(다른 질문이 됨) → 미검사 */
    saveScenario: (d: ScenarioDef) => update(s => {
      const old = s.scenarios.find(x => x.id === d.id)
      return {
        ...s,
        scenarios: old ? s.scenarios.map(x => (x.id === d.id ? d : x)) : [...s.scenarios, d],
        checks: old && pathOf(old) !== pathOf(d) ? without(s.checks, d.id) : s.checks,
      }
    }),
    /** 여러 시나리오를 한 번에 추가(같은 id 는 건너뜀). 팀 성립 시나리오 담기용 */
    addScenarios: (ds: ScenarioDef[]) => update(s => ({ ...s, scenarios: [...s.scenarios, ...ds.filter(d => !s.scenarios.some(x => x.id === d.id))] })),
    /** 시나리오를 지우면 그 검사 기록과 메모도 지움 */
    removeScenario: (id: string) => update(s => ({ ...s, scenarios: s.scenarios.filter(x => x.id !== id), checks: without(s.checks, id), notes: without(s.notes, id) })),
    notes: state.notes,
    setNote: (id: string, text: string) => update(s => ({ ...s, notes: { ...s.notes, [id]: text } })),
    checks: state.checks,
    /** 검사 결과 기록. 앞 검사는 prev 로 한 번만 남김 */
    setChecks: (recs: Record<string, CheckNow>) => update(s => {
      const checks = { ...s.checks }
      for (const [id, now] of Object.entries(recs)) {
        const old = checks[id]
        checks[id] = { ...now, prev: old ? { at: old.at, kind: old.kind, threats: old.threats, starts: old.starts, targets: old.targets, unit: old.unit, why: old.why } : undefined }
      }
      return { ...s, checks }
    }),
  }
}
