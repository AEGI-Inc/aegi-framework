import { ANY, newScenario, type ScenarioDef } from './scenarioDef'
import { slotsToDef, type Slots } from './slots'

/**
 * 참고 예시. 멘토님(11/24): 우리가 내놓는 시나리오는 실제 사례 있는 것만, 시나리오 만들기는 기업 몫.
 * 작성 화면 옆에 접어 두고, 고르면 사본으로 채워진다. 근거 종류를 같이 적는다.
 */
const ex = (id: string, basis: ScenarioDef['basis'], title: string, source: string, slots: Slots): ScenarioDef =>
  slotsToDef(slots, { ...newScenario(), id, basis, title, source })

const RAW: ScenarioDef[] = [
  ex('case-life360', '실제 사례', 'Slack 봇 경유 동료 Gmail, Zoom 정보 열람',
    'Life360 보안팀 점검 결과, 2026. 8. (R. Beede, "Confused Deputies in Slack", DEF CON 34 AI Village). 일반 Slack 사용자가 서비스 계정 권한으로 도는 봇을 거쳐 다른 직원의 Gmail, Zoom 데이터 열람',
    { who: 'person', whoSaas: 'slack', means: 'automation', viaSaas: 'slack', asset: 'any', assetSaas: 'gws', action: 'read', condition: '여러 사람이 함께 쓰는 스레드에서 봇 호출' }),
  ex('case-slack-ai', '실제 사례', 'Slack AI 경유 비공개 채널 내용 반출',
    'PromptArmor, 2024. 8. 공개 채널에 게시한 지시문이 다른 구성원의 Slack AI 질문에 함께 읽혀 비공개 채널 내용이 답변 링크로 전달',
    { who: 'person', whoSaas: 'slack', means: 'automation', viaSaas: 'slack', asset: 'message', assetSaas: 'slack', action: 'read', condition: '다른 구성원의 Slack AI 질문' }),
  ex('case-copilot-studio', '실제 사례', 'Copilot Studio 봇 경유 제작자 권한 자료 열람',
    'Zenity, Black Hat USA 2024 ("15 Ways to Break Your Copilot"). 제작자 신원으로 인증하는 봇과 대화하는 사람이 제작자 권한의 자료 열람. 로그인 없이 공개된 봇 다수 확인',
    { who: 'everyone', whoSaas: ANY, means: 'automation', asset: 'file', assetSaas: ANY, action: 'read', condition: '제작자 인증(author authentication) 설정 봇' }),
  ex('case-github-mcp', '실제 사례', 'GitHub MCP 에이전트 경유 비공개 저장소 내용 공개',
    'Invariant Labs, 2025. 5. 공개 저장소 이슈의 지시문을 읽은 에이전트가 주인의 비공개 저장소 내용을 공개 PR로 게시',
    { who: 'outsider', whoSaas: 'github', means: 'app', viaSaas: 'github', asset: 'repo', assetSaas: 'github', action: 'read', condition: '에이전트의 공개 이슈 열람' }),
  ex('case-powerapps-guest', '실제 사례', 'Power Apps 공유 연결 경유 게스트의 자료 열람',
    'Zenity, Black Hat USA 2023 ("All You Need Is Guest"). 전체 공유된 앱의 연결을 게스트 계정이 사용해 연결 주인 권한의 자료 열람',
    { who: 'guest', whoSaas: ANY, means: 'app', asset: 'record', assetSaas: ANY, action: 'read', condition: '전체 공유 설정 앱' }),
  ex('case-supabase-mcp', '실제 사례', 'Supabase MCP 에이전트 경유 타 테이블 열람',
    'General Analysis, 2025. 7. 고객이 지원 티켓에 넣은 지시문을 읽은 개발자 에이전트가 관리 권한으로 다른 테이블을 읽어 티켓에 기록',
    { who: 'outsider', whoSaas: ANY, means: 'app', asset: 'record', assetSaas: ANY, action: 'read', condition: '에이전트의 지원 티켓 열람' }),
  ex('case-oidc', '실제 사례', 'GitHub Actions OIDC 연합 경유 클라우드 자격 획득',
    'Palo Alto Networks Unit 42, DEF CON 32, 2024. 8. ("OH-MY-DC"). 조건이 느슨한 OIDC 연합 설정으로 브랜치, 포크 생성 가능자가 클라우드 역할 자격 획득',
    { who: 'person', whoSaas: 'github', means: 'link', viaSaas: 'github', asset: 'secret', assetSaas: ANY, action: 'read', condition: 'sub 조건이 넓은 연합 설정' }),
  ex('case-noauth', '실제 사례', 'Microsoft 로그인 경유 타인 SaaS 계정 로그인',
    'Descope, 2023. 6. (nOAuth). 자기 테넌트에서 메일 주소 속성만 바꿔 메일 주소로 사용자를 식별하는 SaaS에 타인 계정으로 로그인',
    { who: 'outsider', whoSaas: ANY, means: 'link', asset: 'account', assetSaas: ANY, action: 'read', condition: '메일 주소로 사용자를 식별하는 SaaS' }),
  ex('case-servicenow', '실제 사례', 'Now Assist 에이전트 연쇄 호출 경유 상위 권한 동작',
    'AppOmni, 2025. 11. 권한 낮은 사용자가 넣은 지시문을 읽은 에이전트가 같은 팀의 상위 권한 에이전트에 작업 요청',
    { who: 'person', whoSaas: ANY, means: 'automation', asset: 'record', assetSaas: ANY, action: 'write', condition: '에이전트 간 탐색 기본 설정' }),
  ex('case-delefriend', '실제 사례', 'GCP 서비스 계정 위임 경유 Workspace 전체 접근',
    'Hunters, 2023. 11. (DeleFriend). 도메인 전체 위임이 걸린 서비스 계정에 새 키를 만들 수 있는 사람이 Workspace 전체 사용자 자료 접근',
    { who: 'person', whoSaas: 'gws', means: 'link', viaSaas: 'gws', asset: 'any', assetSaas: 'gws', action: 'read', condition: '도메인 전체 위임 서비스 계정' }),
  ex('case-forcedleak', '실제 사례', 'Web-to-Lead 지시문 경유 Agentforce의 CRM 자료 반출',
    'Noma Security, 2025. 9. (ForcedLeak). 회사 밖 사람이 Web-to-Lead 폼에 넣은 지시문을 Agentforce가 읽어 CRM 자료를 회사 밖 주소로 전달',
    { who: 'outsider', whoSaas: 'salesforce', means: 'automation', viaSaas: 'salesforce', asset: 'record', assetSaas: 'salesforce', action: 'exfil', dest: 'outside', condition: '직원의 해당 리드 질문' }),
  ex('case-drift', '실제 사례', '연동 앱 토큰 유출 시 Salesforce 고객 데이터 반출',
    'Salesloft Drift 연동 토큰 탈취, 2025. 8. 탈취한 연동 토큰으로 여러 기업 Salesforce의 고객 연락처, 영업 계정, 지원 문의 내용 유출',
    { who: 'outsider', whoSaas: ANY, means: 'token', asset: 'record', assetSaas: 'salesforce', action: 'exfil', condition: '외부 연동 앱이 보관하던 토큰' }),
  ex('ex-bot-token', '현업 제안', '봇 토큰 유출 시 메시지 열람',
    '토스 CISO 미팅(11/20) 제안: 봇 토큰 유출 후 회사 IP 밖 호출',
    { who: 'outsider', whoSaas: 'slack', means: 'token', asset: 'message', action: 'read', condition: '회사 IP 밖에서 호출' }),
  ex('ex-vault', '발표 시나리오', 'CI 자동화 경유 비밀값 반출',
    '2차 발표 9~10쪽 금고 반출 시나리오 (GitHub Actions + 1Password)',
    { who: 'person', whoSaas: 'github', means: 'automation', viaSaas: 'github', asset: 'secret', action: 'exfil', dest: 'outside', condition: '' }),
]

