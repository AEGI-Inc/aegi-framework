import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { FindingV2 } from '../model/findingV2'
import AnswerBody from '../assistant/AnswerBody'
import AssistantThinking from '../assistant/AssistantThinking'
import { ChatFailure, runKgConversation, type RemoteTools } from '../assistant/chatClient'
import { getConversation, openConversation, setActiveTurnId, updateTurns } from '../assistant/conversationStore'
import AssistantMarkdown from '../assistant/AssistantMarkdown'
import { citationNumbers, citedEvidence } from '../assistant/answerText'
import { useLastRemediation } from './lastRemediation'
import { remediationView, type RemediationView } from './remediationAnswer'
import { REASON_LABEL, REMEDIATION_COLUMNS, STRUCTURE_LABEL } from '../assistant/remediationShape'
import { ASSISTANT_ERRORS } from '../assistant/errors'
import type { KgContext } from '../assistant/kgTools'
import type { ToolProgress } from '../assistant/toolProgress'
import { emptySelection, type WorkspaceContext } from '../assistant/workspace'
import { QUESTION_LIMIT } from '../assistant/plan'
import { structureAdvice } from './structureAdvice'
import '../assistant/assistant.css'

/** 단추 질문. 담당자가 적은 맥락은 그 아래 줄에 붙인다 */
const BASE_QUESTION = '이 위협의 조치를 추천해 줘.'
const CONTEXT_LABEL = '담당자 맥락:'
const NO_MODEL = 'AI 모델이 연결되지 않아 조치를 추천할 수 없습니다.'
const STOPPED = '응답을 중지했습니다.'

/**
 * 위협 상세 AI 조치 칸(2026-12-05, 탐지 경로 그래프 아래). 정해진 조치를 보이지 않고, 단추를 누르면 AI 가
 * threat_remediation 도구로 경로와 엔진 조치 후보를 읽어 업무 자동화를 지키는 조치를 추천한다(task remediation, server/assistant/remediationCheck.ts 검사).
 * 질문과 답은 AI 창과 같은 대화 저장소에 남는다. 이어서 묻기는 AI 창을 그 답에서 연다.
 * 답의 조치 표는 번호 붙은 표로 그린다. 번호는 탐지 경로 그래프에서 그 조치가 끊는 선의 「조치 n」과 같다(2026-12-06 시안 A)
 * 칸 맨 위의 구조 개선 한 줄은 AI 없이 코드가 위협이 생긴 길로 고른다(structureAdvice.ts, 2026-12-06 이슈 #591 시안 A)
 */
