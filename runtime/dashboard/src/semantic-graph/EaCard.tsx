import { useMemo, type ReactNode } from 'react'
import { ChevronRight, Zap } from 'lucide-react'
import type { GraphStore, GraphStoreV2 } from '../model/graph'
import type { FindingV2 } from '../model/findingV2'
import { EA_LEVEL_HINT, EA_LEVEL_LABEL, EA_RULE_LABEL, eaSourceNames, explainEaRow, type EaExplanation } from '../findings/eaExplain'
import EaPath, { EaBrief, EaLoadNote } from '../findings/EaPath'
import { useEaRows, type EaGroup } from '../data/effectiveAccessStore'

/**
 * 그래프 오른쪽 패널의 Effective Access 결론 한 장. 선 상세(EaInspector)와 항목 상세(개별 항목의 개요)가 같이 쓴다.
 * 판정 배지와 닿는 방식, 물은 질문, 답 한 줄, 경로 그림, 이 질문을 물은 Finding 순서다.
 */
export default function EaCard({ x, label, head, finding, onOpenThreat, onFocusObject, footer }: {
  x: EaExplanation
  label?: string
  /** 카드 위 회색 제목 칸 (여러 장일 때 번호 등) */
  head?: ReactNode
  finding?: FindingV2
  onOpenThreat?: (findingId: string) => void
  onFocusObject?: (objectKey: string) => void
  /** 맨 아래 덧붙일 단추 */
  footer?: ReactNode
}) {
  return (
    <section className={`ea-card ${head ? 'has-head' : ''}`} aria-label={label}>
      {head && <div className="ea-card-head">{head}</div>}
      <div className="ea-card-top">
        <span className={`ea-level ${x.row.level}`} title={EA_LEVEL_HINT[x.row.level]}>{x.levelLabel}</span>
        <span>{EA_RULE_LABEL[x.row.source.rule]}</span>
      </div>
      <p className="ea-card-q">{x.question}</p>
      <p className="ea-card-a">{x.how}.</p>
      {x.verdict && <p className={`ea-card-verdict ${x.row.level}`}>{x.verdict}</p>}

      <div className="ea-card-sec">
        <b>경로 <small>{x.saasTrail.length > 1 ? x.saasTrail.join(' → ') : `${x.saasTrail[0] ?? ''} 안`}</small></b>
        <EaPath path={x.path} onFocus={onFocusObject} />
      </div>

      {finding && (
        <button type="button" className="ea-finding-link" onClick={() => onOpenThreat?.(finding.id)} title="이 접근을 판정한 위협 보기">
          <b>{finding.id}</b>
          <span>{finding.title}</span>
        </button>
      )}
      {footer}
    </section>
  )
}

/**
 * 묶음(같은 판정, 닿는 방식, 대상) 목록. 같은 묶음은 한 줄로, 경로는 출발 → 도착과 거쳐 가는 곳만 적는다.
 * 묶음마다 첫 행만 받아 쓴다(묶음이 수천 개여도 받는 것은 보이는 줄의 첫 행뿐). 행 내용을 받는 동안 「불러오는 중」
 */
export function EaGroupRows({ graph, groups, onOpen, title }: {
  graph: GraphStore | GraphStoreV2
  groups: EaGroup[]
  onOpen?: (positions: number[]) => void
  title?: string
}) {
  const firsts = useMemo(() => groups.map(group => group.positions[0]), [groups])
  const { rows, loading, error } = useEaRows(firsts)
  const explained = useMemo(() => rows.length === groups.length ? rows.map(row => explainEaRow(graph, row)) : [], [rows, groups, graph])
  return (
    <>
      {groups.map((group, i) => {
        const x = explained[i]
        return (
          <button key={group.positions[0]} type="button" className="szi-sec-row is-ea" onClick={() => onOpen?.(group.positions)} title={title}>
            <Zap size={13} strokeWidth={2} aria-hidden="true" />
            <span className="szi-ea-row">
              <span className="ea-card-top"><em className={`ea-level ${group.level}`}>{EA_LEVEL_LABEL[group.level]}</em><span>{EA_RULE_LABEL[group.rule]}</span></span>
              {x ? <EaBrief chain={x.chain} sources={eaSourceNames(graph, group.sources)} paths={group.positions.length} />
                : <EaLoadNote loading={loading} error={error || (!loading && rows.length !== groups.length)} />}
            </span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        )
      })}
    </>
  )
}