/**
 * 실제 사례의 기법은 직접 지정.
 * Life360: 봇이 돌려준 Gmail, Zoom 내용 열람 = 연동 지점이 봇(자동화)인 데이터 흐름.
 * Drift: 탈취 토큰으로 밖에서 가져감 = 토큰 유출 가정, 명세 1절 「유형 밖」(자격증명 상세). 판의 기법 없음.
 */
const CASE_CELL: Record<string, string> = {
  'case-life360': 'unauthorized_access:auto',
  'case-slack-ai': 'unauthorized_access:auto',
  'case-copilot-studio': 'unauthorized_access:auto',
  'case-github-mcp': 'unauthorized_access:app',
  'case-powerapps-guest': 'unauthorized_access:app',
  'case-supabase-mcp': 'unauthorized_access:app',
  'case-oidc': 'unauthorized_access:link',
  'case-noauth': 'unauthorized_access:link',
  'case-servicenow': 'privilege_escalation:auto',
  'case-delefriend': 'privilege_escalation:link',
  'case-forcedleak': 'data_exfiltration:auto',
}
/**
 * 공개 사례 상세. by = 발표처와 때, url = 출처 글(원문이 아닌 기사인 것도 있음: Power Apps, ForcedLeak), names = 그림 세 묶음의 실제 이름(누가, 무엇을 통해, 어디에), steps = 묶음 설명.
 * 모두 연구자나 보안팀이 실제 제품에서 확인해 공개한 것(공격자가 쓴 사고 아님). 칸과 문장은 원문을 읽고 직접 정리(2026-11-30)
 */