export default function AiRemediation({ finding, context, remote, onContinue }: {
  finding: FindingV2
  /** AI 창과 같은 조회 범위. focus 와 workspace 는 이 칸이 정한다 */
  context: Omit<KgContext, 'focus' | 'workspace'>
  remote?: RemoteTools
  /** AI 창 열기. 고른 답은 대화 저장소의 활성 답으로 먼저 정해 둔다 */
  onContinue: () => void
}) {
  const saved = useLastRemediation(finding.id)
  const structure = useMemo(() => structureAdvice(finding, context.graph), [finding, context.graph])
  const view = useMemo(() => saved?.turn.answer && saved.turn.result ? remediationView(saved.turn.answer, saved.turn.result.evidence) : null, [saved])
  const ids = useMemo(() => saved?.turn.result?.evidence.map(e => e.id) ?? [], [saved])
  const numbers = useMemo(() => citationNumbers(saved?.turn.answer ?? '', ids), [saved, ids])
  const cited = saved?.turn.result ? citedEvidence(saved.turn.answer, saved.turn.result.evidence).length : 0
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [tools, setTools] = useState<ToolProgress[]>([])
  const [message, setMessage] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])

  const run = async () => {
    if (busy) return
    const controller = new AbortController(); request.current = controller
    const extra = text.trim()
    const question = extra ? `${BASE_QUESTION}\n${CONTEXT_LABEL} ${extra}` : BASE_QUESTION
    const focus = { findingId: finding.id }
    const workspace: WorkspaceContext = { page: 'Threat', selection: { ...emptySelection(), findingIds: [finding.id] } }
    setBusy(true); setTools([]); setMessage('')
    const timer = setTimeout(() => controller.abort(), 150_000)
    try {
      const reply = await runKgConversation(question, [], { ...context, focus, workspace }, controller.signal, {
        task: 'remediation', remote,
        onToolProgress: progress => {
          if (request.current === controller && !controller.signal.aborted) setTools(previous => previous.some(t => t.id === progress.id) ? previous.map(t => t.id === progress.id ? progress : t) : [...previous, progress])
        },
      })
      if (request.current !== controller) return
      if (reply.fixture || !reply.result) { setMessage(NO_MODEL); return }
      // AI 창도 같은 대화에 이 답을 둔다. 번호는 저장된 대화의 마지막 번호 다음
      const result = reply.result
      const id = Math.max(0, getConversation().turns.map(t => t.id).reduce((m, v) => Math.max(m, v), -Infinity)) + 1
      updateTurns(previous => [...previous, { id, task: 'remediation', question, plan: reply.plan ?? { intent: 'conversation' }, contextFocus: focus, workspace, fixture: false, answer: result.answer, result, focus: result.focus }])
      setActiveTurnId(id)
    } catch (failure) {
      if (request.current !== controller) return
      setMessage(controller.signal.aborted ? ASSISTANT_ERRORS.model_timeout : failure instanceof ChatFailure ? ASSISTANT_ERRORS[failure.code] || ASSISTANT_ERRORS.model_unavailable : ASSISTANT_ERRORS.model_unavailable)
    } finally {
      clearTimeout(timer)
      if (request.current === controller) { request.current = null; setBusy(false); setTools([]) }
    }
  }
  const stop = () => { request.current?.abort(); request.current = null; setBusy(false); setTools([]); setMessage(STOPPED) }
  /** 이 답을 AI 창에서 이어 묻는다. 이전 대화의 답이면 그 대화를 지금 대화로 연다 */
  const proceed = () => {
    if (saved) {
      if (saved.conversationId !== getConversation().id) openConversation(saved.conversationId)
      setActiveTurnId(saved.turn.id)
    }
    onContinue()
  }

  const md = (text: string, lead = false) => <AssistantMarkdown text={text} evidenceIds={ids} numbers={numbers} onCitation={proceed} lead={lead} />
  const answered = !busy && saved?.turn.result

  return (
    <section className="fd-ai-fix" aria-labelledby="fd-ai-fix-title">
      <div className="fd-ai-fix-head">
        <h3 id="fd-ai-fix-title">AI 조치 방법 추천</h3>
        {answered && (
          <div className="fd-ai-fix-tools">
            {view && !!cited && <button type="button" className="fd-ai-fix-more" onClick={proceed}>근거 {cited}개</button>}
            <button type="button" className="fd-ai-fix-more" onClick={proceed}>이어서 묻기</button>
          </div>
        )}
      </div>
      {/* 왼쪽 이름 칸, 오른쪽 내용(2026-12-07 시안 A). 구조 개선 권고는 AI 없이, AI 조치 추천은 입력칸과 답 */}
      {structure && (
        <div className="fd-ai-fix-row fd-ai-fix-structure">
          <div className="fd-ai-fix-label">{STRUCTURE_LABEL}</div>
          <div className="fd-ai-fix-cell"><strong>{structure.action}</strong><p>{structure.text}</p></div>
        </div>
      )}
      <div className="fd-ai-fix-row">
        <div className="fd-ai-fix-label">AI 조치 추천</div>
        <div className="fd-ai-fix-cell">
      <div className="fd-ai-fix-ask">
        <textarea rows={1} value={text} maxLength={QUESTION_LIMIT} disabled={busy} placeholder="AI에게 이 위협의 조치 방법을 물어보세요" aria-label="AI 조치 담당자 맥락"
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void run() } }} />
        {busy
          ? <button type="button" className="fd-ai-fix-run" onClick={stop}>중지</button>
          : <button type="button" className="fd-ai-fix-run" onClick={() => void run()}>AI 조치 추천</button>}
      </div>
      {busy && <div className="fd-ai-fix-answer"><AssistantThinking tools={tools} /></div>}
      {!busy && message && <p className="fd-ai-fix-message" role="status">{message}</p>}
      {answered && (view
        ? <RemediationTable view={view} md={md} />
        : <div className="fd-ai-fix-answer">
          <AnswerBody answer={saved.turn.answer!} evidence={saved.turn.result!.evidence} graph={context.graph}
            onCitation={proceed} onOpenEvidence={proceed} onOpenGraph={proceed} />
        </div>)}
        </div>
      </div>
    </section>
  )
}

/** 결론, 번호 붙은 조치 표, 선정 근거. 번호는 탐지 경로 그래프의 「조치 n」과 같다 */
function RemediationTable({ view, md }: { view: RemediationView; md: (text: string, lead?: boolean) => ReactNode }) {
  return (
    <div className="fd-ai-fix-body">
      {view.lead && md(view.lead, true)}
      <table className="fd-ai-fix-table">
        <thead><tr><th>번호</th>{REMEDIATION_COLUMNS.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {view.rows.map(row => (
            <tr key={row.n}>
              <td><span className="fd-ai-fix-num">{row.n}</span></td>
              <td className="is-action">{md(row.action)}</td>
              <td>{md(row.target)}</td>
              <td className="is-count">{md(row.people)}</td>
              <td>{md(row.impact)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {view.reason && (
        <dl className="fd-ai-fix-notes">
          <dt>{REASON_LABEL}</dt><dd>{md(view.reason)}</dd>
        </dl>
      )}
      {view.rest && <div className="fd-ai-fix-rest">{md(view.rest)}</div>}
    </div>
  )
}
