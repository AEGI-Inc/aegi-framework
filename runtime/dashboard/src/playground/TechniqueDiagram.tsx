import { Bot, FileText, FolderLock, Globe, KeyRound, Link2, Lock, PenLine, Plug, ScrollText, User, UserRound, type LucideIcon } from 'lucide-react'
import ProviderLogo from '../ProviderLogo'
import { providerLogoId, providerName } from '../findings/providers'

/**
 * 기법 그림. Explorer 원 그래프(OrbGraph)와 같은 말: 원 + 아이콘(또는 SaaS 로고) + 짧은 이름.
 * 그림 틀은 위협 유형마다 다름: 비인가 접근, 권한 상승 = 막힌 직접 길과 열린 우회 길 / 데이터 반출 = 회사 경계를 넘는 화살표 / 추적성 상실 = 여러 사람이 한 신원으로 모임.
 * 가운데 강조 원 = 기법(연동 지점). example 이 있으면 원에 이 회사 실제 객체(이름, SaaS 로고). 기본 탐지 위협이나 시나리오 결과에서 옴
 * 화살표 이름 = aegi-knowledge relation_types.yaml 관계(방향이 그림과 반대면 ←). 온톨로지 관계가 없는 연결은 엔진 간선 이름(명세 3절)이나 같은 사람 연결(identity)
 */
type Orb = { x: number; y: number; icon: LucideIcon; name: string; key?: boolean; r?: number; saas?: string; real?: string }
/** 그림을 채우는 실제 객체(이름, SaaS). 출발(사람), 연동 지점, 끝(대상) */
export type DiagramFill = { start?: { name: string; saas?: string }; key?: { name: string; saas?: string }; end?: { name: string; saas?: string } }
/** rel = 관계 이름(영어 정본), ko = 뜻 */
type Label = { rel?: string; back?: boolean; ko: string }
type Edge = { a: number; b: number; label?: Label; bad?: boolean }

const W = 640
const H = 200
const KEY: Record<string, { icon: LucideIcon; name: string }> = {
  auto: { icon: Bot, name: '봇, 자동화' },
  app: { icon: Plug, name: '연동 앱' },
  cred: { icon: KeyRound, name: '보관된 토큰' },
  link: { icon: Link2, name: '계정 연결' },
}
const L = (ko: string, rel?: string, back?: boolean): Label => ({ ko, rel, back })
/** 비인가 접근, 권한 상승의 우회 길: 출발(사람) → [앞 원] → 기법 원 → [뒤 원] → 끝 */
const VIA: Record<string, { pre?: { icon: LucideIcon; name: string; label: Label }; post?: { icon: LucideIcon; name: string; label: Label }; enter: Label; exit: Label }> = {
  auto: { enter: L('호출자', 'triggered_by', true), exit: L('봇 계정 실행', 'runs_as') },
  app: { enter: L('앱 사용 권한', 'has_role_on'), exit: L('앱 계정 동작', 'acts_as') },
  cred: { pre: { icon: FolderLock, name: '문서, 금고', label: L('열람 권한', 'has_role_on') }, enter: L('보관 위치', 'contained_in', true), exit: L('토큰 권한', 'has_role_on') },
  link: { post: { icon: UserRound, name: '다른 SaaS 계정', label: L('테넌트 신뢰(SSO, 연합)', 'trusts') }, enter: L('같은 사람 연결'), exit: L('계정 권한', 'has_role_on') },
}
const DE_IN: Record<string, Label> = { auto: L('자료 변경 시 호출', 'triggered_by', true), app: L('앱 열람 권한', 'has_role_on', true) }
const AL_IN: Record<string, Label> = { auto: L('호출자', 'triggered_by', true), app: L('앱 사용 권한', 'has_role_on'), cred: L('토큰 사용'), link: L('연합 계정 공동 사용') }

