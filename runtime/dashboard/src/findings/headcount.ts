import type { ThreatHeadcountV2 } from '../model/findingV2'

/**
 * 화면 인원 글자(2026-11-20 결정). 누구나는 숫자에 넣지 않고 「8명과 설문 응답자」처럼 붙인다. 값은 엔진 headcount 그대로.
 * everyone 은 누구나를 들어온 길로 부르는 이름(everyone.ts, 2026-12-02)
 */
export function headcountText(h: ThreatHeadcountV2, everyone = '누구나'): string {
  return h.everyone ? (h.people ? `${h.people}명과 ${everyone}` : everyone) : `${h.people}명`
}

/** 인원 글자 뒤 주격 조사. 「8명이」, 「8명과 설문 응답자가」. 누구나 이름은 모두 모음으로 끝난다 */
export const subjectParticle = (text: string): string => (text.endsWith('명') ? '이' : '가')
