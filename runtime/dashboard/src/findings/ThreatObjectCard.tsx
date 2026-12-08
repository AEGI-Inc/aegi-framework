import { Fragment, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { X } from 'lucide-react'
import ProviderLogo from '../ProviderLogo'
import OpenInSaasButton from '../links/OpenInSaasButton'
import { openInSaasLink } from '../links/openInSaas'
import { useObjectDetail } from '../data/detail'
import { providerLabel } from '../semantic-graph/nodeInsight'
import { shownKind } from '../utils/objectPhrase'
import { providerLogoId } from './providers'
import type { GraphStoreV2 } from '../model/graph'

/** 카드 기본 폭과 최소 크기(2026-12-07 시안 A). 높이는 내용에 맞추고, 손잡이로 바꾸면 그 높이를 쓴다 */
const DEFAULT_WIDTH = 380
const MIN_SIZE = { w: 300, h: 160 }
/** 그래프 칸 가장자리와 띄우는 거리 */
const EDGE = 8
/** 목록 줄 수. 넘으면 마지막 줄에 「외 n개」 */
const LIST_MAX = 5

export interface ObjectBasic {
  label: string
  values: string[]
  /** 이름표 아래에 적는 수와 단위. 「2개」, 「11곳」 */
  total?: { count: number; unit: string }
}

/**
 * 카드에 보이는 기본 정보(2026-12-07 시안 A). 관계에서 확인한 값만 쓴다.
 * 이름(제목과 다른 실제 이름), 위치, 소속, 소유자, 하위 항목. 하위 항목은 1개여도, 소속은 2곳부터 수를 적는다
 */
export function objectBasics(graph: GraphStoreV2, key: string): ObjectBasic[] {
  const obj = graph.objectsByKey.get(key)
  if (!obj) return []
  const out = graph.outgoingRelationsByObject.get(key) ?? []
  const inc = graph.incomingRelationsByObject.get(key) ?? []
  const nameOf = (k: string) => {
    const o = graph.objectsByKey.get(k)
    return String(o?.fixture_meta?.display_name ?? o?.canonical.properties?.name ?? k)
  }
  const list = (keys: string[], unit: string) => {
    const names = keys.map(nameOf)
    return names.length > LIST_MAX ? [...names.slice(0, LIST_MAX), `외 ${names.length - LIST_MAX}${unit}`] : names
  }
  const title = nameOf(key)
  const rows: ObjectBasic[] = []
  const realName = obj.canonical.properties?.name
  if (typeof realName === 'string' && realName && realName !== title && !title.endsWith(`/${realName}`)) rows.push({ label: '이름', values: [realName] })
  const parent = out.find(r => r.relationType === 'contained_in')
  if (parent) rows.push({ label: '위치', values: [nameOf(parent.targetKey)] })
  const orgs = [...new Set(out.filter(r => r.relationType === 'member_of').map(r => r.targetKey))]
  if (orgs.length) rows.push({ label: '소속', values: list(orgs, '곳'), total: orgs.length > 1 ? { count: orgs.length, unit: '곳' } : undefined })
  const owner = out.find(r => r.relationType === 'owned_by')
  if (owner) rows.push({ label: '소유자', values: [nameOf(owner.targetKey)] })
  const children = [...new Set(inc.filter(r => r.relationType === 'contained_in').map(r => r.sourceKey))]
  if (children.length) rows.push({ label: '하위 항목', values: list(children, '개'), total: { count: children.length, unit: '개' } })
  return rows
}

/** 고른 노드 옆 자리. 점 오른쪽(left)과 점 왼쪽 끝(before) 후보를 같이 준다 */
function placeNear(stage: HTMLElement): { left: number; before: number; top: number } {
  const box = stage.getBoundingClientRect()
  const dot = stage.querySelector<HTMLElement>('.tpg-node.is-selected .tpg-dot')
  if (!dot) return { left: EDGE, before: EDGE, top: EDGE }
  const r = dot.getBoundingClientRect()
  return { left: r.right - box.left + 18, before: r.left - box.left - 18, top: r.top - box.top - 40 }
}

export interface ThreatObjectCardProps {
  graph: GraphStoreV2
  objectKey: string
  /** 그래프와 카드를 담는 칸. 카드 자리와 크기는 이 칸 안으로 맞춘다 */
  stageRef: RefObject<HTMLElement | null>
  onClose: () => void
  /** 「Cross-SaaS Graph에서 보기」: 그 객체를 고른 채 Cross-SaaS Graph 를 연다 */
  onOpenInGraph?: () => void
}

/**
 * 탐지 경로 그래프에서 객체를 누르면 그 노드 옆에 뜨는 카드(2026-12-07 시안 A).
 * 전체 이름과 기본 정보만 보이고, 더 볼 것은 Cross-SaaS Graph 로 넘긴다. 오른쪽 아래 손잡이로 크기를 바꾼다.
 */
export default function ThreatObjectCard({ graph, objectKey, stageRef, onClose, onOpenInGraph }: ThreatObjectCardProps) {
  const baseObj = graph.objectsByKey.get(objectKey)
  const { detail: objDetail } = useObjectDetail(objectKey, baseObj)
  const obj = objDetail?.object ?? baseObj
  const basics = useMemo(() => objectBasics(graph, objectKey), [graph, objectKey])
  const link = useMemo(() => (obj ? openInSaasLink(obj, graph.objectsByKey) : null), [obj, graph])
  const [size, setSize] = useState<{ w: number; h?: number }>({ w: DEFAULT_WIDTH })
  const [anchor, setAnchor] = useState<{ left: number; before: number; top: number } | null>(null)
  const [bounds, setBounds] = useState({ w: 1200, h: 800 })
  const [cardHeight, setCardHeight] = useState(0)
  const cardRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; w: number; h: number } | null>(null)

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    setSize({ w: DEFAULT_WIDTH })
    setBounds({ w: stage.clientWidth, h: stage.clientHeight })
    setAnchor(placeNear(stage))
  }, [objectKey, stageRef])

  // 높이를 내용에 맞출 때는 그린 뒤의 높이로 그래프 칸 아래로 넘치지 않게 위로 올린다
  useLayoutEffect(() => {
    const shown = cardRef.current?.offsetHeight ?? 0
    if (shown !== cardHeight) setCardHeight(shown)
  })

  if (!obj || !anchor) return null
  const name = String(obj.fixture_meta?.display_name ?? obj.canonical.properties?.name ?? objectKey)
  const kind = `${providerLabel(obj.canonical.provider)} ${shownKind(obj) || obj.catalog_ref?.provider_term || obj.canonical.object_type}`
  const width = Math.min(size.w, bounds.w - EDGE * 2)
  const height = size.h === undefined ? undefined : Math.min(size.h, bounds.h - EDGE * 2)
  // 오른쪽 자리가 모자라면 점 왼쪽에 둔다(점을 가리지 않게)
  const leftSide = anchor.before - width
  const left = anchor.left + width + EDGE > bounds.w && leftSide >= EDGE ? leftSide : Math.max(EDGE, Math.min(anchor.left, bounds.w - width - EDGE))
  const top = Math.max(EDGE, Math.min(anchor.top, bounds.h - (height ?? cardHeight) - EDGE))

  const onGripDown = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation()
    drag.current = { x: event.clientX, y: event.clientY, w: width, h: cardRef.current?.offsetHeight ?? MIN_SIZE.h }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onGripMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return
    setSize({
      w: Math.min(bounds.w - left - EDGE, Math.max(MIN_SIZE.w, drag.current.w + event.clientX - drag.current.x)),
      h: Math.min(bounds.h - top - EDGE, Math.max(MIN_SIZE.h, drag.current.h + event.clientY - drag.current.y)),
    })
  }
  const onGripUp = () => { drag.current = null }

  return (
    <div
      ref={cardRef}
      className="toc-card"
      role="dialog"
      aria-label={name}
      style={{ left, top, width, height, maxHeight: bounds.h - EDGE * 2 }}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <header className="toc-head">
        <span className="toc-logo" aria-hidden="true"><ProviderLogo provider={providerLogoId(obj.canonical.provider)} /></span>
        <div className="toc-title">
          <strong>{name}</strong>
          <small>{kind}</small>
        </div>
        <button type="button" className="toc-close" aria-label="닫기" onClick={onClose}><X size={15} strokeWidth={2} /></button>
      </header>

      {basics.length > 0 && (
        <div className="toc-body">
          <dl className="toc-kv">
            {basics.map(row => (
              <Fragment key={row.label}>
                <dt>
                  {row.label}
                  {row.total && <small className="toc-count">{row.total.count}<span className="toc-unit">{row.total.unit}</span></small>}
                </dt>
                <dd>
                  {row.values.length > 1
                    ? <ul className="toc-list">{row.values.map(value => <li key={value}>{value}</li>)}</ul>
                    : row.values[0]}
                </dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}

      {(onOpenInGraph || link) && (
        <footer className="toc-foot">
          {onOpenInGraph && <button type="button" className="toc-more" onClick={onOpenInGraph}>Cross-SaaS Graph에서 보기</button>}
          {link && <OpenInSaasButton link={link} />}
        </footer>
      )}
      <span
        className="toc-grip"
        role="separator"
        aria-label="크기 조절"
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onPointerCancel={onGripUp}
      />
    </div>
  )
}
