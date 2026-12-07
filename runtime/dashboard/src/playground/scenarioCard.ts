import type { BlastMode } from '../detection/v2/blastRadius'
import type { FindingV2 } from '../model/findingV2'
import { cutOutcome, cutSentences } from './cutLines'
import type { GraphStoreV2 } from '../model/graph'
import { fingerprintOf } from '../exceptions/applyExceptions'
import type { ScenarioGraph } from '../scenario-builder/scenarioGraph'
import type { LeakPath, UsePath } from './playgroundSearch'
import { isExternal } from '../scenario-builder/saasLinks'
import { leakRows, tacticOf, useRows, type RowId, type TacticId } from './insiderMatrix'
import { leakHopTechnique, leakRecord, leakTechniques, stepRecords, stepTechniques, useTechniques } from './attackMap'

/** 시나리오 실행 결과의 경로 한 개를 카드로. 판정은 엔진 기준(pathRisk, 피해 범위)을 읽기만 한다 */

export const LEAK_LABEL: Record<BlastMode, string> = { token: '토큰 유출', account: '소유 계정 탈취' }
const LEVEL_LABEL: Record<string, string> = { admin: '관리', write: '쓰기', read: '읽기', use: '사용' }

/** rows: 이 단계의 AEGI 경유 종류(엔진 파생 단계 묶음) */
export interface StepView { key: string; techniques: string[]; records: string[]; rows: RowId[] }
export interface CutLine { title: string; action?: string; outcome: string; verified: boolean }
export interface Card {
  key: string
  nodes: string[]
  techniques: string[]
  threat: boolean
  grade?: string
  title: string
  assumption: string
  kind?: string
  impact: string
  people: string[]
  native?: string
  steps: StepView[]
  /** 같은 연동 지점을 판정한 엔진 위협. 조치 지점은 여기서, 처리 상태는 위협 목록의 같은 지문에서 읽는다 */
  finding?: { id: string; fingerprint: string; title: string; types: string[]; cuts: CutLine[] }
  credential?: { key: string; mode: BlastMode }
  /** 위협 유형(엔진 판정 유형 + 회사 밖 목적지) */
  tactics: TacticId[]
}

/** 엔진이 게시한 위협 가운데 이 경로의 연동 지점을 판정한 것. 대상까지 같은 위협, 조치 지점 있는 위협 우선 */
function matchFinding(graph: GraphStoreV2, findings: FindingV2[], nodes: string[]): Card['finding'] {
  const target = nodes[nodes.length - 1]
  const onPath = new Set(nodes.slice(1))
  const rank = (f: FindingV2) => Number(f.threatPath!.target === target || (f.threatTargets ?? []).includes(target)) * 2 + Number(!!f.threatCuts?.length)
  const hit = findings.filter(f => f.ruleId === 'threat-v2' && f.threatPath && onPath.has(f.threatPath.point)).sort((a, b) => rank(b) - rank(a))[0]
  if (!hit) return undefined
  return { id: hit.id, fingerprint: fingerprintOf(hit), title: hit.title, types: hit.threatHeadline?.types ?? [...new Set((hit.threatSubjects ?? []).flatMap(x => x.types))], cuts: cutSentences(hit, graph).map(c => ({ title: c.title, action: c.action, outcome: cutOutcome(c), verified: c.verified })) }
}

export function cardFromUse(sg: ScenarioGraph, findings: FindingV2[], p: UsePath): Card {
  const e = p.effects[0]
  const nodes = p.steps.map(s => s.key)
  const start = nodes[0]
  const target = nodes[nodes.length - 1]
  const finding = e ? matchFinding(sg.graph, findings, nodes) : undefined
  const rows = useRows(sg, p)
  const tactics = new Set<TacticId>()
  for (const x of p.effects) { const t = tacticOf(x.kind); if (t) tactics.add(t) }
  if (e && (isExternal(sg, target) || sg.engine.ix.has(target, 'Endpoint'))) tactics.add('data_exfiltration')
  for (const n of finding?.types ?? []) { const t = tacticOf(n); if (t) tactics.add(t) }
  return {
    key: p.key,
    nodes,
    techniques: useTechniques(sg, p),
    threat: !!e,
    grade: p.score ? `${p.score.grade} ${p.score.total}` : undefined,
    title: e ? `${e.kind}: ${e.what}` : `${sg.name(start)} 출발, ${sg.name(nodes[nodes.length - 1])} 도달`,
    assumption: `${sg.name(start)} 권한으로 연동 사용`,
    kind: e?.kind,
    impact: e ? (e.action ? `${sg.name(nodes[nodes.length - 1])} ${e.action}` : e.what) : '직접 권한 초과 사용자 없음',
    people: e ? e.people.map(x => x.name) : [],
    native: e?.native,
    steps: p.steps.map((s, i) => ({ key: s.key, techniques: stepTechniques(sg, s), records: stepRecords(s), rows: rows[i] ?? [] })),
    finding,
    tactics: [...tactics],
  }
}

export function cardFromLeak(sg: ScenarioGraph, p: LeakPath): Card {
  const target = p.hops[p.hops.length - 1].to
  const level = p.level ? `${LEVEL_LABEL[p.level]} 권한` : '도달'
  return {
    key: p.key,
    nodes: [p.credential, ...p.hops.map(h => h.to)],
    techniques: leakTechniques(p),
    threat: true,
    grade: p.certainty === 'confirmed' ? '확인' : '추정',
    title: `${LEAK_LABEL[p.mode]}: ${sg.name(target)} ${level}`,
    assumption: `${sg.name(p.credential)} ${LEAK_LABEL[p.mode]}`,
    impact: `${sg.name(target)} ${level} 획득`,
    people: [],
    steps: [
      { key: p.credential, techniques: [p.mode === 'token' ? 'T1528' : 'T1078.004'], records: ['토큰 인증 기록'], rows: [] },
      ...p.hops.map((h, i) => ({ key: h.to, techniques: [leakHopTechnique(h)].filter((x): x is string => !!x), records: [leakRecord(h)], rows: leakRows(p)[i + 1] ?? [] })),
    ],
    credential: { key: p.credential, mode: p.mode },
    tactics: isExternal(sg, target) ? ['unauthorized_access', 'data_exfiltration'] : ['unauthorized_access'],
  }
}
