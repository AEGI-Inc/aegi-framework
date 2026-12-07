// AI 조치 답을 화면 조치 행으로 읽는다. 답의 조치 표 줄마다 인용한 근거에서 조치 후보와 경로 단계를 찾아,
// 탐지 경로 그래프에서 그 조치가 끊는 선을 고른다(2026-12-06).
import type { AssistantEvidence } from '../assistant/types'
import type { FindingV2, ThreatCutHopV2 } from '../model/findingV2'
import type { ThreatPathLayout } from './threatPathModel'
import { splitLead } from '../assistant/answerText'
import { REASON_LABEL, REMEDIATION_COLUMNS } from '../assistant/remediationShape'

const CITE = /T\d+-E\d+/g
const REASON_LINE = new RegExp(`^\\s*\\*\\*${REASON_LABEL}[:：]?\\*\\*\\s*`)

export interface RemediationRow {
  n: number
  action: string
  target: string
  people: string
  impact: string
  /** 이 조치가 끊는 간선. 인용한 조치 후보의 간선, 없으면 인용한 경로 단계 */
  hops: ThreatCutHopV2[]
}

export interface RemediationView {
  lead: string
  rows: RemediationRow[]
  reason?: string
  /** 표와 선정 근거 줄 밖의 본문 */
  rest: string
}

const cellsOf = (line: string) => line.trim().replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim())
const bare = (text: string) => text.replace(/\*/g, '').replace(/\s+/g, ' ').trim()
const hopOf = (value: unknown): ThreatCutHopV2 | undefined => {
  const v = value as Partial<ThreatCutHopV2> | undefined
  return v && typeof v.from === 'string' && typeof v.to === 'string' ? { kind: String(v.kind ?? ''), from: v.from, to: v.to } : undefined
}

/** 조치 표가 없는 답(옛 답, 추천할 것이 없는 답)은 null. 그런 답은 AI 창과 같은 본문으로 보인다 */
export function remediationView(answer: string, evidence: readonly AssistantEvidence[]): RemediationView | null {
  const split = splitLead(answer)
  const lines = (split ? split.rest : answer).split('\n')
  const byId = new Map(evidence.map(e => [e.id, e]))
  let start = -1, end = -1
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.trim().startsWith('|') || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) continue
    const header = cellsOf(lines[i]!).map(bare)
    if (header.length !== REMEDIATION_COLUMNS.length || REMEDIATION_COLUMNS.some((h, k) => h !== header[k])) continue
    start = i
    end = i + 2
    while (end < lines.length && lines[end]!.trim().startsWith('|')) end++
    break
  }
  // 머리 줄만 있는 표는 조치 표가 아니다
  if (start < 0 || end === start + 2) return null
  const rows: RemediationRow[] = lines.slice(start + 2, end).map((line, index) => {
    const cells = cellsOf(line)
    // 끊는 선은 조치, 대상, 차단 인원 칸의 인용만 본다. 업무 영향 칸은 유지되는 자동화를 인용한다(검사기와 같은 구분)
    const cited = [...new Set(cells.slice(0, 3).flatMap(c => c.match(CITE) ?? []))].flatMap(id => byId.get(id) ?? [])
    const candidates = cited.filter(e => e.data?.role === 'candidate')
    const candidateHops = candidates.flatMap(e => (Array.isArray(e.data?.edges) ? e.data!.edges as unknown[] : []).flatMap(h => hopOf(h) ?? []))
    const stepHops = cited.filter(e => e.data?.role === 'step').flatMap(e => hopOf(e.data) ?? [])
    return {
      n: index + 1,
      action: cells[0] ?? '',
      target: cells[1] ?? '',
      people: cells[2] ?? '',
      impact: cells[3] ?? '',
      hops: candidateHops.length ? candidateHops : stepHops,
    }
  })
  let reason: string | undefined
  const rest = [...lines.slice(0, start), ...lines.slice(end)].filter(line => {
    if (REASON_LINE.test(line)) { reason = line.replace(REASON_LINE, '').trim(); return false }
    return true
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { lead: split?.lead ?? '', rows, reason, rest }
}

/**
 * 그래프 선마다 그 선을 끊는 조치 번호. 경로 단계는 같은 선, 사람이 들어오는 길(lead)의 간선은 그 사람의 진입 선에 단다.
 * 그림에 없는 사람(외 N명)은 「외 N명」 선에 단다
 */
export function remediationMarks(view: RemediationView | null, finding: FindingV2, layout: ThreatPathLayout): Map<string, number[]> {
  const marks = new Map<string, number[]>()
  if (!view) return marks
  const edges = new Set(layout.edges.map(e => e.id))
  const point = finding.threatPath?.point
  const add = (id: string, n: number) => {
    if (!edges.has(id)) return false
    const list = marks.get(id) ?? []
    if (!list.includes(n)) marks.set(id, [...list, n])
    return true
  }
  for (const row of view.rows) {
    for (const hop of row.hops) {
      if (add(`${hop.from}|${hop.to}`, row.n)) continue
      if (hop.from === '*') { for (const e of layout.edges) if (e.to === hop.to) add(e.id, row.n); continue }
      for (const s of finding.threatSubjects ?? []) {
        const onLead = s.person === hop.from || (s.lead ?? []).some(h => h.from === hop.from && h.to === hop.to)
        if (onLead && point && !add(`person:${s.person}|${point}`, row.n)) add(`people-rest:actor|${point}`, row.n)
      }
    }
  }
  return marks
}
