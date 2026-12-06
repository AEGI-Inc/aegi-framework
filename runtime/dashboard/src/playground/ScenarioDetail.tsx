import { useState, type ReactNode } from 'react'
import { ArrowLeft, Scissors } from 'lucide-react'
import HandlingBadge from '../handling/HandlingBadge'
import type { ThreatHandling } from '../model/handling'
import type { CheckRec } from './playgroundStore'
import { complianceHash } from '../compliance/findingCompliance'
import type { FrameworkId } from '../compliance/frameworkModel'

/**
 * 시나리오 상세 화면(12/1 다시 짬). 담당자가 검사로 알고 싶은 것 순서대로:
 *   0 무슨 시나리오인지 → 원 그림(누가, 무엇을 통해, 어디에). 목록 펼침에 있던 그림을 상세 머리로 옮김
 *   1 이 일이 지금 우리 회사에서 일어날 수 있는지 → 답(노출 N곳 / 찾은 경로 없음 / 판단 불가)
 *   2 어디서, 누가, 어떤 자료에 → 노출된 곳 표 하나(줄 = 연동 지점, 레퍼런스: Vanta, Drata 테스트 상세의 실패 대상 표)
 *   3 어디를 막으면 되는지 → 표의 「막는 방법」 칸, 한 조치로 여러 곳이 끊기면 답 아래 한 줄
 *   4 지난번보다 늘었는지 → 오른쪽 검사 이력
 * 그림은 뺌: 1곳이면 답 문장에 이름을 이어 쓰고, 여러 곳이면 표가 그림보다 읽기 쉬움(같은 위협을 그림, 차단 상자, 목록에서 세 번 말하던 것)
 * 검사 과정 숫자는 담당자용이 아니라 접힌 「판정 근거」로
 */
export interface StepText { cell: string; who: string; via: string; asset: string; col: string; whoName: string; pointName: string }
type Hit = NonNullable<CheckRec['groups']>[number]

interface Props {
  title: string
  path: string
  /** 시나리오 그림(누가, 무엇을 통해, 어디에 원). 팀 시나리오면 시작 행동과 기대 결과 글까지 */
  orb?: ReactNode
  cellLabel?: string
  desc?: string
  memo?: string
  source?: string
  check?: CheckRec
  steps: StepText
  stamp: (iso: string) => string
  changed?: string
  handling: Map<string, ThreatHandling>
  note: ReactNode
  go: (hash: string) => void
  onBack: () => void
  onRun: () => void
  onEdit: () => void
  onDelete: () => void
}

const EVENT_OBJECTS = 20
const SHOW_ROWS = 10
const STATUS_TEXT: Record<string, string> = { fail: '위반', pass: '충족', unknown: '확인 불가', manual: '수동 확인', org_policy: '조직 정책', not_collected: '미수집' }
const cutKey = (cut: string) => cut.replace(/\s*\([^)]*차단\)\s*$/, '').replace(/^막는 곳:\s*/, '').replace(/^권장 조치:\s*/, '')
/** 위협 제목에서 「<지점> … 경유 」 앞부분을 떼어 대상과 유형만 */
const afterVia = (title: string) => title.replace(/^.*? 경유 /, '')

