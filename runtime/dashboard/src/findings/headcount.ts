import type { GraphStoreV2 } from '../model/graph'
import type { ThreatHeadcountV2, ThreatSubjectV2 } from '../model/findingV2'

/**
 * 화면 인원 글자(2026-11-20 결정). 누구나는 숫자에 넣지 않고 「8명과 설문 응답자」처럼 붙인다. 값은 엔진 headcount 그대로.
 * everyone 은 누구나를 들어온 길로 부르는 이름(everyone.ts, 2026-12-02)
 */
export function headcountText(h: ThreatHeadcountV2, everyone = '누구나'): string {
  return h.everyone ? (h.people ? `${h.people}명과 ${everyone}` : everyone) : `${h.people}명`
}

/** 인원 글자 뒤 주격 조사. 「8명이」, 「8명과 설문 응답자가」. 누구나 이름은 모두 모음으로 끝난다 */
export const subjectParticle = (text: string): string => (text.endsWith('명') ? '이' : '가')

/**
 * 누구나(@everyone)를 들어온 길로 부른다(2026-12-02 결정).
 * 응답자 범위를 모르는 Google 설문(knowledge open_respondent_resources)은 설문 응답자,
 * 공개 배포 웹 앱 호출(Apps Script ANYONE, ANYONE_ANONYMOUS)은 웹 앱 접속자, 그 밖 공유(링크가 있는 모든 사용자, 익명 링크)는 링크가 있는 사용자.
 * 길이 둘 이상이면 모두 적는다. 길을 모르면 누구나
 */
export type EveryoneKind = 'form' | 'webapp' | 'link'

const LABEL: Record<EveryoneKind, string> = { form: '설문 응답자', webapp: '웹 앱 접속자', link: '링크가 있는 사용자' }
const ORDER: EveryoneKind[] = ['form', 'link', 'webapp']

/** 누구나가 처음 닿는 객체와 그 간선 종류로 길을 정한다. 설문은 응답, 호출은 웹 앱, 나머지 권한은 링크 공유 */
export function everyoneKindAt(entry: string, graph: GraphStoreV2, hopKind?: string): EveryoneKind {
  const obj = graph.objectsByKey.get(entry)
  if (obj?.canonical.object_type === 'Form') return 'form'
  if (hopKind === '호출' || obj?.canonical.interfaces?.includes('Automation')) return 'webapp'
  return 'link'
}

export function everyoneLabel(kinds: Iterable<EveryoneKind>): string {
  const set = new Set(kinds)
  const names = ORDER.filter(k => set.has(k)).map(k => LABEL[k])
  return names.length ? names.join(', ') : '누구나'
}

/**
 * 위협 사람 줄의 누구나가 들어온 길. 엔진 lead 의 첫 간선.
 * lead 가 없는 옛 게시 행은 진입 간선(entry)이 있으면 연동 지점(point)에 그 간선으로, 없으면 대상에 직접 공유로 본다
 */
export function threatEveryoneLabel(subjects: readonly ThreatSubjectV2[], point: string, target: string, graph: GraphStoreV2): string | undefined {
  const s = subjects.find(x => x.person === '@everyone')
  if (!s) return undefined
  const first = s.lead?.find(h => h.from === '@everyone')
  if (first) return everyoneLabel([everyoneKindAt(first.to, graph, first.kind)])
  return everyoneLabel([s.entry ? everyoneKindAt(point, graph, s.entry) : everyoneKindAt(target, graph)])
}
