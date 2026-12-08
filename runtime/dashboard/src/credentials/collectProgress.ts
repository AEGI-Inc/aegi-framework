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