function layout(col: string, id: string, ex: DiagramFill | null): { orbs: Orb[]; edges: Edge[]; top?: { label: string; blocked: boolean }; fence?: boolean } {
  const k = KEY[id] ?? KEY.auto
  const S = { saas: ex?.start?.saas, real: ex?.start?.name }
  const K = { saas: ex?.key?.saas, real: ex?.key?.name }
  const E = { saas: ex?.end?.saas, real: ex?.end?.name }
  if (col === 'data_exfiltration') {
    return {
      fence: true,
      orbs: [{ x: 80, y: 110, icon: FileText, name: '회사 자료', ...S }, { x: 300, y: 110, icon: k.icon, name: k.name, key: true, ...K }, { x: 560, y: 110, icon: Globe, name: '회사 밖', ...E }],
      edges: [{ a: 0, b: 1, label: DE_IN[id] }, { a: 1, b: 2, label: L('회사 밖 전송', '데이터 흐름'), bad: true }],
    }
  }
  if (col === 'accountability_loss') {
    const who = { auto: '봇', app: '앱', cred: '토큰 주인', link: '서비스 계정' }[id] ?? ''
    return {
      orbs: [
        { x: 70, y: 40, icon: User, name: '', r: 18 }, { x: 70, y: 90, icon: User, name: '', r: 18 }, { x: 70, y: 140, icon: User, name: '여러 사람', r: 18 },
        { x: 320, y: 105, icon: k.icon, name: k.name, key: true, ...K }, { x: 560, y: 105, icon: ScrollText, name: `로그 실행자: ${who}`, ...E },
      ],
      edges: [{ a: 0, b: 3 }, { a: 1, b: 3, label: AL_IN[id] }, { a: 2, b: 3 }, { a: 3, b: 4, label: L('실행자 기록'), bad: true }],
    }
  }
  const v = VIA[id] ?? VIA.auto
  const end: Orb = col === 'privilege_escalation' ? { x: 570, y: 130, icon: PenLine, name: '상위 권한', ...E } : { x: 570, y: 130, icon: Lock, name: '권한 밖 대상', ...E }
  const mids: Array<{ icon: LucideIcon; name: string; key?: boolean; label?: Label }> = []
  if (v.pre) mids.push({ ...v.pre })
  mids.push({ icon: k.icon, name: k.name, key: true, label: v.pre ? v.enter : (v.post ? v.post.label : v.enter) })
  if (v.post) mids.push({ icon: v.post.icon, name: v.post.name })
  const xs = mids.map((_, i) => 70 + ((570 - 70) / (mids.length + 1)) * (i + 1))
  const orbs: Orb[] = [{ x: 70, y: 130, icon: User, name: '사람', ...S }, ...mids.map((m, i) => ({ x: xs[i], y: 130, icon: m.icon, name: m.name, key: m.key, ...(m.key ? K : {}) })), end]
  const edges: Edge[] = orbs.slice(1).map((_, i) => ({ a: i, b: i + 1, label: i === orbs.length - 2 ? v.exit : mids[i]?.label, bad: i === orbs.length - 2 }))
  return { orbs, edges, top: col === 'privilege_escalation' ? { label: '직접 권한: 읽기', blocked: false } : { label: '직접 권한 없음', blocked: true } }
}

export default function TechniqueDiagram({ col, id, example }: { col: string; id: string; example: DiagramFill | null }) {
  const { orbs, edges, top, fence } = layout(col, id, example)
  const rad = (o: Orb) => o.r ?? (o.key ? 30 : 24)
  const start = orbs[0], end = orbs[orbs.length - 1]
  return (
    <div className="pg-tdg" role="img" aria-label={`기법 그림: ${orbs.map(o => o.name).filter(Boolean).join(', ')}`}>
      <div className="pg-tdg-box" style={{ width: W, height: H }}>
        <svg className="pg-tdg-lines" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <marker id="pg-tdg-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
          </defs>
          {fence && <rect className="pg-tdg-fence" x={16} y={30} width={430} height={150} rx={10} />}
          {top && <path className={top.blocked ? 'pg-tdg-top is-blocked' : 'pg-tdg-top'} d={`M${start.x} ${start.y - rad(start)} L${start.x} 34 L${end.x} 34 L${end.x} ${end.y - rad(end) - 2}`} markerEnd={top.blocked ? undefined : 'url(#pg-tdg-arrow)'} />}
          {edges.map((e, i) => {
            const a = orbs[e.a], b = orbs[e.b]
            const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1
            const ra = rad(a) + 2, rb = rad(b) + 4
            return <line key={i} className={e.bad ? 'pg-tdg-edge is-bad' : 'pg-tdg-edge'} x1={a.x + dx / len * ra} y1={a.y + dy / len * ra} x2={b.x - dx / len * rb} y2={b.y - dy / len * rb} markerEnd="url(#pg-tdg-arrow)" />
          })}
        </svg>
        {fence && <span className="pg-tdg-fence-label" style={{ left: 28, top: 36 }}>회사</span>}
        {top && <span className={`pg-tdg-top-label${top.blocked ? ' is-blocked' : ''}`} style={{ left: (start.x + end.x) / 2, top: 22 }}>{top.blocked ? '✕ ' : ''}{top.label}</span>}
        {edges.filter(e => e.label).map((e, i) => {
          const a = orbs[e.a], b = orbs[e.b]
          const l = e.label!
          return <span key={i} className={`pg-tdg-edge-label${e.bad ? ' is-bad' : ''}`} style={{ left: (a.x + b.x) / 2, top: (a.y + b.y) / 2 - 36 }}>{l.rel && <code>{l.back ? '← ' : ''}{l.rel}</code>}<span>{l.ko}</span></span>
        })}
        {orbs.map((o, i) => {
          const I = o.icon
          const r = rad(o)
          return (
            <span key={i} className={`pg-tdg-orb${o.key ? ' is-key' : ''}`} style={{ left: o.x, top: o.y }}>
              <span className="pg-tdg-dot" style={{ width: r * 2, height: r * 2 }}>
                {o.saas ? <ProviderLogo provider={providerLogoId(o.saas)} /> : <I aria-hidden="true" />}
              </span>
              {o.name && <span className="pg-tdg-name" style={{ top: r + 6 }}>{o.real ? <><span className="pg-tdg-real" title={o.real}>{o.real}</span><small>{o.name}{o.saas ? `, ${providerName(o.saas)}` : ''}</small></> : <>{o.name}{o.saas && <small>{providerName(o.saas)}</small>}</>}</span>}
            </span>
          )
        })}
      </div>
    </div>
  )
}
