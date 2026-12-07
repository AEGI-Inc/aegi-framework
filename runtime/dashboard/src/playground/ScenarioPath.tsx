import { Bot, Box, FileText, KeyRound, Plug, User, Users, type LucideIcon } from 'lucide-react'
import { parsePath, REL_KO, type TeamScenario } from './teamScenarios'
import type { DiagramFill } from './TechniqueDiagram'

/**
 * 시나리오 전체 경로(접어 두는 상세). 경로 글(A -rel-> B -> C <-rel- D)을 Explorer 원 그래프와 같은 말로: 원 + 아이콘 + 이름, 화살표 위에 관계 이름.
 * 원 아이콘은 이름의 낱말로 고름(객체 종류 정보가 경로 글에 없음). 첫 원 = 출발, 마지막 원 = 도달 대상(빨간 테)
 */
const ICONS: Array<[RegExp, LucideIcon]> = [
  [/토큰|비밀|Credential|자격|키( |$)|PAT|Secret/, KeyRound],
  [/Flow|흐름|워크플로|규칙|Apex|Script|스크립트|웹훅|Task|태스크|자동화|봇|에이전트/, Bot],
  [/커넥터|Connector|앱( |$)|OAuth|통합/, Plug],
  [/그룹|팀( |$)|구성원/, Users],
  [/사용자|담당|개발자|관리자|외부인|직원|편집자|열람자|호출자|소유자|퇴사자|작성자|생성자|권한자|계정/, User],
  [/금고|저장소|채널|페이지|이슈|테이블|파일|메일|문서|레코드|Lead|드라이브|항목|프로젝트/, FileText],
]
const iconOf = (text: string): LucideIcon => ICONS.find(([re]) => re.test(text))?.[1] ?? Box
/** 이름(부가 설명) → 이름, 부가 설명 */
const split = (t: string) => { const m = t.match(/^([^(]+)\((.+)\)\s*$/); return m ? { name: m[1].trim(), sub: m[2] } : { name: t, sub: '' } }

/** 연동 지점 종류별: 경로의 어느 원이 그 연동 지점인지 고르는 낱말 */
const KEY_RE: Record<string, RegExp> = {
  auto: /Flow|흐름|워크플로|규칙|Apex|Script|스크립트|웹훅|Task|태스크|자동화|봇|에이전트|액션/,
  app: /커넥터|Connector|앱|OAuth|통합|연결/,
  cred: /금고|토큰|비밀|Credential|자격|키( |$)|PAT|속성|Kit/,
  link: /OIDC|WIF|SSO|SAML|SCIM|위임|SSPR|프로비저닝|계정/,
}
const TARGET_RE = /금고|저장소|채널|페이지|이슈|테이블|파일|메일|문서|레코드|Lead|드라이브|항목|프로젝트|계정|그룹|역할/
/**
 * AEGI 시나리오 하나를 기법 그림 세 자리에 채움: 출발(경로 첫 원), 연동 지점(칸 종류에 맞는 첫 원), 대상(경로 뒤쪽의 자료 원).
 * SaaS 는 saas_path 의 처음과 끝(external 제외). 연동 지점은 출발 쪽 SaaS 로 봄
 */
export function pathFill(t: TeamScenario, kind: string): DiagramFill {
  const nodes = parsePath(t.path).flatMap(p => (p.kind === 'node' ? [split(p.text).name] : []))
  const saas = t.saasPath.filter(v => v !== 'external')
  const first = saas[0], last = saas[saas.length - 1]
  const keyIdx = nodes.findIndex((n, i) => i > 0 && (KEY_RE[kind] ?? KEY_RE.auto).test(n))
  const key = keyIdx > 0 ? nodes[keyIdx] : undefined
  const tail = nodes.slice(Math.max(keyIdx, 0) + 1)
  const end = [...tail].reverse().find(n => TARGET_RE.test(n)) ?? tail[tail.length - 1]
  return {
    start: nodes[0] ? { name: nodes[0], saas: t.saasPath[0] === 'external' ? undefined : first } : undefined,
    key: key ? { name: key, saas: first } : undefined,
    end: end ? { name: end, saas: last } : undefined,
  }
}

export default function ScenarioPath({ path }: { path: string }) {
  const parts = parsePath(path)
  const lastNode = parts.map(p => p.kind).lastIndexOf('node')
  return (
    <div className="pg-sp" role="img" aria-label={`경로: ${path}`}>
      {parts.map((p, i) => {
        if (p.kind === 'edge') return (
          <span key={i} className="pg-sp-edge">
            <span className="pg-sp-rel" title={p.rel}>{p.rel ? REL_KO[p.rel] ?? p.rel : ''}</span>
            <svg width="72" height="12" viewBox="0 0 72 12" aria-hidden="true">
              <line x1={p.back ? 8 : 0} y1="6" x2={p.back ? 72 : 64} y2="6" />
              {p.back ? <path d="M9 1L2 6L9 11" /> : <path d="M63 1L70 6L63 11" />}
            </svg>
          </span>
        )
        const { name, sub } = split(p.text)
        const I = iconOf(name)
        return (
          <span key={i} className={`pg-sp-node${i === 0 ? ' is-start' : ''}${i === lastNode ? ' is-end' : ''}`}>
            <span className="pg-sp-dot"><I size={20} aria-hidden="true" /></span>
            <b>{name}</b>
            {sub && <small>{sub}</small>}
          </span>
        )
      })}
    </div>
  )
}