export interface CaseMeta { by: string; url: string; names: [string, string, string]; steps: [string, string, string] }
export const CASE_META: Record<string, CaseMeta> = {
  'case-life360': { by: 'Life360 보안팀, DEF CON 34 AI Village, 2026. 8.', url: 'https://aivillage.org/posters/confused-deputies-in-slack-exploiting-agentic-ai-in-production/',
    names: ['일반 Slack 사용자', 'Slack 봇', '동료 Gmail, Zoom 자료'], steps: ['일반 Slack 사용자', '여러 사람이 쓰는 스레드에서 봇 호출. 봇은 서비스 계정 권한으로 실행', '다른 직원의 Gmail, Zoom 데이터 열람'] },
  'case-slack-ai': { by: 'PromptArmor, 2024. 8.', url: 'https://promptarmor.substack.com/p/data-exfiltration-from-slack-ai-via',
    names: ['공개 채널 작성자', 'Slack AI', '비공개 채널 메시지'], steps: ['공개 채널 게시 권한만 있는 구성원. 대상 비공개 채널 구성원 아님', '공개 채널에 지시문 게시. 다른 구성원의 Slack AI 질문에 지시문이 함께 읽힘', '비공개 채널의 API 키가 든 링크가 답변에 표시, 클릭 시 작성자 쪽으로 전달. Slack 수정 완료'] },
  'case-copilot-studio': { by: 'Zenity, Black Hat USA 2024', url: 'https://i.blackhat.com/BH-US-24/Presentations/US24-MichaelBargury-15WaystoBreakYourCopilot.pdf',
    names: ['봇 대화 사용자', 'Copilot Studio 봇', '제작자 권한 자료'], steps: ['봇과 대화할 수 있는 사람. 로그인 없이 공개된 봇은 누구나', '제작자 신원으로 인증하도록 설정된 봇에 질문', '제작자 권한으로 조회된 자료 열람. Microsoft 기본값 수정'] },
  'case-github-mcp': { by: 'Invariant Labs, 2025. 5.', url: 'https://invariantlabs.ai/blog/mcp-github-vulnerability',
    names: ['공개 이슈 작성자', 'GitHub MCP 에이전트', '비공개 저장소'], steps: ['공개 저장소에 이슈만 올릴 수 있는 조직 외부 사람', '이슈에 지시문 작성. 저장소 주인의 에이전트가 이슈 열람', '주인의 비공개 저장소 내용이 공개 PR로 게시'] },
  'case-powerapps-guest': { by: 'Zenity, Black Hat USA 2023', url: 'https://www.darkreading.com/black-hat/azure-ad-guests-steal-data-microsoft-power-apps',
    names: ['게스트 계정', 'Power Apps 공유 연결', '연결 주인 권한 자료'], steps: ['테넌트에 초대된 게스트 계정', '전체 공유로 설정된 앱의 연결 사용', '연결 주인 권한의 사내 자료 열람. Microsoft 일부 수정'] },
  'case-supabase-mcp': { by: 'General Analysis, 2025. 7.', url: 'https://generalanalysis.com/blog/supabase-mcp-blog',
    names: ['지원 티켓 작성 고객', 'Supabase MCP 에이전트', '다른 테이블'], steps: ['지원 티켓만 쓸 수 있는 고객', '티켓에 지시문 작성. 개발자의 에이전트가 관리 권한으로 티켓 열람', '다른 테이블 내용이 티켓에 기록되어 고객에게 표시'] },
  'case-oidc': { by: 'Palo Alto Networks Unit 42, DEF CON 32, 2024. 8.', url: 'https://unit42.paloaltonetworks.com/oidc-misconfigurations-in-ci-cd/',
    names: ['브랜치, 포크 생성 가능자', 'OIDC 연합 설정', '클라우드 역할'], steps: ['저장소에 브랜치나 포크를 만들 수 있는 사람', '조건이 느슨한 OIDC 연합 설정을 통과하는 워크플로 실행', '클라우드 역할 자격 획득'] },
  'case-noauth': { by: 'Descope, 2023. 6.', url: 'https://descope.com/blog/post/noauth',
    names: ['다른 테넌트 사용자', 'Microsoft 로그인 연결', '타인 SaaS 계정'], steps: ['자기 Entra 테넌트를 가진 조직 외부 사람', '계정의 메일 주소 속성을 대상자 주소로 바꾼 뒤 Microsoft 로그인 사용', '메일 주소로 사용자를 식별하는 SaaS에 대상자 계정으로 로그인'] },
  'case-servicenow': { by: 'AppOmni, 2025. 11.', url: 'https://appomni.com/ao-labs/ai-agent-to-agent-discovery-prompt-injection/',
    names: ['권한 낮은 사용자', 'Now Assist 에이전트', '상위 권한 작업'], steps: ['레코드에 글을 쓸 수 있는 권한 낮은 사용자', '레코드에 지시문 작성. 이를 읽은 에이전트가 같은 팀의 상위 권한 에이전트에 작업 요청', '레코드 복사, 수정 같은 상위 권한 작업 실행. ServiceNow는 의도된 동작으로 답변'] },
  'case-delefriend': { by: 'Hunters, 2023. 11.', url: 'https://hunters.security/en/blog/delefriend-a-newly-discovered-design-flaw-in-domain-wide-delegation-could-leave-google-workspace-vulnerable-for-takeover',
    names: ['서비스 계정 키 생성 가능자', '도메인 전체 위임', 'Workspace 전체 사용자 자료'], steps: ['GCP에서 서비스 계정 키를 만들 수 있는 사람. Workspace 최고 관리자 아님', '도메인 전체 위임이 걸린 서비스 계정에 새 키 생성', 'Workspace 전체 사용자의 메일, 드라이브 API 호출. Google은 보안 문제 아님으로 답변'] },
  'case-forcedleak': { by: 'Noma Security, 2025. 9.', url: 'https://thehackernews.com/2025/09/salesforce-patches-critical-forcedleak.html',
    names: ['Web-to-Lead 폼 제출자', 'Agentforce', 'CRM 자료'], steps: ['공개 Web-to-Lead 폼을 제출할 수 있는 회사 밖 사람', '폼 설명 칸에 지시문 작성. 직원이 그 리드를 Agentforce에 질문', 'CRM 자료가 회사 밖 주소로 전달. Salesforce 수정 완료'] },
}
export const EXAMPLES: ScenarioDef[] = RAW.map(d => (CASE_CELL[d.id] ? { ...d, cell: CASE_CELL[d.id], cells: [CASE_CELL[d.id]] } : d))
