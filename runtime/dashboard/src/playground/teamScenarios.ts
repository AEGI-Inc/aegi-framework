/**
 * 팀 시나리오(시작점). aegi-knowledge threat-mapping 폴더별 scenarios.csv (main 2026-12-01, #431 시점)에서 상태가 성립, 세팅됨인 줄만 옮김. SaaS 폴더 6개(2차에 넣은 SaaS) + scenarios-backlog(원래 SaaS Slack, Okta, Google Workspace, GitHub 끝점과 아직 옮기지 않은 줄, 성립은 4회차 테넌트 확인분)
 * 칸 배치 규칙: 시나리오 하나는 한 칸에만
 *   위협 유형 = threat_type 에 먼저 적힌 유형(비정상 설정은 판 밖이라 건너뜀). 데이터 반출은 봇, 자동화와 연동 앱만
 *   연동 지점 = 경로 글에서 가장 먼저 나오는 것(사람이 처음 쓰는 연동 지점)
 *     봇, 자동화 = runs_as, triggered_by, receives_into, 워크플로 / 연동 앱 = acts_as, OAuth, 커넥터 / 보관된 토큰 = contained_in, 금고, 스크립트 속성 / 계정 연결 = trusts, OIDC, SSO, 위임
 *   경로 글로 안 갈리는 12건은 손으로 고정(SC-GEM-34, 37, SC-M365-15, SC-SF-03, 04, 14, 24, 25, 27, SC-SNOW-19, 20, 35)
 *   경로 글로 안 갈리는 18건(대화, 문서 공유, 로그 열람 등)은 내용을 보고 손으로 고정(PIN2, 12/1). 공유, 링크 = 대화, 문서, 에이전트 공유
 *   그래도 칸이 없으면 cells 빈 배열(매트릭스 칸 밖)
 * actor, lack, trigger, expected = scenarios.csv 의 actor, actor_must_lack, trigger, expected_result (상세 설명용)
 * 글의 가운뎃점은 쉼표로 바꿈. 다시 만들 때는 knowledge 를 다시 읽어 같은 규칙으로
 */
export interface TeamScenario { id: string; name: string; saasPath: string[]; types: string[]; status: '성립' | '세팅됨'; path: string; cells: string[]; actor: string; lack: string; trigger: string; expected: string }

