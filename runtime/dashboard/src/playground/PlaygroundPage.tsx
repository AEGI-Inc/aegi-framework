import { useEffect, useMemo, useRef, useState } from 'react'
import type { GraphStoreV2 } from '../model/graph'
import type { EvidenceStore } from '../model/evidence'
import type { CoverageFile } from '../detection/v2/engine/types'
import { AccessEngine } from '../detection/v2/engine'
import type { CredentialBlast } from '../blast-radius/useBlastRadii'
import type { FindingV2 } from '../model/findingV2'
import { SUPPORTED_PROVIDERS } from '../findings/providers'
import { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import { COLUMNS, TECHNIQUES, colName, techByKey, techKey, techLabel, type Technique } from './board'
import { engineCheck } from './engineCheck'
import { cutSentences } from './cutLines'
/** 매트릭스 칸 밖 시나리오 표시(연동 지점 없는 팀 시나리오) */
const OFF_BOARD = 'off-board'
import { accountsOf } from '../data/accessTableStore'
import { complianceOfObjects } from './complianceLink'
import ScenarioDetail, { type StepText } from './ScenarioDetail'
import { newScenario, type ScenarioDef } from './scenarioDef'
import { CASE_META, EXAMPLES } from './examples'
import { TEAM_SCENARIOS, teamByCell, type TeamScenario } from './teamScenarios'
import ColumnFrame from './ColumnFrame'
import ScenarioPath from './ScenarioPath'
import { parsePath } from './teamScenarios'
import ScenarioOrbRow from './ScenarioOrbRow'
import { ChevronDown, ChevronRight, KeyRound, Link2, Plug, Plus, Share2, Workflow, type LucideIcon } from 'lucide-react'
import ScenarioChain, { chainComplete } from './ScenarioChain'
import { collectedSaas } from './explore'
import { ASSET_LABEL2, EMPTY_SLOTS, WHO_LABEL, defToSlots, saasName, slotTitle, slotSummary, slotTechniques, slotsFromCell, slotsToDef, type Slots } from './slots'
import { ANY } from './scenarioDef'
import { usePlaygroundStore, type CheckNow, type CheckRec } from './playgroundStore'
import type { ThreatHandling } from '../model/handling'
import '../scenario-builder/scenarioBuilder.css'
import './playground.css'

/**
 * 시나리오 놀이터 (PoC). 멘토님(11/24) 기준: 시나리오 만들기는 기업 몫, 우리는 판.
 * 0. 흐름(12/1): 시나리오 = 문서(작성, 저장. 판정 없음) → 하나 또는 여러 개를 체크해 「검사 실행」 → 결과와 시각 기록, 다음 검사에서 달라진 점 표시
 *    검사 판정 = 엔진 위협 목록 기준(engineCheck). 작성 화면 원에는 숫자를 달지 않음
 * 1. 작성: Explorer 경로 따라가기를 종류로 추상화한 원 그래프(누가 → 무엇으로 → 거쳐서 → 무엇을 → 어떻게 → 어디로) + 조건 메모.
 *    원마다 이 회사 숫자. ATT&CK 기법은 작성 중엔 칸 규칙으로 예상, 결과가 나오면 실제 길의 단계로(시나리오 하나에 여러 개).
 * 2. 결과: 시나리오에 맞는 길이 있으면 그것이 답(결과 문장, 중간 지점별 묶음). 엔진 위협 판정은 길 상세의 참고
 * 3. 관리: 처리 상태는 위협 목록의 것을 그대로 읽고, 처리는 위협 목록에서 한다(따로 두지 않음)
 * 매트릭스: 열 = 엔진 위협 유형 넷, 행 = 연동 지점 종류(작성 화면 수단과 같음). 칸 숫자 = 시나리오 수. 칸에서 시작하면 그 칸 값이 미리 놓임.
 */
export interface PlaygroundPageProps {
  graph: GraphStoreV2
  findings: FindingV2[]
  evidence: EvidenceStore
  coverage?: CoverageFile
  credentials: CredentialBlast[]
  /** 위협 목록 처리 상태 (위협 지문별) */
  handling: Map<string, ThreatHandling>
  onSelectObject: (objectKey: string) => void
}



export default function PlaygroundPage({ graph, findings, evidence, coverage, handling }: PlaygroundPageProps) {
  const sg = useMemo(() => new ScenarioGraph(graph, new AccessEngine({ graph, evidence, coverage: coverage ?? { format: 'aegi-coverage/v1', calls: [] } })), [graph, evidence, coverage])
  const store = usePlaygroundStore()

  /** mine = 매트릭스(첫 화면), scenario = 시나리오 작성(문서. 판정 없음). 검사 결과는 목록의 펼친 줄에 */
  const [view, setView] = useState<'mine' | 'scenario' | 'detail'>('mine')
  /** 상세 화면에 연 시나리오 */
  const [detailId, setDetailId] = useState<string | null>(null)
  const openDetail = (id: string) => { setDetailId(id); setView('detail'); window.scrollTo(0, 0) }
  /** 검사 대상으로 체크한 시나리오 */
  const [sel, setSel] = useState<Set<string>>(new Set())
  const toggleSel = (id: string) => setSel(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const [draft, setDraft] = useState<ScenarioDef>(newScenario)
  const [slots, setSlots] = useState<Slots>(EMPTY_SLOTS)
  const [cell, setCell] = useState<string | null>(null)
  /** 칸 패널 팀 시나리오 목록 전체 펼침 */
  const [baseAll, setBaseAll] = useState(false)
  /** 마우스를 올린 카드: 그 열 그림의 빈 자리가 이 카드로 바뀜 */
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (cell) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [cell])
  useEffect(() => {
    if (!cell) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setCell(null) }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [cell])
  /** 첫 화면 탭: 매트릭스(이 회사: 찾은 위협 + 담당자가 쓴 시나리오), 시나리오 목록, AEGI 시나리오(같은 판에 AEGI 시험 환경 시나리오. 참고용) */
  const [tab, setTabRaw] = useState<'matrix' | 'list' | 'aegi'>('matrix')
  const setTab = (t: 'matrix' | 'list' | 'aegi') => { if (t !== tab) { setCell(null); setBaseAll(false) } setTabRaw(t) }
  const aegi = tab === 'aegi'
  /** 칸 목록에서 고른 시나리오(우리 시나리오 id 또는 AEGI 시나리오 id). 그 줄 아래로 경로 그림, 설명, 메모가 열림 */
  const [openId, setOpenId] = useState<string | null>(null)
  useEffect(() => { setOpenId(null) }, [cell, tab])
  /** 메모 칸: 시나리오마다 한 칸, 이 브라우저에 저장 */
  const noteBox = (id: string) => (
    <label className="pg-open-note">메모
      <textarea value={store.notes[id] ?? ''} onChange={e => store.setNote(id, e.target.value)} rows={4} placeholder="검토 내용, 담당자, 조치 계획" />
    </label>
  )

  const saasList = useMemo(() => [...new Set([...SUPPORTED_PROVIDERS, ...sg.entries().keys()].filter(Boolean))], [sg])
  const complete = chainComplete(slots)
  const built = slotsToDef(slots, draft)
  const edit = (patch: Partial<ScenarioDef>) => setDraft(d => ({ ...d, ...patch }))
  /** 기법을 작성자가 직접 골랐는지. 직접 고른 것은 원을 바꿔도 그대로 둠 */
  const [manualCell, setManualCell] = useState(false)
  /** 「처음으로」가 돌아갈 값: 카드나 AEGI 시나리오에서 시작했으면 그 값 */
  const [baseSlots, setBaseSlots] = useState<Slots>(EMPTY_SLOTS)
  const start = (def: ScenarioDef, s: Slots, manual = false, from: Slots = s) => { setDraft(def); setSlots(s); setBaseSlots(from); setManualCell(manual); setView('scenario') }
  const blank = () => start(newScenario(), EMPTY_SLOTS)
  const fromCell = (x: Technique) => start({ ...newScenario(), cell: techKey(x), title: techLabel(x) }, slotsFromCell(techKey(x)))
  /** 참고 예시는 사본으로 채운다 */
  const fromExample = (def: ScenarioDef) => start({ ...def, id: `sc-${Date.now()}`, builtin: false }, defToSlots(def))
  /** 팀 시나리오 팩에서 시작: 칸 값(수단, 행동) + 출발, 끝 SaaS. 나머지 원은 담당자가 고름 */
  /** AEGI 시나리오를 작성 칸으로: 칸의 기본값 + 직원, 경로의 첫 SaaS, 끝 SaaS. 읽기 그림과 작성 화면이 같은 값을 씀 */
  const teamSlots = (t: TeamScenario, x: Technique): Slots => {
    const sas = t.saasPath.filter(v => v !== 'external')
    const preset = slotsFromCell(techKey(x))
    /** 주체 = CSV actor 글의 첫머리로: 외부인, 외부 기여자, 외부 발신자 → 외부인(외부인의 토큰은 판 밖이라 직원으로 둠), 누구나 → 누구나, 그 밖은 직원 */
    const outside = /^(외부인|외부 기여자|외부 발신자|조직 외부)/.test(t.actor) && preset.means !== 'token'
    const who: Slots['who'] = outside ? 'outsider' : /^누구나/.test(t.actor) ? 'everyone' : 'person'
    /** 행동 = 시나리오 이름의 끝 동사(만듦, 고침 → 변경 / 지움 → 삭제 / 빼냄, 보냄 → 반출). 못 읽으면 칸 기본값 */
    const verb = t.name.trim().split(/\s+/).pop() ?? ''
    const action: Slots['action'] = x.col === 'data_exfiltration' ? preset.action
      : /(만듦|만든|고침|바꿈|씀|올림|남김|추가|생성|변경|수정)/.test(verb) ? 'write'
      : /(지움|삭제)/.test(verb) ? 'delete'
      : /(빼냄|보냄|반출|유출)/.test(verb) && preset.means !== 'token' && preset.means !== 'link' ? 'exfil'
      : preset.action
    return { ...preset, who, action, whoSaas: sas[0] ?? ANY, viaSaas: ANY, assetSaas: x.col === 'data_exfiltration' ? ANY : (sas[sas.length - 1] ?? ANY), asset: 'any' }
  }
  const fromTeam = (t: TeamScenario, x: Technique) => {
    start({ ...newScenario(), title: t.name, cell: techKey(x), basis: '팀 시나리오', source: `${t.id} (aegi-knowledge threat-mapping, ${t.status}). 경로: ${t.path}` }, teamSlots(t, x))
  }
  /** 팀 성립 시나리오 중 아직 매트릭스에 없는 것(출처 글 앞의 시나리오 id 로 비교) */
  const teamMissing = TEAM_SCENARIOS.filter(t => t.status === '성립' && !store.scenarios.some(d => d.source?.startsWith(`${t.id} `)))
  /** 연동 지점이 없어 매트릭스 칸에 놓이지 않는 팀 시나리오 수(대화 링크 공유, 로그 열람 등) */
  const teamOff = TEAM_SCENARIOS.filter(t => !t.cells.length).length
  const teamOk = TEAM_SCENARIOS.filter(t => t.status === '성립').length
  /** 성립 시나리오를 한 번에 매트릭스에 담음. 제목은 팀 시나리오 이름, 조건은 「이 시나리오로 작성」과 같은 규칙(teamSlots) */
  const addTeamAll = () => {
    const now = Date.now()
    store.addScenarios(teamMissing.map((t, i) => {
      const x = techByKey(t.cells[0])
      const base = { ...newScenario(), id: `sc-team-${t.id}-${now + i}`, title: t.name, basis: '팀 시나리오' as const, source: `${t.id} (aegi-knowledge threat-mapping, ${t.status}). 경로: ${t.path}` }
      if (!x) {
        // 칸 밖: 주체와 SaaS 만 채움. 검사는 「칸 밖」 판단 불가로
        const sas = t.saasPath.filter(v => v !== 'external')
        const slots: Slots = { ...EMPTY_SLOTS, who: /^(외부인|외부 기여자|외부 발신자|조직 외부)/.test(t.actor) ? 'outsider' : 'person', whoSaas: sas[0] ?? ANY, assetSaas: sas[sas.length - 1] ?? ANY, asset: 'any' }
        return { ...slotsToDef(slots, base), cell: OFF_BOARD, cells: [] }
      }
      const cell = techKey(x)
      return slotsToDef(teamSlots(t, x), { ...base, cell, cells: [cell] })
    }))
  }
  const open = (def: ScenarioDef) => { const k = placeOf(def); start(def, defToSlots(def), true, k ? slotsFromCell(k) : EMPTY_SLOTS) }
  const backToMine = (k?: string) => { setView('mine'); setTabRaw('matrix'); setCell(k ?? draft.cell ?? null) }
  /** 수집된 SaaS. 「판단 불가」(수집 필요)와 「경로 없음」을 가를 때 */
  const saasSet = useMemo(() => collectedSaas(sg), [sg])
  /** 저장할 때 들어갈 기법: 작성자가 고른 것, 없으면 첫 제안 */
  const suggested = slotTechniques(slots)
  /** 카드에서 온 기법은 원 값과 맞을 때만 유지: 수단이나 행위를 바꿔 어긋나면 원 값 기준 첫 제안으로 */
  const MEANS_ID: Record<string, string> = { automation: 'auto', app: 'app', token: 'cred', link: 'link', share: 'share' }
  const sameMeans = !slots.means || !MEANS_ID[slots.means] || techByKey(draft.cell)?.id === MEANS_ID[slots.means]
  const cellFits = !!techByKey(draft.cell) && (manualCell || (suggested.length === 0 ? !slots.action && sameMeans : suggested.some(x => techKey(x.tech) === draft.cell)))
  const chosenTech = cellFits ? draft.cell : suggested[0] ? techKey(suggested[0].tech) : undefined
  const save = () => {
    /** 손대지 않은 기본 제목(새 시나리오, 카드 이름)은 경로 요약으로 바꿔 목록에서 구분되게 함 */
    const untouched = draft.title === '새 시나리오' || TECHNIQUES.some(t => techLabel(t) === draft.title)
    const title = untouched && slotTitle(slots) ? slotTitle(slots) : draft.title
    store.saveScenario({ ...built, title, cell: chosenTech, cells: chosenTech ? [chosenTech] : [] })
    setSel(new Set([built.id]))
    backToMine(chosenTech)
  }
  /** 시나리오가 놓이는 칸: 한 칸만(12/1, AEGI 시나리오와 같은 규칙). 저장한 기법 칸, 없으면 원 값 기준 첫 제안.
   *  예전에 같이 걸리는 칸(추적성 상실 등)까지 저장한 것도 첫 칸만 씀 */
  const placeOf = (def: ScenarioDef): string | undefined => {
    if (def.cell === OFF_BOARD) return undefined
    if (techByKey(def.cell)) return def.cell
    const saved = (def.cells ?? []).find(k => techByKey(k))
    if (saved) return saved
    const sug = slotTechniques(defToSlots(def))[0]
    return sug ? techKey(sug.tech) : undefined
  }
  const placesOf = (def: ScenarioDef): string[] => { const k = placeOf(def); return k ? [k] : [] }

  /** 저장한 시나리오와 마지막 검사 기록. 화면을 열 때 다시 계산하지 않음: 판정은 「검사 실행」을 누른 때의 것 */
  const mineRuns = store.scenarios.map(def => ({ def, check: store.checks[def.id] as CheckRec | undefined }))
  /** 시나리오 목록 탭 찾기: 제목, 경로 요약, 기법 이름에 든 글자 */
  const [q, setQ] = useState('')
  const listRuns = !q.trim() ? mineRuns : mineRuns.filter(({ def }) => {
    const t = techByKey(placeOf(def))
    return [def.title, slotSummary(defToSlots(def)), t ? techLabel(t) : ''].join(' ').toLowerCase().includes(q.trim().toLowerCase())
  })
  const byCell = new Map<string, typeof mineRuns>()
  for (const r of mineRuns) for (const k of placesOf(r.def)) byCell.set(k, [...(byCell.get(k) ?? []), r])
  /** 고른 시나리오가 지나는 칸과 순서 (팀원 아이디어: 시나리오 선택 시 칸에 순서 표시) */
  const [focus, setFocus] = useState<string | null>(null)
  const focusRun = focus && view === 'mine' ? mineRuns.find(r => r.def.id === focus) ?? null : null
  const focusKey = focusRun ? placeOf(focusRun.def) : undefined
  const go = (hash: string) => { window.location.hash = hash }
  const sentence = (d: ScenarioDef) => slotSummary(defToSlots(d))
  /** 검사 시각 표기 */
  const stamp = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
  /** 결과 글: 노출 N곳(연동 지점 수) + 대상자, 자료 수 / 찾은 경로 없음 / 판단 불가 */
  const kindText = (c: { kind: CheckRec['kind']; threats?: number; starts?: number; targets?: number; unit?: string; why?: string; groups?: CheckRec['groups'] }) => {
    if (c.kind === 'no') return '찾은 경로 없음'
    if (c.kind !== 'yes') return `판단 불가${c.why ? `: ${c.why}` : ''}`
    const pts = c.groups?.length ? new Set(c.groups.map(g => g.name)).size : c.threats ?? 0
    const parts = [c.starts ? `대상자 ${c.starts}명` : '', c.targets ? `자료 ${c.targets}개` : ''].filter(Boolean)
    return `노출 ${pts}곳${parts.length ? `: ${parts.join(', ')}` : ''}`
  }
  /** 이전 검사와 달라졌는지(판정 또는 숫자) */
  const changed = (c: CheckRec) => !!c.prev && (c.prev.kind !== c.kind || c.prev.threats !== c.threats || c.prev.starts !== c.starts || c.prev.targets !== c.targets)
  /** 목록의 검사 결과: 미검사 / 가능(출발 수와 대상 수) / 경로 없음 / 판단 불가 + 검사 시각 + 이전 검사와 달라진 점 */
  const outcome = (c?: CheckRec) => !c ? <span className="pg-unknown">미검사</span> : (
    <span className="pg-chk">
      <span className={c.kind === 'yes' ? 'pg-hit' : c.kind === 'unknown' ? 'pg-unknown' : ''}>{kindText(c)}</span>
      <small>{stamp(c.at)} 검사</small>
      {changed(c) && <em>변경, 이전 {kindText(c.prev!)}</em>}
    </span>
  )
  /** 검사 실행: 고른 시나리오에 맞는 엔진 위협을 찾아(engineCheck) 시각과 함께 기록. 이전 기록은 비교용으로 남김 */
  const runCheck = (ids: string[]) => {
    const at = new Date().toISOString()
    const out: Record<string, CheckNow> = {}
    for (const def of store.scenarios) {
      if (!ids.includes(def.id)) continue
      const x = defToSlots(def)
      if (def.cell === OFF_BOARD) { out[def.id] = { at, kind: 'unknown', why: '매트릭스 칸 밖(연동 지점 없는 경로), 엔진 위협 유형 밖', need: { slot: '판', text: '연동 지점(봇, 연동 앱, 토큰, 계정 연결)을 거치지 않는 경로. 엔진 위협과 대조 불가' } }; continue }
      if (!chainComplete(x)) { out[def.id] = { at, kind: 'unknown', why: '경로 미완성' }; continue }
      const v = engineCheck(sg, saasSet, findings, x, placeOf(def))
      if (v.kind === 'yes') {
        const real = (k: string) => !/^(outside:|mail:|attr:|@)/.test(k)
        const safeName = (k: string) => { try { return sg.name(k) } catch { return k } }
        /** 대상자 이름. 사람 링크 id 면 묶인 첫 계정의 이름 */
        const personName = (k: string) => (k === '@everyone' ? '누구나' : k.startsWith('outside:') ? k.slice(8) : sg.graph.objectsByKey.has(k) ? safeName(k) : safeName(accountsOf(k).find(a => sg.graph.objectsByKey.has(a)) ?? k))
        out[def.id] = {
          at, kind: 'yes', threats: v.hits.length, starts: v.people, targets: v.targets, funnel: v.funnel,
          // 기준 항목: 맞은 위협의 연동 지점과 대상 객체에 걸린 설정 점검을 거쳐
          comp: complianceOfObjects([...new Set(v.hits.flatMap(h => [h.point, ...h.targets]))].filter(real).map(k => ({ key: k, name: sg.name(k) }))),
          groups: v.hits.slice(0, 20).map(h => {
            // 막는 곳: 엔진 조치 지점 첫째, 없으면 권장 조치 첫째
            const cut = cutSentences(h.finding, sg.graph)[0]
            const rem = h.finding.remediation?.[0]
            return {
              name: sg.name(h.point), type: sg.typeLabel(h.point), starts: h.people.length, targets: h.targets.length, sample: h.finding.title, id: h.finding.id, fp: h.finding.fingerprint,
              occ: h.finding.occurrence,
              cut: cut ? `막는 곳: ${cut.title}${cut.action && !cut.title.includes(cut.action) ? `, ${cut.action}` : ''}${cut.closedText ? ` (${cut.closedText} 차단)` : ''}` : rem ? `권장 조치: ${rem.title}` : h.finding.threatCutsSkipped === 'budget' ? '조치 지점 검증을 시간 상한으로 건너뛰었습니다' : undefined,
              // 이벤트 조회 객체: 연동 지점과 대상만. 대상자(사람)를 넣으면 그 사람의 모든 활동이 딸려 와 이 길과 무관한 이벤트가 섞임(12/1 배포본 확인)
              objs: [...new Set([h.point, ...h.targets])].filter(real).slice(0, 20),
              pn: h.people.slice(0, 8).map(personName),
              tn: h.targets.slice(0, 6).map(safeName),
            }
          }),
          more: Math.max(0, v.hits.length - 20),
        }
      } else if (v.kind === 'no') out[def.id] = { at, kind: 'no', funnel: v.funnel, near: v.near }
      else out[def.id] = { at, kind: 'unknown', why: v.why, need: v.need }
    }
    store.setChecks(out)
  }
  /** 삭제: 되돌릴 수 없으니 한 번 확인. 검사 기록과 메모도 같이 지워짐 */
  const removeDef = (def: ScenarioDef, after: () => void) => {
    if (!window.confirm(`「${def.title}」 삭제. 검사 기록과 메모도 함께 삭제, 되돌릴 수 없음`)) return
    store.removeScenario(def.id); after()
  }
  /** 제목 칸: 제목, 그 아래 경로(제목이 경로 요약과 같으면 한 번만) */
  const nameCell = (def: ScenarioDef) => <>{def.title}{sentence(def) !== def.title && <span className="pg-sc-path">{sentence(def)}</span>}</>
  /** 검사 과정 단계 글: 시나리오의 각 묶음 조건을 말로 */
  const stepText = (def: ScenarioDef): StepText => {
    const x = defToSlots(def)
    const t = techByKey(placeOf(def))
    const sp = (v?: string) => (v && v !== ANY ? `${saasName(v)} ` : '')
    return {
      cell: t ? techLabel(t) : '판 밖',
      via: x.viaSaas && x.viaSaas !== ANY ? `무엇을 통해: ${saasName(x.viaSaas)} 안의 연동 지점` : '무엇을 통해: 연동 지점 SaaS 조건 없음',
      who: `누가: ${sp(x.whoSaas)}${x.who ? WHO_LABEL[x.who] : '주체'} 대상자 있음`,
      asset: `어디에: ${sp(x.assetSaas)}${x.asset ? ASSET_LABEL2[x.asset] : '자산'} 대상`,
      col: t?.col ?? '',
      whoName: `${sp(x.whoSaas)}${x.who ? WHO_LABEL[x.who] : '주체'}`,
      pointName: t?.name ?? '연동 지점',
    }
  }
  const changedText = (c?: CheckRec) => (c && changed(c) ? `변경, 이전 ${kindText(c.prev!)}` : undefined)
  const selBox = (id: string) => <input type="checkbox" checked={sel.has(id)} onChange={() => toggleSel(id)} aria-label="검사 대상 선택" />
  const allBox = (ids: string[]) => {
    const all = ids.length > 0 && ids.every(id => sel.has(id))
    return <input type="checkbox" checked={all} aria-label="전체 선택" onChange={() => setSel(prev => { const n = new Set(prev); for (const id of ids) { if (all) n.delete(id); else n.add(id) } return n })} />
  }
  /** 목록 위 검사 줄: 체크한 것만 검사 */
  const checkBar = (ids: string[]) => {
    const on = ids.filter(id => sel.has(id))
    return (
      <div className="pg-chk-bar">
        <button type="button" className="ex-btn primary" disabled={on.length === 0} onClick={() => runCheck(on)}>검사 실행{on.length ? ` ${on.length}건` : ''}</button>
        <span className="pg-detail">{on.length ? '엔진 위협 목록 기준 검사, 결과와 시각 기록' : '검사할 시나리오 선택'}</span>
      </div>
    )
  }
  /** 매트릭스. 열 머리(이름, 뜻, 수) + 칸. 칸: 빈 칸(테두리만) / 시나리오 있는 칸(채움 + 수) / 이 회사 가능 시나리오가 있는 칸(빨간 테두리). 단계 진하기는 안 씀: 시나리오 수는 회사마다 작고 들쭉날쭉해 고정 구간이 뜻 없음 */
  /** 칸 아이콘 = 무엇을 통해 일어나는지(수단). 두 열의 같은 기법은 같은 아이콘 */
  const TECH_ICON: Record<string, LucideIcon> = {
    auto: Workflow, app: Plug, cred: KeyRound, link: Link2, share: Share2,
  }
  /** 실제 사례 예시가 있는 기법(멘토님: 실제 사례 있는 것만 시나리오처럼). 사례 → 기법은 저장 시나리오와 같은 규칙 */
  /** 화면에 보이는 근거 종류 이름. 저장 값 '실제 사례'는 화면에서 '공개 사례'(공격자가 쓴 사고가 아니라 공개된 확인 사례) */
  const basisLabel = (b?: ScenarioDef['basis']) => (b === '실제 사례' ? '공개 사례' : b ?? '출처')
  const caseByTech = new Map<string, ScenarioDef[]>()
  for (const d of EXAMPLES.filter(e => e.basis === '실제 사례')) { const k = techByKey(d.cell) ? d.cell! : undefined; if (k) caseByTech.set(k, [...(caseByTech.get(k) ?? []), d]) }
  /** 판에 칠할 값: 매트릭스 탭 = 담당자가 쓴 시나리오 수, AEGI 시나리오 탭 = AEGI 시험 환경 시나리오 수 */
  const valueOf = (k: string) => (aegi ? teamByCell.get(k)?.length ?? 0 : byCell.get(k)?.length ?? 0)
  const heatMax = Math.max(1, TECHNIQUES.map(x => valueOf(techKey(x))).reduce((m, v) => Math.max(m, v), -Infinity))
  /** 진하기: 이 회사에서 가장 큰 칸 대비(고정 구간 아님) */
  const heatOf = (v: number) => (v === 0 ? 0 : v / heatMax <= 1 / 3 ? 1 : v / heatMax <= 2 / 3 ? 2 : 3)
  const colValue = (colId: string) => {
    const techs = TECHNIQUES.filter(x => x.col === colId)
    return aegi
      ? new Set(techs.flatMap(x => (teamByCell.get(techKey(x)) ?? []).map(t => t.id))).size
      : new Set(techs.flatMap(x => (byCell.get(techKey(x)) ?? []).map(r => r.def.id))).size
  }
  const COL_CLASS: Record<string, string> = { unauthorized_access: 'ua', privilege_escalation: 'pe', data_exfiltration: 'de', accountability_loss: 'al' }
  /**
   * 매트릭스: 열 = 위협 유형. 열 머리(이름, 큰 숫자) + 그림 틀(유형마다 다른 모양, 빈 자리 하나) + 카드(빈 자리에 들어갈 연동 지점).
   * 그림의 빈 자리는 마우스를 올린 카드 → 고른 카드 → 값이 가장 큰 카드 순으로 채움. 색 = 위협 유형, 카드 진하기 = 칠할 값(이 회사 최대 대비)
   */
  const Grid = () => (
    <div className="pg-fcg" role="table" aria-label="시나리오 매트릭스">
      {COLUMNS.map(col => {
        const techs = TECHNIQUES.filter(x => x.col === col.id)
        const top = [...techs].sort((a, b) => valueOf(techKey(b)) - valueOf(techKey(a)))[0]
        const shown = techs.find(x => techKey(x) === hoverKey) ?? techs.find(x => techKey(x) === cell) ?? top
        const v = colValue(col.id)
        return (
          <section key={col.id} className={`pg-fc ${COL_CLASS[col.id]}`} role="rowgroup" aria-label={col.name}>
            <div className="pg-fc-head" role="columnheader">
              <b className="pg-fc-title" title={col.plain}>{col.name}</b>
              <span className="pg-fc-num" aria-label={`${aegi ? 'AEGI 시나리오' : '시나리오'} ${v}`}>{v}</span>
            </div>
            <div className="pg-fc-pic"><ColumnFrame col={col.id} slot={shown.name} slotId={shown.id} /></div>
            <div className="pg-fc-cards">
              {techs.map(x => {
                const k = techKey(x)
                const n = valueOf(k)
                const runs = byCell.get(k) ?? []
                const yes = runs.filter(r => r.check?.kind === 'yes').length
                const I = TECH_ICON[x.id]
                return (
                  <button type="button" key={k} role="cell" aria-pressed={cell === k} title={x.find}
                    onMouseEnter={() => setHoverKey(k)} onMouseLeave={() => setHoverKey(null)} onFocus={() => setHoverKey(k)} onBlur={() => setHoverKey(null)}
                    onClick={() => { setBaseAll(false); setCell(cell === k ? null : k) }}
                    className={`pg-fc-card h${heatOf(n)}${focusKey === k ? ' is-lit' : ''}${cell === k ? ' is-on' : ''}`}>
                    <span className="pg-fc-orb">{I && <I size={18} aria-hidden="true" />}</span>
                    <span className="pg-fc-text">
                      <b>{x.name}</b>
                      {!aegi && yes > 0 && <span className="pg-fc-sub"><em>노출 {yes}</em></span>}
                      {aegi && (caseByTech.get(k)?.length ?? 0) > 0 && <span className="pg-fc-sub"><small>공개 사례 {caseByTech.get(k)!.length}</small></span>}
                    </span>
                    <span className="pg-fc-n">{n}</span>
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
  const picked = techByKey(cell ?? undefined)

  return (
    <main className="page lst-page scb-page pg-page">
      <header className="page-title-bar page-title-bar-inset">
        <h1>시나리오 매트릭스</h1>
      </header>

      {view === 'mine' && (
        <section className="pg-board pg-board-flat" aria-label="시나리오 매트릭스">
          <div className="pg-tm-bar">
            <div className="pg-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'matrix'} className={tab === 'matrix' ? 'on' : ''} onClick={() => setTab('matrix')}>매트릭스</button>
              <button type="button" role="tab" aria-selected={tab === 'list'} className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}>시나리오 목록 {store.scenarios.length}</button>
              <button type="button" role="tab" aria-selected={aegi} className={aegi ? 'on' : ''} onClick={() => setTab('aegi')}>AEGI 시나리오 {TEAM_SCENARIOS.length}</button>
            </div>
            <span className="pg-board-gap" />
            <button type="button" className="ex-btn primary" onClick={() => { setCell(null); blank() }}>새 시나리오</button>
          </div>
          <div className="pg-tm-statline">
{aegi
              ? <span className="pg-tm-stat">AEGI 시험 환경 기준 성립 {teamOk}건, 세팅됨 {TEAM_SCENARIOS.length - teamOk}건. 이 회사 결과 아님.{' '}{teamMissing.length > 0
                  ? <button type="button" className="ex-btn" onClick={addTeamAll}>성립 {teamMissing.length}건 매트릭스에 담기</button>
                  : <span>성립 시나리오 모두 매트릭스에 담김</span>}</span>
              : <span className="pg-tm-stat">시나리오 {store.scenarios.length}건, 미검사 {mineRuns.filter(r => !r.check).length}건, 노출 {mineRuns.filter(r => r.check?.kind === 'yes').length}건</span>}
          </div>

          {tab === 'list' && (
            store.scenarios.length === 0 ? <p className="pg-preview-note pg-tm-empty">저장 시나리오 없음. 매트릭스 기법 선택 또는 새 시나리오로 작성</p> : (
              <>
                <div className="pg-list-top">
                  {checkBar(listRuns.map(r => r.def.id))}
                  <input type="search" className="pg-list-q" value={q} onChange={e => setQ(e.target.value)} placeholder="제목, 경로, 기법 검색" aria-label="시나리오 검색" />
                  {q.trim() && <span className="pg-detail">{store.scenarios.length}건 중 {listRuns.length}건</span>}
                </div>
                <table className="pg-sc-table pg-tm-list">
                  <thead><tr><th>{allBox(listRuns.map(r => r.def.id))}</th><th>시나리오</th><th>검사 결과</th><th>기법</th><th /></tr></thead>
                  <tbody>
                    {listRuns.map(({ def, check }) => (
                      <tr key={def.id}>
                        <td className="pg-chk-cell">{selBox(def.id)}</td>
                        <td className="pg-sc-name"><button type="button" className="pg-pick-btn" onClick={() => openDetail(def.id)}>{nameCell(def)}</button></td>
                        <td>{outcome(check)}</td>
                        <td>{def.cell === OFF_BOARD ? '칸 밖(연동 지점 없음)' : placesOf(def).map(k => techByKey(k)).filter((t): t is Technique => !!t).map(techLabel).join(', ')}</td>
                        <td className="pg-actions">
                          <button type="button" className="ex-btn" onClick={() => { setFocus(def.id); setTab('matrix') }}>매트릭스 표시</button>
                          <button type="button" className="ex-btn" onClick={() => open(def)}>수정</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )
          )}

          {tab !== 'list' && <>
            {!aegi && focusRun && (
              <p className="pg-focus-line"><b>{focusRun.def.title}</b> {(() => { const t = techByKey(focusKey); return t ? techLabel(t) : '해당 기법 없음' })()}
                <button type="button" className="ex-btn" onClick={() => open(focusRun.def)}>수정</button>
                <button type="button" className="ex-btn" onClick={() => setFocus(null)}>표시 해제</button>
              </p>
            )}
            <div className="pg-tm-wrap">{Grid()}</div>
            <div className="pg-hm-legend">
              <span>열 숫자, 카드 진하기: {aegi ? 'AEGI 시나리오 수' : '작성한 시나리오 수'}(최대 {heatMax} 대비)</span>
              {(aegi ? teamOff : store.scenarios.filter(d => d.cell === OFF_BOARD).length) > 0 && <span>칸 밖(연동 지점 없는 경로) {aegi ? teamOff : store.scenarios.filter(d => d.cell === OFF_BOARD).length}건{aegi ? '' : ', 시나리오 목록에서 확인'}</span>}
            </div>
          {picked && (() => {
            const list = byCell.get(techKey(picked)) ?? []
            const team = teamByCell.get(techKey(picked)) ?? []
            const cases = caseByTech.get(techKey(picked)) ?? []
            return (
              <div className="pg-preview pg-detail" ref={detailRef} aria-label={`${colName(picked.col)} ${picked.name}`}>
                <div className="pg-preview-head">
                  <span className="pg-preview-tag">{colName(picked.col)}</span>
                  <h3>{picked.name}</h3>
                  <span className="pg-board-gap" />
                  <button type="button" className="pg-drawer-x" aria-label="닫기" onClick={() => setCell(null)}>✕</button>
                </div>
                <div className="pg-drawer-top">
                  <p className="pg-drawer-find">{picked.find}</p>
                  {!aegi && <button type="button" className="pg-cta" onClick={() => fromCell(picked)}><Plus size={18} aria-hidden="true" />이 기법으로 시나리오 작성</button>}
                </div>
                {!aegi && <div className="pg-preview-body">
                  {list.length === 0 && <p className="pg-dt-none">작성한 시나리오 없음</p>}
                  {list.length > 0 && <>
                    {checkBar(list.map(r => r.def.id))}
                    <table className="pg-sc-table pg-pick pg-pick-chk">
                      <thead><tr><th>{allBox(list.map(r => r.def.id))}</th><th /><th>시나리오</th><th>검사 결과</th><th>메모</th></tr></thead>
                      <tbody>
                        {list.flatMap(({ def, check }) => {
                          const row = (
                            <tr key={def.id} onClick={() => openDetail(def.id)}>
                              <td className="pg-chk-cell" onClick={e => e.stopPropagation()}>{selBox(def.id)}</td>
                              <td><ChevronRight size={16} aria-hidden="true" /></td>
                              <td className="pg-sc-name"><button type="button" className="pg-pick-btn">{def.title}</button>{sentence(def) !== def.title && <span className="pg-sc-path">{sentence(def)}</span>}</td>
                              <td>{outcome(check)}</td><td>{store.notes[def.id] ? '있음' : ''}</td>
                            </tr>
                          )
                          return [row]
                        })}
                      </tbody>
                    </table>
                  </>}
                </div>}
                {aegi && (
                  <div className="pg-preview-body">
                    {team.length === 0 ? <p className="pg-dt-none">AEGI 시나리오 없음</p> : (
                      <table className="pg-sc-table pg-pick">
                        <thead><tr><th /><th>ID</th><th>시나리오</th><th>위협 유형</th><th>상태</th><th>SaaS 경로</th><th>메모</th></tr></thead>
                        <tbody>
                          {(baseAll ? team : team.slice(0, 10)).flatMap(t => {
                            const on = openId === t.id
                            const row = (
                              <tr key={t.id} className={on ? 'is-open' : ''} onClick={() => setOpenId(on ? null : t.id)}>
                                <td>{on ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}</td>
                                <td><code>{t.id}</code></td>
                                <td className="pg-sc-name"><button type="button" className="pg-pick-btn" aria-expanded={on}>{t.name}</button></td>
                                <td>{t.types.join(', ')}</td><td>{t.status}</td><td>{t.saasPath.map(v => (v === 'external' ? '회사 밖' : saasName(v))).join(' → ')}</td><td>{store.notes[t.id] ? '있음' : ''}</td>
                              </tr>
                            )
                            if (!on) return [row]
                            return [row, (
                              <tr key={`${t.id}-open`} className="pg-open-row"><td colSpan={7}>
                                <div className="pg-open">
                                  <div className="pg-open-cols">
                                    <div className="pg-open-main">
                                      {/* 이름, 설명 = CSV 에 사람이 쓴 칸(actor, trigger, expected_result). 경로 글에서 낱말로 고르던 이름은 뺌(QA 12/1 C1~C3) */}
                                      <ScenarioOrbRow slots={teamSlots(t, picked)} names={[t.actor]} texts={[undefined, t.trigger, t.expected]} />
                                      {t.lack && <p className="pg-open-lack">직접 권한 없음: {t.lack}</p>}
                                    </div>
                                    <div className="pg-open-side">
                                      {noteBox(t.id)}
                                      <div className="pg-actions"><button type="button" className="ex-btn primary" onClick={() => fromTeam(t, picked)}>이 시나리오로 작성</button></div>
                                    </div>
                                  </div>
                                  <details className="pg-open-path">
                                    <summary>전체 경로 {parsePath(t.path).filter(x => x.kind === 'node').length}단계</summary>
                                    <ScenarioPath path={t.path} />
                                  </details>
                                </div>
                              </td></tr>
                            )]
                          })}
                        </tbody>
                      </table>
                    )}
                    {team.length > 10 && <div className="pg-actions"><button type="button" className="ex-btn" onClick={() => setBaseAll(!baseAll)}>{baseAll ? '접기' : `전체 ${team.length}건`}</button></div>}
                    {cases.length > 0 && (
                      <section className="pg-cases" aria-label="공개 사례">
                        <h4>공개 사례 <b>{cases.length}</b></h4>
                        <table className="pg-sc-table pg-pick">
                          <thead><tr><th /><th>사례</th><th>출처</th><th>메모</th></tr></thead>
                          <tbody>
                            {cases.flatMap(d => {
                              const on = openId === d.id
                              const m = CASE_META[d.id]
                              const row = (
                                <tr key={d.id} className={on ? 'is-open' : ''} onClick={() => setOpenId(on ? null : d.id)}>
                                  <td>{on ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}</td>
                                  <td className="pg-sc-name"><button type="button" className="pg-pick-btn" aria-expanded={on}>{d.title}</button></td>
                                  <td>{m?.by ?? ''}</td><td>{store.notes[d.id] ? '있음' : ''}</td>
                                </tr>
                              )
                              if (!on) return [row]
                              return [row, (
                                <tr key={`${d.id}-open`} className="pg-open-row"><td colSpan={4}>
                                  <div className="pg-open">
                                    <div className="pg-open-cols">
                                      <div className="pg-open-main">
                                        <ScenarioOrbRow slots={defToSlots(d)} names={m?.names} texts={m?.steps} />
                                        {m && <p className="pg-open-src">출처: {m.by} <a className="scb-link" href={m.url} target="_blank" rel="noreferrer">출처 보기</a></p>}
                                      </div>
                                      <div className="pg-open-side">
                                        {noteBox(d.id)}
                                        <div className="pg-actions"><button type="button" className="ex-btn primary" onClick={() => fromExample(d)}>이 사례로 작성</button></div>
                                      </div>
                                    </div>
                                  </div>
                                </td></tr>
                              )]
                            })}
                          </tbody>
                        </table>
                      </section>
                    )}
                  </div>
                )}
              </div>
            )
          })()}
          </>}
        </section>
      )}

      {view === 'detail' && (() => {
        const def = store.scenarios.find(d => d.id === detailId)
        if (!def) return <p className="pg-preview-note">시나리오 없음</p>
        const check = store.checks[def.id]
        const t = techByKey(placeOf(def))
        /** 팀 시나리오면 원문(주체, 시작 행동, 기대 결과)을 그림 글로 */
        const team = def.basis === '팀 시나리오' ? TEAM_SCENARIOS.find(x => def.source?.startsWith(`${x.id} `)) : undefined
        return (
          <ScenarioDetail
            title={def.title} path={sentence(def)} orb={<ScenarioOrbRow slots={defToSlots(def)} names={team ? [team.actor] : undefined} texts={team ? [undefined, team.trigger, team.expected] : undefined} />} cellLabel={t ? techLabel(t) : undefined}
            desc={def.desc} memo={def.memo} source={def.source ? `${basisLabel(def.basis)}: ${def.source}` : undefined}
            check={check} steps={stepText(def)} stamp={stamp} changed={changedText(check)} handling={handling} note={noteBox(def.id)} go={go}
            onBack={() => { setView('mine'); setTabRaw('matrix'); setCell(placeOf(def) ?? null) }}
            onRun={() => runCheck([def.id])} onEdit={() => open(def)} onDelete={() => removeDef(def, () => setView('mine'))}
          />
        )
      })()}

      {view === 'scenario' && (
        <section className="pg-main pg-editor-page">
          <div className="pg-box" aria-label="시나리오 작성">
            <div className="pg-editor-head">
              <button type="button" className="ex-btn" onClick={() => backToMine()}>← 매트릭스</button>
              {(() => { const t = techByKey(chosenTech); return t ? <span className="pg-preview-tag is-light">{techLabel(t)}</span> : null })()}
              <label className="pg-title-label" htmlFor="pg-title">제목</label>
              <input id="pg-title" className="pg-title-input" value={draft.title} onChange={e => edit({ title: e.target.value })} aria-label="시나리오 제목" />
            </div>
            {draft.source && <p className="pg-detail">{basisLabel(draft.basis)}: {draft.source}</p>}
            <ScenarioChain key={draft.id} slots={slots} base={baseSlots} setSlots={setSlots} saasList={saasList} />
            <div className="pg-chain-foot">
              <label className="pg-cond">설명 (선택)
                <textarea className="pg-memo pg-desc" value={draft.desc ?? ''} onChange={e => edit({ desc: e.target.value })} rows={3} placeholder="배경, 중간 단계, 전제" />
              </label>
              <label className="pg-cond">조건 (선택)
                <input type="text" className="pg-memo" value={slots.condition} onChange={e => setSlots({ ...slots, condition: e.target.value })} placeholder="퇴사 예정, 회사 IP 밖, 여러 사람 사용 스레드" />
              </label>
              <label className="pg-techs">
                <span className="pg-techs-q">기법</span>
                <select value={chosenTech ?? ''} onChange={e => { setManualCell(true); edit({ cell: e.target.value || undefined }) }} disabled={!slots.action && !draft.cell}>
                  {!chosenTech && <option value="">원 선택 후 제안</option>}
                  {suggested.length > 0 && <optgroup label="원 값 기준 제안">{suggested.map(({ tech }) => <option key={techKey(tech)} value={techKey(tech)}>{techLabel(tech)}</option>)}</optgroup>}
                  {COLUMNS.map(c => <optgroup key={c.id} label={c.name}>{TECHNIQUES.filter(t => t.col === c.id).map(t => <option key={techKey(t)} value={techKey(t)}>{t.name}</option>)}</optgroup>)}
                </select>
              </label>
              {slots.action && suggested.length === 0 && <p className="pg-detail">판 밖: 자기 권한만 쓰는 길(SaaS 하나 안의 설정). 수단 재선택 필요</p>}
            </div>
            <div className="pg-actions">
              <button type="button" className="ex-btn primary" onClick={save}>저장</button>
              <span className="pg-detail">{complete ? '저장 후 매트릭스, 시나리오 목록에서 검사 실행' : '경로 미완성 상태 저장 가능, 검사는 끝 원까지 선택 후'}</span>
              {store.scenarios.some(s => s.id === draft.id) && <button type="button" className="ex-btn" onClick={() => removeDef(draft, () => backToMine())}>삭제</button>}
            </div>
            <details className="pg-examples">
              <summary>참고 예시 {EXAMPLES.length}</summary>
              <ul>
                {EXAMPLES.map(def => (
                  <li key={def.id}>
                    <span className={`pg-case-basis${def.basis === '실제 사례' ? ' is-case' : ''}`}>{basisLabel(def.basis)}</span>
                    <b>{def.title}</b>
                    <span className="pg-detail">{def.source}</span>
                    <button type="button" className="ex-btn" onClick={() => fromExample(def)}>예시 적용</button>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </section>
      )}
    </main>
  )
}
