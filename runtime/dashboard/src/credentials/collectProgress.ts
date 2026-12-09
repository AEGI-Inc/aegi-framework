/** 수집기 출력에서 마지막 호출 줄(「✓ [okta] call-id — 제목: full, 3건 / 1쪽」, 계획 줄 「• [okta] …」). 앞 기호는 결과마다 다르다(✓ ◐ ✗ – •) */
export function lastCollectCall(lines: string[] | undefined): string | undefined {
  return [...(lines ?? [])].reverse().find(line => /^\s*\S?\s*\[[a-z0-9_-]+\]/.test(line))?.trim()
}

export interface FailedPublishEntry {
  provider: string
  stage: 'config' | 'log'
  reason: string
}

/**
 * 수집이 「완료」로 끝나도 일부 SaaS 는 정규화, 게시에 실패했을 수 있다(서버 결과의 failedProviders).
 * 화면에 한 줄씩 보일 문구를 만든다. 사유는 여러 줄 오류일 수 있어 한 줄로 접고 길이를 자른다.
 */
export function failedPublishLines(
  failed: FailedPublishEntry[] | undefined | null,
  nameOf: (provider: string) => string = p => p,
  maxReason = 160,
): string[] {
  return (failed ?? []).map(f => {
    const reason = String(f.reason ?? '').replace(/\s+/g, ' ').trim()
    const short = reason.length > maxReason ? `${reason.slice(0, maxReason - 1)}…` : reason
    const stage = f.stage === 'log' ? '로그' : '설정'
    return `${nameOf(f.provider)} ${stage}: ${short || '사유 없음'}`
  })
}

export interface TimeLimitedEntry {
  provider: string
  stage: 'config' | 'log'
  minutes: number
  doneCalls: number
  totalCalls: number
  notStartedCalls: number
  resume: boolean
}

/**
 * 시간 상한에 걸려 받은 데까지만 게시한 SaaS(서버 결과의 timeLimitedProviders)를 한 줄씩 만든다.
 * 「완료」로 끝나도 이 SaaS 는 덜 받았으므로, 다음 수집이 이어 받는지까지 알린다.
 */
export function timeLimitedLines(
  limited: TimeLimitedEntry[] | undefined | null,
  nameOf: (provider: string) => string = p => p,
): string[] {
  return (limited ?? []).map(t => {
    const stage = t.stage === 'log' ? '로그' : '설정'
    const notStarted = t.notStartedCalls > 0 ? ` (시작 못 한 호출 ${t.notStartedCalls}개)` : ''
    const next = t.resume ? '다음 수집에서 이어 받습니다' : '다음 수집은 처음부터 다시 받습니다'
    return `${nameOf(t.provider)} ${stage}: ${t.minutes}분 상한에서 멈춤, 호출 ${t.doneCalls}/${t.totalCalls}개 받음${notStarted}. ${next}`
  })
}
