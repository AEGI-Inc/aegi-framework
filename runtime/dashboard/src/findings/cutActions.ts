// 엔진 조치 후보(cuts)의 조치 종류 이름과 조치 문장. 조치 종류는 엔진이 간선 종류와 양 끝 노드 종류로 정한다(cuts.ts remedyOf, 2026-12-02 결정).
// 위협 상세는 조치를 정해 보이지 않는다. AI 조치 도구(assistant/remediationTools.ts)와 시나리오 매트릭스가 쓴다(2026-12-05)
import type { ThreatCutHopV2 } from '../model/findingV2'

const CUT_TITLE: Record<string, (at: ThreatCutHopV2, name: (k: string) => string) => string> = {
  'remove-member': (at, n) => `${n(at.to)} 구성원에서 ${n(at.from)} 제외`,
  'reduce-grant': (at, n) => `${n(at.from)}의 ${n(at.to)} 권한 축소`,
  'caller-identity': (at, n) => `${n(at.from)}의 실행 신원 ${n(at.to)} 교체`,
  'fixed-identity': (at, n) => `${n(at.from)} 작성자 실행 전환`,
  'change-destination': (at, n) => `${n(at.from)}의 목적지 ${n(at.to)} 변경`,
  'remove-credential': (at, n) => `${n(at.to)} 내 ${n(at.from)} 폐기, 재발급`,
  'make-private': (at, n) => `${n(at.to)} 비공개 전환`,
  'disable-account': (at, n) => `${n(at.from)} 계정 비활성화`,
  'limit-condition': (at, n) => `${n(at.to)} 규칙 조건에서 본인이 고칠 수 있는 값 제외`,
}

/** 조치 종류 이름. 모르는 코드는 권한 축소로 읽는다(엔진 remedyOf 의 기본값) */
export const CUT_ACTION: Record<string, string> = {
  'remove-member': '구성원 제외',
  'reduce-grant': '권한 축소',
  'caller-identity': '실행 신원 교체',
  'fixed-identity': '작성자 실행 전환',
  'change-destination': '목적지 변경',
  'remove-credential': '자격증명 재발급',
  'make-private': '비공개 전환',
  'disable-account': '계정 비활성화',
  'limit-condition': '규칙 조건 수정',
  'limit-callers': '호출 제한',
}

export const cutActionName = (action: string): string => CUT_ACTION[action] ?? CUT_ACTION['reduce-grant']

/** 실행 신원으로 쓰는 자격증명은 「X의 Y 폐기, 재발급」, 자원에 든 자격증명(범위 간선, from 자격증명, to 담은 자원)은 「자원 내 자격증명 폐기, 재발급」 */
export const cutTitle = (at: ThreatCutHopV2, action: string, name: (k: string) => string): string =>
  action === 'limit-callers' ? `${name(at.to)} 호출 제한`
    : action === 'remove-credential' && at.kind === '실행 신원' ? `${name(at.from)}의 ${name(at.to)} 폐기, 재발급`
      : (CUT_TITLE[action] ?? CUT_TITLE['reduce-grant'])(at, name)
