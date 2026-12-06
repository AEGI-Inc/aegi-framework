/**
 * 팀 시나리오 목록. 내부 시험 환경 시나리오는 공개 저장소에 넣지 않으므로 비어 있음
 */
export interface TeamScenario { id: string; name: string; saasPath: string[]; types: string[]; status: '성립' | '세팅됨'; path: string; cells: string[]; actor: string; lack: string; trigger: string; expected: string }

export const TEAM_SCENARIOS: TeamScenario[] = []

/** 경로 글의 관계 이름 → 화면 말 (knowledge relation_types.yaml 이름) */
export const REL_KO: Record<string, string> = {
  runs_as: '실행 계정', triggered_by: '호출', authenticates_with: '인증', receives_into: '옮겨 받음', acts_as: '대신 실행',
  has_role_on: '권한', member_of: '소속', contained_in: '안에 보관', owned_by: '주인', shared_with: '공유', trusts: '신뢰',
  registered_in: '등록', permits: '허용', applies_to: '적용', evaluates: '평가',
}
export type PathPart = { kind: 'node'; text: string } | { kind: 'edge'; rel?: string; back: boolean }
/** 경로 글(A -rel-> B -> C <-rel- D)을 상자와 화살표로 나눔 */
export function parsePath(p: string): PathPart[] {
  const out: PathPart[] = []
  for (const tok of p.split(/\s*(<-[a-z_]+-|-[a-z_]+->|->|<-)\s*/)) {
    if (!tok) continue
    const m = tok.match(/^<-([a-z_]+)-$|^-([a-z_]+)->$|^(->|<-)$/)
    if (m) out.push({ kind: 'edge', rel: m[1] ?? m[2], back: tok.startsWith('<-') })
    else out.push({ kind: 'node', text: tok.trim() })
  }
  return out
}

/** 칸별 팀 시나리오 */
export const teamByCell = (() => {
  const m = new Map<string, TeamScenario[]>()
  for (const s of TEAM_SCENARIOS) for (const k of s.cells) m.set(k, [...(m.get(k) ?? []), s])
  return m
})()
