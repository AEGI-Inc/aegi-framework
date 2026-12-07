import type { FindingV2 } from '../model/findingV2'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import { cellsOfFinding } from './baseDetect'
import { assetMatcher } from './scenarioRun'
import { accountsOf } from '../data/accessTableStore'
import { ANY } from './scenarioDef'
import { hasSaas, sameSaas } from './saasAlias'
import { saasName, type Slots } from './slots'

/**
 * 시나리오 검사 (12/1 QA 뒤 결정): 판정은 엔진 위협 목록(위협 판정 V2)을 기준으로 한다. 화면은 새로 판단하지 않고 고르기만 한다.
 * 시나리오의 기법 칸(위협 유형 × 연동 지점 종류)에 놓이는 엔진 위협을 시나리오의 세 묶음 순서로 거른다(funnel):
 *   칸 → 1 누가(주체 종류, 주체 SaaS) → 2 무엇을 통해(연동 지점 SaaS) → 3 어디에(대상 종류, 대상 SaaS). 끝까지 남으면 「가능」
 *   추적성 상실: 엔진이 대상자를 내지 않으므로 「누가」 단계는 건너뜀
 *   데이터 반출: 대상이 메일함, 조직 외부 주소라 「어디에」 단계는 건너뜀
 * 엔진이 판정하지 않는 것은 「확인 불가」: 수집 안 된 SaaS, 게스트, 봇과 그룹 주체, 판 밖 시나리오
 */
export interface EngineHit { finding: FindingV2; point: string; people: string[]; targets: string[] }
/** 거른 단계별 남은 위협 수. null = 그 단계는 보지 않음 */
export interface Funnel { cell: number; via: number; who: number | null; target: number | null }
/** 경로 없음일 때 끊긴 단계 바로 앞에 남은 것: 실제로는 어떤 SaaS 였는지와 예시 줄(연동 지점 → 실제 대상) */
export interface Near { stage: '누가' | '무엇을 통해' | '어디에'; what: string; bySaas: Array<{ saas: string; n: number }>; rows: Array<{ point: string; to: string }> }
/** 판단 불가 이유: 어느 묶음의 무엇이 없는지 */
export interface Need { slot: '누가' | '무엇을 통해' | '어디에' | '판'; text: string; saas?: string }
export type EngineVerdict =
  | { kind: 'yes'; hits: EngineHit[]; people: number; targets: number; funnel: Funnel }
  | { kind: 'no'; funnel: Funnel; near?: Near }
  | { kind: 'unknown'; why: string; need: Need }

const TYPE_OF: Record<string, string> = { unauthorized_access: '비인가 접근', privilege_escalation: '권한 상승', data_exfiltration: '데이터 반출', accountability_loss: '추적성 상실' }
const EVERYONE_KEY = '@everyone'

