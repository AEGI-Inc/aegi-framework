// 시나리오 매트릭스의 「막는 곳」 문장. 엔진 조치 후보(cuts)를 조치 문장으로 옮긴다.
// 위협 상세는 조치 지점을 보이지 않고 AI 조치로 바꿨다. 시나리오 매트릭스는 그대로 둔다(2026-12-05 결정)
import type { FindingV2 } from '../model/findingV2'
import type { GraphStoreV2 } from '../model/graph'
import { headcountText } from '../findings/headcount'
import { threatKeyName } from '../findings/threatV2'
import { cutActionName, cutTitle } from '../findings/cutActions'

/** 차단 인원 문장. 「차단 8/14명」, 「차단 5명/8명과 누구나」. 인원을 세지 않은 옛 게시 행은 적지 않는다 */
export function cutOutcome(c: { closes?: number; of: number; closedText?: string; ofText?: string }): string {
  if (c.closes === undefined) return ''
  const closed = c.closedText ?? `${c.closes}명`, of = c.ofText ?? `${c.of}명`
  return /^\d+명$/.test(closed) && /^\d+명$/.test(of) ? `차단 ${closed.slice(0, -1)}/${of}` : `차단 ${closed}/${of}`
}

/** 조치 지점을 계산하지 않은 이유. 조치 지점이 없는 위협과 가린다 */
export function cutsSkippedText(why: FindingV2['threatCutsSkipped']): string | undefined {
  if (why === 'budget') return '조치 지점 검증을 시간 상한으로 건너뛰었습니다'
  if (why === 'scale') return '데이터 규모가 커서 조치 지점을 계산하지 않았습니다'
  if (why === 'off') return '설정(AEGI_VERIFY_CUTS)에 따라 조치 지점을 계산하지 않았습니다'
  return undefined
}

export interface CutSentence {
  title: string
  action: string
  verified: boolean
  closes?: number
  of: number
  /** 차단 인원과 위협 인원 글자(엔진 closed, headcount). 「8명과 누구나」. 옛 게시 행에는 없다 */
  closedText?: string
  ofText?: string
}

/** 위협의 조치 후보를 엔진 순서(모두 막는 조합이 앞)대로 문장으로 */
export function cutSentences(f: FindingV2, graph: GraphStoreV2): CutSentence[] {
  const name = threatKeyName(graph, f.threatTargets ?? [], f.threatEveryone)
  const of = f.threatSubjects?.length ?? 0
  return (f.threatCuts ?? []).map(c => ({
    title: cutTitle(c.at, c.action, name),
    action: cutActionName(c.action),
    verified: c.verified,
    ...(c.closes !== undefined ? { closes: c.closes } : c.verified ? { closes: of } : {}),
    of: c.of ?? of,
    ...(c.closed && f.threatHeadcount ? { closedText: headcountText(c.closed, f.threatEveryone), ofText: headcountText(f.threatHeadcount, f.threatEveryone) } : {}),
  }))
}
