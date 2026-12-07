// AI 조치 답의 모양. 조치 표 칸, 차단 인원 값, 답 줄 이름. AI Worker 검사기(server/assistant/remediationCheck.ts)와
// 위협 상세 AI 조치 칸(findings/remediationAnswer.ts)이 같은 값을 쓴다(2026-12-06 용어 결정)

/** 조치 표 칸. 이 순서 그대로여야 한다 */
export const REMEDIATION_COLUMNS = ['조치', '대상', '차단 인원', '업무 영향'] as const
/** 재판정 값이 없는 줄의 차단 인원 글 */
export const NOT_RECHECKED = '미산정'
/** 표 아래 선정 근거 줄 이름 */
export const REASON_LABEL = '선정 근거'
/** AI 조치 칸 맨 위 구조 개선 줄 이름(findings/structureAdvice.ts). 위협 조치 도구도 같은 이름의 사실을 준다 */
export const STRUCTURE_LABEL = '구조 개선 권고'
/** 조치 줄이 모두 검사에서 빠졌을 때의 결론 */
export const NO_ACTION_LEAD = '적용 가능한 조치를 확정하지 못했습니다.'
/** 검사에서 뺀 줄 수를 선정 근거 줄 끝에 적는 글 */
export const droppedText = (n: number) => `규칙 위반으로 제외한 조치 ${n}건.`