export function engineCheck(sg: ScenarioGraph, saas: Set<string>, findings: FindingV2[], s: Slots, cell: string | undefined): EngineVerdict {
  const missing = ([['누가', s.whoSaas], ['무엇을 통해', s.viaSaas], ['어디에', s.assetSaas]] as const).find(([, v]) => v && v !== ANY && !hasSaas(saas, v))
  if (missing) {
    const name = saasName(missing[1]!)
    return { kind: 'unknown', why: `${name} 데이터 없음, 수집 필요`, need: { slot: missing[0], text: `${name} 수집 데이터 없음, 「${missing[0]}」 조건 판단 불가`, saas: missing[1]! } }
  }
  if (!cell) return { kind: 'unknown', why: '판 밖 시나리오, 엔진 위협 유형 없음', need: { slot: '판', text: '연동 지점 없는 경로, 엔진 위협 유형 밖. 수단을 연동 지점 넷 중 하나로 수정 필요' } }
  const [col] = cell.split(':')
  const loss = col === 'accountability_loss'
  if (!loss) {
    if (s.who === 'guest') return { kind: 'unknown', why: '게스트 구분 데이터 없음, 수집 필요', need: { slot: '누가', text: '수집 데이터의 게스트 구분 없음, 게스트 조건 판단 불가' } }
    if (s.who === 'bot' || s.who === 'group') return { kind: 'unknown', why: '엔진 판정 주체에 봇, 그룹 없음', need: { slot: '누가', text: '엔진 판정 단위는 사람, 봇과 그룹 주체 판단 불가. 주체를 직원으로 수정 필요' } }
  }
  const provider = (k: string) => { try { return sg.provider(k) } catch { return '' } }
  const wantSaas = (v?: string) => !!v && v !== ANY
  const exfil = col === 'data_exfiltration'
  const match = !exfil && ((!!s.asset && s.asset !== 'any') || wantSaas(s.assetSaas)) ? assetMatcher(sg, s.asset ?? 'any', s.assetSaas ?? ANY) : null
  const isAsset = (k: string) => { if (!match) return true; try { return match(k) } catch { return false } }

  // 묶음 번호 순서(1 누가 → 2 무엇을 통해 → 3 어디에)로 거름. 단계별 남은 수가 검사 과정 표시에 그대로 나감
  const inCell = findings.filter(f => f.threatPath && cellsOfFinding(sg, f).includes(cell))
  const withPeople = inCell.map(f => ({
    f,
    people: loss ? [] : (f.threatSubjects ?? []).filter(x => {
      if (x.types?.length && !x.types.includes(TYPE_OF[col] as never)) return false
      if (s.who === 'outsider') return x.outside
      if (s.who === 'everyone') return x.person === EVERYONE_KEY
      if (x.outside || x.person === EVERYONE_KEY) return false
      // 대상자 키는 사람 링크 id 일 수 있음(실측: 같은 사람의 SaaS 계정 묶음). 묶인 계정 중 하나라도 그 SaaS 면 맞음(12/1 배포본에서 SaaS 를 정한 시나리오가 전부 0건이던 것)
      return !wantSaas(s.whoSaas) || [x.person, ...accountsOf(x.person)].some(k => sameSaas(provider(k), s.whoSaas!))
    }).map(x => x.person),
  }))
  const whoOk = loss ? withPeople : withPeople.filter(x => x.people.length > 0)
  const viaOk = whoOk.filter(({ f }) => !wantSaas(s.viaSaas) || sameSaas(provider(f.threatPath!.point), s.viaSaas!))
  const hits: EngineHit[] = viaOk.flatMap(({ f, people }) => {
    const targets = (f.threatTargets?.length ? f.threatTargets : [f.threatPath!.target]).filter(isAsset)
    return targets.length ? [{ finding: f, point: f.threatPath!.point, people, targets }] : []
  })
  const funnel: Funnel = { cell: inCell.length, who: loss ? null : whoOk.length, via: viaOk.length, target: match ? hits.length : null }
  if (hits.length === 0) return { kind: 'no', funnel, near: nearOf() }
  return { kind: 'yes', hits, people: new Set(hits.flatMap(h => h.people)).size, targets: new Set(hits.flatMap(h => h.targets)).size, funnel }

  /** 끊긴 단계 앞에 남은 위협이 실제로 가리키는 SaaS. 조건을 어떻게 고칠지 보이게 함 */
  function nearOf(): Near | undefined {
    const name = (k: string) => { try { return sg.name(k) } catch { return k } }
    const tally = (keys: string[]) => {
      const m = new Map<string, number>()
      for (const k of keys) { const p = provider(k) || '기타'; m.set(p, (m.get(p) ?? 0) + 1) }
      return [...m].sort((a, b) => b[1] - a[1]).map(([p, n]) => ({ saas: p === '기타' ? p : saasName(p), n }))
    }
    const targetsOf = (f: FindingV2) => (f.threatTargets?.length ? f.threatTargets : [f.threatPath!.target])
    const short = (ks: string[]) => tally(ks).map(x => `${x.saas} ${x.n}개`).join(', ')
    /** 예시 줄: 같은 연동 지점은 한 줄로 합침(대상 SaaS 별 개수) */
    const byPoint = (fs: FindingV2[]) => {
      const m = new Map<string, Set<string>>()
      for (const f of fs) { const k = f.threatPath!.point; const set = m.get(k) ?? new Set<string>(); for (const t of targetsOf(f)) set.add(t); m.set(k, set) }
      return [...m].slice(0, 6).map(([k, set]) => ({ point: name(k), to: short([...set]) }))
    }
    if (viaOk.length > 0) {
      const all = [...new Set(viaOk.flatMap(({ f }) => targetsOf(f)))]
      return { stage: '어디에', what: '실제 대상', bySaas: tally(all), rows: byPoint(viaOk.map(x => x.f)) }
    }
    if (whoOk.length > 0) {
      const pts = [...new Set(whoOk.map(({ f }) => f.threatPath!.point))]
      return { stage: '무엇을 통해', what: '실제 연동 지점', bySaas: tally(pts), rows: byPoint(whoOk.map(x => x.f)) }
    }
    if (inCell.length > 0 && !loss) {
      const ppl = [...new Set(inCell.flatMap(f => (f.threatSubjects ?? []).filter(x => !x.outside && x.person !== EVERYONE_KEY).flatMap(x => { const a = accountsOf(x.person); return a.length ? a : [x.person] })))]
      const outN = inCell.filter(f => (f.threatSubjects ?? []).some(x => x.outside)).length
      const bySaas = tally(ppl)
      if (outN) bySaas.push({ saas: '외부인 포함 위협', n: outN })
      return { stage: '누가', what: '실제 대상자 계정', bySaas, rows: byPoint(inCell) }
    }
    return undefined
  }
}