export default function ScenarioDetail(p: Props) {
  const c = p.check
  const hits = c?.groups ?? []
  const points = groupByPoint(hits)
  const top = c?.kind === 'yes' ? topCut(hits) : null
  const loss = p.steps.col === 'accountability_loss'
  const [all, setAll] = useState(false)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const eventBtn = (hs: Hit[]) => {
    const objs = [...new Set(hs.flatMap(h => h.objs ?? []))].slice(0, EVENT_OBJECTS)
    return objs.length > 0 ? <button type="button" className="ex-btn" onClick={e => { e.stopPropagation(); p.go(`#event-board?objects=${encodeURIComponent(objs.join(','))}&days=7`) }}>이벤트</button> : null
  }
  const badge = !c ? '미검사' : c.kind === 'yes' ? `노출 ${points.length || c.threats}곳` : c.kind === 'no' ? '찾은 경로 없음' : '판단 불가'
  /** 답 문장: 1곳이면 실제 이름을 이어 씀(누가 → 연동 지점 → 자료), 여러 곳이면 수 */
  const answer = (): string => {
    if (!c) return '검사 실행 시 이 회사 엔진 위협 목록 대조'
    if (c.kind === 'no') return noReason(c.funnel, p.steps)
    if (c.kind === 'unknown') return c.need?.text ?? c.why ?? '판단할 데이터 없음'
    if (points.length === 1) {
      const g = points[0]
      return [loss ? '' : peopleOf(g), `${g.name}(${g.type})`, loss ? '실행 기록의 실제 호출자 누락' : targetsOf(g)].filter(Boolean).join(' → ')
    }
    return verdict(c, p.steps, points.length)
  }

  return (
    <section className="pg-sd" aria-label="시나리오 상세">
      <div className="pg-sd-bar">
        <button type="button" className="ex-btn" onClick={p.onBack}><ArrowLeft size={14} aria-hidden="true" />매트릭스</button>
        {p.cellLabel && <span className="pg-sd-cell">{p.cellLabel}</span>}
        <span className="pg-board-gap" />
        <button type="button" className="ex-btn primary" onClick={p.onRun}>{c ? '다시 검사' : '검사 실행'}</button>
        <button type="button" className="ex-btn" onClick={p.onEdit}>수정</button>
        <button type="button" className="ex-btn" onClick={p.onDelete}>삭제</button>
      </div>
      <h2 className="pg-sd-title">{p.title}</h2>
      {p.orb && <div className="pg-sd-orb">{p.orb}</div>}

      <div className={`pg-sd-answer is-${c?.kind ?? 'none'}`}>
        <div className="pg-sd-a">
          <span className="pg-sd-badge">{badge}</span>
          <p>{answer()}</p>
        </div>
        {top && <p className="pg-sd-cutline"><Scissors size={15} aria-hidden="true" /><b>{top.key}</b> 조치 시 위협 {hits.length}건 중 {top.count}건 함께 차단</p>}
      </div>

      <div className="pg-sd-cols">
        <div className="pg-sd-main">
          {c?.kind === 'yes' && <>
            <h3 className="pg-sd-h">노출된 곳 {points.length}</h3>
            <table className="pg-sd-tbl">
              <thead>
                <tr><th>연동 지점</th><th>{loss ? '기록' : '누가'}</th><th>{loss ? '대상' : '어떤 자료'}</th><th>막는 방법</th><th>처리</th><th /></tr>
              </thead>
              <tbody>
                {(all ? points : points.slice(0, SHOW_ROWS)).flatMap(g => {
                  const h0 = g.hits[0]
                  const on = openRow === g.name
                  const cut = g.hits.find(h => h.cut)?.cut
                  const row = (
                    <tr key={g.name} className={`pg-sd-tbl-row${on ? ' is-open' : ''}`} onClick={() => setOpenRow(on ? null : g.name)}>
                      <td><b>{g.name}</b><small>{g.type}{g.hits.length > 1 ? `, 위협 ${g.hits.length}건` : ''}</small></td>
                      <td>{loss ? '실제 호출자 누락' : peopleOf(g) || '대상자 판정 없음'}</td>
                      <td>{targetsOf(g)}</td>
                      <td>{cut ? cutKey(cut) : '엔진 조치 없음'}</td>
                      <td>
                        {g.hits.some(h => h.occ === '발생') && <span className="pg-sd-occ">실제 발생</span>}
                        {h0.fp && <HandlingBadge state={p.handling.get(h0.fp)?.state ?? 'new'} />}
                      </td>
                      <td className="pg-sd-tbl-act">
                        {h0.id && <button type="button" className="ex-btn" onClick={e => { e.stopPropagation(); p.go(`#threat?finding=${encodeURIComponent(h0.id!)}`) }}>위협 상세</button>}
                        {eventBtn(g.hits)}
                      </td>
                    </tr>
                  )
                  if (!on) return [row]
                  return [row, (
                    <tr key={`${g.name}-open`} className="pg-sd-tbl-open"><td colSpan={6}>
                      <ul>
                        {g.hits.map((h, i) => (
                          <li key={i}>
                            <b>{afterVia(h.sample)}</b>
                            {!loss && h.pn?.length ? <span>대상자: {h.pn.join(', ')}{h.starts > h.pn.length ? ` 외 ${h.starts - h.pn.length}명` : ''}</span> : null}
                            {h.tn?.length ? <span>자료: {h.tn.join(', ')}{h.targets > h.tn.length ? ` 외 ${h.targets - h.tn.length}개` : ''}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </td></tr>
                  )]
                })}
              </tbody>
            </table>
            {points.length > SHOW_ROWS && <button type="button" className="pg-sd-more" onClick={() => setAll(!all)}>{all ? '접기' : `전체 ${points.length}곳 보기`}</button>}
            {!!c.more && <p className="pg-sd-note">외 위협 {c.more}건은 Threat 화면에서 확인</p>}
          </>}
          {c?.kind === 'no' && <>
            {c.near ? <>
              <h3 className="pg-sd-h">엔진이 찾은 다른 경로</h3>
              <p className="pg-sd-note">「{c.near.stage}」 조건 직전까지 맞은 위협의 {c.near.what}</p>
              <ul className="pg-sd-near-saas">
                {c.near.bySaas.map(x => <li key={x.saas}><b>{x.n}</b><span>{x.saas}</span></li>)}
              </ul>
              {c.near.rows.length > 0 && (
                <table className="pg-sd-tbl">
                  <thead><tr><th>연동 지점</th><th>엔진이 잡은 대상</th></tr></thead>
                  <tbody>{c.near.rows.map((r, i) => <tr key={i}><td><b>{r.point}</b></td><td>{r.to}</td></tr>)}</tbody>
                </table>
              )}
              <p className="pg-sd-note">시나리오 대상과 다른 SaaS 이면 조건 수정 대상 또는 엔진 위협 범위 밖 경로. 회사 안전의 뜻 아님</p>
            </> : <p className="pg-sd-note">이 칸의 엔진 위협 없음. 회사 안전의 뜻 아님</p>}
            <div className="pg-sd-next"><button type="button" className="ex-btn" onClick={p.onEdit}>시나리오 수정</button></div>
          </>}
          {c?.kind === 'unknown' && c.need && (
            <div className="pg-sd-next">
              {c.need.saas
                ? <button type="button" className="ex-btn primary" onClick={() => p.go('#adapters')}>Adapters에서 수집 연결 확인</button>
                : <button type="button" className="ex-btn primary" onClick={p.onEdit}>시나리오 수정</button>}
            </div>
          )}
          {!c && <p className="pg-sd-note">검사 결과 없음</p>}
        </div>

        <aside className="pg-sd-side">
          {c && (
            <div className="pg-sd-box">
              <h4>검사 이력</h4>
              <ul className="pg-sd-hist">
                <li><b>{p.stamp(c.at)}</b><span>{badge}</span></li>
                {c.prev && <li><b>{p.stamp(c.prev.at)}</b><span>{p.changed ? p.changed.replace(/^변경, 이전 /, '') : '같은 결과'}</span></li>}
              </ul>
            </div>
          )}
          <div className="pg-sd-box">{p.note}</div>
          {c?.kind === 'yes' && !!c.comp?.items.length && <div className="pg-sd-box"><h4>관련 기준 항목 {c.comp.items.length}</h4><Compliance comp={c.comp} go={p.go} /></div>}
          {c?.funnel && (
            <details className="pg-sd-box">
              <summary>판정 근거</summary>
              <p className="pg-sd-note">시나리오 조건: {p.path}</p>
              <Funnel f={c.funnel} steps={p.steps} compact />
            </details>
          )}
          {(p.desc || p.memo || p.source) && (
            <details className="pg-sd-box">
              <summary>시나리오 원문</summary>
              {p.desc && <p className="pg-sd-desc">{p.desc}</p>}
              {p.memo && <p className="pg-sd-desc">조건: {p.memo}</p>}
              {p.source && <p className="pg-sd-src">{p.source}</p>}
            </details>
          )}
        </aside>
      </div>
    </section>
  )
}

/** 지점의 대상자 이름: 3명 + 외 N명 */
function peopleOf(g: { hits: Hit[] }): string {
  const people = [...new Set(g.hits.flatMap(h => h.pn ?? []))]
  const total = Math.max(people.length, g.hits.reduce((n, h) => Math.max(n, h.starts), 0))
  if (!people.length) return total ? `대상자 ${total}명` : ''
  return names(people, total)
}

/** 지점의 자료 이름: 2개 + 외 N개 */
function targetsOf(g: { hits: Hit[] }): string {
  const list = [...new Set(g.hits.flatMap(h => h.tn ?? []))]
  const total = Math.max(list.length, g.hits.reduce((n, h) => n + h.targets, 0))
  if (!list.length) return `자료 ${total}개`
  const shown = list.slice(0, 2).join(', ')
  return total > 2 ? `${shown} 외 ${total - 2}개` : shown
}

/** 이름 몇 개 + 외 N명 */
function names(list: string[], total: number): string {
  const shown = list.slice(0, 3).join(', ')
  const rest = Math.max(0, Math.max(total, list.length) - Math.min(3, list.length))
  return rest ? `${shown} 외 ${rest}명` : shown
}

/** 판정 문장(명사형 문어체) */
function verdict(c: CheckRec, t: StepText, points: number): string {
  const via = `${t.pointName} ${points}곳 경유`
  if (t.col === 'accountability_loss') return `${t.pointName} ${points}곳 실행 기록의 실제 호출자 누락`
  const who = c.starts ? `${t.whoName} ${c.starts}명의 ` : ''
  if (t.col === 'data_exfiltration') return `${who}${via} 회사 자료 ${c.targets}개 외부 전송 가능`
  if (t.col === 'privilege_escalation') return `${who}${via} 자료 ${c.targets}개 상위 권한 사용 가능`
  return `${who}${via} 권한 밖 자료 ${c.targets}개 접근 가능`
}

/** 맞은 위협에 가장 많이 걸린 조치 지점. 같은 글의 조치 지점을 가진 위협이 2건 이상일 때만 */
function topCut(hits: Hit[]): { key: string; count: number; point: string } | null {
  const m = new Map<string, { key: string; count: number; point: string }>()
  for (const h of hits) {
    if (!h.cut) continue
    const key = cutKey(h.cut)
    const g = m.get(key) ?? { key, count: 0, point: h.name }
    g.count++
    m.set(key, g)
  }
  const best = [...m.values()].sort((a, b) => b.count - a.count)[0]
  return best && best.count >= 2 ? best : null
}

function groupByPoint(hits: Hit[]): Array<{ name: string; type: string; hits: Hit[] }> {
  const m = new Map<string, { name: string; type: string; hits: Hit[] }>()
  for (const h of hits) {
    const g = m.get(h.name) ?? { name: h.name, type: h.type, hits: [] }
    g.hits.push(h)
    m.set(h.name, g)
  }
  return [...m.values()].sort((a, b) => b.hits.length - a.hits.length)
}

function Compliance({ comp, go }: { comp: CheckRec['comp']; go: (hash: string) => void }) {
  if (!comp) return <p className="pg-sd-note">재검사 시 연결</p>
  if (!comp.loaded) return <p className="pg-sd-note">설정 점검 판정 결과 없음, 컴플라이언스 판정 이력 필요</p>
  if (comp.items.length === 0) return <p className="pg-sd-note">위협 객체에 걸린 설정 점검 없음</p>
  const byCheck = new Map<string, { check: string; text: string; object: string; status: string; items: typeof comp.items }>()
  for (const it of comp.items) {
    const g = byCheck.get(it.check) ?? { check: it.check, text: it.checkText, object: it.object, status: it.status, items: [] }
    g.items.push(it)
    byCheck.set(it.check, g)
  }
  return (
    <ul className="pg-sd-checks">
      {[...byCheck.values()].map(g => (
        <li key={g.check}>
          <div><span className={`pg-vd-cs is-${g.status}`}>{STATUS_TEXT[g.status] ?? g.status}</span> <b>{g.text}</b></div>
          <small>「{g.object}」 점검 {g.check}</small>
          <div className="pg-vd-chips">
            {g.items.map(it => (
              <button key={`${it.framework}:${it.controlId}`} type="button" className="pg-vd-chipbtn" title={it.title}
                onClick={() => go(complianceHash({ framework: it.framework as FrameworkId, controlId: it.controlId }))}>
                {it.label} {it.controlId}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}

function Funnel({ f, steps, compact }: { f: NonNullable<CheckRec['funnel']>; steps: StepText; compact?: boolean }) {
  const list: Array<{ num?: string; n: number | null; label: string }> = [
    { n: f.cell, label: `「${steps.cell}」 칸의 엔진 위협` },
    { num: '1', n: f.who, label: f.who === null ? '추적성 상실은 대상자 판정 없음' : steps.who },
    { num: '2', n: f.via, label: steps.via },
    { num: '3', n: f.target, label: f.target === null ? '대상 조건 없음' : steps.asset },
  ]
  return (
    <ol className={`pg-sd-funnel${compact ? ' is-compact' : ''}`}>
      {list.map((s, i) => {
        const zero = s.n === 0 && (i === 0 || (list[i - 1].n ?? 1) > 0)
        return (
          <li key={i} className={zero ? 'is-zero' : ''}>
            <b>{s.n === null ? '건너뜀' : `${s.n}건`}</b>
            <span>{s.num ? `${s.num} ` : ''}{s.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

function noReason(f: CheckRec['funnel'], t: StepText): string {
  if (!f) return '맞는 엔진 위협 없음'
  if (f.cell === 0) return `이 회사 엔진 위협 중 「${t.cell}」 칸에 놓이는 위협 없음`
  if (f.who === 0) return `「${t.cell}」 엔진 위협 ${f.cell}건 중 ${t.whoName} 대상자 없음`
  if (f.via === 0) return `주체까지 맞는 엔진 위협 ${f.who ?? f.cell}건 중 「${t.via.replace(/^무엇을 통해: /, '')}」에 맞는 것 없음`
  return `연동 지점까지 맞는 엔진 위협 ${f.via}건 중 「${t.asset.replace(/^어디에: /, '')}」에 해당하는 대상 없음`
}