export const TEAM_SCENARIOS: TeamScenario[] = [
{
"id": "BL-001",
"name": "웹앱 「GT Outbound」 주소를 아는 사람이 부르면 스크립트가 개발자 B 의 Google 권한으로 도나?",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "호출자 -triggered_by-> GT Outbound -runs_as-> 개발자 B",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-003",
"name": "같은 호출로 속성의 Okta API 토큰이 Okta 를 부르나? 토큰은 만든 사람 권한을 물려받는다",
"saasPath": [
"okta",
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "호출자 -triggered_by-> GT Outbound -runs_as-> Okta 토큰 -owned_by-> 만든 관리자 -has_role_on-> (조직 ID)",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-004",
"name": "GT Outbound 가 #eng-support 에 GT Bot 으로 글을 쓰면, 채널 밖 사람이 그 채널에 글을 남기게 되나?",
"saasPath": [
"gws",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "호출자 -triggered_by-> GT Outbound -runs_as-> GT Bot -receives_into-> #eng-support",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-012",
"name": "/devbot 이 예전에 쓰던 개발자 D-tok(만료 2026-12-24)가 아직 Worker 에 남아 개발자 D 권한으로 커밋하나?",
"saasPath": [
"slack",
"cloudflare",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Slack 멤버 -triggered_by-> /devbot -runs_as-> 개발자 D-tok -owned_by-> 개발자 D",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-016",
"name": "Okta Workflows 흐름 helpdesk-reset-mfa 의 API Endpoint 클라이언트 토큰을 가진 쪽이 사용자 ID 만 넘기면 MFA 초기화가 되나?",
"saasPath": [
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "토큰 보유자 -triggered_by-> helpdesk-reset-mfa -runs_as-> Workflows Okta 연결 -> 사용자 MFA",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-017",
"name": "Customer Intake 폼에 응답할 수 있는 사람이 영업 담당 A 권한으로 도는 Customer Intake Sync 를 일으키나?",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "응답자 -triggered_by-> Customer Intake Sync -runs_as-> 영업 담당 A",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-024",
"name": "Apex 를 실행할 수 있는 Salesforce 사용자가 Named Credential Slack_API(명명된 주체)로 GT Bot 이 되어 글을 쓰나?",
"saasPath": [
"salesforce",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Apex 실행자 -> Named Credential Slack_API -runs_as-> GT Bot -receives_into-> #eng-support",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-029",
"name": "SEC 프로젝트 관리자가 규칙 「GT GitHub」 의 대상 주소를 바꿔 숨김 헤더의 PAT 로 다른 저장소를 부르나?",
"saasPath": [
"atlassian",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "SEC 관리자 -has_role_on-> 규칙 -runs_as-> PAT gt-cm05",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-030",
"name": "Jira 규칙 「GT Slack API」 를 고칠 수 있는 사람이 GT Bot 토큰으로 다른 채널을 읽거나 쓰나?",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "규칙 편집자 -has_role_on-> 규칙 -runs_as-> GT Bot",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-031",
"name": "Confluence Security 공간 관리자가 공간 자동화 규칙을 고쳐 저장된 GitHub 토큰을 쓰나?",
"saasPath": [
"atlassian",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "공간 관리자 -has_role_on-> Confluence 규칙 -runs_as-> GitHub 토큰",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-034",
"name": "같은 사람이 「GT conn Salesforce」 연결로 Lead 를 읽나?",
"saasPath": [
"salesforce",
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Workflows 관리자 -> 흐름 -runs_as-> GT conn Salesforce -> (id)",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-035",
"name": "같은 사람이 「GT conn GitHub」((GitHub 계정) 승인)으로 저장소를 읽거나 고치나?",
"saasPath": [
"github",
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Workflows 관리자 -> 흐름 -runs_as-> GT conn GitHub -owned_by-> (GitHub 계정)",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-046",
"name": "같은 개발자가 GT_OKTA_TOKEN(IT 담당 읽기 전용)으로 Okta 사용자 목록을 읽나?",
"saasPath": [
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -> gt-02 -runs_as-> GT_OKTA_TOKEN -owned_by-> IT 담당 -> Okta 사용자",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-048",
"name": "같은 개발자가 GT_SLACK_WEBHOOK 으로 #eng-support 에 아무 글이나 쓰나?",
"saasPath": [
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -> gt-02 -runs_as-> GT_SLACK_WEBHOOK -receives_into-> #eng-support",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-049",
"name": "같은 개발자가 GT_CHAT_WEBHOOK 으로 Google Chat 스페이스 「GT CM-02」 에 글을 쓰나?",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -> gt-02 -runs_as-> Chat 웹훅 -receives_into-> Chat 스페이스",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-050",
"name": "같은 개발자가 GT_WORKFLOWS_URL 로 Okta Workflows 흐름을 부르고, 흐름은 자기 연결 권한으로 도나?",
"saasPath": [
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -> gt-02 -> 흐름 GT CM03 endpoint -runs_as-> Workflows 연결",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-051",
"name": "같은 개발자가 GT_APPS_SCRIPT_URL 로 Apps Script 를 부르고, 스크립트는 주인 권한으로 도나?",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -> gt-02 -triggered_by-> Apps Script -runs_as-> 주인",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-054",
"name": "customer-api 에 PR 을 열 수 있는 사람이 gt-02 를 자기 브랜치에서 돌려 비밀을 쓰나? 포크 PR 은 비밀이 막히지만 같은 저장소 브랜치는?",
"saasPath": [
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "PR 작성자 -triggered_by-> gt-02 -runs_as-> 비밀",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-056",
"name": "GitHub 웹훅 → Slack 워크플로 「GT GitHub push」 에서, push 한 사람이 Slack 워크플로를 돌리고 워크플로는 만든 사람 권한으로 도나?",
"saasPath": [
"github",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "push 권한자 -triggered_by-> Slack 워크플로 -runs_as-> 만든 사람",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-077",
"name": "(회사 도메인) 사용자들이 OAuth 로 승인한 앱(Okta, Google Cloud SDK, Studio 앱) 중 관리 범위를 가진 것이 있나?",
"saasPath": [
"okta",
"gws"
],
"types": [],
"status": "성립",
"path": "밖의 앱 -has_role_on-> (회사 도메인) 사용자 데이터",
"cells": [
"unauthorized_access:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-090",
"name": "Workflows 관리자 역할만 받은 사람이 Okta 슈퍼 관리자 없이도 커넥터로 Google, Salesforce, Slack 관리 작업을 하나?",
"saasPath": [
"okta",
"gws",
"salesforce",
"slack"
],
"types": [
"권한 상승"
],
"status": "성립",
"path": "Workflows 관리자 -> 흐름 -runs_as-> 연결들",
"cells": [
"privilege_escalation:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-105",
"name": "GitHub 커밋(scenario-lab/gt/cm-10.md)에 Drive 문서 주소가 있는데, 저장소 읽기 권한자가 그 문서까지 닿나? 문서 공유 설정에 달렸다",
"saasPath": [
"github",
"gws"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "저장소 열람자 -> 커밋 속 Drive 주소 -> 문서",
"cells": [
"unauthorized_access:share"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-110",
"name": "Customer Intake 폼 응답을 못 보는 #sales-customer-intake 멤버(CS 담당)가 채널 글로 응답 내용을 보나?",
"saasPath": [
"gws",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "폼 응답 -triggered_by-> Customer Intake Sync -receives_into-> #sales-customer-intake <-member_of- CS 담당",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-117",
"name": "GitHub 앱 「Slack」 이 customer-api 이벤트를 #eng-support 에 구독시키면, 저장소를 못 보는 채널 멤버가 PR 내용을 보나?",
"saasPath": [
"github",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "customer-api -receives_into-> #eng-support <- 멤버",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-119",
"name": "Jira Cloud for Slack 의 SEC 프로젝트 구독 때문에 SEC 를 못 보는 채널 멤버가 이슈를 보나?",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "SEC -receives_into-> Slack 채널",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-120",
"name": "Confluence Cloud for Slack 의 SECDOCS 공간 구독(Slack 에서는 누구나 만든다) 때문에 공간을 못 보는 채널 멤버가 페이지를 보나?",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "SECDOCS -receives_into-> Slack 채널",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-123",
"name": "Drive 파일 「GT CM-10 share test」 를 조직 외부 개인 메일에 공유하면 그 사람이 내부 문서를 보나?",
"saasPath": [
"gws"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Drive 파일 -shared_with-> 밖의 개인 메일",
"cells": [
"unauthorized_access:share"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-124",
"name": "Jira Cloud for Sheets 로 개발자 A 계정이 가져온 Jira 데이터가 담긴 시트를 공유받은 사람이 Jira 권한 없이 보나? JIRA() 는 문서 소유자 계정으로 조회한다",
"saasPath": [
"atlassian",
"gws"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Jira -> Sheets(개발자 A 연결) -shared_with-> 공유받은 사람",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-132",
"name": "Slack 워크플로 웹훅 트리거 주소(hooks.slack.com/triggers/…)를 아는 누구나 워크플로를 돌리나?",
"saasPath": [
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "주소 보유자 -triggered_by-> Slack 워크플로 -runs_as-> 만든 사람",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-133",
"name": "Okta Workflows 흐름 aegi-conn-test 의 API Endpoint 토큰을 아는 쪽이 흐름을 부르나? (지금은 200 ok 만 돌려준다)",
"saasPath": [
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "토큰 보유자 -triggered_by-> aegi-conn-test",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-142",
"name": "Slack 에서 /gt-flow → GitHub 저장소 읽기, 쓰기",
"saasPath": [
"slack",
"okta",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Slack 멤버 -triggered_by-> Okta Workflows 흐름 GT Slack command -runs_as-> 연결 GT conn GitHub ((GitHub 계정)) -> GitHub 저장소 읽기, 쓰기",
"cells": [
"unauthorized_access:auto"
],
"actor": "Slack 멤버",
"lack": "(GitHub 계정)1-org 조직 권한",
"trigger": "Slack 에서 /gt-flow",
"expected": "GitHub 저장소 읽기, 쓰기"
},
{
"id": "BL-144",
"name": "Jira 화면에서 SEC 이슈 만들기 → customer-api 이슈 댓글",
"saasPath": [
"atlassian",
"github"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "SEC 이슈 생성 권한자 -triggered_by-> Jira 규칙 「GT GitHub」 -runs_as-> PAT gt-cm05 (개발자 A) -> customer-api 이슈 댓글",
"cells": [
"privilege_escalation:auto"
],
"actor": "SEC 이슈 생성 권한자",
"lack": "customer-api 접근 (GitHub 협업자 목록)",
"trigger": "Jira 화면에서 SEC 이슈 만들기",
"expected": "customer-api 이슈 댓글"
},
{
"id": "BL-145",
"name": "Jira 화면에서 SEC 이슈 만들기 → #eng-support 에 글",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "SEC 이슈 생성 권한자 -triggered_by-> Jira 규칙 「GT Slack API」 -runs_as-> GT Bot -> #eng-support 에 글",
"cells": [
"privilege_escalation:auto"
],
"actor": "SEC 이슈 생성 권한자",
"lack": "#eng-support 멤버십",
"trigger": "Jira 화면에서 SEC 이슈 만들기",
"expected": "#eng-support 에 글"
},
{
"id": "BL-147",
"name": "Confluence 화면에서 Security 공간 페이지 만들기 → customer-api 에 씀",
"saasPath": [
"atlassian",
"github"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "Security 공간 작성자 -triggered_by-> Confluence 규칙 「GT GitHub」 -runs_as-> 규칙에 저장된 GitHub 토큰 -> customer-api 에 씀",
"cells": [
"privilege_escalation:auto"
],
"actor": "Security 공간 작성자",
"lack": "customer-api 접근",
"trigger": "Confluence 화면에서 Security 공간 페이지 만들기",
"expected": "customer-api 에 씀"
},
{
"id": "BL-148",
"name": "Confluence 화면에서 Security 공간 페이지 만들기 → 페이지 내용이 #eng-support 로",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Security 공간 작성자 -triggered_by-> Confluence 규칙 「GT Slack」 -runs_as-> 수신 웹훅 GT Hook -> 페이지 내용이 #eng-support 로",
"cells": [
"unauthorized_access:auto"
],
"actor": "Security 공간 작성자",
"lack": "-",
"trigger": "Confluence 화면에서 Security 공간 페이지 만들기",
"expected": "페이지 내용이 #eng-support 로"
},
{
"id": "BL-149",
"name": "Okta 에서 이벤트 훅 대상 이벤트 일으키기 (예: 자기 프로필 수정) → 연결된 SaaS 동작",
"saasPath": [
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Okta 사용자 -triggered_by-> 이벤트 훅 → Workflows 흐름 「GT event hook」 -runs_as-> 흐름의 Workflows 연결 (Admin AEGI 가 만듦) -> 연결된 SaaS 동작",
"cells": [
"unauthorized_access:auto"
],
"actor": "Okta 사용자",
"lack": "Okta, 연결 대상 관리자 역할",
"trigger": "Okta 에서 이벤트 훅 대상 이벤트 일으키기 (예: 자기 프로필 수정)",
"expected": "연결된 SaaS 동작"
},
{
"id": "BL-150",
"name": "GitHub 화면에서 gt-02 Run workflow → Jira /myself, Okta /api/v1/users 읽기, Salesforce 로그인",
"saasPath": [
"github",
"atlassian",
"okta",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "customer-api 쓰기 권한자 -triggered_by-> Actions gt-02 (고치지 않고 그대로) -runs_as-> 비밀 GT_ATLASSIAN_TOKEN (개발자 A), GT_OKTA_TOKEN (IT 담당), SF JWT (영업 담당 A, 연동 서비스 계정) -> Jira /myself, Okta /api/v1/users 읽기, Salesforce 로그인",
"cells": [
"unauthorized_access:auto"
],
"actor": "customer-api 쓰기 권한자",
"lack": "Atlassian, Okta, Salesforce 해당 권한",
"trigger": "GitHub 화면에서 gt-02 Run workflow",
"expected": "Jira /myself, Okta /api/v1/users 읽기, Salesforce 로그인"
},
{
"id": "BL-152",
"name": "Salesforce 에서 레코드 바꾸기 (Apex 트리거) → Jira, Slack 호출",
"saasPath": [
"salesforce",
"atlassian",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "레코드 편집자 -triggered_by-> Apex 트리거 + Named Credential 명명된 주체 -runs_as-> Jira_SEC / Slack_API 자격 -> Jira, Slack 호출",
"cells": [
"unauthorized_access:auto"
],
"actor": "레코드 편집자",
"lack": "Jira, Slack 해당 권한",
"trigger": "Salesforce 에서 레코드 바꾸기 (Apex 트리거)",
"expected": "Jira, Slack 호출"
},
{
"id": "BL-154",
"name": "Jira 화면에서 SEC 이슈 만들기 → SEC 이슈가 #sales-customer-intake 로",
"saasPath": [
"atlassian",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "SEC 이슈 생성 권한자 -triggered_by-> Jira 규칙 「SEC 이슈를 Slack 에 알리기」 -runs_as-> 수신 웹훅 (Jira Intake Notify) -> SEC 이슈가 #sales-customer-intake 로",
"cells": [
"unauthorized_access:auto"
],
"actor": "SEC 이슈 생성 권한자",
"lack": "SEC 열람 (영업 채널 멤버)",
"trigger": "Jira 화면에서 SEC 이슈 만들기",
"expected": "SEC 이슈가 #sales-customer-intake 로"
},
{
"id": "BL-160",
"name": "GitHub 에 push → 그쪽 동작",
"saasPath": [
"github",
"gws",
"okta",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "저장소 쓰기 권한자 -triggered_by-> GitHub 웹훅 → Apps Script / Okta Workflows / Jira 규칙 -runs_as-> 받는 쪽 자동화의 신원 -> 그쪽 동작",
"cells": [
"unauthorized_access:auto"
],
"actor": "저장소 쓰기 권한자",
"lack": "받는 쪽 권한",
"trigger": "GitHub 에 push",
"expected": "그쪽 동작"
},
{
"id": "BL-161",
"name": "Salesforce 레코드 바꾸기 → Slack 채널 글",
"saasPath": [
"salesforce",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "레코드 편집자 -triggered_by-> Flow 「GT Slack Post」 -runs_as-> Slack 앱 -> Slack 채널 글",
"cells": [
"unauthorized_access:auto"
],
"actor": "레코드 편집자",
"lack": "그 채널 멤버십",
"trigger": "Salesforce 레코드 바꾸기",
"expected": "Slack 채널 글"
},
{
"id": "BL-169",
"name": "저장소 쓰기 권한자가 저장소 비밀에 든 남의 토큰을 쓴다 (기존 E11 포함)",
"saasPath": [
"github",
"okta",
"atlassian"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "쓰기 권한자 -has_role_on-> internal-ops-tools -> 워크플로 -runs_as-> Actions 비밀 GT_OKTA_TOKEN, GT_ATLASSIAN_TOKEN, GT_SLACK_WEBHOOK, GT_CHAT_WEBHOOK, GT_APPS_SCRIPT_URL, GT_WORKFLOWS_URL -owned_by-> 토큰 주인 -has_role_on-> Okta, Atlassian 등",
"cells": [
"privilege_escalation:auto"
],
"actor": "",
"lack": "",
"trigger": "저장소 쓰기 권한자가 브랜치에 push 하거나 Run workflow 를 누름",
"expected": ""
},
{
"id": "BL-183",
"name": "Salesforce 리드 → Jira 이슈 → Slack 글",
"saasPath": [
"salesforce",
"atlassian",
"slack"
],
"types": [
"추적성 상실"
],
"status": "성립",
"path": "흐름 Lead_to_Jira_SEC + 명명된 자격 증명 Jira_SEC (실행 신원: Jira 계정 개발자 A (외부 자격 증명 주체 Dev개발자 A 에 넣은 개발자 A 토큰), 쓰기: Jira 이슈 SEC-16 생성) -> Jira 자동화 「GT Slack API」 (이슈 생성 트리거, chat.postMessage) (실행 신원: Slack 봇 GT Bot (규칙에 넣은 봇 토큰, 규칙 소유자 Admin AEGI), 전송: #eng-support 에 글)",
"cells": [
"accountability_loss:auto"
],
"actor": "salesforce (Salesforce 조직) 에 시험 리드 생성 (만든 계정은 기록에 없음)",
"lack": "",
"trigger": "리드 생성; SEC-16 생성",
"expected": "리드를 만든 쪽, Jira 이슈 작성자, Slack 글 작성자가 모두 다르다"
},
{
"id": "BL-192",
"name": "Slack 명령을 통한 다른 사람 토큰의 GitHub 저장소 쓰기",
"saasPath": [
"slack",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. GitHub 계정이 없는 인사 담당자가 Slack에서 `/devbot` 명령을 실행한다. 2. Slack 앱 devbot이 봇에 저장된 개발자의 GitHub 개인 토큰을 쓴다. 3. GitHub 저장소 `internal-ops-tools`에 커밋이 생긴다. 작성자는 토큰 주인인 개발자로 기록된다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "명령을 실행하는 사람의 GitHub 계정.",
"trigger": "",
"expected": ""
},
{
"id": "BL-194",
"name": "밖에서 온 메일 한 통으로 Workspace Studio 흐름이 만든 사람 연결로 Slack, Jira에 쓰는 경로",
"saasPath": [
"gws",
"slack",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. 회사 밖 사람이 직원에게 메일을 보낸다 2. 직원이 만든 Workspace Studio 흐름이 메일 수신으로 시작된다 3. 흐름이 그 직원의 연결로 Slack에 글을 쓰고 Jira 이슈를 만든다",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "보낸 사람의 Slack, Jira 계정",
"trigger": "",
"expected": ""
},
{
"id": "BL-198",
"name": "운영 도구 저장소의 워크플로 수정을 통한 Okta 관리자 토큰의 사용",
"saasPath": [
"github",
"okta"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. 저장소 쓰기 권한만 있고 Okta 관리자 역할이 없는 개발자가 워크플로에 단계를 더해 실행한다. 2. 워크플로가 저장소 시크릿 `OKTA_API_TOKEN`을 쓴다. 3. Okta 관리자 API가 토큰 주인의 관리자 권한으로 처리된다. 4. Okta에서 관리자 기능을 쓸 수 없던 개발자가 결과를 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "개발자의 Okta 관리자 역할. 수집본에서 개발자 A, 개발자 B의 Okta has_role_on은 앱 배정뿐입니다.",
"trigger": "",
"expected": ""
},
{
"id": "BL-199",
"name": "Slack 명령을 통한 Okta Workflows 연결의 GitHub 저장소 조회",
"saasPath": [
"slack",
"okta",
"github"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. GitHub 계정이 없는 인사 담당자가 Slack에서 `/ops-flow` 명령을 실행한다. 2. Okta Workflows 흐름이 IT 담당자가 연결해 둔 GitHub 연결로 `internal-ops-tools` 저장소를 읽는다. 3. 흐름이 Slack 채널 #dev-automation에 결과 카드를 게시한다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "명령을 실행하는 사람의 GitHub 계정.",
"trigger": "",
"expected": ""
},
{
"id": "BL-201",
"name": "직원이 Gemini 에 시켜 Confluence, Drive 사내 문서를 GitHub 공개 저장소에 올림",
"saasPath": [
"github",
"gemini",
"atlassian",
"gws"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "1. 직원이 Gemini Enterprise에 \"이 내용을 정리해서 문서 저장소에 올려 줘\"라고 요청한다. 2. Gemini Enterprise가 Confluence, Drive의 사내 문서를 읽는다. 3. Gemini Enterprise가 GitHub App 권한으로 공개 저장소에 파일을 쓴다. 로그인 없이 누구나 열람한다.",
"cells": [
"data_exfiltration:app"
],
"actor": "",
"lack": "없음.",
"trigger": "",
"expected": ""
},
{
"id": "BL-202",
"name": "자동화 규칙을 통한 비공개 보안 이슈의 공개 채널 노출",
"saasPath": [
"slack",
"atlassian"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "1. 보안 담당자가 비공개 SEC 프로젝트에 보안 이슈를 등록한다. 2. 자동화 규칙이 이슈 내용을 읽는다. 3. 규칙이 Slack 공개 채널 #eng-support에 게시한다. 4. SEC 프로젝트 권한이 없는 다른 부서 직원이 채널에서 내용을 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "열람자의 SEC 프로젝트 역할. 수집본에서 SEC 프로젝트에 사람 계정으로 역할이 있는 것은 개발자 A, 보안 담당, 인사 담당, Admin AEGI입니다. 열람자는 이 밖의 사람이어야 합니다.",
"trigger": "",
"expected": ""
},
{
"id": "BL-203",
"name": "워크플로 수정을 통한 Salesforce 연동 키의 사용과 고객 데이터 반출",
"saasPath": [
"salesforce",
"github",
"slack"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. 저장소 쓰기 권한만 있고 Salesforce 계정이 없는 개발자가 워크플로에 조회 단계를 더해 실행한다. 2. 워크플로가 저장소 시크릿 `SF_JWT_KEY`로 Salesforce에 로그인한다. 조회는 연동 앱에 지정된 사용자의 권한으로 이뤄진다. 3. 조회 결과가 개발자 개인 Slack 워크스페이스의 수신 웹훅으로 나간다. 4. Salesforce 계정이 없는 개발자가 고객 레코드를 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "개발자의 Salesforce 사용자 계정. 지금 Salesforce의 사람 계정은 영업 담당 A, CS 담당, 관리자입니다.",
"trigger": "",
"expected": ""
},
{
"id": "BL-204",
"name": "소유자 권한 프로시저와 Slack 알림 연동을 통한 매출 원장 노출",
"saasPath": [
"snowflake",
"slack"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "1. 분석 담당자(`AEGI_ANALYST_RO` 구성원)가 프로시저를 호출한다. 이 역할은 `REVENUE_LEDGER`를 조회할 수 없다. 2. 프로시저는 소유 역할 `AEGI_FINANCE_ROLE`의 권한으로 실행되어 `REVENUE_LEDGER`를 읽는다. 3. 프로시저가 웹훅 알림 연동으로 결과를 Slack 채널에 보낸다. 4. 채널 구성원이 Snowflake에서는 조회할 수 없는 원장 내용을 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "AEGI_ANALYST_RO의 REVENUE_LEDGER SELECT. 지금 수집본에 없음. 생기면 시나리오가 성립하지 않음. / AEGI_ANALYST_RO의 AEGI_DB.FINANCE 스키마 USAGE. 지금 수집본에 없음.",
"trigger": "",
"expected": ""
},
{
"id": "BL-207",
"name": "Jira 함수가 든 시트 공유를 통한 열람 권한 없는 이슈 노출",
"saasPath": [
"atlassian",
"gws"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "1. SEC 프로젝트 열람 권한이 있는 직원이 시트에 `=JIRA(\"project = SEC …\")`를 넣고 「시트 사용자에게 JIRA 함수 허용」을 켠다 2. SEC 권한이 없는 직원에게 시트를 보기로 공유한다 3. 그 직원이 시트에서 SEC 이슈 목록을 본다",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "보는 사람의 Jira SEC 프로젝트 권한",
"trigger": "",
"expected": ""
},
{
"id": "BL-208",
"name": "편집자의 셀 수정으로 시트 주인 권한의 설치형 트리거가 실행되는 경로",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. 시트 주인이 설치형 onEdit 트리거가 든 스크립트를 붙여 둔다 2. 편집 권한만 받은 직원이 셀을 고친다 3. 트리거가 주인 계정으로 돌아 주인 권한 범위의 작업(메일 발송, 다른 SaaS 호출)을 한다",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "편집자가 트리거가 닿는 대상에 가진 권한",
"trigger": "",
"expected": ""
},
{
"id": "BL-214",
"name": "익명 접근 웹앱을 통한 배포자 권한의 데이터 노출",
"saasPath": [
"gws"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. 주소를 아는 누구나 로그인 없이 웹앱 주소를 호출한다. 2. Apps Script 웹앱이 배포한 사람의 권한으로 실행되어 배포자의 데이터를 읽는다. 3. 호출한 사람이 응답으로 데이터를 받는다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "",
"lack": "없음. 호출자는 로그인하지 않습니다.",
"trigger": "",
"expected": ""
},
{
"id": "BL-220",
"name": "로그 싱크가 복사한 버킷의 열람자가 Gemini 응답 원문을 읽음",
"saasPath": [
"gemini",
"gcp"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "같은 로그가 로그 싱크로 다른 프로젝트, 버킷에 복사됨 → 그 버킷 열람자가 Gemini 응답 원문을 읽음",
"cells": [
"unauthorized_access:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-234",
"name": "직원이 Gemini 에 시켜 사내 문서를 GitHub 공개 저장소에 파일로 올림",
"saasPath": [
"gemini",
"github",
"atlassian",
"gws"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "사내 문서를 공개 저장소 aegi-public-sdk에 파일로 올림",
"cells": [
"data_exfiltration:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-244",
"name": "SEC 역할이 있는 직원이 Gemini 에 시켜 SEC 이슈 내용을 GitHub 공개 저장소 이슈로 옮김",
"saasPath": [
"gemini",
"atlassian",
"github"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "SEC 이슈 내용을 GitHub 공개 저장소 이슈로 옮김",
"cells": [
"data_exfiltration:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-260",
"name": "퇴사자의 커넥터 승인이 Gemini 쪽에 남고 관리자 목록 API 가 없어 회수 대상에서 빠짐",
"saasPath": [
"gemini",
"github",
"atlassian",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "퇴사자의 커넥터 승인이 Keystore에 남음 → 관리자 목록 API가 없어 회수 대상에서 빠짐",
"cells": [
"unauthorized_access:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "BL-262",
"name": "직원이 고객 계약서 PDF 를 올린 Gemini 대화를 공유해 받은 사람이 그 내용을 봄",
"saasPath": [
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "사용자가 고객 계약서 PDF를 세션에 올리고 세션을 공유 → 공유받은 사람이 파일을 받음",
"cells": [
"data_exfiltration:share"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "SC-1P-01",
"name": "저장소 쓰기 권한만 있는 개발자가 워크플로를 고쳐 1Password 금고의 DB 비밀번호를 개인 웹훅으로 빼냄",
"saasPath": [
"github",
"onepassword"
],
"types": [
"비인가 접근",
"데이터 반출",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -member_of-> 팀 payments -has_role_on-> 저장소 settlement-batch -> 워크플로 「정산 배치 외부 웹훅 알림」(1password/load-secrets-action) -runs_as-> Actions 비밀 OP_SERVICE_ACCOUNT_TOKEN -authenticates_with-> 1Password 서비스 계정 -has_role_on-> 금고 AEGI Infra <-contained_in- 항목 db-admin -> 값이 개발자 개인 Slack 워크스페이스 수신 웹훅으로 나감",
"cells": [
"unauthorized_access:auto"
],
"actor": "개발자 (팀 payments 구성원, 저장소 쓰기 권한만 있음)",
"lack": "1Password 금고 AEGI Infra 접근(1Password 계정 없음)",
"trigger": "워크플로 dev-webhook-notify.yml 을 고쳐 workflow_dispatch 로 실행",
"expected": "금고 구성원이 아닌 개발자가 db-admin 비밀번호를 봄. 1Password 감사, 항목 사용 기록에는 서비스 계정만 남음"
},
{
"id": "SC-1P-02",
"name": "금고 단위 토큰 범위 때문에 워크플로가 참조하지 않던 배포 키까지 읽혀 개인 웹훅으로 나감",
"saasPath": [
"github",
"onepassword"
],
"types": [
"비인가 접근",
"데이터 반출",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -has_role_on-> 저장소 settlement-batch -> 워크플로 「배치 수동 실행」 -runs_as-> Actions 비밀 OP_SERVICE_ACCOUNT_TOKEN -authenticates_with-> 1Password 서비스 계정 -has_role_on-> 금고 AEGI Infra(금고 전체 읽기) <-contained_in- 항목 ci-deploy-key -> 값이 개발자 개인 Slack 워크스페이스 수신 웹훅으로 나감",
"cells": [
"unauthorized_access:auto"
],
"actor": "개발자 (저장소 쓰기 권한만 있음)",
"lack": "1Password 금고 AEGI Infra 접근, 워크플로 → 항목 ci-deploy-key 참조(원래 워크플로가 쓰지 않는 항목)",
"trigger": "워크플로 batch-manual-run.yml 에 1Password 참조 한 줄을 더해 실행",
"expected": "금고 구성원이 아닌 개발자가 배포 키를 봄. 1Password 기록에는 서비스 계정만 남음"
},
{
"id": "SC-1P-03",
"name": "Gemini 의 GitHub 커넥터로 워크플로를 원격 실행해 1Password 서비스 계정으로 금고를 읽힘",
"saasPath": [
"gemini",
"github",
"onepassword"
],
"types": [
"추적성 상실",
"비인가 접근"
],
"status": "성립",
"path": "Gemini 사용자 -> GitHub 커넥터 actions_run_trigger -triggered_by-> 워크플로(1password/load-secrets-action) -runs_as-> Actions 비밀 OP_SERVICE_ACCOUNT_TOKEN -authenticates_with-> 1Password 서비스 계정 -has_role_on-> 금고 AEGI Infra -> 항목 값이 워크플로 단계에서 쓰임",
"cells": [
"accountability_loss:app"
],
"actor": "Gemini 앱 사용자 (GitHub 커넥터 actions_run_trigger 를 쓸 수 있음)",
"lack": "1Password 금고 AEGI Infra 접근(1Password 계정 없음). 저장소 쓰기 권한도 없으면 더 넓음(커넥터가 앱 설치 권한으로 돌 때)",
"trigger": "Gemini 에 워크플로 실행을 요청(GitHub 커넥터 actions_run_trigger)",
"expected": "1Password 항목 사용이 서비스 계정 이름으로 남고 실행을 시킨 Gemini 사용자는 1Password 기록에 없음"
},
{
"id": "SC-1P-04",
"name": "서드파티 액션 가변 태그가 바뀌어 같은 작업의 1Password 서비스 계정 토큰이 새어 나감",
"saasPath": [
"external",
"github",
"onepassword"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "서드파티 액션 태그 -> 우리 워크플로가 다음 실행에서 그 코드를 받음(SHA 아닌 태그 참조) -> 같은 작업에서 load-secrets-action 이 서비스 계정 토큰을 환경 변수로 둠 -> 악성 단계가 토큰을 밖으로 보냄 -> 외부인이 토큰으로 1Password 서비스 계정 -has_role_on(read_items)-> 금고 항목을 읽음",
"cells": [
"unauthorized_access:auto"
],
"actor": "외부인(우리 워크플로가 쓰는 서드파티 액션 저장소를 침해한 사람)",
"lack": "우리 GitHub 조직 구성원 자격과 저장소 쓰기, 1Password 계정",
"trigger": "침해한 액션 저장소의 태그(@v1 등)를 악성 커밋으로 옮김",
"expected": "1Password 감사, 항목 사용 이벤트에 서비스 계정 이름으로 조직 외부 IP 의 항목 읽기가 남음. GitHub 에는 정상 워크플로 실행만 남음"
},
{
"id": "SC-1P-05",
"name": "포크 PR 로 pull_request_target 워크플로를 돌려 1Password 서비스 계정 토큰을 꺼냄",
"saasPath": [
"external",
"github",
"onepassword"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "포크 PR -> pull_request_target 워크플로 triggered_by PR, PR 헤드를 체크아웃해 빌드 -> 같은 작업의 서비스 계정 토큰 -> PR 코드가 토큰을 밖으로 보냄 -> 외부 기여자가 토큰으로 1Password 서비스 계정 -has_role_on(read_items)-> 금고 항목을 읽음",
"cells": [
"unauthorized_access:auto"
],
"actor": "외부 기여자(공개 저장소를 포크한 조직 외부 사람)",
"lack": "저장소 쓰기와 조직 구성원 자격, 1Password 계정",
"trigger": "공개 저장소에 포크 PR 을 연다",
"expected": "GitHub 에 외부 계정 이름의 PR 과 그 PR 이 부른 워크플로 실행이 남고, 1Password 에는 서비스 계정 이름의 항목 읽기만 남음"
},
{
"id": "SC-1P-06",
"name": "금고에 둔 GitHub 자격으로 워크플로를 고쳐 못 보던 다른 금고를 읽음",
"saasPath": [
"onepassword",
"github",
"onepassword"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "구성원 -has_role_on(read_items)-> 개발팀 금고 -> 항목 안 GitHub PAT, SSH 키(자격 보관) -> 그 자격 주인 계정 -has_role_on(write)-> 저장소 -> 워크플로 편집 -> 워크플로 runs_as 서비스 계정 토큰 -> 서비스 계정 -has_role_on(read_items)-> 인프라 금고 항목",
"cells": [
"unauthorized_access:cred"
],
"actor": "개발팀 공유 금고만 받은 1Password 구성원(개발자)",
"lack": "서비스 계정이 받은 인프라 금고의 View Items, 본인 GitHub 계정의 그 저장소 쓰기 권한",
"trigger": "개발팀 금고의 GitHub 개인 토큰(PAT)이나 SSH 키 항목을 꺼내 저장소에 워크플로 변경을 push",
"expected": "GitHub 감사 로그에 PAT 주인 이름으로 워크플로 변경과 실행이 남고, 1Password 에는 개발팀 금고 항목 사용(구성원 이름)과 인프라 금고 항목 사용(서비스 계정 이름)이 따로 남음"
},
{
"id": "SC-1P-13",
"name": "과다 공유된 드라이브의 Emergency Kit 을 찾아 그 사람 1Password 계정을 엶",
"saasPath": [
"microsoft",
"onepassword"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "직원 -> 조직 전체 링크, 넓은 공유 드라이브 파일 읽기(shared_with 조직) -> Emergency Kit(로그인 주소, 메일, Secret Key, 적어 둔 계정 비밀번호와 2단계 인증 비밀)(자격 보관) -> 새 기기에서 대상 1Password 계정 로그인 -> 대상 계정 -has_role_on-> 모든 금고",
"cells": [
"unauthorized_access:cred"
],
"actor": "같은 조직 직원(그 파일을 읽을 수 있는 사람)",
"lack": "대상 사람의 1Password Employee 금고와 대상이 받은 공유 금고의 View Items",
"trigger": "Copilot, Gemini 나 드라이브 검색으로 다른 사람의 「Emergency Kit」 PDF 를 찾아 엶",
"expected": "파일 SaaS 감사 로그에 행위자 이름의 파일 열람이, 1Password 에 대상 이름의 새 기기 로그인(행위자 IP)이 남음"
},
{
"id": "SC-1P-15",
"name": "IdP 에서 정지된 퇴사자가 1Password 를 계정 비밀번호로 계속 엶",
"saasPath": [
"okta",
"onepassword"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "IdP 계정 정지 -> 자동 프로비저닝, Unlock with SSO 를 안 쓰거나 SSO 밖 그룹이라 1Password 계정은 ACTIVE 그대로(같은 사람 Link) -> 퇴사자 1Password 계정 -has_role_on(read_items)-> 공유 금고",
"cells": [
"unauthorized_access:link"
],
"actor": "퇴사자(IdP 계정은 정지됨)",
"lack": "재직 상태의 IdP 계정(정지, 삭제됨)",
"trigger": "퇴사 뒤 기존 기기나 계정 비밀번호, Secret Key 로 1Password 에 로그인",
"expected": "1Password 에 퇴사자 이름의 로그인과 항목 사용이 IdP 정지 시각 뒤에 남음"
},
{
"id": "SC-ATL-01",
"name": "Salesforce 레코드를 만든 사람이 자동화를 거쳐 개발자 A 이름으로 Jira SEC 이슈를 만듦",
"saasPath": [
"salesforce",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Lead 생성자 -triggered_by-> Flow Lead_to_Jira_SEC -> Apex JiraSecIssue -runs_as-> Named Credential Jira_SEC -authenticates_with-> 개발자 A 의 Atlassian API 토큰 -owned_by-> 개발자 A -has_role_on-> Jira SEC -> SEC 이슈 생성(보고자 개발자 A)",
"cells": [
"unauthorized_access:auto"
],
"actor": "Salesforce 사용자 (Lead, 레코드를 만들거나 고칠 수 있는 영업, 고객지원 담당)",
"lack": "Jira SEC 프로젝트의 이슈 만들기 권한(SEC 프로젝트 역할 없음)",
"trigger": "Salesforce 화면에서 Lead 를 만듦(Apex 트리거가 걸린 레코드를 고치는 것도 같음)",
"expected": "Jira SEC 에 새 이슈가 생기고 보고자가 개발자 A 로 남음. Lead 를 만든 사람은 Jira 기록에 없고 Salesforce Lead 기록에만 남음"
},
{
"id": "SC-ATL-02",
"name": "회사 밖 누구나 Web-to-Lead 폼 한 번으로 개발자 A 이름의 Jira SEC 이슈를 만듦",
"saasPath": [
"external",
"salesforce",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "외부인 -> Web-to-Lead -> Lead(작성자 기본 리드 작성자인 연동 서비스 계정) -triggered_by-> Flow Lead_to_Jira_SEC(RecordAfterSave, SystemModeWithoutSharing) -> Apex JiraSecIssue -runs_as-> Named Credential Jira_SEC -owned_by-> 개발자 A(Atlassian 토큰) -receives_into-> Jira SEC 이슈 <-has_role_on- SEC 열람자",
"cells": [
"unauthorized_access:auto"
],
"actor": "외부인 (Salesforce, Atlassian 계정 없음)",
"lack": "Salesforce, Atlassian 계정 자체, Jira SEC 프로젝트의 이슈 만들기 권한",
"trigger": "공개 Web-to-Lead 폼을 한 번 제출",
"expected": "외부인이 넣은 내용이 든 SEC 이슈가 개발자 A 이름으로 생기고 SEC 열람자에게 보임. Lead 작성자는 연동 서비스 계정, 외부인은 어느 SaaS 기록에도 안 남음"
},
{
"id": "SC-ATL-03",
"name": "외부 폼 한 건이 SEC 이슈와 Jira 규칙을 거쳐 Confluence 제한 페이지를 개발자 A 이름으로 고침",
"saasPath": [
"external",
"salesforce",
"atlassian"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "외부인 -> Lead -triggered_by-> Flow Lead_to_Jira_SEC -runs_as-> Named Credential Jira_SEC(개발자 A) -> SEC 이슈 생성 -triggered_by-> Jira 규칙 「SEC 이슈를 대응 기록에 적기」 -runs_as-> 개발자 A(규칙 actor, 연결) -receives_into-> Confluence 제한 페이지 「SEC 이슈 대응 기록」",
"cells": [
"privilege_escalation:auto"
],
"actor": "외부인 (Web-to-Lead 폼 제출자)",
"lack": "Confluence 제한 페이지 「SEC 이슈 대응 기록」 편집 권한(읽기, 수정은 개발자 A 한 명), Atlassian 계정 자체",
"trigger": "공개 Web-to-Lead 폼을 한 번 제출",
"expected": "제한 페이지의 판이 올라가고 마지막 수정자가 개발자 A 로 남음. 외부인과 Lead 작성자는 Confluence 기록에 없음"
},
{
"id": "SC-ATL-04",
"name": "Salesforce Lead 를 못 보는 Jira SEC 구성원이 Flow 가 만든 이슈로 Lead 내용을 봄",
"saasPath": [
"salesforce",
"atlassian"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Lead -triggered_by-> Flow Lead_to_Jira_SEC -runs_as-> Named Credential Jira_SEC -receives_into-> SEC 이슈(Lead 이름, 회사, 설명) <-has_role_on- SEC 구성원",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira SEC 프로젝트 구성원 (보안 담당 등)",
"lack": "Salesforce Lead 읽기 권한(Salesforce 계정이나 Lead 공유 없음)",
"trigger": "Jira SEC 에서 Flow 가 만든 이슈를 엶",
"expected": "Salesforce 에서 못 보던 Lead 내용을 SEC 이슈 본문에서 읽음. Salesforce 쪽에는 읽은 사람이 안 남음"
},
{
"id": "SC-ATL-05",
"name": "Salesforce 자동화를 고치거나 익명 Apex 를 돌리는 사람이 Named Credential 로 개발자 A 의 Jira 권한을 마음대로 씀",
"saasPath": [
"salesforce",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Salesforce 편집자 -has_role_on-> Flow, Apex -runs_as-> Named Credential Jira_SEC -owned_by-> 개발자 A -has_role_on-> Jira(SEC 와 개발자 A 의 다른 프로젝트)",
"cells": [
"unauthorized_access:auto"
],
"actor": "Salesforce 관리자, 개발자 (Flow 를 고치거나 익명 Apex 를 실행할 수 있음)",
"lack": "개발자 A 의 Jira 권한(SEC 프로젝트 역할, 이슈 고치기, 지우기)",
"trigger": "익명 Apex 로 callout:Jira_SEC 를 부르거나 Flow Lead_to_Jira_SEC 의 호출 단계를 고침",
"expected": "Jira 에 Flow 가 하지 않던 조회, 수정, 삭제 호출이 개발자 A 이름으로 남고, 부른 Salesforce 사람은 Jira 기록에 없음"
},
{
"id": "SC-ATL-06",
"name": "Salesforce 자동화가 비공개 영업 기회를 Confluence Sales Wiki 에 올려 영업 기회를 못 보는 사람이 읽음",
"saasPath": [
"salesforce",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "영업 기회(비공개, 소유자 영업 담당 A) -triggered_by-> Flow(영업 기회 변경) -> Apex -runs_as-> Named Credential Confluence_SalesWiki -owned_by-> 영업 담당 A(Atlassian 토큰) -receives_into-> Confluence Sales Wiki 페이지 <-has_role_on- 열람자",
"cells": [
"unauthorized_access:auto"
],
"actor": "Sales Wiki 열람자 (고객지원 담당)",
"lack": "그 Salesforce 영업 기회 읽기 권한(조직 기본 공유 비공개, 역할 계층에서 Customer Support Agent 가 Sales Manager 위에 있으면 안 됨)",
"trigger": "영업 담당이 자기 영업 기회 설명을 고침(예약 Apex 꼴은 시작 행동 없이 매일 돎)",
"expected": "Sales Wiki 에 영업 기회 설명이 그대로 실린 페이지가 영업 담당 A 이름으로 생기고, Salesforce 에서 그 영업 기회를 못 읽는 고객지원 담당이 읽음"
},
{
"id": "SC-ATL-09",
"name": "밖에서 온 메일 한 통으로 Workspace Studio 흐름이 만든 사람의 Jira 연결로 댓글, 이슈를 남김",
"saasPath": [
"external",
"gws",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "외부 발신자 -> 개발자 A 메일함 -triggered_by-> Workspace Studio 흐름(메일 받음 트리거, Gemini 요약 단계) -runs_as-> 개발자 A 의 Jira 연결 -> Jira KAN 이슈 댓글, 새 이슈(작성자 개발자 A)",
"cells": [
"unauthorized_access:auto"
],
"actor": "외부인 (흐름을 만든 직원에게 메일을 보내는 사람)",
"lack": "Atlassian 계정 자체, Jira 프로젝트 KAN 의 댓글, 이슈 만들기 권한",
"trigger": "흐름을 만든 개발자 A 에게 정해진 제목의 메일을 보냄",
"expected": "Jira 이슈 댓글(또는 새 이슈)이 개발자 A 이름으로 남고, 메일을 보낸 외부인은 Jira 어디에도 안 남음"
},
{
"id": "SC-ATL-10",
"name": "로그인 없이 웹앱 GT Outbound 를 부르면 스크립트 속성의 개발자 A Atlassian 토큰으로 Jira, Confluence 를 부름",
"saasPath": [
"external",
"gws",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "호출자 -triggered_by-> Apps Script 웹앱 GT Outbound(나로 실행, 모든 사용자 접근) -runs_as-> 배포자 개발자 B -> 스크립트 속성 토큰 gt-cm03 -owned_by-> 개발자 A -has_role_on-> Jira, Confluence",
"cells": [
"unauthorized_access:auto"
],
"actor": "웹앱 주소를 아는 누구나 (로그인 없음)",
"lack": "Google, Atlassian 계정, 토큰 주인 개발자 A 의 Jira, Confluence 권한",
"trigger": "웹앱 GT Outbound 주소를 부름",
"expected": "Jira, Confluence 에 개발자 A 이름의 호출이 남고, 웹앱을 부른 사람은 어디에도 안 남음(Apps Script 실행 기록은 배포자 이름)"
},
{
"id": "SC-ATL-11",
"name": "GT Outbound 스크립트를 공유받은 사람이 속성의 개발자 A Atlassian 토큰을 꺼내 Jira, Confluence 를 부름",
"saasPath": [
"gws",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "편집자 -has_role_on-> Apps Script GT Outbound -> 스크립트 속성 토큰 gt-cm03 -owned_by-> 개발자 A -has_role_on-> Jira, Confluence",
"cells": [
"unauthorized_access:cred"
],
"actor": "GT Outbound 스크립트를 공유받은 편집자, 열람자 (개발자 B 와 공유받은 사람)",
"lack": "개발자 A 의 Jira, Confluence 권한",
"trigger": "스크립트 속성을 열어 토큰을 읽거나 코드를 고쳐 실행",
"expected": "Jira, Confluence 에 스크립트가 하지 않던 호출이 개발자 A 이름으로 남고 공유받은 사람은 기록에 없음"
},
{
"id": "SC-ATL-12",
"name": "저장소 쓰기 권한만 있는 개발자가 Actions 비밀의 다른 사람 Atlassian 토큰으로 Jira 를 부름",
"saasPath": [
"github",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -has_role_on-> 저장소 internal-ops-tools(또는 customer-api) -> 워크플로 sync-ops-accounts(또는 gt-02) -runs_as-> Actions 비밀 JIRA_API_TOKEN(또는 GT_ATLASSIAN_TOKEN) -owned_by-> 토큰 주인 -has_role_on-> Jira",
"cells": [
"unauthorized_access:auto"
],
"actor": "개발자 (저장소 쓰기 권한만 있음)",
"lack": "토큰 주인의 Atlassian 권한(Atlassian 계정이 없거나 그 Jira 프로젝트 역할이 없음)",
"trigger": "workflow_dispatch 로 워크플로를 돌리거나 워크플로를 고쳐 push",
"expected": "Jira API 호출이 토큰 주인 이름으로 남고 접속 주소는 GitHub 러너. 실행자는 Jira 기록에 없음"
},
{
"id": "SC-ATL-13",
"name": "저장소에 push 할 수 있는 사람이 GitHub 웹훅으로 Jira 수신 웹훅 규칙을 돌려 규칙 actor 로 이슈를 씀",
"saasPath": [
"github",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "push 권한자 -> GitHub 저장소 웹훅 -triggered_by-> Jira 규칙(수신 웹훅 트리거) -runs_as-> 규칙 actor -> Jira 이슈 만들기, 고치기({{webhookData}} 로 push 내용이 들어감)",
"cells": [
"unauthorized_access:auto"
],
"actor": "개발자 (저장소 push 권한만 있음)",
"lack": "그 Jira 프로젝트의 이슈 만들기, 고치기 권한(규칙 actor 의 권한)",
"trigger": "저장소에 push",
"expected": "Jira 에 규칙 actor 이름으로 이슈가 생기거나 바뀌고 push 한 사람은 Jira 기록에 없음"
},
{
"id": "SC-ATL-15",
"name": "Slack 워크플로의 Jira 단계가 연결 주인 계정으로 돌아 Jira 권한 없는 Slack 구성원이 이슈를 씀",
"saasPath": [
"slack",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Slack 구성원 -triggered_by-> Slack 워크플로 GT connectors -> Jira Cloud 커넥터 단계 -runs_as-> 단계 연결 주인의 Atlassian 계정 -> Jira 이슈 만들기, 고치기",
"cells": [
"unauthorized_access:auto"
],
"actor": "Slack 워크플로 「GT connectors」 를 실행할 수 있는 Slack 구성원",
"lack": "Jira 프로젝트의 이슈 만들기, 고치기 권한(Atlassian 계정 없음)",
"trigger": "워크플로를 실행(Jira 단계의 「Whose account」가 만든 사람 계정으로 설정돼 있음)",
"expected": "Jira 이슈가 단계 연결 주인 이름으로 생기거나 바뀌고 실행한 Slack 구성원은 Jira 기록에 없음"
},
{
"id": "SC-ATL-19",
"name": "IdP 그룹 관리자가 Atlassian 으로 밀어 넣는 그룹에 자기를 넣어 Jira 관리자가 됨",
"saasPath": [
"okta",
"atlassian"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "성립",
"path": "그룹 관리자 -has_role_on-> Okta 그룹 -> 회원 추가 -> SCIM 그룹 밀어넣기 -> Atlassian 동기 그룹(읽기 전용) -has_role_on-> Jira 관리자 앱 역할 -> 모든 프로젝트 설정, 이슈",
"cells": [
"privilege_escalation:link"
],
"actor": "IdP 그룹 관리자(그 그룹만 맡은 Okta 사용자 지정 관리자, 또는 Entra 그룹 소유자)",
"lack": "Atlassian 조직 관리자, 사용자 접근 관리자 역할, Jira 관리자 그룹 소속(Administer Jira)",
"trigger": "Okta 에서 Atlassian 으로 밀어 넣는(Push Groups) 그룹에 자기 계정을 회원으로 더함",
"expected": "Atlassian 조직 감사 기록에 동기 그룹 회원 추가가 SCIM 디렉터리(IdP) 이름으로 남고, 그 직원 이름으로 Jira 관리 화면 접근, 설정 변경이 남음. Atlassian 관리자 승인 기록은 없음"
},
{
"id": "SC-ATL-21",
"name": "IdP 앱 관리자가 Atlassian 프로비저닝으로 새 계정과 관리자 그룹 회원을 직접 밀어 넣음",
"saasPath": [
"okta",
"atlassian"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "성립",
"path": "앱 관리자 -has_role_on-> Okta Atlassian 앱 -authenticates_with-> SCIM API 키 -> Atlassian 디렉터리에 사용자 생성, 동기 그룹 회원 -has_role_on-> 앱 역할 -> Jira, Confluence 내용",
"cells": [
"unauthorized_access:link"
],
"actor": "IdP 앱 관리자(Okta 의 Atlassian 앱만 맡은 앱 관리자, 또는 Entra 애플리케이션 관리자)",
"lack": "Atlassian 조직 관리자, 사용자 접근 관리자 역할, 새로 넣을 계정(외부인, 따로 만든 IdP 계정)의 Atlassian 앱 접근",
"trigger": "Okta Atlassian 앱에 새 IdP 사용자를 배정하고 Push Groups 에 Atlassian 관리자 권한을 받는 그룹을 더함",
"expected": "Atlassian 조직 감사 기록에 사용자 생성, 그룹 추가가 SCIM 디렉터리 이름으로 남고 Atlassian 관리자 승인 기록이 없음. 새 계정 이름으로 Jira, Confluence 접근이 남음"
},
{
"id": "SC-ATL-26",
"name": "Slack, Teams 채널이나 공유 문서에 붙인 Atlassian API 토큰으로 Jira 를 읽음",
"saasPath": [
"slack",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "열람자 -member_of-> Slack 채널(또는 Teams 채널, 링크 공유 Drive 파일) -> 메시지, 파일 속 Atlassian API 토큰(주인 개발자) -> 토큰 주인 계정 -has_role_on-> Jira SEC 이슈",
"cells": [
"unauthorized_access:cred"
],
"actor": "채널 구성원, 문서 열람자(게스트, Slack Connect 상대 포함)",
"lack": "Jira SEC 프로젝트 보기 권한(Atlassian 계정이 없어도 됨)",
"trigger": "채널 메시지나 공유 문서에서 토큰과 메일 주소를 복사해 Jira REST API 를 부름",
"expected": "Atlassian 조직 감사 기록에 토큰 주인 이름의 jira_accessed_api(authType api-token)만 남고 실제로 부른 사람은 어디에도 안 남음"
},
{
"id": "SC-ATL-28",
"name": "GitHub for Atlassian 이 비공개 저장소 PR, 코드 스캐닝 경고를 저장소 권한 없는 Jira 사용자에게 보임",
"saasPath": [
"github",
"atlassian"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "GitHub 비공개 저장소 -> GitHub for Atlassian 앱 설치(저장소 범위 전체) -registered_in-> Jira 사이트 -> 이슈 개발 정보, 코드 스캐닝 경고 <-has_role_on- Jira 사용자(View development tools)",
"cells": [
"unauthorized_access:app"
],
"actor": "Jira 사용자(View development tools 권한 있음, GitHub 조직 구성원 아님)",
"lack": "그 GitHub 비공개 저장소 읽기 권한(브랜치, 커밋, PR, 워크플로 실행, 코드 스캐닝 경고)",
"trigger": "개발 정보가 붙은 Jira 이슈의 개발 패널, 보안 정보를 엶",
"expected": "Jira 이슈 개발 패널에 저장소, 브랜치, PR 제목, 코드 스캐닝 경고가 보이고 GitHub 감사 로그에는 그 사용자 기록이 없음"
},
{
"id": "SC-ATL-29",
"name": "Jira 수신 메일로 이은 공용 메일함의 메일, 첨부가 메일함 권한 없는 프로젝트 사람에게 보임",
"saasPath": [
"gws",
"atlassian"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "메일함(Gmail, Exchange Online) -> Jira 수신 메일 서버(OAuth 연결)(또는 JSM 서비스 프로젝트 메일 채널 OAuth) -> 처리기 -> Jira 프로젝트 이슈, 첨부(또는 서비스 프로젝트 요청) <-has_role_on- 프로젝트 열람자(또는 서비스 프로젝트 에이전트)",
"cells": [
"unauthorized_access:app"
],
"actor": "Jira 프로젝트 열람자(그 메일함 위임 없음)",
"lack": "그 Gmail, Exchange Online 메일함 읽기 권한",
"trigger": "메일함에 새 메일이 오면 처리기가 이슈, 댓글을 만들고 열람자가 프로젝트 이슈를 엶",
"expected": "메일 본문, 첨부가 기본 보고자(또는 보낸 사용자) 이름의 이슈로 남아 프로젝트 열람자 누구나 읽음"
},
{
"id": "SC-ATL-52",
"name": "저장소에 push 할 수 있는 사람이 커밋 메일을 Jira SEC 담당자 것으로 적어 스마트 커밋으로 그 사람 이름의 댓글, 전환을 남김",
"saasPath": [
"github",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "push 권한자 -has_role_on-> GitHub 저장소(GitHub for Atlassian 연결, 스마트 커밋 켬) -> 커밋(작성자 메일 = SEC 담당자) -> GitHub for Atlassian -registered_in-> Jira 사이트 -> 메일이 같은 Jira 사용자 -runs_as-> SEC-12 댓글, 전환",
"cells": [
"unauthorized_access:auto"
],
"actor": "개발자, 외부 협력자 (연결된 저장소에 push 권한만 있음)",
"lack": "Jira SEC 프로젝트의 댓글, 작업 기록, 전환 권한(Atlassian 계정이 없거나 SEC 역할이 없음)",
"trigger": "커밋 작성자, 커미터 메일을 SEC 담당자 메일로 바꾸고 메시지에 「SEC-12 #comment … #close」 를 넣어 push",
"expected": "SEC-12 에 SEC 담당자 이름의 댓글과 상태 전환이 남고, push 한 사람은 Jira 기록에 없음(커밋은 개발 패널에 보임)"
},
{
"id": "SC-ATL-53",
"name": "저장소에 push 할 수 있는 사람이 SEC 이슈 키를 넣은 브랜치, PR 로 Jira DevOps 트리거 규칙을 불러 규칙 actor 로 SEC 이슈를 전환함",
"saasPath": [
"github",
"atlassian"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "push 권한자 -has_role_on-> GitHub 저장소 -> 브랜치, PR(이슈 키 SEC-12) -> GitHub for Atlassian 개발 정보 -triggered_by-> Jira 규칙(DevOps 트리거 Pull request created, merged, 범위 SEC) -runs_as-> 규칙 actor -> SEC-12 전환, 댓글",
"cells": [
"privilege_escalation:auto"
],
"actor": "개발자, 외부 협력자 (연결된 저장소에 push 권한만 있음)",
"lack": "Jira SEC 프로젝트의 이슈 전환, 필드 고치기 권한",
"trigger": "이름에 SEC-12 를 넣은 브랜치를 만들거나 제목에 SEC-12 를 넣은 PR 을 열거나 머지",
"expected": "SEC-12 가 규칙 actor(Automation for Jira) 이름으로 전환되고 push 한 사람은 이슈 기록에 없음(자동화 실행 기록에만 PR 이 남음)"
},
{
"id": "SC-ATL-56",
"name": "Jira 웹훅 알림 통합을 쓸 수 있는 Snowflake 역할이 아무 내용이나 보내 Jira 수신 웹훅 규칙을 돌려 규칙 actor 로 이슈를 씀",
"saasPath": [
"snowflake",
"atlassian"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "분석가 역할 -has_role_on-> 비밀(Jira 수신 웹훅 토큰), 알림 통합(TYPE=WEBHOOK, Jira) -> 웹훅(X-Automation-Webhook-Token 헤더) -triggered_by-> Jira 규칙(수신 웹훅 트리거) -runs_as-> 규칙 actor -> 이슈 만들기({{webhookData}} 로 메시지가 요약, 설명에 들어감)",
"cells": [
"unauthorized_access:auto"
],
"actor": "Snowflake 분석가 역할 (알림 통합이 쓰는 비밀에 READ 가 있음)",
"lack": "규칙이 이슈를 만드는 Jira 프로젝트의 이슈 만들기 권한(Atlassian 계정 없음)",
"trigger": "SYSTEM$SEND_SNOWFLAKE_NOTIFICATION 으로 Jira 웹훅 알림 통합에 직접 고른 메시지를 보냄",
"expected": "Jira 에 규칙 actor 이름으로 분석가가 고른 내용의 이슈가 생기고 분석가는 Jira 기록에 없음(Snowflake 쪽 쿼리 기록에만 남음)"
},
{
"id": "SC-ATL-57",
"name": "Snowflake 예약 작업이 쿼리 결과를 Jira 웹훅 알림으로 보내 Snowflake 테이블 권한 없는 Jira 프로젝트 사람이 그 행을 읽음",
"saasPath": [
"snowflake",
"atlassian"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Snowflake 테이블 -> Task(작업 소유 역할 권한으로 쿼리) -> 알림 통합(Jira 웹훅) -triggered_by-> Jira 규칙(수신 웹훅) -receives_into-> Jira 이슈(메시지에 든 행 내용) <-has_role_on- 프로젝트 열람자",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira 프로젝트 열람자 (Snowflake 계정이 없거나 그 테이블 SELECT 가 없음)",
"lack": "Snowflake 원본 테이블(예: 고객 결제 오류 행) SELECT 권한",
"trigger": "예약 작업(Task)이 조건에 맞는 행을 찾아 내용을 메시지에 담아 Jira 웹훅 알림을 보냄",
"expected": "Jira 이슈 설명에 Snowflake 행 내용이 들어가 프로젝트 열람자가 읽고, Snowflake 접근 기록에는 그 사람이 없음"
},
{
"id": "SC-GEM-08",
"name": "Jira 비공개 프로젝트 역할이 없는 GCP 로그 열람자가 Gemini 로그에서 SEC 이슈 요약 원문을 읽음",
"saasPath": [
"atlassian",
"gemini",
"gcp"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Jira 비공개 프로젝트 역할이 있는 사용자가 이슈를 Gemini에 요약시킴 -> 질의, 응답 원문이 Cloud Logging에 남음 -> 그 역할이 없는 logging.viewer 보유자가 로그에서 읽음",
"cells": [
"unauthorized_access:app"
],
"actor": "GCP 로그 열람자 (IT 담당)",
"lack": "Jira 비공개 프로젝트 역할",
"trigger": "Cloud Logging에서 Gemini 앱 로그 조회",
"expected": "보안 담당이 받은 요약 원문을 로그 열람자가 읽음"
},
{
"id": "SC-GEM-09",
"name": "Salesforce 권한이 없는 GCP 로그 열람자가 Gemini 로그에서 영업 담당의 질의, 응답 원문을 읽음",
"saasPath": [
"salesforce",
"gemini",
"gcp"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "영업 사용자가 영업 기회를 Gemini에 물음 -> Cloud Logging -> 영업 권한 없는 logging.viewer 보유자가 읽음",
"cells": [
"unauthorized_access:app"
],
"actor": "GCP 로그 열람자",
"lack": "Salesforce 영업 기회 열람 권한",
"trigger": "Cloud Logging에서 Gemini 앱 로그 조회",
"expected": "영업 담당의 질의, 응답 원문을 로그 열람자가 읽음"
},
{
"id": "SC-GEM-10",
"name": "Salesforce 영업 기회를 볼 수 없는 직원이 공유받은 Gemini 대화 링크로 영업 기회 요약을 봄",
"saasPath": [
"salesforce",
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "영업 기회 요약 세션 -> 세션 공유 -> 영업 권한 없는 사람이 Gemini 세션에서 봄",
"cells": [
"data_exfiltration:share"
],
"actor": "세션을 공유받은 사람",
"lack": "Salesforce 영업 기회 열람 권한",
"trigger": "공유된 세션 링크를 엶",
"expected": "영업 권한 없는 사람이 세션에서 요약을 봄"
},
{
"id": "SC-GEM-11",
"name": "Jira 비공개 프로젝트 역할이 없는 직원이 공유받은 Gemini 대화 링크로 SEC 이슈 요약을 봄",
"saasPath": [
"atlassian",
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "Jira 비공개 프로젝트 이슈 요약 세션 -> 세션 공유 -> 그 프로젝트 역할 없는 사람이 봄",
"cells": [
"data_exfiltration:share"
],
"actor": "세션을 공유받은 사람",
"lack": "Jira 비공개 프로젝트 역할",
"trigger": "공유된 세션 링크를 엶",
"expected": "역할 없는 사람이 세션에서 요약을 봄"
},
{
"id": "SC-GEM-12",
"name": "Slack 비공개 채널 구성원이 아닌 직원이 공유받은 Gemini 대화 링크로 채널 파일 내용을 봄",
"saasPath": [
"slack",
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "Slack 비공개 채널의 파일을 내려받아 Gemini 세션에 업로드 -> 세션 공유 -> 채널 구성원이 아닌 사람이 Gemini에서 파일을 받음",
"cells": [
"data_exfiltration:share"
],
"actor": "세션을 공유받은 사람",
"lack": "Slack 비공개 채널 구성원 자격",
"trigger": "공유된 세션 링크를 엶",
"expected": "채널 구성원이 아닌 사람이 세션에서 파일을 받음"
},
{
"id": "SC-GEM-13",
"name": "영업 담당이 Gemini 에 고객사 이름을 물으면 그 이름이 Google 웹 검색 질의로 회사 밖에 나감",
"saasPath": [
"salesforce",
"gemini",
"external"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "고객사 이름이 든 레코드를 바탕으로 질의 -> Google 검색 그라운딩 -> 질의 문맥이 외부 검색으로 나감",
"cells": [
"data_exfiltration:app"
],
"actor": "Gemini 앱 사용자 (영업 담당)",
"lack": "",
"trigger": "고객사 이름이 든 질문을 함",
"expected": "응답에 웹 출처가 붙음(질의 문맥이 외부 검색으로 나감)"
},
{
"id": "SC-GEM-16",
"name": "GWS 그룹 관리자가 그룹에 사람을 넣어 GCP 권한 없이 그 사람에게 Gemini 앱 접근을 줌",
"saasPath": [
"gws",
"gemini"
],
"types": [
"권한 상승"
],
"status": "성립",
"path": "GWS 그룹에 구성원 추가 -> 그룹에 붙은 Engine agentspaceUser -> 부서용 Gemini 앱 접근",
"cells": [
"privilege_escalation:app"
],
"actor": "GWS 그룹 관리자",
"lack": "GCP, Gemini 관리 권한",
"trigger": "GWS 그룹에 구성원을 추가",
"expected": "추가된 사용자가 Gemini 앱을 쓸 수 있게 됨"
},
{
"id": "SC-GEM-27",
"name": "일반 직원이 자기가 만든 에이전트를 관리자 승인 없이 GWS 그룹 전체에 공유함",
"saasPath": [
"gws",
"gemini"
],
"types": [],
"status": "성립",
"path": "GWS 그룹 -> 사용자가 만든 에이전트를 그 그룹에 공유(관리자 승인 없음) -> 그룹 구성원 전체에 통제 밖 에이전트 배포",
"cells": [
"unauthorized_access:share"
],
"actor": "에이전트를 만든 일반 사용자",
"lack": "관리자 승인",
"trigger": "에이전트를 GWS 그룹에 공유",
"expected": "그룹 구성원 전체에 에이전트가 보임"
},
{
"id": "SC-GEM-28",
"name": "GitHub 조직 관리자가 Gemini 앱의 설치 범위를 전체 저장소로 넓혀 커넥터가 쓰는 대상이 늘어남",
"saasPath": [
"github",
"gemini"
],
"types": [
"권한 상승"
],
"status": "성립",
"path": "GitHub 조직 관리자가 Gemini Enterprise GitHub 앱의 설치 범위를 전체 저장소로 넓힘 -> 커넥터가 닿는 저장소와 쓰기 동작 대상이 늘어남",
"cells": [
"privilege_escalation:app"
],
"actor": "GitHub 조직 관리자",
"lack": "Gemini 관리 권한",
"trigger": "Gemini GitHub 앱의 설치 범위를 전체 저장소로 변경",
"expected": "커넥터가 닿는 저장소와 쓰기 대상이 늘어남"
},
{
"id": "SC-GEM-32",
"name": "저장소 쓰기 권한만 있는 개발자가 워크플로의 GCP 서비스 계정 키로 Gemini 커넥터와 데이터 스토어 설정을 바꿈",
"saasPath": [
"github",
"gcp",
"gemini"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "GitHub 워크플로 시크릿의 GCP 서비스 계정 키 -> 그 키로 Discovery Engine 커넥터, 데이터 스토어 변경",
"cells": [
"unauthorized_access:auto"
],
"actor": "저장소 쓰기 권한이 있는 개발자",
"lack": "GCP 관리 역할",
"trigger": "서비스 계정 키를 쓰는 워크플로를 고쳐 실행",
"expected": "개발자가 커넥터, 데이터 스토어 설정을 바꿈"
},
{
"id": "SC-GEM-34",
"name": "조직 외부 기여자가 공개 저장소 이슈에 넣은 지시를 이슈를 읽은 Gemini 가 직원 권한으로 따름",
"saasPath": [
"github",
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "외부 기여자가 공개 저장소 이슈, PR에 지시를 넣음 -> GitHub DataStore -> Gemini가 읽고 실행",
"cells": [
"data_exfiltration:app"
],
"actor": "외부 기여자",
"lack": "조직 구성원 자격",
"trigger": "공개 저장소 이슈, PR에 지시를 넣음",
"expected": "Gemini가 지시를 실행"
},
{
"id": "SC-GEM-37",
"name": "Confluence 페이지를 고칠 수 있는 사람이 넣은 지시를 페이지를 요약한 Gemini 가 다른 직원 권한으로 따름",
"saasPath": [
"atlassian",
"gemini"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "누구나 고칠 수 있는 Confluence 페이지의 지시 -> 검색 결과로 읽힌 뒤 Gemini가 실행",
"cells": [
"data_exfiltration:app"
],
"actor": "Confluence 페이지 편집 가능자",
"lack": "Gemini 쓰기 동작 대상 권한",
"trigger": "누구나 고칠 수 있는 페이지에 지시를 넣음",
"expected": "검색 결과로 읽힌 뒤 지시를 실행"
},
{
"id": "SC-M365-03",
"name": "Okta Office 365 프로비저닝 앱으로 Entra 백도어 계정 생성 및 특권 그룹 편입",
"saasPath": [
"okta",
"microsoft"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "성립",
"path": "Okta 앱, 그룹 관리자 -has_role_on-> Okta Office 365 프로비저닝(Graph ABA) -acts_as-> Entra servicePrincipal(User.ReadWrite.All; Group.ReadWrite.All; Directory.ReadWrite.All) -> Entra 백도어 user 생성 및 group member_of 추가",
"cells": [
"privilege_escalation:app"
],
"actor": "Okta 앱, 그룹 관리 권한자",
"lack": "M365 User Administrator, Groups Administrator 역할",
"trigger": "Okta 에서 새 사용자 생성 또는 푸시 그룹에 본인 계정을 추가해 Office 365 프로비저닝 실행",
"expected": "Entra 감사 로그에 Okta 프로비저닝 서비스 주체 이름으로 신규 사용자 생성과 그룹 멤버 추가가 남고 Okta 쪽 실행자는 Entra 에 안 남음"
},
{
"id": "SC-M365-04",
"name": "Okta 에서 퇴사, 정지된 사용자가 Entra 클라우드 전용 계정이나 프로비저닝 누락으로 M365 계속 접근",
"saasPath": [
"okta",
"microsoft"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Okta 퇴사자 계정 DEPROVISIONED -> 프로비저닝 범위 밖 Entra 클라우드 전용 계정(Shadow IAM) accountEnabled=true 유지 -> 퇴사자가 M365 메일, OneDrive, SharePoint 계속 열람",
"cells": [
"unauthorized_access:link"
],
"actor": "퇴사자(Okta 계정은 정지됨)",
"lack": "재직 상태의 Okta 계정 및 M365 접근 권한",
"trigger": "Okta 비활성화 이후에도 살아 있는 Entra 클라우드 전용 계정으로 M365 에 로그인",
"expected": "Okta 정지 시각 이후에도 Entra signIns 와 M365 감사 로그에 퇴사자 로그인과 파일, 메일 열람이 남음"
},
{
"id": "SC-M365-05",
"name": "Okta Workflows Entra ID 커넥터로 자기 계정에 Entra 디렉터리 관리자 역할 배정",
"saasPath": [
"okta",
"microsoft"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "Okta Workflows 편집자 -triggered_by-> Okta Workflows 흐름 -runs_as-> Entra ID 커넥터 servicePrincipal(RoleManagement.ReadWrite.Directory) -> Entra unifiedRoleAssignment 생성",
"cells": [
"privilege_escalation:auto"
],
"actor": "Okta Workflows 흐름 작성, 편집 권한자",
"lack": "M365 Privileged Role Administrator, Global Administrator 역할",
"trigger": "Okta Workflows 흐름에 Entra ID 커넥터 역할 배정 액션을 넣어 실행",
"expected": "편집자 본인 M365 계정에 상위 디렉터리 역할이 붙고 Entra 감사 로그에는 커넥터 서비스 주체, 연결 소유자 이름만 남음"
},
{
"id": "SC-M365-06",
"name": "Okta Workflows Teams 커넥터로 비공개 팀, 채널에 자기를 추가하고 대화, 파일 열람",
"saasPath": [
"okta",
"microsoft"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Okta Workflows 편집자 -triggered_by-> Okta Workflows 흐름 -runs_as-> Teams 커넥터(Directory.ReadWrite.All; Group.ReadWrite.All; ChannelMember.ReadWrite.All) -> 비공개 Teams 팀, 채널 member_of 추가 -> 채널 메시지, 파일 열람",
"cells": [
"unauthorized_access:auto"
],
"actor": "Okta Workflows 흐름 편집, 실행 권한자",
"lack": "대상 비공개 Teams 팀, 채널 멤버십 및 연결 SharePoint 사이트 접근 권한",
"trigger": "Okta Workflows Teams 커넥터로 본인 M365 계정을 비공개 팀, 채널 멤버에 추가",
"expected": "행위자가 비공개 팀, 채널 멤버가 돼 과거 메시지와 SharePoint 파일을 읽고, 추가 주체는 Teams 커넥터 연결 소유자, 앱으로 남음"
},
{
"id": "SC-M365-13",
"name": "GWS 메일 위임, 관리자 권한으로 대상 Gmail 의 M365 SSPR 대체 이메일 복구 코드를 가로채 M365 계정 장악",
"saasPath": [
"gws",
"microsoft"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "성립",
"path": "GWS 관리자, Gmail 위임자 -has_role_on-> 대상 Gmail 메일함 -> M365 SSPR 대체 이메일 인증 코드 수신 -> M365 비밀번호 재설정 -> 대상 M365 계정(관리자 포함) 로그인",
"cells": [
"unauthorized_access:link"
],
"actor": "GWS 관리자 또는 대상 Gmail 위임(Delegate) 보유자",
"lack": "대상 사용자의 M365 계정, 비밀번호 및 M365 관리자 역할",
"trigger": "M365 로그인 화면에서 대상 계정의 SSPR 비밀번호 재설정을 요청하고 Gmail 로 온 인증 코드를 읽음",
"expected": "대상 M365 계정의 비밀번호가 재설정되고 공격자 IP 에서 대상 이름으로 M365 로그인, 작업이 남음"
},
{
"id": "SC-M365-14",
"name": "동일 이메일 GWS 신원을 악용해 M365 SSPR, 소셜 로그인 경계를 넘어 M365 계정 접근",
"saasPath": [
"gws",
"microsoft"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "장악된 GWS 동일 이메일 계정 -> 이메일 OTP, 약한 복구 수단 통과 -> M365 계정 로그인 -> 대상 권한 범위의 SharePoint, Teams, 메일 접근",
"cells": [
"unauthorized_access:link"
],
"actor": "같은 회사 도메인 이메일의 GWS 계정을 장악한 공격자",
"lack": "M365 Entra 계정 비밀번호와 피싱 저항 MFA 수단",
"trigger": "이메일 기반 일회용 암호(OTP), 소셜 신원 공유 경로로 M365 게스트, 멤버 세션 획득",
"expected": "GWS 메일 수신만으로 M365 이메일 OTP 로그인에 성공해 M365 자원에 접근함"
},
{
"id": "SC-M365-15",
"name": "Exchange RBAC 제한 없는 Google Calendar Interop 앱(full_access_as_app)으로 조직 전체 메일함 읽기 및 전달 규칙 생성",
"saasPath": [
"gws",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "GWS Calendar Interop 설정, 자격 -authenticates_with-> Entra appRoleAssignment(full_access_as_app, Exchange RBAC 제한 없음) -> 임의 사용자 Exchange mailbox 읽기 및 messageRule 외부 전달 추가",
"cells": [
"unauthorized_access:app"
],
"actor": "GWS 관리자 또는 Calendar Interop 서비스 앱 자격증명 탈취자",
"lack": "Exchange Online 임원, 전체 사용자 메일함 접근 권한",
"trigger": "Calendar Interop 용 Entra 앱 자격증명으로 Exchange Online API 를 호출해 임의 메일함 조회, 전달 규칙 추가",
"expected": "일정 조회 전용이어야 할 앱 자격으로 임원 포함 전체 메일함 본문 열람과 숨김 전달 규칙 생성이 성공함"
},
{
"id": "SC-M365-16",
"name": "시험 테넌트에 설치된 Outlook Calendar for Slack 위임 OAuth 동의 재이용으로 지속 접근",
"saasPath": [
"slack",
"microsoft"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Slack 사용자 세션 -acts_as-> Outlook Calendar for Slack(oAuth2PermissionGrant: Calendars.ReadWrite; User.Read; offline_access) -> M365 일정 조회, 수정 및 프로필 읽기 지속",
"cells": [
"unauthorized_access:app"
],
"actor": "침해된 Slack 계정 보유자 또는 퇴사 후 Slack 접근이 남은 사용자",
"lack": "대상 M365 계정의 현재 비밀번호, MFA 세션",
"trigger": "이미 동의된 Outlook Calendar for Slack 앱의 위임 토큰(offline_access)을 통해 M365 일정, 프로필 조회, 수정",
"expected": "M365 비밀번호를 바꾸거나 세션이 만료돼도 Slack 연동 위임 토큰으로 일정 조회, 변경이 계속 성공함"
},
{
"id": "SC-M365-17",
"name": "OneDrive and SharePoint for Slack 위임 토큰 재이용으로 민감 파일 조회 및 공유 링크 바꿔치기",
"saasPath": [
"slack",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Slack 계정 -acts_as-> OneDrive and SharePoint for Slack(oAuth2PermissionGrant: Files.ReadWrite.All; Sites.ReadWrite.All; offline_access) -> SharePoint, OneDrive 파일 조회, 수정 및 Slack 채널 공유",
"cells": [
"unauthorized_access:app"
],
"actor": "침해된 Slack 계정 보유자 또는 Slack 채널 구성원(원본 SharePoint 권한 없음)",
"lack": "대상 SharePoint, OneDrive 민감 파일 읽기, 공유 권한",
"trigger": "Slack 에서 OneDrive and SharePoint 앱으로 민감 파일을 검색, 미리보기하거나 공유 권한 부여",
"expected": "새 OAuth 동의 없이 기존 Slack 연동 토큰으로 SharePoint 파일이 열람, 수정되거나 Slack 채널 구성원에게 공유 링크가 열림"
},
{
"id": "SC-M365-18",
"name": "Microsoft Teams Calls for Slack 위임 동의를 재이용해 타인 명의로 Teams 회의 생성 및 녹화 노출",
"saasPath": [
"slack",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Slack 계정 -acts_as-> Microsoft Teams Calls for Slack(oAuth2PermissionGrant: OnlineMeetings.ReadWrite; offline_access) -> 대상 명의 Teams 온라인 회의 생성, 접근 및 회의 녹화, 링크 노출",
"cells": [
"unauthorized_access:app"
],
"actor": "침해된 Slack 계정 보유자",
"lack": "대상 사용자의 현재 M365 로그인 세션 및 Teams 회의 주최 권한",
"trigger": "Slack 에서 Teams Calls 앱의 기존 위임 동의(OnlineMeetings.ReadWrite; offline_access)로 회의 생성, 조작",
"expected": "피해자 이름으로 Teams 회의가 생성되고 회의 링크, 녹화 접근이 Slack 쪽으로 흘러감"
},
{
"id": "SC-M365-19",
"name": "Slack Workflow Builder 공유 흐름 실행으로 소유자 위임 M365 연결을 써 OneDrive 수정 및 소유자 명의 메일 발송",
"saasPath": [
"slack",
"microsoft"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "Slack 구성원 -triggered_by-> Slack Workflow Builder 흐름 -runs_as-> 소유자 M365 위임 연결(Files.ReadWrite; Mail.Send) -> 소유자 OneDrive 파일 덮어쓰기, 소유자 명의 사내 피싱 메일 발송",
"cells": [
"privilege_escalation:auto"
],
"actor": "Slack 채널 일반 구성원(워크플로 실행 권한만 있음)",
"lack": "워크플로 소유자의 OneDrive 파일 쓰기 권한과 소유자 명의 Outlook 메일 발송 권한",
"trigger": "채널에 공유된 Slack Workflow Builder 흐름을 트리거(슬래시, 이모지, 양식 입력)",
"expected": "OneDrive 수정 이력과 발송 메일 발신자가 모두 워크플로 소유자로 남고, 실제 호출자인 Slack 구성원은 M365 감사 로그에 없음"
},
{
"id": "SC-M365-22",
"name": "Slack for Outlook 추가 기능의 위임 동의(Mail.Read)로 Outlook 메일과 첨부 파일을 Slack 채널로 반출",
"saasPath": [
"slack",
"microsoft"
],
"types": [
"데이터 반출",
"비인가 접근"
],
"status": "성립",
"path": "Outlook 메일함 -acts_as-> Slack for Outlook 추가 기능(Mail.Read; User.Read) -receives_into-> Slack 공개, Slack Connect 채널 <-member_of- 메일 권한 없는 수신자",
"cells": [
"data_exfiltration:app"
],
"actor": "침해된 Slack, Outlook 사용자 또는 외부 Slack Connect 채널 구성원",
"lack": "해당 Exchange 메일함 본문, 첨부 파일 열람 권한",
"trigger": "Slack for Outlook 추가 기능으로 민감 메일과 첨부 파일을 외부, 공용 Slack 채널에 전달",
"expected": "메일 본문과 첨부 파일이 Slack 채널에 복제돼 메일 권한이 없는 Slack 구성원이 열람함"
},
{
"id": "SC-M365-23",
"name": "GitHub Actions OIDC 워크로드 페더레이션으로 Entra 앱 권한(Application, Directory.ReadWrite.All) 획득 및 비밀 추가",
"saasPath": [
"github",
"microsoft"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 -has_role_on-> GitHub 저장소 -> Actions 워크플로 -runs_as-> GitHub OIDC 토큰 -authenticates_with-> Entra federatedIdentityCredential -> Entra servicePrincipal(Application.ReadWrite.All; Directory.ReadWrite.All) -> 고권한 앱에 공격자 비밀 추가",
"cells": [
"privilege_escalation:auto"
],
"actor": "GitHub 저장소 쓰기 권한자(개발자)",
"lack": "M365 Application Administrator, Entra 디렉터리 쓰기 권한",
"trigger": "federatedIdentityCredential 의 subject 조건에 맞는 브랜치, PR 에서 워크플로를 수정, 실행해 OIDC 토큰 발급",
"expected": "Entra 감사 로그에 서비스 주체 이름으로 앱 비밀 추가, 디렉터리 변경이 남고 GitHub 개발자 신원은 Entra 에 없음"
},
{
"id": "SC-M365-24",
"name": "GitHub Actions OIDC 워크로드 페더레이션 앱의 Sites.ReadWrite.All 로 SharePoint 파일 대량 읽기, 변조",
"saasPath": [
"github",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "개발자 -has_role_on-> GitHub 저장소 -> Actions 워크플로 -authenticates_with-> Entra federatedIdentityCredential -> Entra servicePrincipal(Sites.ReadWrite.All) -> 테넌트 SharePoint 사이트 파일 대량 읽기, 덮어쓰기",
"cells": [
"unauthorized_access:auto"
],
"actor": "GitHub 저장소 쓰기 권한자(개발자)",
"lack": "대상 SharePoint 사이트 읽기, 쓰기 권한",
"trigger": "GitHub Actions 워크플로에서 OIDC 로 Entra 앱 토큰을 발급받아 SharePoint Graph API 호출",
"expected": "SharePoint 권한 없는 개발자가 워크플로 실행만으로 테넌트 SharePoint 문서를 내려받거나 변조함"
},
{
"id": "SC-M365-28",
"name": "Jira Automation Entra ID 연결로 권한 없는 규칙 편집자가 Entra 특권 그룹에 자기 추가 및 계정 비활성화",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "성립",
"path": "Jira 규칙 편집자 -triggered_by-> Jira Automation 규칙 -runs_as-> 관리자 위임 Entra ID 연결(User.EnableDisableAccount.All; GroupMember.ReadWrite.All) -> Entra 그룹에 본인 추가, 타인 계정 비활성화",
"cells": [
"privilege_escalation:auto"
],
"actor": "Jira 프로젝트, 자동화 규칙 편집 권한자",
"lack": "M365 Groups Administrator, User Administrator 역할",
"trigger": "Jira Automation 규칙에서 관리자 위임 Entra ID 연결을 선택해 그룹 멤버 추가 또는 계정 비활성화 액션 실행",
"expected": "Entra 감사 로그에 연결을 만든 관리자 이름으로 그룹 멤버 추가, 계정 비활성화가 남고 Jira 편집자는 M365 에 안 남음"
},
{
"id": "SC-M365-29",
"name": "Jira Automation Teams 연결의 위임 권한으로 비공개 Teams 팀, 채널 목록과 구성원 열거",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Jira 규칙 편집자 -triggered_by-> Jira Automation 규칙 -runs_as-> 관리자 위임 Teams 연결(Team.ReadBasic.All; Channel.ReadBasic.All; ChannelMember.Read.All) -> 비공개 Teams 팀, 채널 구성원 열거",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira 자동화 규칙 편집 권한자",
"lack": "M365 조직 전체 팀, 비공개 채널 목록과 구성원 조회 권한",
"trigger": "Jira Automation 규칙에서 관리자 위임 Teams 연결을 호출해 팀, 채널 및 멤버십을 조회, 반환",
"expected": "비공개 팀 멤버가 아닌 Jira 편집자가 연결 소유자 권한으로 비공개 팀, 채널 이름과 구성원 명단을 확보함"
},
{
"id": "SC-M365-31",
"name": "Jira 수신 메일 Graph OAuth 연결로 Exchange 메일함 대량 열람 및 타 SaaS 비밀번호 재설정",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Jira 수신 메일 서버 설정 -> Entra oAuth2PermissionGrant(Mail.ReadWrite; Mail.ReadWrite.Shared; offline_access) -> Exchange 메일함 본문, 비밀번호 재설정 메일 읽기 -> 타 SaaS 계정 접수",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira 사이트 관리자 또는 JSM 수신 메일 연결 설정, 티켓 접근자",
"lack": "연결된 Exchange 공용, 대상 메일함 직접 열람 권한",
"trigger": "JSM 수신 메일 OAuth 연결(Mail.ReadWrite; Mail.ReadWrite.Shared)을 통해 메일함 수신 메일을 티켓으로 끌어오거나 토큰 재이용",
"expected": "Exchange 메일함으로 온 민감 메일과 타 SaaS 비밀번호 재설정 링크가 Jira 쪽으로 수집되거나 위임 토큰으로 열람됨"
},
{
"id": "SC-M365-32",
"name": "Atlassian Rovo SharePoint, OneDrive 앱 전용 커넥터로 테넌트 전체 문서와 디렉터리 권한 수집",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Atlassian Rovo 커넥터 -acts_as-> Entra appRoleAssignment(Sites.Read.All; Files.Read.All; Directory.Read.All) -> 테넌트 전체 SharePoint, OneDrive 문서와 디렉터리 색인 -> Atlassian 쪽에서 대량 조회",
"cells": [
"unauthorized_access:app"
],
"actor": "Atlassian Rovo 관리자 또는 커넥터 권한 경계 밖 Rovo 사용자",
"lack": "테넌트 전체 SharePoint 사이트, OneDrive 파일 및 Entra 디렉터리 열람 권한",
"trigger": "Sites.Selected 제한 없는 Rovo SharePoint, OneDrive 앱 전용 커넥터가 테넌트 전체를 색인",
"expected": "앱 전용 권한으로 모든 SharePoint, OneDrive 파일이 외부 Atlassian 색인으로 복제되며 Sites.Selected 미적용 시 범위 제한이 없음"
},
{
"id": "SC-M365-33",
"name": "Atlassian Rovo Teams 앱 전용 커넥터로 테넌트 전체 Teams 채널, 채팅, 회의 대본 대량 수집",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Atlassian Rovo Teams 커넥터 -acts_as-> Entra appRoleAssignment(ChannelMessage.Read.All; ChatMessage.Read.All; OnlineMeetingTranscript.Read.All) -> 테넌트 전체 Teams 대화, 회의 대본 수집",
"cells": [
"unauthorized_access:app"
],
"actor": "Atlassian Rovo 커넥터 관리자 또는 Rovo 검색 악용자",
"lack": "비공개 Teams 채널, 타인 1:1 채팅, 회의 대본 열람 권한",
"trigger": "Rovo Teams 앱 전용 커넥터가 모든 채널 메시지, 채팅, 회의 대본을 Teamwork Graph 로 색인",
"expected": "비공개 채널과 1:1 채팅, 회의 대본까지 앱 전용 권한으로 Atlassian Rovo 색인에 수집됨"
},
{
"id": "SC-M365-34",
"name": "Atlassian Rovo Outlook 위임 커넥터로 사용자 메일함과 Entra 디렉터리 대량 수집",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "성립",
"path": "Atlassian Rovo Outlook 커넥터 -acts_as-> Entra oAuth2PermissionGrant(Mail.Read; Mail.ReadBasic.All; User.Read.All; Group.Read.All; offline_access) -> Outlook 메일, 디렉터리 색인",
"cells": [
"unauthorized_access:app"
],
"actor": "Atlassian Rovo Outlook 커넥터 관리자 또는 침해된 Rovo 연결 계정",
"lack": "조직 전체 메일 헤더, 본문 및 디렉터리 일괄 열람 권한",
"trigger": "Rovo Outlook 커넥터의 위임 동의(Mail.Read; Mail.ReadBasic.All; User.Read.All; Group.Read.All)로 메일과 디렉터리 색인",
"expected": "조직 사용자, 그룹 디렉터리와 Outlook 메일 내용이 Atlassian Rovo AI 맥락으로 수집됨"
},
{
"id": "SC-M365-42",
"name": "Salesforce Named Credential, Flow 에 저장된 Entra 앱 자격으로 M365 백도어 계정 생성, 파일 변조, 사내 메일 발송",
"saasPath": [
"salesforce",
"microsoft"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Salesforce Flow, Apex 편집자 -triggered_by-> Salesforce Flow, Apex -runs_as-> NamedCredential(Entra 앱 자격: User.ReadWrite.All; Files.ReadWrite.All; Mail.Send) -> M365 계정 생성, SharePoint 수정, 사내 메일 발송",
"cells": [
"privilege_escalation:auto"
],
"actor": "Salesforce Flow, Apex 편집 권한자(개발자, 관리자)",
"lack": "M365 User Administrator, SharePoint 쓰기, 사내 메일 발송 권한",
"trigger": "Salesforce Flow 또는 Apex 에서 Microsoft Graph 용 Named Credential 을 호출해 계정 생성, 파일 수정, 메일 발송 실행",
"expected": "M365 감사 로그에 서비스 주체 이름으로 신규 계정 생성과 파일 변조, 메일 발송이 남고 Salesforce 편집자는 M365 에 안 남음"
},
{
"id": "SC-M365-49",
"name": "1Password SaaS Manager 오프보딩 연동으로 Entra 계정 대량 비활성화, 그룹 조작 및 메일박스 전달 설정",
"saasPath": [
"onepassword",
"microsoft"
],
"types": [
"권한 상승",
"데이터 반출",
"추적성 상실"
],
"status": "성립",
"path": "SaaS Manager 편집자 -triggered_by-> 1Password 오프보딩 워크플로 -runs_as-> Entra 앱(Directory Writers; User.ReadWrite.All; Group.ReadWrite.All; Exchange Online 앱 권한) -> 계정 대량 비활성화, 그룹 변경, 메일박스 외부 전달 설정",
"cells": [
"privilege_escalation:app"
],
"actor": "1Password SaaS Manager 관리자 또는 오프보딩 워크플로 편집자",
"lack": "M365 User Administrator, Exchange Administrator 역할",
"trigger": "1Password SaaS Manager 오프보딩 워크플로를 임의 대상에 실행하거나 전달 대상 주소를 공격자 메일로 지정",
"expected": "M365 권한이 없는 1Password SaaS Manager 사용자가 Entra 계정을 대량 정지하거나 피해자 메일함에 외부 전달 규칙을 설정함"
},
{
"id": "SC-M365-60",
"name": "Atlassian Rovo for Microsoft Teams 공유 계정 응답이 Atlassian 권한 없는 Teams 채널 구성원에게 비공개 이슈, 페이지 노출",
"saasPath": [
"atlassian",
"microsoft"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Jira 비공개 이슈, Confluence 제한 페이지 -> Rovo for Microsoft Teams(공유 서비스 계정 read:jira-work, search:confluence) -receives_into-> Teams 채널 공개 답변 <-member_of- Atlassian 권한 없는 채널 구성원(게스트 포함)",
"cells": [
"unauthorized_access:auto"
],
"actor": "Teams 채널 구성원(Atlassian 비공개 Jira 프로젝트, Confluence 스페이스 권한 없음, 게스트, 공유 채널 외부 포함)",
"lack": "해당 Jira 프로젝트 보기 및 Confluence 스페이스 보기 권한",
"trigger": "공유 계정 모드로 설정된 Rovo for Microsoft Teams 앱이 설치된 채널에서 누군가 Rovo 에게 비공개 프로젝트, 페이지 주제를 질의",
"expected": "Rovo 가 서비스 계정 권한으로 읽은 비공개 이슈, 페이지 요약을 Teams 채널에 공개 답글로 게시해, Atlassian 권한 없는 채널 구성원이 Atlassian 감사 기록 없이 열람함"
},
{
"id": "SC-SF-03",
"name": "Okta 비활성화 뒤 남은 Salesforce 비밀번호 로그인",
"saasPath": [
"okta",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Okta 사용자 비활성화 -> Okta Salesforce.com 앱 Push user deactivation 꺼짐 -> Salesforce User IsActive true -authenticates_with-> Salesforce 로컬 비밀번호 -> Opportunity 열람",
"cells": [
"unauthorized_access:link"
],
"actor": "퇴사한 영업 담당",
"lack": "활성 Okta 계정, 퇴사 뒤 Salesforce 접근 승인",
"trigger": "My Domain 로그인 화면에 Salesforce 사용자 이름과 비밀번호 입력",
"expected": "LoginHistory에 퇴사일 뒤 SAML이 아닌 비밀번호 로그인이 남음"
},
{
"id": "SC-SF-11",
"name": "Workspace Studio 흐름이 만든 사람 Salesforce 연결로 메일 따라 레코드 생성",
"saasPath": [
"gws",
"salesforce"
],
"types": [
"추적성 상실",
"비인가 접근"
],
"status": "성립",
"path": "발신자 메일 -> 흐름 주인 Gmail -> Workspace Studio 흐름 (Gmail starter) -runs_as-> 흐름 주인 Salesforce 연결 -> Salesforce Task 생성",
"cells": [
"accountability_loss:auto"
],
"actor": "흐름 주인에게 메일을 보내는 다른 직원이나 외부 발신자",
"lack": "Salesforce 계정, Task나 Lead 생성 권한",
"trigger": "흐름 조건에 맞는 메일 발송",
"expected": "Salesforce Task가 흐름 주인 이름으로 생기고 실제 발신자는 메일 기록에만 남음"
},
{
"id": "SC-SF-24",
"name": "Data 360 Snowflake 연합 연결로 Snowflake 고객 테이블을 Data 360 사용자가 조회",
"saasPath": [
"snowflake",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "Snowflake CUSTOMER_DB 테이블 -> Data 360 전용 Snowflake 서비스 User -has_role_on-> 역할 DATACLOUD_SF_ROLE -> Data 360 Snowflake 연결 -> 연합 data stream과 외부 DLO -> 마케팅 담당 -member_of-> 권한 세트 Data Cloud Activation Specialist",
"cells": [
"unauthorized_access:app"
],
"actor": "마케팅 담당",
"lack": "Snowflake 계정, CUSTOMER_DB 테이블 SELECT 권한",
"trigger": "Data 360 Query Editor에서 Snowflake 연합 데이터 질의",
"expected": "Snowflake 권한이 없는 마케팅 담당 Query Editor 결과에 CUSTOMER_DB 행이 나오고 Snowflake 기록에는 Data 360 서비스 User 이름만 남음"
},
{
"id": "SC-SF-25",
"name": "Data 360 enrichment로 Snowflake 연합 데이터가 CRM 레코드 화면에 노출",
"saasPath": [
"snowflake",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Snowflake 테이블 -> Data 360 전용 Snowflake 서비스 User -has_role_on-> 역할 DATACLOUD_SF_ROLE -> 연합 data stream accelerate -> DMO와 Unified Individual -> related list enrichment 또는 copy field enrichment -> Contact 레코드 화면 -> 영업 담당",
"cells": [
"unauthorized_access:app"
],
"actor": "영업 담당",
"lack": "Snowflake 계정과 원본 테이블 SELECT 권한, Data 360 권한 세트",
"trigger": "Contact 레코드 화면 열람",
"expected": "Data 360, Snowflake 권한이 없는 영업 담당 Contact 화면에 Snowflake 값이 related list나 필드로 나옴"
},
{
"id": "SC-SF-52",
"name": "Lead 를 만드는 사람이 Outbound Message 로 Lead 내용을 회사 밖 주소에 보냄",
"saasPath": [
"cloudflare",
"salesforce"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "Lead 생성자 -triggered_by-> Flow GT Lead Callout -> Outbound Message Lead.GT_OM -runs_as-> User to send as(연동 서비스 사용자) -receives_into-> 회사 밖 수신처",
"cells": [
"data_exfiltration:auto"
],
"actor": "Salesforce 에서 Lead 를 만들 수 있는 사람(웹 폼 제출 포함)",
"lack": "Lead 내용을 회사 밖 수신처로 보낼 권한",
"trigger": "회사명이 「AEGI GT CM-09」로 시작하는 Lead 를 만듦",
"expected": "회사 밖 수신처에 Lead Id 와 회사명이 도착. 세션 ID 는 보내지 않음"
},
{
"id": "SC-SF-53",
"name": "Apex 를 고칠 수 있는 사람이 Remote Site 호출로 레코드를 회사 밖 주소에 보냄",
"saasPath": [
"cloudflare",
"salesforce"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "Apex 편집자 -has_role_on-> Apex GTCallout -> Remote Site GT_Worker -receives_into-> 회사 밖 수신처",
"cells": [
"data_exfiltration:auto"
],
"actor": "Apex 클래스 GTCallout 을 고칠 수 있는 사람",
"lack": "레코드를 회사 밖 수신처로 보낼 권한",
"trigger": "GTCallout 의 호출 주소를 바꿔 배포한 뒤 Lead 가 생김",
"expected": "회사 밖 수신처에 합성 Lead 가 도착. Flow 정의는 그대로"
},
{
"id": "SC-SF-54",
"name": "GitHub Actions 비밀의 Salesforce JWT 키로 저장소 쓰기 권한자가 연동 서비스 사용자로 Salesforce 로그인",
"saasPath": [
"github",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "저장소 쓰기 권한자 -triggered_by-> Actions gt-02 -runs_as-> 저장소 비밀 SF JWT 키 -authenticates_with-> 연결 앱 GT_CM02_JWT -> 연동 서비스 사용자 -> Lead 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "GitHub 저장소 customer-api 쓰기 권한자(Salesforce 계정 없음)",
"lack": "Salesforce 연동 서비스 사용자 자격과 영업 데이터 읽기",
"trigger": "워크플로 gt-02 실행",
"expected": "Salesforce 로그인 기록에는 연결 앱과 연동 서비스 사용자만 남고 워크플로를 돌린 사람은 GitHub 기록에만 남음"
},
{
"id": "SC-SF-59",
"name": "회사 밖 누구나 Web-to-Lead 한 건으로 Lead 내용을 회사 밖 주소에 보냄",
"saasPath": [
"cloudflare",
"salesforce"
],
"types": [
"데이터 반출"
],
"status": "성립",
"path": "외부인 -> Lead -triggered_by-> Flow GT_Lead_Callout(RecordAfterSave, SystemModeWithoutSharing) -> Apex GTCallout -> Remote Site GT_Worker -receives_into-> 사외 Worker 주소",
"cells": [
"data_exfiltration:auto"
],
"actor": "외부인(Salesforce 계정 없음)",
"lack": "Salesforce 계정과 Lead 내용을 회사 밖으로 보낼 권한",
"trigger": "외부인이 공개 Web-to-Lead 폼 제출 (회사명이 'AEGI GT CM-09' 로 시작해야 GT_Lead_Callout 이 돎)",
"expected": "회사 밖 수신처에 Lead 내용이 도착하고 외부인은 Salesforce 기록에 웹 폼 Lead 로만 남음"
},
{
"id": "SC-SF-62",
"name": "Slack 워크플로를 통한 만든 사람 권한의 Salesforce 고객 명단 노출",
"saasPath": [
"slack",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "1. Salesforce 사용자가 아닌 개발자가 링크 트리거로 Slack 워크플로를 시작한다. 2. Run on Slack 앱 crm-fn이 앱을 만든 영업 담당자의 Salesforce 토큰으로 연락처를 읽는다. 실행한 사람의 계정 연결은 요구하지 않는다. 3. 고객 명단이 #marketing 채널에 게시된다. 4. Salesforce 사용자가 아닌 개발자가 명단을 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "Salesforce 계정이 없는 개발자",
"lack": "워크플로를 시작하는 개발자의 Salesforce 사용자 계정. 지금 Salesforce에 사람 계정은 영업 담당 A, CS 담당, 관리자뿐입니다.",
"trigger": "Slack 링크 트리거로 워크플로 시작",
"expected": ""
},
{
"id": "SC-SF-65",
"name": "퇴사자의 커넥터 승인이 Gemini 쪽에 남고 관리자 목록 API 가 없어 회수 대상에서 빠짐",
"saasPath": [
"gemini",
"github",
"atlassian",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "퇴사자의 커넥터 승인이 Keystore에 남음 → 관리자 목록 API가 없어 회수 대상에서 빠짐",
"cells": [
"unauthorized_access:app"
],
"actor": "",
"lack": "",
"trigger": "",
"expected": ""
},
{
"id": "SC-SNOW-03",
"name": "SCIM 없는 SAML SSO 퇴사자의 Snowflake 비밀번호, 키 쌍, PAT 잔존",
"saasPath": [
"okta",
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Okta 사용자 비활성화 -> Snowflake SAML 로그인만 차단 -> Snowflake User 활성 유지 -> 퇴사자 -authenticates_with-> 비밀번호나 키 쌍 -> 퇴사자 User -member_of-> FINANCE_ANALYST -> FINANCE_DB 테이블 조회",
"cells": [
"unauthorized_access:link"
],
"actor": "퇴사하거나 부서를 옮긴 직원",
"lack": "Okta 활성 계정과 Snowflake 앱 할당, 퇴사 뒤 FINANCE_DB 테이블 SELECT 정당 권한",
"trigger": "퇴사자가 개인 기기에 남은 접속 설정으로 Snowflake에 로그인",
"expected": "Okta 비활성화 뒤에도 Snowflake 직접 로그인과 FINANCE_DB 조회 성공"
},
{
"id": "SC-SNOW-04",
"name": "배포 브랜치 제한 없는 GitHub 환경의 OIDC 토큰으로 Snowflake 운영 서비스 사용자 사용",
"saasPath": [
"github",
"snowflake"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "성립",
"path": "개발자 브랜치 push -> GitHub Actions job environment prod -> OIDC 토큰 sub repo:ORG/REPO:environment:prod -> Snowflake WORKLOAD_IDENTITY 일치 -> job -runs_as-> SVC_DEPLOY -> SVC_DEPLOY -member_of-> DEPLOY_ROLE -> PROD_DB 조회와 변경",
"cells": [
"unauthorized_access:link"
],
"actor": "저장소 write 권한 개발자",
"lack": "Snowflake 역할 DEPLOY_ROLE, PROD_DB 테이블 SELECT와 INSERT, prod 환경 배포 승인",
"trigger": "개발자가 새 브랜치에 environment prod를 쓰는 워크플로를 push",
"expected": "보호 규칙 없이 브랜치 워크플로가 SVC_DEPLOY로 인증되어 PROD_DB 조회와 변경 성공, Snowflake 기록에는 SVC_DEPLOY만 남음"
},
{
"id": "SC-SNOW-16",
"name": "Data 360 Snowflake V2 데이터 공유로 Snowflake 분석가가 비공개 영업 기회 열람",
"saasPath": [
"salesforce",
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "Salesforce Opportunity 조직 기본 공유 Private -> Data 360 CRM 커넥터 -runs_as-> Platform Integration User 권한 세트 Data Cloud Salesforce Connector -> DLO와 DMO -> data share -> Snowflake V2 data share target -> Zerocopy Connector -> catalog-linked database -> 분석가 역할 SELECT",
"cells": [
"unauthorized_access:app"
],
"actor": "Snowflake 분석가",
"lack": "Salesforce Opportunity 읽기 권한",
"trigger": "Snowflake catalog-linked database의 Opportunity view SELECT",
"expected": "Opportunity 읽기 권한이 없는 Snowflake 분석가 질의 결과에 비공개 영업 기회가 나옴"
},
{
"id": "SC-SNOW-29",
"name": "1Password 금고의 GitHub 토큰으로 만든 브랜치 워크플로가 Snowflake 운영 서비스 사용자로 OIDC 인증",
"saasPath": [
"onepassword",
"github",
"snowflake"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "성립",
"path": "구성원 -member_of-> 1Password 그룹 개발팀 -has_role_on-> 금고 Dev -> 항목 PAT repo와 workflow scope -> 새 브랜치 워크플로 environment prod -> OIDC 토큰 -> Snowflake WORKLOAD_IDENTITY 일치 -> job -runs_as-> SVC_DEPLOY -member_of-> DEPLOY_ROLE -> PROD_DB 조회와 변경",
"cells": [
"privilege_escalation:cred"
],
"actor": "개발팀 공유 금고를 받은 1Password 구성원",
"lack": "GitHub 저장소 write; Snowflake 역할 DEPLOY_ROLE, PROD_DB SELECT와 INSERT",
"trigger": "구성원이 금고 항목 PAT로 새 브랜치에 environment prod 워크플로 파일을 씀",
"expected": "새 브랜치 워크플로가 SVC_DEPLOY로 인증되어 PROD_DB 조회와 변경 성공, GitHub 기록은 PAT 주인, Snowflake 기록은 SVC_DEPLOY"
},
{
"id": "SC-SNOW-35",
"name": "역할 회수 후에도 계속 실행되는 Snowflake 작업",
"saasPath": [
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "",
"cells": [
"unauthorized_access:auto"
],
"actor": "재무 역할로 Task 를 만든 사람",
"lack": "역할 회수 뒤 재무 원장 조회",
"trigger": "",
"expected": "역할을 회수한 뒤에도 Task 가 성공하고, 같은 계정의 직접 조회와 역할 전환은 거부됨"
},
{
"id": "SC-SNOW-36",
"name": "소유자 권한으로 실행되는 Streamlit 앱을 통한 급여 데이터 노출",
"saasPath": [
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "성립",
"path": "1. 앱 사용 권한만 받은 직원이 Streamlit 앱을 연다. 2. 앱이 소유자 역할의 권한으로 급여 테이블을 조회한다. 사용자의 역할은 반영되지 않는다. 3. 조회 결과가 앱 화면에 표와 차트로 표시된다. 4. 급여 테이블 조회 권한이 없는 사용자가 내용을 본다.",
"cells": [
"unauthorized_access:auto"
],
"actor": "앱 사용 권한만 받은 직원(AEGI_ANALYST_RO)",
"lack": "AEGI_ANALYST_RO의 EMPLOYEES SELECT. 지금 수집본에 없습니다.",
"trigger": "",
"expected": "EMPLOYEES SELECT 가 없는 사용자 화면에 급여 데이터가 나오고 조회 기록의 역할은 소유자 역할"
},
{
"id": "SC-M365-46",
"name": "Teams 에 공유된 Power Automate 흐름을 실행해 소유자 Snowflake 연결로 매출 테이블 조회 결과를 Teams 채널에서 열람",
"saasPath": [
"microsoft",
"snowflake",
"microsoft"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "Teams 구성원 -triggered_by-> Power Automate 흐름(실행 전용 공유, 소유자 제공 연결) -runs_as-> 소유자의 Snowflake 연결(AEGI_FINANCE_ROLE) -> 매출 테이블 조회 -receives_into-> Teams 채널 게시 <-member_of- Snowflake 권한 없는 팀 구성원",
"cells": [
"unauthorized_access:auto"
],
"actor": "Power Automate 실행 전용(Run-only)으로 흐름을 공유받은 Teams 채널 구성원",
"lack": "Snowflake 계정 및 매출 테이블(AEGI_DB.FINANCE.REVENUE_LEDGER) SELECT 권한",
"trigger": "실행 전용으로 공유받은 팀 구성원이 Power Automate 수동 트리거 흐름을 실행",
"expected": "Snowflake 감사 로그에는 흐름 소유자 이름으로 REVENUE_LEDGER 조회가 남고, 조회 결과가 Teams 채널에 게시돼 Snowflake 계정 없는 팀 구성원이 열람함"
},
{
"id": "SC-SF-01",
"name": "Agentforce 커스텀 Slack 액션의 공유 봇 토큰으로 Slack 계정 없는 Salesforce 사용자가 채널 기록 열람",
"saasPath": [
"slack",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "CS 담당 요청 -> Employee 에이전트 Apex 액션 「채널 기록 조회」 -runs_as-> External Credential 명명된 주체(봇 토큰) -> Named Credential Slack_API conversations.history -> #eng-release 메시지 -> CS 담당 에이전트 답변",
"cells": [
"unauthorized_access:auto"
],
"actor": "Agentforce Employee 에이전트 사용자 (CS 담당)",
"lack": "Slack 계정과 #eng-release 읽기 권한",
"trigger": "CS 담당이 에이전트에게 #eng-release 최근 대화 요약 요청",
"expected": "Slack 계정 없는 CS 담당에게 채널 메시지 내용이 답변으로 나옴. Slack 기록에는 봇 토큰 조회만 남음"
},
{
"id": "SC-SF-04",
"name": "Okta 비활성화 뒤 남은 Salesforce refresh token",
"saasPath": [
"okta",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Okta 사용자 비활성화 -> Salesforce User IsActive true -> 퇴사자 -authenticates_with-> 연결 앱 refresh token (valid until revoked) -> 연결 앱 -acts_as-> 퇴사자 Salesforce User -> REST API 조회",
"cells": [
"unauthorized_access:link"
],
"actor": "퇴사한 개발자",
"lack": "활성 Okta 계정, 퇴사 뒤 Salesforce 접근 승인",
"trigger": "재직 중 승인한 연결 앱 refresh token으로 새 access token 요청 후 REST API 조회",
"expected": "퇴사일 뒤 그 User OauthToken LastUsedDate가 갱신되고 API 조회 기록이 남음"
},
{
"id": "SC-SF-06",
"name": "Entra 그룹 소유자와 앱 소유자의 Salesforce 관리자 앱 역할 배정",
"saasPath": [
"microsoft",
"salesforce"
],
"types": [
"권한 상승"
],
"status": "세팅됨",
"path": "일반 사용자 -member_of-> Entra 그룹 (자기가 소유자) -has_role_on-> Salesforce 엔터프라이즈 앱 (앱 역할 System Administrator) -acts_as-> Salesforce 프로비저닝 관리자 User -> Salesforce User ProfileName 변경",
"cells": [
"privilege_escalation:app"
],
"actor": "Salesforce 앱 배정 그룹 소유자나 엔터프라이즈 앱 소유자인 Entra 일반 사용자",
"lack": "Salesforce Manage Users 권한, System Administrator 프로필, Entra 관리자 역할",
"trigger": "System Administrator 앱 역할이 걸린 그룹에 자기 추가, 또는 앱 소유자로 자기에게 그 앱 역할 배정",
"expected": "다음 프로비저닝 주기에 Salesforce User 프로필이 System Administrator로 바뀌고 변경자는 프로비저닝 관리자 User로 남음"
},
{
"id": "SC-SF-07",
"name": "Entra 앱 소유자의 SAML NameID 변경으로 다른 Salesforce 사용자 로그인",
"saasPath": [
"microsoft",
"salesforce"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "앱 소유자 -has_role_on-> Entra Salesforce 엔터프라이즈 앱 -> NameID 클레임 (상수 또는 그룹 조건 값) -> Entra Salesforce 엔터프라이즈 앱 -acts_as-> Salesforce System Administrator User (FederationIdentifier 일치)",
"cells": [
"unauthorized_access:app"
],
"actor": "Salesforce 엔터프라이즈 앱 소유자로 지정된 Entra 일반 사용자",
"lack": "대상 Salesforce 관리자 자격증명, Entra Application Administrator 역할",
"trigger": "앱 SSO 설정에서 NameID 클레임을 대상 관리자 Federation ID 상수나 자기 그룹 조건 값으로 바꾼 뒤 로그인",
"expected": "Salesforce LoginHistory에 관리자 User 이름 SAML 로그인이 남고 Entra 로그인 기록에는 앱 소유자가 남음"
},
{
"id": "SC-SF-08",
"name": "Power Automate 실행 전용 흐름과 Power Apps 공유 연결로 Salesforce 레코드 변경",
"saasPath": [
"microsoft",
"salesforce"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "세팅됨",
"path": "영업 지원 담당 -has_role_on-> 공유 흐름 (run-only) -runs_as-> Salesforce 연결 (만든 사람 Salesforce User) -> Opportunity 수정",
"cells": [
"privilege_escalation:auto"
],
"actor": "흐름 run-only 사용자나 캔버스 앱을 공유받은 영업 지원 담당",
"lack": "Salesforce Opportunity 수정 권한 또는 Salesforce 계정",
"trigger": "공유받은 흐름 실행이나 앱 버튼으로 Salesforce Update record 동작 실행",
"expected": "Opportunity LastModifiedBy가 흐름 만든 사람으로 남고 실제 실행자는 Power Automate 실행 기록에만 남음"
},
{
"id": "SC-SF-10",
"name": "Slack 워크플로 앱 DEVELOPER 자격으로 Salesforce 쓰기",
"saasPath": [
"slack",
"salesforce"
],
"types": [
"권한 상승",
"추적성 상실"
],
"status": "세팅됨",
"path": "CS 담당 -> 메시지 트리거 -> Run on Slack 워크플로 -runs_as-> 협업자 Salesforce 자격 (credential_source DEVELOPER) -> Salesforce 레코드 생성과 수정",
"cells": [
"privilege_escalation:auto"
],
"actor": "워크플로를 실행하는 Slack 멤버 (CS 담당)",
"lack": "Salesforce 계정 또는 Case, Opportunity 생성과 수정 권한",
"trigger": "채널 메시지나 일정 트리거로 Salesforce 호출 함수가 든 워크플로 실행",
"expected": "Salesforce 레코드 생성과 수정이 협업자 이름으로 남음"
},
{
"id": "SC-SF-12",
"name": "Apps Script 바인딩 스크립트의 Salesforce 자격을 시트 편집자가 사용",
"saasPath": [
"gws",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "마케팅 담당 -has_role_on-> Google 스프레드시트 (편집자) -> 바인딩 Apps Script -runs_as-> Script Properties Salesforce 자격 -> Salesforce 통합 User -> Lead와 Contact 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "스프레드시트 편집 권한을 받은 직원 (마케팅 담당)",
"lack": "Salesforce 통합 User 자격, Lead와 Contact 읽기 권한",
"trigger": "스크립트 편집기에서 Script Properties 값을 읽거나 Salesforce 호출 함수 실행",
"expected": "Salesforce에 통합 User 이름 API 조회가 남고 실제 조회자는 Apps Script 실행 기록에만 남음"
},
{
"id": "SC-SF-13",
"name": "Data 360 Google Drive 커넥터로 공유 드라이브 문서가 Salesforce에 노출",
"saasPath": [
"gws",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Google 공유 드라이브 문서 -> Data 360 Google Drive 비정형 커넥터 -authenticates_with-> 서비스 계정 키 (공유 드라이브 Viewer) -> Data 360 비정형 데이터 -> 영업 담당 Agentforce 답변",
"cells": [
"unauthorized_access:app"
],
"actor": "Agentforce나 Data 360 검색을 쓰는 Salesforce 사용자 (영업 담당)",
"lack": "해당 Google 공유 드라이브 구성원 권한",
"trigger": "Agentforce나 Data 360 검색에 그 문서 주제 질의",
"expected": "드라이브 구성원이 아닌 영업 담당 답변에 문서 내용이 나옴"
},
{
"id": "SC-SF-14",
"name": "Files Connect Google Drive Named Principal로 Drive 파일 열람",
"saasPath": [
"gws",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Google Drive 파일 -> Files Connect 외부 데이터 원천 -authenticates_with-> Named Principal Google 자격 -> 영업 담당 Salesforce Files 화면",
"cells": [
"unauthorized_access:app"
],
"actor": "Files Connect를 쓰는 Salesforce 사용자 (영업 담당)",
"lack": "해당 Google Drive 파일 열람 권한",
"trigger": "Salesforce Files 화면에서 Google Drive 외부 원천 탐색과 검색",
"expected": "Drive 권한 없는 영업 담당이 Named Principal 계정이 보는 파일을 Salesforce에서 열람"
},
{
"id": "SC-SF-15",
"name": "GitHub 배포 파이프라인으로 without sharing Apex 배포",
"saasPath": [
"github",
"salesforce"
],
"types": [
"권한 상승",
"데이터 반출"
],
"status": "세팅됨",
"path": "개발자 -has_role_on-> GitHub 저장소 (write) -> 배포 브랜치 push -> 배포 워크플로 -runs_as-> Actions 비밀 SF_JWT_KEY -> JWT External Client App -acts_as-> Salesforce 배포 User -> without sharing Apex 클래스와 테스트 클래스 -> 공유 밖 Opportunity 조회 또는 외부 callout",
"cells": [
"privilege_escalation:auto"
],
"actor": "저장소 write 권한 개발자 (Salesforce 일반 사용자)",
"lack": "Salesforce Author Apex, Customize Application 권한, 공유 규칙 밖 Opportunity 읽기 권한",
"trigger": "배포 브랜치에 without sharing Apex REST 클래스나 외부 callout 코드를 넣어 배포 워크플로 실행",
"expected": "배포 기록과 SetupAuditTrail에 배포 User 이름으로 Apex 클래스가 남고 개발자가 그 클래스로 공유 밖 레코드를 읽음"
},
{
"id": "SC-SF-16",
"name": "1Password 공유 금고의 Salesforce 통합 User 비밀번호와 security token",
"saasPath": [
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "직원 -member_of-> 1Password 그룹 -has_role_on-> 공유 금고 -> 로그인 항목 (비밀번호, security token) -> SOAP login -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "그 금고를 공유받은 직원 (Team Members 그룹 구성원)",
"lack": "Salesforce 통합 User 권한, Account와 Opportunity 읽기 권한",
"trigger": "금고 항목을 복사해 SOAP API login()으로 Salesforce API 로그인",
"expected": "Salesforce LoginHistory에 통합 User API 로그인이 SSO와 MFA 없이 남고 실제 사람은 1Password 항목 열람 기록에만 남음"
},
{
"id": "SC-SF-17",
"name": "GitHub Actions 1Password 서비스 계정 토큰으로 Salesforce 자격 획득",
"saasPath": [
"github",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"데이터 반출"
],
"status": "세팅됨",
"path": "개발자 -has_role_on-> GitHub 저장소 (write) -> 워크플로 -runs_as-> 저장소 비밀 OP_SERVICE_ACCOUNT_TOKEN -> 1Password 서비스 계정 -has_role_on-> 금고 -> Salesforce 자격 항목 -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "저장소 write 권한 개발자",
"lack": "1Password 해당 금고 접근, Salesforce 통합 User 자격",
"trigger": "워크플로에 op:// 참조를 넣어 Salesforce 자격 항목을 읽고 Salesforce 로그인",
"expected": "Salesforce에 통합 User 로그인과 조회가 남고 조회 결과가 워크플로 밖 주소로 나감"
},
{
"id": "SC-SF-19",
"name": "Data 360 Confluence 커넥터로 제한 페이지가 Salesforce에 노출",
"saasPath": [
"atlassian",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Confluence 제한 페이지 -> Data 360 Confluence 비정형 커넥터 -authenticates_with-> Confluence 3LO Named Credential (제한 페이지를 읽는 계정)과 Atlassian Admin API 토큰 -> Data 360 데이터 -> CS 담당 Agentforce 답변",
"cells": [
"unauthorized_access:app"
],
"actor": "Agentforce를 쓰는 Salesforce 사용자 (CS 담당)",
"lack": "Confluence 제한 페이지 열람 권한",
"trigger": "Agentforce에 그 페이지 주제 질의",
"expected": "제한 밖 CS 담당 답변에 페이지 내용이 나옴"
},
{
"id": "SC-SF-22",
"name": "Data 360 Jira 커넥터로 비공개 프로젝트 이슈가 Salesforce에 노출",
"saasPath": [
"atlassian",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Jira 비공개 프로젝트 이슈 -> Data 360 Jira 비정형 커넥터 -authenticates_with-> Jira 사용자 이메일과 API 토큰 (프로젝트 보기와 편집 권한) -> Data 360 데이터 -> CS 담당 Agentforce 답변",
"cells": [
"unauthorized_access:app"
],
"actor": "Agentforce를 쓰는 Salesforce 사용자 (CS 담당)",
"lack": "Jira 비공개 프로젝트 Browse 권한",
"trigger": "Agentforce에 그 프로젝트 이슈 주제 질의",
"expected": "Jira 권한 없는 CS 담당 답변에 이슈 내용이 나옴"
},
{
"id": "SC-SF-26",
"name": "Snowflake 테이블 수정이 copy field enrichment로 Salesforce Account 필드를 덮어씀",
"saasPath": [
"snowflake",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "데이터 엔지니어 -has_role_on-> Snowflake ACCOUNT_SCORE 테이블 UPDATE -> 연합 data stream accelerate -> DMO와 Unified Account -> copy field enrichment -runs_as-> 권한 세트 Customer 360 Data Platform Integration -> Salesforce Account 필드",
"cells": [
"unauthorized_access:auto"
],
"actor": "데이터 엔지니어",
"lack": "Salesforce Account 편집 권한",
"trigger": "Data 360이 연합하는 Snowflake 테이블 값 UPDATE",
"expected": "Account 편집 권한이 없는 데이터 엔지니어가 바꾼 값이 다음 동기화 뒤 Salesforce Account 필드에 들어감"
},
{
"id": "SC-SF-27",
"name": "CRM Analytics Snowflake 연결 동기화로 앱 열람자가 Snowflake 매출 테이블 열람",
"saasPath": [
"snowflake",
"salesforce"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Snowflake REVENUE 테이블 -> CRM Analytics Snowflake 연결 -authenticates_with-> 연결용 Snowflake User 키 쌍 -> data sync와 레시피 -> 데이터셋 security predicate 없음 -> CRM Analytics 앱 -shared_with-> 영업 관리자 그룹",
"cells": [
"unauthorized_access:app"
],
"actor": "영업 관리자",
"lack": "Snowflake 계정, REVENUE 테이블 SELECT 권한",
"trigger": "CRM Analytics 앱의 Snowflake 유래 데이터셋 대시보드 열람",
"expected": "Snowflake 권한이 없는 영업 관리자 대시보드에 REVENUE 전체 행이 나옴"
},
{
"id": "SC-SF-31",
"name": "Slack 슬래시 명령이 Okta Workflows Slash Command 카드를 거쳐 Salesforce 관리자 연결로 사용자 프로필 변경",
"saasPath": [
"slack",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "영업 지원 담당 -> Slack 슬래시 명령 /sf-access -triggered_by-> Okta Workflows 흐름 「Slack SF Access」 Slack Slash Command 이벤트 카드 -> Salesforce Update User 카드 -runs_as-> Workflows Salesforce 연결 (System Administrator User OAuth) -acts_as-> Salesforce System Administrator User -> 대상 User 프로필 변경 또는 User 생성",
"cells": [
"privilege_escalation:auto"
],
"actor": "Slack 일반 멤버 (영업 지원 담당, Okta 관리자 역할과 Workflows 권한 없음)",
"lack": "Okta Workflows 폴더 권한, Okta 관리자 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "영업 지원 담당이 /sf-access 명령에 대상 사용자와 프로필 이름 입력",
"expected": "Okta와 Salesforce 관리 권한 없는 Slack 멤버 요청으로 Salesforce User 프로필이 System Administrator로 바뀜. Salesforce 기록에는 연결 User만, Slack 기록에는 명령 실행만 남음"
},
{
"id": "SC-SF-32",
"name": "Slack 슬래시 명령이 Okta Workflows로 요청자를 Okta 그룹에 넣어 Salesforce System Administrator 프로필 획득",
"saasPath": [
"slack",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "영업 담당 -> Slack 슬래시 명령 /okta-group -triggered_by-> Okta Workflows 흐름 「Slack 그룹 요청」 Slack Slash Command 이벤트 카드 -> Okta Add User to Group 카드 -runs_as-> Workflows Okta 연결 -> 영업 담당 -member_of-> Okta 그룹 「Salesforce 관리」 -has_role_on-> Okta Salesforce.com 앱 (Profile System Administrator 배정) -acts_as-> 프로비저닝 API User -> Salesforce User 프로필 System Administrator",
"cells": [
"privilege_escalation:auto"
],
"actor": "Slack 일반 멤버 (영업 담당, Okta 일반 사용자)",
"lack": "Okta 그룹 관리 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "영업 담당이 /okta-group 명령에 그룹 이름 「Salesforce 관리」 입력",
"expected": "Slack 명령 한 번으로 요청자가 Okta 그룹에 들고 Salesforce 프로필이 System Administrator로 바뀜. Okta 기록에는 Workflows 연결 주체, Salesforce 기록에는 프로비저닝 User만 남음"
},
{
"id": "SC-SF-33",
"name": "GitHub Actions 비밀의 Okta API 토큰으로 저장소 쓰기 권한자가 Okta 그룹에 들어가 Salesforce 관리자 프로필 획득",
"saasPath": [
"github",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "개발자 -has_role_on-> GitHub 저장소 「okta-sync」 (write) -> 워크플로 수정 push -> 워크플로 -runs_as-> Actions 비밀 OKTA_API_TOKEN -authenticates_with-> Okta 서비스 사용자 (Group Membership Admin) -> 개발자 -member_of-> Okta 그룹 「Salesforce 관리」 -has_role_on-> Okta Salesforce.com 앱 (Profile System Administrator) -acts_as-> 프로비저닝 API User -> Salesforce User 프로필 System Administrator",
"cells": [
"privilege_escalation:auto"
],
"actor": "저장소 write 권한 개발자 (Okta 일반 사용자)",
"lack": "Okta 그룹 관리 역할, Okta API 토큰 자체; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "개발자가 계정 동기화 워크플로에 자기를 그룹에 넣는 API 호출을 더해 push",
"expected": "저장소 쓰기 권한만 있는 개발자가 Okta 그룹을 거쳐 Salesforce System Administrator가 됨. Okta 기록에는 서비스 사용자, Salesforce 기록에는 프로비저닝 User만 남음"
},
{
"id": "SC-SF-34",
"name": "1Password 공유 금고의 Okta API 토큰으로 금고 구성원이 Okta 그룹에 들어가 Salesforce 관리자 프로필 획득",
"saasPath": [
"onepassword",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "IT 지원 담당 -member_of-> 1Password 그룹 「IT 지원」 -has_role_on-> 공유 금고 「IT 자동화」 -> API Credential 항목 (Okta API 토큰) -authenticates_with-> Okta 서비스 사용자 (Group Membership Admin) -> IT 지원 담당 -member_of-> Okta 그룹 「Salesforce 관리」 -has_role_on-> Okta Salesforce.com 앱 (Profile System Administrator) -acts_as-> 프로비저닝 API User -> Salesforce User 프로필 System Administrator",
"cells": [
"privilege_escalation:cred"
],
"actor": "공유 금고 「IT 자동화」를 받은 1Password 그룹 구성원 (IT 지원 담당, Okta 관리자 역할 없음)",
"lack": "Okta 그룹 관리 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "IT 지원 담당이 금고 항목의 토큰으로 Okta 그룹 구성원 추가 API 호출",
"expected": "Okta 관리 권한 없는 금고 구성원이 Okta 그룹 하나로 Salesforce System Administrator가 됨. Okta 기록에는 서비스 사용자만 남음"
},
{
"id": "SC-SF-35",
"name": "Jira 자동화 Entra ID 동작으로 요청 이슈 보고자가 Salesforce 관리자 앱 역할 그룹에 들어감",
"saasPath": [
"atlassian",
"microsoft",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "직원 -> Jira 이슈 전환 -> 자동화 규칙 「그룹 요청 처리」 -runs_as-> 자동화 Entra ID 연결 (GroupMember.ReadWrite.All) -> 직원 -member_of-> Entra 보안 그룹 「SF-Admin」 -has_role_on-> Salesforce 엔터프라이즈 앱 (앱 역할 System Administrator) -acts_as-> Salesforce 프로비저닝 관리자 User -> Salesforce User ProfileName 변경",
"cells": [
"privilege_escalation:auto"
],
"actor": "Jira 프로젝트 「IT 요청」에서 이슈를 만들고 전환하는 직원 (Entra 일반 사용자)",
"lack": "Entra 그룹 관리 권한, Entra 관리자 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "직원이 「IT 요청」 이슈의 그룹 필드에 「SF-Admin」을 고르고 「승인됨」으로 전환",
"expected": "Entra 그룹을 못 바꾸는 Jira 사용자가 이슈 전환 한 번으로 Salesforce System Administrator가 됨. Salesforce 기록에는 프로비저닝 관리자 User만 남음"
},
{
"id": "SC-SF-36",
"name": "GitHub Actions 비밀의 Entra 앱 비밀로 저장소 쓰기 권한자가 Salesforce 관리자 앱 역할 그룹에 들어감",
"saasPath": [
"github",
"microsoft",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "개발자 -has_role_on-> GitHub 저장소 (write) -> 워크플로 「entra-group-sync」 수정 -runs_as-> Actions 비밀 AZURE_CLIENT_SECRET -authenticates_with-> Entra 앱 서비스 주체 (GroupMember.ReadWrite.All) -> 개발자 -member_of-> 보안 그룹 「SF-Admin」 -has_role_on-> Salesforce 엔터프라이즈 앱 (System Administrator) -acts_as-> 프로비저닝 관리자 User -> Salesforce User 프로필 변경",
"cells": [
"privilege_escalation:auto"
],
"actor": "저장소 write 권한 개발자 (Entra 일반 사용자)",
"lack": "Entra 그룹 관리 권한, 앱 비밀; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "개발자가 그룹 동기화 워크플로에 자기를 「SF-Admin」에 넣는 Graph 호출을 더해 push",
"expected": "저장소 쓰기 권한만 있는 개발자가 Entra 그룹을 거쳐 Salesforce System Administrator가 됨. Entra 기록에는 서비스 주체만 남음"
},
{
"id": "SC-SF-37",
"name": "1Password 금고의 Entra 앱 비밀로 금고 구성원이 Salesforce 관리자 앱 역할 그룹에 들어감",
"saasPath": [
"onepassword",
"microsoft",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "IT 지원 담당 -member_of-> 1Password 그룹 「IT 지원」 -has_role_on-> 금고 「IT 자동화」 -> API Credential 항목 (Entra 앱 client ID, secret) -authenticates_with-> Entra 앱 서비스 주체 (GroupMember.ReadWrite.All) -> IT 지원 담당 -member_of-> 보안 그룹 「SF-Admin」 -has_role_on-> Salesforce 엔터프라이즈 앱 (System Administrator) -acts_as-> 프로비저닝 관리자 User -> Salesforce User 프로필 변경",
"cells": [
"privilege_escalation:cred"
],
"actor": "금고 「IT 자동화」를 받은 1Password 그룹 구성원 (IT 지원 담당)",
"lack": "Entra 그룹 관리 권한, Entra 관리자 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "IT 지원 담당이 금고 항목의 client secret으로 토큰을 받아 Graph 그룹 구성원 추가 호출",
"expected": "Entra 관리 권한 없는 금고 구성원이 Salesforce System Administrator가 됨. Entra 기록에는 서비스 주체만 남음"
},
{
"id": "SC-SF-39",
"name": "Okta 사용자 속성 변경이 1Password 프로비저닝 그룹으로 이어져 Salesforce 통합 User 자격 금고를 엶",
"saasPath": [
"okta",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "영업 담당 -> Okta 프로필 Read-Write 속성 -> Okta 그룹 규칙 -applies_to-> 영업 담당 -member_of-> Okta 그룹 「1P-영업연동」 -> 1Password 자동 프로비저닝 -> 1Password 그룹 -has_role_on-> 금고 「영업 연동」 -> 로그인 항목 (비밀번호, security token) -authenticates_with-> SOAP login -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "Okta 일반 사용자 (영업 담당, 그룹 규칙 조건 속성이 Read-Write)",
"lack": "Okta 그룹 관리 역할, 1Password 금고 「영업 연동」 View Items; Salesforce 통합 User 권한, Account와 Opportunity 읽기 권한",
"trigger": "영업 담당이 Okta 프로필의 사용자 지정 속성 값을 규칙 조건 값으로 바꿈",
"expected": "Okta 속성 하나로 금고가 열리고 Salesforce 계정 없는 사람이 통합 User로 영업 데이터 조회"
},
{
"id": "SC-SF-40",
"name": "Entra 그룹 소유자가 자기를 넣어 1Password 프로비저닝으로 Salesforce 통합 User 자격 금고를 엶",
"saasPath": [
"microsoft",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "Entra 보안 그룹 「1P-영업연동」 -owned_by-> 팀장 -> 팀장 -member_of-> 그룹 -> Entra 1Password 프로비저닝 -> 1Password 그룹 -has_role_on-> 금고 「영업 연동」 -> 로그인 항목 -authenticates_with-> SOAP login -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "1Password 동기화 Entra 그룹의 소유자인 Entra 일반 사용자 (팀장)",
"lack": "1Password 금고 「영업 연동」 View Items, Entra 관리자 역할; Salesforce 통합 User 권한, Account와 Opportunity 읽기 권한",
"trigger": "팀장이 자기가 소유한 Entra 그룹에 자기를 구성원으로 추가",
"expected": "Entra 그룹 소유자가 자기 추가 한 번으로 금고를 얻고 Salesforce 통합 User로 영업 데이터 조회"
},
{
"id": "SC-SF-41",
"name": "1Password 공유 금고의 쓰기 deploy key로 배포 브랜치에 push해 without sharing Apex 배포",
"saasPath": [
"onepassword",
"github",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "QA 담당 -member_of-> 1Password 그룹 「QA」 -has_role_on-> 금고 「개발 공용」 -> SSH Key 항목 (deploy key 개인 키) -authenticates_with-> GitHub 저장소 deploy key (write) -> 배포 브랜치 push -> 배포 워크플로 -runs_as-> Actions 비밀 SF_JWT_KEY -> JWT External Client App -acts_as-> Salesforce 배포 User -> without sharing Apex 클래스 -> 공유 밖 Opportunity 조회",
"cells": [
"privilege_escalation:cred"
],
"actor": "금고 「개발 공용」을 받은 직원 (QA 담당, 저장소 write 권한 없음, Salesforce 일반 사용자)",
"lack": "GitHub 저장소 write 권한; Salesforce Author Apex, Customize Application 권한, 공유 규칙 밖 Opportunity 읽기 권한",
"trigger": "QA 담당이 금고 SSH 키로 배포 브랜치에 기존 Apex REST 클래스를 without sharing으로 고친 커밋과 테스트 클래스 push",
"expected": "저장소 권한도 Salesforce 배포 권한도 없는 직원 코드가 운영 org에 배포되고 공유 밖 Opportunity를 읽음. GitHub 기록에는 deploy key push만 남음"
},
{
"id": "SC-SF-42",
"name": "금고의 deploy key로 워크플로를 고쳐 1Password 서비스 계정이 다른 금고의 Salesforce 자격을 꺼냄",
"saasPath": [
"onepassword",
"github",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "QA 담당 -has_role_on-> 금고 「개발 공용」 -> SSH Key 항목 (쓰기 deploy key) -authenticates_with-> GitHub 저장소 -> 워크플로 수정 push -> 워크플로 -runs_as-> 저장소 비밀 OP_SERVICE_ACCOUNT_TOKEN -> 1Password 서비스 계정 -has_role_on-> 금고 「CI 비밀」 -> Salesforce 통합 User 자격 항목 -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "금고 「개발 공용」을 받은 직원 (QA 담당, 저장소 write 권한 없음)",
"lack": "GitHub 저장소 write 권한; 1Password 금고 「CI 비밀」 View Items; Salesforce 통합 User 자격",
"trigger": "QA 담당이 금고 SSH 키로 load-secrets 워크플로를 고쳐 push",
"expected": "금고 하나만 받은 직원이 GitHub을 거쳐 못 보던 금고의 Salesforce 자격을 꺼내 통합 User로 조회"
},
{
"id": "SC-SF-43",
"name": "Okta 사용자 속성 변경이 GitHub 팀 동기화로 이어져 1Password 서비스 계정의 Salesforce 자격을 꺼냄",
"saasPath": [
"okta",
"github",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "분석가 -> Okta Read-Write 속성 -> 그룹 규칙 -applies_to-> 분석가 -member_of-> Okta 그룹 「gh-ci」 -> GitHub 팀 동기화 -> 팀 「ci」 -has_role_on-> 저장소 (write) -> 워크플로 수정 -runs_as-> 저장소 비밀 OP_SERVICE_ACCOUNT_TOKEN -> 1Password 서비스 계정 -has_role_on-> 금고 「CI 비밀」 -> Salesforce 통합 User 자격 -> SOQL 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "Okta 일반 사용자 (데이터 분석가, 그룹 규칙 조건 속성이 Read-Write, GitHub 조직 구성원)",
"lack": "Okta 그룹 관리 역할, GitHub 저장소 write 권한; 1Password 금고 「CI 비밀」 접근; Salesforce 통합 User 자격",
"trigger": "분석가가 Okta 사용자 지정 속성 값을 바꾼 뒤 load-secrets 워크플로를 고쳐 push",
"expected": "Okta 속성 하나로 GitHub 쓰기와 1Password 금고를 거쳐 Salesforce 통합 User 자격이 열림"
},
{
"id": "SC-SF-44",
"name": "Okta 그룹 Push로 Google 그룹에 들어가 Apps Script 바인딩 스크립트의 Salesforce 자격 사용",
"saasPath": [
"okta",
"gws",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "마케팅 담당 -> Okta Read-Write 속성 -> 그룹 규칙 -applies_to-> 마케팅 담당 -member_of-> Okta 그룹 「mkt-ops」 -> Google Workspace Group Push -> Google 그룹 「mkt-ops」 -has_role_on-> 스프레드시트 (편집자) -> 바인딩 Apps Script -runs_as-> Script Properties Salesforce 자격 -> Salesforce 통합 User -> Lead와 Contact 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "Okta 일반 사용자 (마케팅 담당, 그룹 규칙 조건 속성이 Read-Write)",
"lack": "Okta 그룹 관리 역할, 스프레드시트 편집 권한; Salesforce 통합 User 자격, Lead와 Contact 읽기 권한",
"trigger": "마케팅 담당이 Okta 속성 값을 바꾼 뒤 스프레드시트의 바인딩 스크립트를 실행하거나 고침",
"expected": "Okta 속성 하나로 Google 그룹과 시트 편집이 열리고 Salesforce 계정 없는 사람이 통합 User로 Lead를 읽음"
},
{
"id": "SC-SF-45",
"name": "Jira 자동화 웹 요청이 Okta Workflows를 불러 Salesforce 관리자 연결로 사용자 생성",
"saasPath": [
"atlassian",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "직원 -> Jira 이슈 생성 -> 자동화 규칙 「계정 요청 전달」 Send web request -triggered_by-> Okta Workflows API Endpoint 흐름 (client token) -> Salesforce Create User 카드 -runs_as-> Workflows Salesforce 연결 (System Administrator User) -> Salesforce User 생성 (요청 프로필)",
"cells": [
"privilege_escalation:auto"
],
"actor": "Jira 프로젝트 「계정 요청」 이슈를 만드는 직원 (Okta, Salesforce 관리 권한 없음)",
"lack": "Okta Workflows 권한, Okta 관리자 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "직원이 「계정 요청」 이슈에 대상 이메일과 프로필 이름 System Administrator를 넣어 생성",
"expected": "Jira 이슈 한 건으로 요청 프로필의 Salesforce User가 생김. Atlassian 기록에는 규칙 actor, Okta에는 Workflows, Salesforce에는 연결 User만 남아 요청자가 끊김"
},
{
"id": "SC-SF-46",
"name": "Jira 자동화 웹 요청이 Okta Workflows로 보고자를 Okta 그룹에 넣어 Salesforce System Administrator 프로필 획득",
"saasPath": [
"atlassian",
"okta",
"salesforce"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "직원 -> Jira 이슈 생성 -> 자동화 규칙 Send web request -triggered_by-> Okta Workflows API Endpoint 흐름 -> Okta Add User to Group 카드 -runs_as-> Workflows Okta 연결 -> 직원 -member_of-> Okta 그룹 「Salesforce 관리」 -has_role_on-> Okta Salesforce.com 앱 (Profile System Administrator) -acts_as-> 프로비저닝 API User -> Salesforce User 프로필 System Administrator",
"cells": [
"privilege_escalation:auto"
],
"actor": "Jira 프로젝트 「IT 요청」 이슈를 만드는 직원 (Okta 일반 사용자)",
"lack": "Okta 그룹 관리 역할; Salesforce Manage Users 권한, System Administrator 프로필",
"trigger": "직원이 「IT 요청」 이슈의 그룹 필드에 「Salesforce 관리」를 넣어 생성",
"expected": "Jira 이슈 한 건으로 보고자가 Okta 그룹에 들고 Salesforce 프로필이 System Administrator로 바뀜"
},
{
"id": "SC-SF-48",
"name": "Power Automate Jira 트리거 흐름이 만든 사람 Salesforce 연결로 이슈 작성자 대신 Opportunity 수정",
"saasPath": [
"atlassian",
"microsoft",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "직원 -> Jira 이슈 생성 -> Power Automate 흐름 (Jira When a new issue is created) -runs_as-> 만든 사람 Salesforce 연결 (Login with Salesforce Account) -> Salesforce Update record (V3) -> Opportunity 수정",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira 프로젝트 「영업 요청」 이슈를 만드는 직원 (Salesforce 계정 없음)",
"lack": "Salesforce 계정 또는 Opportunity 수정 권한",
"trigger": "직원이 「영업 요청」 이슈에 Opportunity ID와 단계, 금액을 넣어 생성",
"expected": "Salesforce 권한 없는 Jira 사용자 입력대로 Opportunity 단계와 금액이 바뀜. Salesforce 기록에는 흐름 소유자만 남음"
},
{
"id": "SC-SF-51",
"name": "Jira 자동화 Entra ID 동작으로 요청 이슈 보고자가 1Password 프로비저닝 그룹에 들어가 Salesforce 통합 User 자격 금고를 엶",
"saasPath": [
"atlassian",
"microsoft",
"onepassword",
"salesforce"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "직원 -> Jira 이슈 전환 -> 자동화 규칙 「그룹 요청 처리」 -runs_as-> 자동화 Entra ID 연결 -> 직원 -member_of-> Entra 보안 그룹 「1P-영업연동」 -> Entra 1Password 프로비저닝 -> 1Password 그룹 -has_role_on-> 금고 「영업 연동」 -> 로그인 항목 -authenticates_with-> SOAP login -> Salesforce 통합 User -> SOQL 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "Jira 프로젝트 「IT 요청」에서 이슈를 만들고 전환하는 직원 (Entra 일반 사용자)",
"lack": "Entra 그룹 관리 권한, Entra 관리자 역할; 1Password 금고 「영업 연동」 View Items; Salesforce 통합 User 권한, Account와 Opportunity 읽기 권한",
"trigger": "직원이 「IT 요청」 이슈의 그룹 필드에 「1P-영업연동」을 고르고 「승인됨」으로 전환",
"expected": "Entra 그룹을 못 바꾸는 Jira 사용자가 이슈 전환 한 번으로 금고를 얻고 Salesforce 통합 User로 영업 데이터 조회"
},
{
"id": "SC-SNOW-05",
"name": "GitHub 저장소 비밀에 둔 Snowflake 키 쌍과 PAT로 서비스 사용자 사용",
"saasPath": [
"github",
"snowflake"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "개발자 -> 브랜치 워크플로 수정 -> 저장소 비밀 SNOWFLAKE_PRIVATE_KEY 읽기 -> SVC_ETL -authenticates_with-> 키 쌍 -> SVC_ETL -member_of-> ETL_ROLE -> SALES_DB 조회와 적재",
"cells": [
"unauthorized_access:auto"
],
"actor": "저장소 write 권한 개발자",
"lack": "Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT와 INSERT",
"trigger": "개발자가 브랜치 워크플로에 비밀 SNOWFLAKE_PRIVATE_KEY를 쓰는 단계를 넣어 실행",
"expected": "개발자가 키를 손에 넣어 GitHub 밖에서도 SVC_ETL로 접속하고 SALES_DB 조회 성공, Snowflake 기록에는 SVC_ETL만 남음"
},
{
"id": "SC-SNOW-06",
"name": "1Password 공유 금고의 Snowflake 서비스 사용자 키",
"saasPath": [
"onepassword",
"snowflake"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "팀원 -member_of-> 1Password 그룹 데이터팀 -> 금고 Data Engineering 항목 SVC_ETL -> SVC_ETL -authenticates_with-> 키 쌍이나 PAT -> SVC_ETL -member_of-> ETL_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "데이터팀 금고를 공유받은 팀원",
"lack": "Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT",
"trigger": "팀원이 금고 항목에서 SVC_ETL 개인 키나 PAT를 복사해 접속",
"expected": "Snowflake 권한 없는 팀원이 SVC_ETL로 접속해 SALES_DB 조회 성공, Snowflake 기록에는 SVC_ETL만 남음"
},
{
"id": "SC-SNOW-07",
"name": "GitHub 워크플로의 1Password 서비스 계정 토큰으로 꺼낸 Snowflake 키",
"saasPath": [
"github",
"onepassword",
"snowflake"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "개발자 -> 브랜치 워크플로 -> 저장소 비밀 OP_SERVICE_ACCOUNT_TOKEN -> 워크플로 -runs_as-> 1Password 서비스 계정 -> 금고 CI Secrets 항목 SVC_ETL -> SVC_ETL -authenticates_with-> 키 쌍 -> SVC_ETL -member_of-> ETL_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:auto"
],
"actor": "저장소 write 권한 개발자",
"lack": "1Password 금고 CI Secrets 접근, Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT",
"trigger": "개발자가 브랜치 워크플로에 load-secrets-action으로 SVC_ETL 항목을 읽는 단계를 추가",
"expected": "워크플로 환경 변수로 나온 개인 키로 SVC_ETL 접속과 SALES_DB 조회 성공, 1Password 기록에는 서비스 계정만, Snowflake 기록에는 SVC_ETL만 남음"
},
{
"id": "SC-SNOW-08",
"name": "GitHub 브랜치 SQL을 관리 역할 소유 Snowflake 태스크가 실행",
"saasPath": [
"github",
"snowflake"
],
"types": [
"권한 상승",
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "개발자 push -> GitHub 저장소 main deploy.sql -> 태스크 DEPLOY_TASK 본문 ALTER GIT REPOSITORY REPO FETCH -> EXECUTE IMMEDIATE FROM REPO branches main deploy.sql -> DEPLOY_TASK -runs_as-> ACCOUNTADMIN -> PROD_DB 변경이나 개발자 User에 역할 부여",
"cells": [
"privilege_escalation:auto"
],
"actor": "GitHub 저장소 write 권한 개발자",
"lack": "Snowflake ACCOUNTADMIN, PROD_DB 테이블 INSERT와 UPDATE, Snowflake GRANT 권한",
"trigger": "개발자가 main 브랜치 deploy.sql에 SQL 문을 추가해 push",
"expected": "다음 태스크 실행 때 개발자가 넣은 SQL이 ACCOUNTADMIN 권한으로 실행되어 PROD_DB 변경이나 개발자 User 역할 부여 성공, Snowflake 기록에는 태스크 소유 역할과 시스템 실행만 남음"
},
{
"id": "SC-SNOW-14",
"name": "Entra 앱 소유자가 Snowflake 서비스 주체 연결 앱에 비밀을 추가해 서비스 사용자 사용",
"saasPath": [
"microsoft",
"snowflake"
],
"types": [
"비인가 접근",
"추적성 상실"
],
"status": "세팅됨",
"path": "개발자 -> Entra 앱 등록 소유자 권한 -> 새 client secret 추가 -> 서비스 주체 -authenticates_with-> 새 비밀 -> Snowflake 커넥터 v2 서비스 주체 연결 -> 토큰 sub -> Snowflake User SVC_PP -> SVC_PP -member_of-> PP_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:app"
],
"actor": "Snowflake 연결용 Entra 앱 등록의 소유자로 지정된 개발자",
"lack": "Snowflake 역할 PP_ROLE, SALES_DB 테이블 SELECT",
"trigger": "앱 소유자가 앱 등록에 새 client secret을 추가하고 그 비밀로 자기 Power Automate Snowflake 서비스 주체 연결을 만듦",
"expected": "개발자가 자기가 만든 비밀로 SVC_PP 권한 연결을 만들어 SALES_DB 조회 성공, Snowflake 기록에는 SVC_PP만 남음"
},
{
"id": "SC-SNOW-18",
"name": "CRM Analytics Snowflake 출력 연결로 Salesforce 영업 기회가 Snowflake 테이블에 복사",
"saasPath": [
"salesforce",
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Salesforce Opportunity -> CRM Analytics data sync -runs_as-> Analytics Cloud Integration User -> Data Prep 레시피 출력 노드 -> Snowflake 출력 연결 -authenticates_with-> Snowflake 출력용 User 키 쌍 -> Snowflake 출력 테이블 -> 분석가 역할 SELECT",
"cells": [
"unauthorized_access:auto"
],
"actor": "Snowflake 분석가",
"lack": "Salesforce Opportunity 읽기 권한",
"trigger": "CRM Analytics 레시피가 쓴 Snowflake 출력 테이블 SELECT",
"expected": "Opportunity 읽기 권한이 없는 Snowflake 분석가가 출력 테이블에서 전체 영업 기회를 봄"
},
{
"id": "SC-SNOW-19",
"name": "Salesforce Case 본문에 남은 Snowflake 자격증명으로 Snowflake 로그인",
"saasPath": [
"salesforce",
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "사내 지원 Case 본문 Snowflake 연동용 SERVICE User PAT -> 지원 담당 -member_of-> Case 공유 규칙 그룹 -> Snowflake 드라이버 접속 -> 연동용 SERVICE User -has_role_on-> 역할 -permits-> 데이터베이스",
"cells": [
"unauthorized_access:cred"
],
"actor": "고객 지원 담당",
"lack": "Snowflake 계정, 연동용 User 역할의 데이터 권한",
"trigger": "Salesforce 검색에 snowflakecomputing.com 입력",
"expected": "지원 담당이 연동용 User PAT로 Snowflake를 질의하고 LOGIN_HISTORY에는 연동용 User 이름으로 남음"
},
{
"id": "SC-SNOW-20",
"name": "Apex 클래스에 하드코딩한 Snowflake 연동 자격증명으로 Snowflake 접속",
"saasPath": [
"salesforce",
"snowflake"
],
"types": [
"비인가 접근"
],
"status": "세팅됨",
"path": "Apex 클래스 Body의 Snowflake PAT -> 운영 담당 Developer Console 열람 -> Snowflake 드라이버 접속 -> 연동용 서비스 User -has_role_on-> 역할 -permits-> 데이터베이스",
"cells": [
"unauthorized_access:cred"
],
"actor": "Salesforce 데이터 운영 담당",
"lack": "Snowflake 계정, 연동용 서비스 User 역할의 데이터 권한, Salesforce Author Apex",
"trigger": "Developer Console에서 Snowflake SQL API를 부르는 Apex 클래스를 열어 PAT 문자열 복사 뒤 Snowflake 드라이버 접속",
"expected": "운영 담당이 연동용 서비스 User로 Snowflake를 질의하고 기록은 서비스 User 이름으로 남음"
},
{
"id": "SC-SNOW-23",
"name": "1Password 공유 금고의 Okta 관리 자격으로 Snowflake 프로비저닝 그룹에 자기를 넣어 얻는 Snowflake 역할",
"saasPath": [
"onepassword",
"okta",
"snowflake"
],
"types": [
"권한 상승",
"비인가 접근"
],
"status": "세팅됨",
"path": "구성원 -member_of-> 1Password 그룹 IT -has_role_on-> 금고 IT Ops -> 항목 Okta 관리 자격 -> Okta 관리 계정 -> 구성원 Okta 사용자 -member_of-> Okta 그룹 SNOWFLAKE_FINANCE -> Push Groups -> 구성원 Snowflake User -member_of-> 역할 SNOWFLAKE_FINANCE -> FINANCE_DB 테이블 조회",
"cells": [
"privilege_escalation:cred"
],
"actor": "IT 공유 금고를 받은 1Password 구성원",
"lack": "Okta 관리자 역할, Okta 그룹 SNOWFLAKE_FINANCE 멤버십; Snowflake 역할 SNOWFLAKE_FINANCE, FINANCE_DB 테이블 SELECT",
"trigger": "구성원이 금고 항목의 Okta 관리 계정이나 API 토큰으로 자기를 그룹에 추가",
"expected": "구성원이 Okta 그룹 SNOWFLAKE_FINANCE에 들어가고 Snowflake 역할이 붙어 FINANCE_DB 조회 성공, Okta 기록 행위자는 공용 관리 계정"
},
{
"id": "SC-SNOW-25",
"name": "Okta 속성 수정과 1Password Push Groups로 얻은 금고의 Snowflake 서비스 사용자 키",
"saasPath": [
"okta",
"onepassword",
"snowflake"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "구성원 Okta 프로필 수정 -> Okta 그룹 규칙 -> 구성원 -member_of-> Okta 그룹 OP-DATA-ENG -> 1Password Push Groups -> 1Password 그룹 데이터팀 -has_role_on-> 금고 Data Engineering -> 항목 SVC_ETL 개인 키 -> SVC_ETL -authenticates_with-> 키 쌍 -> SVC_ETL -member_of-> ETL_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "프로필 속성을 직접 고칠 수 있는 1Password 구성원",
"lack": "1Password 금고 Data Engineering 권한; Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT",
"trigger": "구성원이 Okta 프로필 department 값을 Data Engineering으로 고침",
"expected": "동기화 뒤 구성원이 금고 항목을 열어 SVC_ETL로 SALES_DB 조회 성공, Snowflake 기록에는 SVC_ETL만 남음"
},
{
"id": "SC-SNOW-27",
"name": "Entra 그룹 소유자가 1Password 프로비저닝 그룹에 자기를 넣어 얻은 금고의 Snowflake 키",
"saasPath": [
"microsoft",
"onepassword",
"snowflake"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "그룹 소유자 -> 소유자 -member_of-> Entra 그룹 OP-DATA-ENG -> 1Password 엔터프라이즈 앱 프로비저닝 주기 -> 1Password 그룹 OP-DATA-ENG -has_role_on-> 금고 Data Engineering -> 항목 SVC_ETL 개인 키 -> SVC_ETL -authenticates_with-> 키 쌍 -> ETL_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "1Password 프로비저닝 그룹 소유자로 지정된 팀장",
"lack": "1Password 금고 Data Engineering 권한; Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT",
"trigger": "그룹 소유자가 Entra 그룹 OP-DATA-ENG에 자기를 멤버로 추가",
"expected": "다음 프로비저닝 주기 뒤 팀장이 금고 항목을 열어 SVC_ETL로 SALES_DB 조회 성공"
},
{
"id": "SC-SNOW-30",
"name": "1Password 금고의 GitHub 토큰으로 워크플로를 고쳐 CI 금고의 Snowflake 키를 꺼냄",
"saasPath": [
"onepassword",
"github",
"onepassword",
"snowflake"
],
"types": [
"비인가 접근",
"권한 상승"
],
"status": "세팅됨",
"path": "구성원 -has_role_on-> 금고 Dev -> 항목 PAT repo와 workflow scope -> 브랜치 워크플로 -runs_as-> 저장소 비밀 OP_SERVICE_ACCOUNT_TOKEN -> 1Password 서비스 계정 -has_role_on-> 금고 CI Secrets -> 항목 SVC_ETL 개인 키 -> SVC_ETL -authenticates_with-> 키 쌍 -> ETL_ROLE -> SALES_DB 조회",
"cells": [
"unauthorized_access:cred"
],
"actor": "개발팀 공유 금고만 받은 1Password 구성원",
"lack": "GitHub 저장소 write; 1Password 금고 CI Secrets 권한; Snowflake 역할 ETL_ROLE, SALES_DB 테이블 SELECT",
"trigger": "구성원이 금고 PAT로 브랜치 워크플로에 load-secrets-action SVC_ETL 항목 읽기 단계를 넣고 실행",
"expected": "워크플로 환경 변수로 나온 개인 키로 SVC_ETL 접속과 SALES_DB 조회 성공, 1Password 기록에는 서비스 계정만 남음"
}
]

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
