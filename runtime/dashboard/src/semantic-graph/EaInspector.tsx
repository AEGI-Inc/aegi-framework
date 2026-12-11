import React, { useMemo, useState } from 'react'
import { ChevronDown, CircleHelp, Zap, X } from 'lucide-react'
import type { GraphStore, GraphStoreV2 } from '../model/graph'
import type { FindingV2 } from '../model/findingV2'
import { EA_RULE_LABEL, explainEaRow } from '../findings/eaExplain'
import { EaBrief } from '../findings/EaPath'
import { useEaRows } from '../data/effectiveAccessStore'
import EaCard from './EaCard'
import AiAskButton from '../assistant/AiAskButton'

interface EaInspectorProps {
  /** 고른 Effective Access 의 행 번호(effectiveAccessStore 의 색인 자리). 행 내용은 보이는 건만 받는다 */
  positions: ArrayLike<number>
  activeGraph: GraphStore | GraphStoreV2
  findings: FindingV2[]
  onClose: (event: React.MouseEvent<HTMLButtonElement>) => void
  onStop: (event: React.SyntheticEvent) => void
  onOpenThreat?: (findingId: string) => void
  onFocusObject?: (objectKey: string) => void
  belowToolbar?: boolean
  onAskSelection?: () => void
}

const EA_MEANING = '여러 권한과 동일인 연결을 이어 계산한 실제 접근'
/** 목록은 처음 이만큼만 그리고 「더 보기」로 이만큼씩 늘린다 */
const PAGE = 50

/**
 * Effective Access 선을 누르면 뜨는 상세. 판정과 물은 질문, 답 한 줄을 먼저 두고,
 * 경로 그림 안에 연동 · SaaS 가 바뀌는 자리 · 확인하지 못한 곳 · 조치 지점을 붙인다.
 * 선 하나에 결론이 여럿 묶였으면(같은 두 칸 사이) 결론마다 카드를 둔다. 많으면 50건씩만 그리고 받는다.
 */
export default function EaInspector({ positions, activeGraph, findings, onClose, onStop, onOpenThreat, onFocusObject, belowToolbar, onAskSelection }: EaInspectorProps) {
  const [shown, setShown] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const total = positions.length
  // 50건씩 따로 받아 그린다. 더 보기를 눌러도 앞 건들은 그대로 두고 새 건만 받는다
  const starts = useMemo(() => Array.from({ length: Math.ceil(Math.min(shown, total) / PAGE) }, (_, page) => page * PAGE), [shown, total])
  if (!total) return null

  return (
    <div className={`sz-inspector-float sz-edge-inspector sz-ea-inspector ${belowToolbar ? 'below-toolbar' : ''}`} onClick={onStop} onPointerDown={onStop} onWheel={onStop}>
      <div className="sz-inspector-header">
        <div className="sz-inspector-title">
          <div className="szi-ea-icon" aria-hidden="true"><Zap size={16} strokeWidth={2.2} /></div>
          <div>
            <h3>
              Effective Access
              <span className="szi-ea-help" title={EA_MEANING} aria-label={EA_MEANING} role="img"><CircleHelp size={14} strokeWidth={2} /></span>
            </h3>
            {total > 1 && <small>이 선에 묶인 Effective Access {total}건</small>}
          </div>
        </div>
        <div className="szi-head-actions">
          {onAskSelection && <AiAskButton subject="접근" onClick={onAskSelection} />}
          <button type="button" onClick={onClose} className="sz-close-btn" aria-label="닫기"><X size={16} strokeWidth={2} /></button>
        </div>
      </div>

      {total === 1 ? (
        <EaSingle positions={positions} activeGraph={activeGraph} findings={findings} onOpenThreat={onOpenThreat} onFocusObject={onFocusObject} />
      ) : (
        /* 여러 건이면 한 줄 목록만 두고, 누른 줄만 카드를 펼친다 */
        <section className="szi-ea-sec" aria-label="Effective Access 목록">
          {starts.map(start => (
            <EaListPage key={start} positions={positions} first={start} activeGraph={activeGraph} findings={findings}
              openId={openId} onOpen={setOpenId} onOpenThreat={onOpenThreat} onFocusObject={onFocusObject} />
          ))}
          {total > shown && (
            <button type="button" className="sz-edge-more" onClick={() => setShown(count => count + PAGE)}>{Math.min(PAGE, total - shown)}건 더 보기</button>
          )}
        </section>
      )}
    </div>
  )
}

type Shared = Pick<EaInspectorProps, 'activeGraph' | 'findings' | 'onOpenThreat' | 'onFocusObject'>

/** 한 건: 카드 하나를 바로 보인다 */
function EaSingle({ positions, activeGraph, findings, onOpenThreat, onFocusObject }: Shared & { positions: ArrayLike<number> }) {
  const one = useMemo(() => [positions[0]], [positions])
  const { rows, loading, error } = useEaRows(one)
  const x = useMemo(() => rows[0] ? explainEaRow(activeGraph, rows[0]) : null, [rows, activeGraph])
  if (!x) return <p className="szi-more-note" role="status">{error ? '불러오지 못했습니다' : loading ? '불러오는 중' : ''}</p>
  return (
    <EaCard x={x} label="Effective Access"
      finding={findings.find(f => f.ruleId === x.row.x_asked_by.rule_id)} onOpenThreat={onOpenThreat} onFocusObject={onFocusObject} />
  )
}

/** 목록의 한 쪽(50건). 행 내용을 받는 동안 「불러오는 중」, 실패하면 「불러오지 못했습니다」 */
function EaListPage({ positions, first, activeGraph, findings, openId, onOpen, onOpenThreat, onFocusObject }: Shared & {
  positions: ArrayLike<number>
  /** 이 쪽 첫 건의 전체 차례 */
  first: number
  openId: string | null
  onOpen: (id: string | null) => void
}) {
  const slice = useMemo(() => Array.from({ length: Math.min(PAGE, positions.length - first) }, (_, i) => positions[first + i]), [positions, first])
  const { rows, loading, error } = useEaRows(slice)
  const explained = useMemo(() => rows.map(row => explainEaRow(activeGraph, row)), [rows, activeGraph])
  return (
    <>
      {explained.map((x, i) => {
        const open = openId === x.row.id
        return (
          <div key={x.row.id} className={`szi-ea-item ${open ? 'is-open' : ''}`}>
            <button type="button" className="szi-sec-row is-ea" aria-expanded={open} onClick={() => onOpen(open ? null : x.row.id)}>
              <Zap size={13} strokeWidth={2} aria-hidden="true" />
              <span className="szi-ea-row">
                <span className="ea-card-top"><em className={`ea-level ${x.row.level}`}>{x.levelLabel}</em><span>{EA_RULE_LABEL[x.row.source.rule]}</span></span>
                <EaBrief chain={x.chain} sources={[x.source.name]} paths={1} />
              </span>
              <ChevronDown size={13} aria-hidden="true" className="szi-ea-chevron" />
            </button>
            {open && <EaCard x={x} label={`Effective Access ${first + i + 1}`}
              finding={findings.find(f => f.ruleId === x.row.x_asked_by.rule_id)} onOpenThreat={onOpenThreat} onFocusObject={onFocusObject} />}
          </div>
        )
      })}
      {loading && <p className="szi-more-note" role="status">불러오는 중</p>}
      {error && <p className="szi-more-note" role="status">불러오지 못했습니다</p>}
    </>
  )
}
