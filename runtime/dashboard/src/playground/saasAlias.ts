/**
 * 시나리오 SaaS 이름과 수집 데이터 provider 이름의 대응(12/1).
 * Gemini Enterprise 는 GCP 프로젝트 안에서 돌아 수집 데이터에는 gcp 로 들어온다(데이터 커넥터, 로그 등).
 * 그래서 시나리오의 「Gemini」 조건은 gcp 객체와 맞춘다.
 */
const ALIAS: Record<string, string[]> = { gemini: ['gemini', 'gcp'] }

/** 데이터의 provider p 가 시나리오 SaaS want 에 해당하는지 */
export const sameSaas = (p: string, want: string): boolean => (ALIAS[want] ?? [want]).includes(p)

/** 시나리오 SaaS want 의 데이터가 수집돼 있는지 */
export const hasSaas = (collected: Set<string>, want: string): boolean => (ALIAS[want] ?? [want]).some(x => collected.has(x))
