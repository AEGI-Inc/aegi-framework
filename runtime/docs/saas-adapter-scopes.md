# 11개 SaaS 어댑터 우선순위별 필수 권한 스코프(Scope) 정리

수집 엔진과 카탈로그 수집기가 요구하는 **SaaS별 · 연결 우선순위별 권한 스코프** 전체 목록입니다.

각 절의 「호출별 API와 필요한 권한」 표는 수집기가 실제로 부르는 주소와 그 주소에 필요한 권한입니다. 수집 호출은 GET 과 조회용 POST(GitHub GraphQL, Cloud Logging 로그 조회)이고, 1Password 는 CLI·SDK 읽기 명령, `M365-34` 는 DNS 조회입니다. 권한 값이 코드에서 온 것인지 벤더 문서에서 온 것인지는 표마다 적었습니다.

같은 내용을 권한 기준으로 묶은 목록은 [saas-permission-api-list.md](saas-permission-api-list.md) 에 있습니다.

---

## 1. GitHub

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **자체 GitHub App (Manifest 생성)**<br>(`CRED-GH-01`, 총 **40개 권한**) | **Manifest `default_permissions` (40개)**<br>*(읽기 중심 + API 요구 3종 `write` 포함. ✏️ = 쓰기 가능, 수집기는 읽기 호출만)* | `metadata: read`, `contents: read`, `pull_requests: read`, `administration: read`, `actions: read`, `actions_variables: read`, `repository_hooks: read`, `members: read`, `organization_administration: write` ✏️(조직 설정 `PATCH /orgs/{org}`, Actions 권한 변경 가능), `organization_custom_roles: read`, `organization_personal_access_tokens: read`, `organization_personal_access_token_requests: read`, `organization_hooks: read`, `organization_events: read`, `organization_self_hosted_runners: read`, `organization_custom_org_roles: read`, `organization_custom_properties: read`, `organization_actions_variables: read`, `environments: read`, `packages: read`, `deployments: read`, `secrets: read`, `dependabot_secrets: read`, `organization_secrets: read`, `organization_dependabot_secrets: read`, `organization_campaigns: read`, `code_quality: read`, `organization_code_scanning_dismissal_requests: read`, `organization_dependabot_dismissal_requests: read`, `organization_copilot_spaces: read`, `organization_copilot_seat_management: read`, `issue_fields: read`, `issue_types: read`, `organization_projects: read`, `organization_private_registries: read`, `organization_codespaces_secrets: read`, `codespaces_secrets: write` ✏️(Codespaces 시크릿 만들기·지우기 가능), `repository_advisories: write` ✏️(보안 권고 만들기·고치기 가능), `vulnerability_alerts: read`, `security_events: read` | `GH-01~15`, `GH-17`, `GH-21`, `GH-24~35`, `GH-90`, `GHS-01~05` + 카탈로그 저장소·조직 API |
| | | **엔터프라이즈 감사 로그는 앱으로 안 됨** | Manifest 에는 엔터프라이즈 권한이 없다. 엔터프라이즈 감사 로그 API 는 GitHub 문서상 **classic PAT 만** 받는다(`read:audit_log`, 엔터프라이즈 관리자). 2순위 소유자 토큰(`GITHUB_OWNER_TOKEN`)을 함께 넣는다 | `GH-19` (Enterprise 감사 로그) |
| **2순위** | **Personal Access Token (Classic PAT)**<br>또는 **자체 OAuth App** (`CRED-GH-01` / `CRED-GH-02`) | **OAuth Scopes (10개)** | `repo`, `read:org`, `admin:org`, `admin:org_hook`, `read:user`, `user:email`, `read:packages`, `read:audit_log`, `read:enterprise`, `manage_runners:enterprise` | `GH-01~15`, `GH-17`, `GH-19~35`, `GH-90`, `GHS-01~05`, 엔터프라이즈 러너 |
| **3순위** | **Fine-grained PAT** | **Repository / Org Permissions** | 1순위 GitHub App 40개 권한과 동일 (단, GraphQL SAML `externalIdentities` 및 Enterprise API는 Classic PAT 필요) | 조직·저장소 REST 수집 (`GH-01~15`, `GH-17`, `GH-24~35`, `GHS-01~05`) |

### 호출별 API와 필요한 권한

손으로 짠 호출 39개(`GH-`, `GHS-`)가 부르는 주소와 그 주소에 필요한 GitHub App 권한이다. 주소 앞에는 `https://api.github.com` 이 붙는다.

- 권한 열의 출처는 GitHub 문서의 권한 데이터다([Permissions required for GitHub Apps](https://docs.github.com/en/enterprise-cloud@latest/rest/authentication/permissions-required-for-github-apps), Enterprise Cloud 판). 코드에는 호출별 권한이 없다.
- 「특정 권한 표기 없음」은 App 설치 토큰으로 부를 수 있는 주소 목록에는 있고 권한 표에는 없는 주소다. 「App 호출 가능 목록에 없음」은 그 목록에도 없는 주소다.
- `+` 는 둘 다 필요하다는 뜻이다.

| 호출 | 읽는 것 | 호출하는 API | GitHub App 권한 (문서) |
| :--- | :--- | :--- | :--- |
| `GH-01` | Organization | GET `/orgs/{org}` | 특정 권한 표기 없음 |
| `GH-02` | 조직 멤버 (전체·관리자) | GET `/orgs/{org}/members` | Organization `Members`: read |
| `GH-03` | 사용자 보강 | GET `/users/{login}` | 특정 권한 표기 없음 |
| `GH-04` | 팀·팀 멤버·팀 저장소 | GET `/orgs/{org}/teams`<br>GET `/orgs/{org}/teams/{slug}/members`<br>GET `/orgs/{org}/teams/{slug}/repos` | Organization `Members`: read |
| `GH-05` | 저장소 | GET `/orgs/{org}/repos`<br>GET `/repos/{org}/{repo}` | Repository `Metadata`: read |
| `GH-06` | 저장소 직접 협업자 | GET `/repos/{org}/{repo}/collaborators` | Repository `Metadata`: read |
| `GH-07` | 조직 사용자 정의 저장소 역할 | GET `/orgs/{org}/custom-repository-roles` | Organization `Administration`: read + Organization `Custom repository roles`: read |
| `GH-08` | 룰셋 (저장소·조직) | GET `/orgs/{org}/rulesets`<br>GET `/orgs/{org}/rulesets/{s_id}` | Organization `Administration`: write |
|  |  | GET `/repos/{org}/{repo}/rulesets`<br>GET `/repos/{org}/{repo}/rulesets/{s_id}` | Repository `Metadata`: read |
| `GH-09` | 기본 브랜치 보호 규칙 (없으면 404 기록) | GET `/repos/{org}/{repo}/branches/{default_branch}/protection` | Repository `Administration`: read |
| `GH-10` | 워크플로 목록·정의 메타데이터 | GET `/repos/{org}/{repo}/actions/workflows` | Repository `Actions`: read |
|  |  | GET `/repos/{org}/{repo}/commits/{default_branch}`<br>GET `/repos/{org}/{repo}/contents/{filePath}` | Repository `Contents`: read |
| `GH-11` | 커밋 (목록·상세, diff 제외) | GET `/repos/{org}/{repo}/commits`<br>GET `/repos/{org}/{repo}/commits/{sha}` | Repository `Contents`: read |
| `GH-12` | Pull Request (상세·리뷰·타임라인) | GET `/repos/{org}/{repo}/issues/{number}/timeline` | Repository `Issues`: read + Repository `Pull requests`: read |
|  |  | GET `/repos/{org}/{repo}/pulls`<br>GET `/repos/{org}/{repo}/pulls/{number}/reviews` | Repository `Pull requests`: read |
|  |  | POST `/graphql` (상세의 병합 여부·병합자와 리뷰를 PR 50개씩. 막히면 GET `/repos/{org}/{repo}/pulls/{number}`·`/reviews` 로 받는다) | GraphQL (권한 표 대상 아님) |
|  |  | GET `/repos/{org}/{repo}/pulls/{number}` | Repository `Contents`: read + Repository `Pull requests`: read |
| `GH-13` | PAT 승인·요청 (App 전용) | GET `/orgs/{org}/personal-access-token-requests` | Organization `Personal access token requests`: read |
|  |  | GET `/orgs/{org}/personal-access-tokens`<br>GET `/orgs/{org}/personal-access-tokens/{g_id}/repositories` | Organization `Personal access tokens`: read |
| `GH-14` | App 설치 | GET `/apps/{slug}` | 특정 권한 표기 없음 |
|  |  | GET `/orgs/{org}/installations` | Organization `Administration`: read |
| `GH-15` | 웹훅 (주소는 host·지문만) | GET `/orgs/{org}/hooks` | Organization `Webhooks`: read |
|  |  | GET `/repos/{org}/{repo}/hooks` | Repository `Webhooks`: read |
| `GH-17` | 조직 감사 로그 (GitHub Enterprise Cloud 조직만) | GET `/orgs/{org}/audit-log` | Organization `Administration`: read |
| `GH-19` | 엔터프라이즈 감사 로그 (조직 필터) | GET `/enterprises/{enterprise}/audit-log` | App 호출 가능 목록에 없음 |
| `GH-20` | 엔터프라이즈 SAML 외부 신원 (GraphQL) | POST `/graphql` | GraphQL (권한 표 대상 아님) |
| `GH-21` | 검증 도메인 이메일 (GraphQL) | POST `/graphql` | GraphQL (권한 표 대상 아님) |
| `GH-22` | SAML 자격증명 승인 (선택) | GET `/orgs/{org}/credential-authorizations` | Organization `Administration`: read |
| `GH-23` | Enterprise (GraphQL) | POST `/graphql` | GraphQL (권한 표 대상 아님) |
| `GH-24` | 배포 환경 | GET `/repos/{org}/{repo}/environments` | Repository `Actions`: read |
| `GH-25` | Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다) | GET `/orgs/{org}/actions/secrets`<br>GET `/orgs/{org}/actions/secrets/{name}/repositories` | Organization `Secrets`: read |
|  |  | GET `/orgs/{org}/dependabot/secrets`<br>GET `/orgs/{org}/dependabot/secrets/{name}/repositories` | Organization `Organization dependabot secrets`: read |
|  |  | GET `/repos/{org}/{repo}/actions/secrets` | Repository `Secrets`: read |
|  |  | GET `/repos/{org}/{repo}/dependabot/secrets` | Repository `Dependabot secrets`: read |
|  |  | GET `/repos/{org}/{repo}/environments/{environment}/secrets` | Repository `Environments`: read |
| `GH-26` | 배포 키 (공개키는 지문만) | GET `/repos/{org}/{repo}/keys` | Repository `Administration`: read |
| `GH-27` | 조직 역할과 배정 | GET `/orgs/{org}/organization-roles` | Organization `Custom organization roles`: read |
|  |  | GET `/orgs/{org}/organization-roles/{role_id}/teams`<br>GET `/orgs/{org}/organization-roles/{role_id}/users` | Organization `Members`: read |
| `GH-28` | 외부 그룹 (Enterprise Managed Users 조직만) | GET `/orgs/{org}/external-group/{group_id}`<br>GET `/orgs/{org}/external-groups` | Organization `Members`: write |
| `GH-29` | 조직 초대 (대기 중) | GET `/orgs/{org}/invitations` | Organization `Members`: read |
| `GH-30` | 배포 브랜치 정책, 배포 보호 규칙 | GET `/repos/{org}/{repo}/environments/{environment}`<br>GET `/repos/{org}/{repo}/environments/{environment}/deployment-branch-policies`<br>GET `/repos/{org}/{repo}/environments/{environment}/deployment_protection_rules` | Repository `Actions`: read |
| `GH-31` | IP 허용 목록, 조직 SAML IdP, 검증 도메인 (GraphQL) | POST `/graphql` | GraphQL (권한 표 대상 아님) |
| `GH-32` | 자체 호스팅 러너, 러너 그룹 | GET `/orgs/{org}/actions/runner-groups`<br>GET `/orgs/{org}/actions/runner-groups/{g_id}/repositories`<br>GET `/orgs/{org}/actions/runner-groups/{g_id}/runners` | Organization `Self-hosted runners`: read |
| `GH-33` | 패키지 | GET `/orgs/{org}/packages` | 특정 권한 표기 없음 |
| `GH-34` | Actions 변수 메타데이터 (값은 지문으로만) | GET `/orgs/{org}/actions/variables` | Organization `Variables`: read |
|  |  | GET `/repos/{org}/{repo}/actions/variables` | Repository `Variables`: read |
|  |  | GET `/repos/{org}/{repo}/environments` | Repository `Actions`: read |
|  |  | GET `/repos/{org}/{repo}/environments/{environment}/variables` | Repository `Environments`: read |
| `GH-35` | 외부 협력자 (전체·2FA 미사용) | GET `/orgs/{org}/outside_collaborators` | Organization `Members`: read |
| `GH-90` | 존재 확인 (수집하지 않는 종류) | GET `/orgs/{org}/codespaces/secrets` | Organization `Organization codespaces secrets`: read |
|  |  | GET `/orgs/{org}/private-registries` | Organization `Organization private registries`: read |
|  |  | GET `/orgs/{org}/properties/schema` | Organization `Custom properties`: read |
|  |  | GET `/repos/{org}/{repo}/invitations` | Repository `Administration`: read + User `Private repository invitations`: read |
|  |  | GET `/repos/{org}/{repo}/releases` | Repository `Contents`: read |
| `GHS-01` | 조직 Actions 권한 | GET `/orgs/{org}/actions/permissions` | Organization `Administration`: read |
| `GHS-02` | 조직 워크플로 기본 권한 | GET `/orgs/{org}/actions/permissions/workflow` | Organization `Administration`: read |
| `GHS-03` | 기본 브랜치에 적용되는 규칙 (룰셋 포함) | GET `/repos/{org}/{repo}/rules/branches/{default_branch}` | Repository `Metadata`: read |
| `GHS-04` | 저장소 전체 협업자 (상속 관리자 포함) | GET `/repos/{org}/{repo}/collaborators` | Repository `Metadata`: read |
| `GHS-05` | 저장소 코드 스캐닝 기본 설정 | GET `/repos/{org}/{repo}/code-scanning/default-setup` | Repository `Administration`: read |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 55개)은 권한별로 묶으면 다음과 같다. 권한은 위와 같은 GitHub 문서 데이터 기준이다.

| GitHub App 권한 (문서) | 호출하는 API |
| :--- | :--- |
| App 호출 가능 목록에 없음 | `/agents/repos/{owner}/{repo}/automations`<br>`/enterprises/{enterprise}/actions/hosted-runners/images/custom/{image_definition_id}/versions`<br>`/enterprises/{enterprise}/actions/hosted-runners/images/custom`<br>`/enterprises/{enterprise}/actions/hosted-runners`<br>`/enterprises/{enterprise}/actions/oidc/customization/properties/repo`<br>`/enterprises/{enterprise}/actions/policies`<br>`/enterprises/{enterprise}/actions/runner-groups`<br>`/enterprises/{enterprise}/announcement`<br>`/enterprises/{enterprise}/audit-log/streams`<br>`/enterprises/{enterprise}/bypass-requests/secret-scanning`<br>`/enterprises/{enterprise}/code-scanning/alerts`<br>`/enterprises/{enterprise}/code-security/configurations`<br>`/enterprises/{enterprise}/dismissal-requests/secret-scanning`<br>`/enterprises/{enterprise}/network-configurations`<br>`/enterprises/{enterprise}/secret-scanning/alerts`<br>`/enterprises/{enterprise}/secret-scanning/custom-patterns` |
| Enterprise `Custom enterprise roles`: read | `/enterprises/{enterprise}/enterprise-roles` |
| Enterprise `Enterprise AI controls`: read | `/enterprises/{enterprise}/copilot/custom-agents/source` |
| Enterprise `Enterprise billing`: read | `/enterprises/{enterprise}/settings/billing/budgets` |
| Enterprise `Enterprise bypass requests`: read | `/enterprises/{enterprise}/bypass-requests/push-rules` |
| Enterprise `Enterprise Licensing`: read | `/enterprises/{enterprise}/visual-studio-subscriptions` |
| Enterprise `Enterprise organization installations`: read | `/enterprises/{enterprise}/apps/organizations/{org}/installations` |
| Enterprise `Enterprise SCIM`: read | `/scim/v2/enterprises/{enterprise}/Groups` |
| Organization `Administration`: write | `/orgs/{org}/rulesets/rule-suites` |
| Organization `Campaigns`: read | `/orgs/{org}/campaigns` |
| Organization `Copilot Spaces`: read | `/orgs/{org}/copilot-spaces/{space_number}/resources`<br>`/orgs/{org}/copilot-spaces` |
| Organization `GitHub Copilot Business`: read | `/orgs/{org}/copilot-spaces/{space_number}/collaborators` |
| Organization `Issue Fields`: read | `/orgs/{org}/issue-fields` |
| Organization `Issue Types`: read | `/orgs/{org}/issue-types` |
| Organization `Members`: read | `/scim/v2/organizations/{org}/Users` |
| Organization `Organization codespaces secrets`: read | `/orgs/{org}/codespaces/secrets` |
| Organization `Organization dismissal requests for code scanning`: read | `/orgs/{org}/dismissal-requests/code-scanning` |
| Organization `Organization dismissal requests for Dependabot`: read | `/orgs/{org}/dismissal-requests/dependabot` |
| Organization `Projects`: read | `/orgs/{org}/projectsV2/{project_number}/fields`<br>`/orgs/{org}/projectsV2/{project_number}/items`<br>`/orgs/{org}/projectsV2` |
| Organization `Variables`: read | `/orgs/{org}/actions/variables` |
| Repository `Actions`: read | `/repos/{owner}/{repo}/actions/artifacts`<br>`/repos/{owner}/{repo}/actions/caches` |
| Repository `Administration`: read | `/repos/{owner}/{repo}/autolinks`<br>`/repos/{owner}/{repo}/branches/{branch}/protection/required_status_checks`<br>`/repos/{owner}/{repo}/immutable-releases` |
| Repository `Code quality`: read | `/repos/{owner}/{repo}/code-quality/findings` |
| Repository `Codespaces secrets`: write | `/repos/{owner}/{repo}/codespaces/secrets` |
| Repository `Contents`: read | `/repos/{owner}/{repo}/branches`<br>`/repos/{owner}/{repo}/code-scanning/codeql/databases` |
| Repository `Dependabot alerts`: read | `/repos/{owner}/{repo}/dependabot/alerts` |
| Repository `Deployments`: read | `/repos/{owner}/{repo}/deployments` |
| Repository `Pull requests`: read | `/repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers`<br>`/repos/{owner}/{repo}/pulls/{pull_number}/reviews`<br>`/repos/{owner}/{repo}/stacks/{stack_number}`<br>`/repos/{owner}/{repo}/stacks` |
| Repository `Repository security advisories`: write | `/orgs/{org}/security-advisories` |
| Repository `Variables`: read | `/repos/{owner}/{repo}/actions/organization-variables` |

---

## 2. Okta

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **SSWS API Token**<br>(`OKTA_API_TOKEN`, `CRED-OK-01`) | **관리자 역할 상속**<br>(별도 Scope 체크 불필요) | 토큰 발급 계정에 **`Read-only Administrator`** (또는 `Super Administrator`) 역할 부여 | `OK-01~23`, `OK-90` + 카탈로그 Management API 전체 (Scope 누락 스킵 없음) |
| **2순위** | **OAuth 2.0 PKCE (OIDC 앱)**<br>(`OKTA_COLLECTOR_REFRESH_TOKEN`) | **전체 요청 Scope (59개)**<br>(`Okta API Scopes` 탭 Grant: `okta.*.read` 58개 + `ssf.read`) | `okta.orgs.read`, `okta.users.read`, `okta.groups.read`, `okta.roles.read`, `okta.apps.read`, `okta.clients.read`, `okta.policies.read`, `okta.logs.read`, `okta.schemas.read`, `okta.oauthIntegrations.read`, `okta.apiTokens.read`, `okta.eventHooks.read`, `okta.inlineHooks.read`, `okta.logStreams.read`, `okta.idps.read`, `okta.profileMappings.read`, `okta.authenticators.read`, `okta.trustedOrigins.read`, `okta.deviceAssurance.read`, `okta.networkZones.read`, `okta.agentPools.read`, `okta.securityEventsProviders.read`, `ssf.read`, `okta.emailServers.read`, `okta.accessRequests.request.read`, `okta.aiAgents.read`, `okta.appGrants.read`, `okta.authorizationServers.read`, `okta.behaviors.read`, `okta.brands.read`, `okta.captchas.read`, `okta.customTelephonyProvider.read`, `okta.deviceIntegrations.read`, `okta.devicePostureChecks.read`, `okta.devices.read`, `okta.domains.read`, `okta.emailDomains.read`, `okta.governance.accessCertifications.read`, `okta.governance.accessRequests.read`, `okta.governance.admin.read`, `okta.governance.labels.read`, `okta.governance.riskRule.read`, `okta.linkedObjects.read`, `okta.principalRateLimits.read`, `okta.pushProviders.read`, `okta.rateLimits.read`, `okta.realmAssignments.read`, `okta.realms.read`, `okta.resourceServers.apiServers.read`, `okta.resourceServers.clientAuthSettings.read`, `okta.resourceServers.mcpServers.read`, `okta.resourceServers.read`, `okta.resourceServers.virtualMcpServers.read`, `okta.serviceAccounts.okta.read`, `okta.serviceAccounts.read`, `okta.templates.read`, `okta.threatInsights.read`, `okta.uischemas.read`, `okta.userTypes.read` | `OK-01~23`, `OK-90` + `okta_management_openapi` 카탈로그 전체 |
| **3순위** | **API Services 앱 (`private_key_jwt` + DPoP)** | **Okta API Scopes + Admin Role** | 2순위와 동일한 **59개 Scope** Grant + 앱의 `Admin Roles` 탭에 `Read-only Administrator` 배정 | `OK-01~23`, `OK-90` + 카탈로그 전체 |

### 호출별 API와 필요한 권한

손으로 짠 호출 24개(`OK-`)가 부르는 주소와 필요한 scope 다. 주소 앞에는 Okta 조직 주소가 붙는다.

- 권한 열의 출처는 코드다. 호출마다 필요한 scope 를 적어 두었다(`engine/scripts/collect/providers/okta.ts`).
- scope 는 OAuth 연결(2·3순위)에만 해당한다. SSWS 토큰(1순위)은 scope 없이 발급 계정의 관리자 역할을 따른다.

| 호출 | 읽는 것 | 호출하는 API | 필요한 scope (코드) |
| :--- | :--- | :--- | :--- |
| `OK-01` | org | GET `/api/v1/org` | `okta.orgs.read` |
| `OK-02` | 사용자 | GET `/api/v1/users` | `okta.users.read` |
| `OK-03` | 그룹·그룹 멤버 | GET `/api/v1/groups`<br>GET `/api/v1/groups/{g_id}/users` | `okta.groups.read` |
| `OK-04` | 사용자 인증 수단 (factor) | GET `/api/v1/users/{u_id}/factors` | `okta.users.read` |
| `OK-05` | IAM 역할·리소스 세트 | GET `/api/v1/iam/resource-sets`<br>GET `/api/v1/iam/resource-sets/{s_id}/bindings`<br>GET `/api/v1/iam/resource-sets/{s_id}/resources`<br>GET `/api/v1/iam/roles`<br>GET `/api/v1/iam/roles/{r_id}/permissions` | `okta.roles.read` |
| `OK-06` | 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위 | GET `/api/v1/groups/{g_id}/roles`<br>GET `/api/v1/groups/{g_id}/roles/{r_id}/targets/groups`<br>GET `/api/v1/iam/assignees/users`<br>GET `/api/v1/users/{id}/roles`<br>GET `/api/v1/users/{id}/roles/{r_id}/targets/groups`<br>GET `/oauth2/v1/clients/{cid}/roles` | `okta.roles.read` |
| `OK-07` | 앱·앱 사용자·앱 그룹 배정 | GET `/api/v1/apps`<br>GET `/api/v1/apps/{a_id}/groups`<br>GET `/api/v1/apps/{a_id}/users` | `okta.apps.read` |
| `OK-08` | OAuth 클라이언트·앱 공개 키 | GET `/.well-known/app-authenticator-configuration`<br>GET `/api/v1/apps/{a_id}/credentials/jwks`<br>GET `/oauth2/v1/clients` | `okta.clients.read`, `okta.apps.read` |
| `OK-09` | 사용자 위임 앱 토큰 | GET `/api/v1/users/{u_id}/clients`<br>GET `/api/v1/users/{u_id}/clients/{client_id}/tokens` | `okta.users.read` |
| `OK-10` | 정책·정책 규칙 | GET `/api/v1/policies`<br>GET `/api/v1/policies/{p_id}/rules` | `okta.policies.read` |
| `OK-11` | 그룹 규칙 | GET `/api/v1/groups/rules` | `okta.groups.read` |
| `OK-12` | System Log | GET `/api/v1/logs` | `okta.logs.read` |
| `OK-13` | Group Push 매핑 | GET `/api/v1/apps/{a_id}/group-push/mappings` | `okta.apps.read`, `okta.groups.read` |
| `OK-14` | 사용자 프로필 스키마 | GET `/api/v1/meta/schemas/user/default` | `okta.schemas.read` |
| `OK-15` | API 서비스 통합 인스턴스, 비밀값 | GET `/integrations/api/v1/api-services`<br>GET `/integrations/api/v1/api-services/{inst_id}/credentials/secrets` | `okta.oauthIntegrations.read` |
| `OK-16` | API 토큰 (토큰 값은 API 가 주지 않는다) | GET `/api/v1/api-tokens` | `okta.apiTokens.read` |
| `OK-17` | 이벤트 훅, 인라인 훅, 로그 스트림 | GET `/api/v1/eventHooks` | `okta.eventHooks.read` |
|  |  | GET `/api/v1/inlineHooks` | `okta.inlineHooks.read` |
|  |  | GET `/api/v1/logStreams` | `okta.logStreams.read` |
| `OK-18` | 외부 IdP | GET `/api/v1/idps` | `okta.idps.read` |
| `OK-19` | 프로필 매핑 (식) | GET `/api/v1/mappings`<br>GET `/api/v1/mappings/{m_id}` | `okta.profileMappings.read` |
| `OK-20` | IdP 서명 키 (인증서는 지문만) | GET `/api/v1/idps/credentials/keys` | `okta.idps.read` |
| `OK-21` | 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 | GET `/api/v1/email-servers` | `okta.emailServers.read` |
|  |  | GET `/api/v1/security-events-providers` | `okta.securityEventsProviders.read` |
|  |  | GET `/api/v1/ssf/stream` | `ssf.read` |
| `OK-22` | 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 | GET `/api/v1/authenticators`<br>GET `/api/v1/authenticators/{a_id}/aaguids` | `okta.authenticators.read` |
|  |  | GET `/api/v1/device-assurances` | `okta.deviceAssurance.read` |
|  |  | GET `/api/v1/trustedOrigins` | `okta.trustedOrigins.read` |
|  |  | GET `/api/v1/zones` | `okta.networkZones.read` |
| `OK-23` | 에이전트 풀 (AD, LDAP 연동 에이전트) | GET `/api/v1/agentPools` | `okta.agentPools.read` |
| `OK-90` | 존재 확인 (수집하지 않는 종류) | GET `/api/v1/authorizationServers` | `okta.authorizationServers.read` |
|  |  | GET `/api/v1/behaviors` | `okta.behaviors.read` |
|  |  | GET `/api/v1/captchas` | `okta.captchas.read` |
|  |  | GET `/api/v1/devices` | `okta.devices.read` |
|  |  | GET `/api/v1/domains` | `okta.domains.read` |
|  |  | GET `/api/v1/email-domains` | `okta.emailDomains.read` |
|  |  | GET `/api/v1/push-providers` | `okta.pushProviders.read` |
|  |  | GET `/api/v1/realms` | `okta.realms.read` |
|  |  | GET `/api/v1/threats/configuration` | `okta.threatInsights.read` |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 90개)은 scope 별로 묶으면 다음과 같다. scope 는 그 파일의 `scopes.required` 값이고, Okta 문서에서 옮긴 것이다. OAuth 연결에서 그 scope 를 하나도 받지 못한 항목은 실행 때 건너뛴다.

| 필요한 scope (대장) | 호출하는 API |
| :--- | :--- |
| `okta.appGrants.read` | `/api/v1/apps/{appId}/grants` |
| `okta.apps.read` | `/api/v1/apps/{appId}/connections/default`<br>`/api/v1/apps/{appId}/credentials/csrs`<br>`/api/v1/apps/{appId}/credentials/jwks`<br>`/api/v1/apps/{appId}/credentials/keys`<br>`/api/v1/apps/{appId}/cwo/connections`<br>`/api/v1/apps/{appId}/federated-claims` |
| `okta.authenticators.read` | `/api/v1/authenticators/{authenticatorId}/methods` |
| `okta.authorizationServers.read` | `/api/v1/authorizationServers/{authServerId}/claims`<br>`/api/v1/authorizationServers/{authServerId}/credentials/keys`<br>`/api/v1/authorizationServers/{authServerId}/policies/{policyId}/rules`<br>`/api/v1/authorizationServers/{authServerId}/policies`<br>`/api/v1/authorizationServers/{authServerId}/resourceservercredentials/keys`<br>`/api/v1/authorizationServers/{authServerId}/scopes` |
| `okta.brands.read` | `/api/v1/brands/{brandId}/themes`<br>`/api/v1/brands` |
| `okta.customTelephonyProvider.read` | `/api/v1/telephony-providers` |
| `okta.deviceIntegrations.read` | `/api/v1/device-integrations` |
| `okta.devicePostureChecks.read` | `/api/v1/device-posture-checks/default` |
| `okta.devices.read` | `/api/v1/devices/{deviceId}/os-accounts` |
| `okta.groups.read` | `/api/v1/groups/{groupId}/owners` |
| `okta.idps.read` | `/api/v1/idps/{idpId}/credentials/csrs` |
| `okta.inlineHooks.read` | `/api/v1/hook-keys` |
| `okta.linkedObjects.read` | `/api/v1/meta/schemas/user/linkedObjects` |
| `okta.orgs.read` | `/api/v1/org/privacy/oktaSupport/cases`<br>`/api/v1/org/settings/clientPrivilegesSetting`<br>`/attack-protection/api/v1/user-lockout-settings` |
| `okta.policies.read` | `/api/v1/policies/{policyId}/mappings` |
| `okta.principalRateLimits.read` | `/api/v1/principal-rate-limits` |
| `okta.rateLimits.read` | `/api/v1/rate-limit-settings/per-client` |
| `okta.realmAssignments.read` | `/api/v1/realm-assignments` |
| `okta.realms.read` | `/api/v1/realms` |
| `okta.roles.read` | `/api/v1/iam/governance/bundles/{bundleId}/entitlements/{entitlementId}/values`<br>`/api/v1/iam/governance/bundles/{bundleId}/entitlements`<br>`/api/v1/iam/governance/bundles` |
| `okta.schemas.read` | `/api/v1/meta/schemas/group/default` |
| `okta.serviceAccounts.okta.read` | `/privileged-access/api/v1/okta-service-accounts` |
| `okta.serviceAccounts.read` | `/privileged-access/api/v1/service-accounts` |
| `okta.templates.read` | `/api/v1/brands/{brandId}/templates/email/{templateName}/customizations`<br>`/api/v1/brands/{brandId}/templates/email`<br>`/api/v1/templates/sms` |
| `okta.uischemas.read` | `/api/v1/meta/uischemas` |
| `okta.users.read` | `/api/v1/org/factors/yubikey_token/tokens`<br>`/api/v1/users/{id}/appLinks`<br>`/api/v1/users/{userId}/authenticator-enrollments`<br>`/webauthn-registration/api/v1/users/{userId}/enrollments` |
| `okta.userTypes.read` | `/api/v1/meta/types/user` |
| 대장에 scope 없음 | `/.well-known/apple-app-site-association`<br>`/.well-known/webauthn`<br>`/governance/api/v1/campaigns`<br>`/governance/api/v1/delegates`<br>`/governance/api/v1/entitlement-bundles`<br>`/governance/api/v1/labels`<br>`/governance/api/v1/principal-access`<br>`/governance/api/v1/principal-entitlements`<br>`/governance/api/v1/request-types`<br>`/governance/api/v1/requests`<br>`/governance/api/v1/resource-owners/catalog/resources`<br>`/governance/api/v1/resource-owners`<br>`/governance/api/v1/reviews/{reviewId}`<br>`/governance/api/v1/reviews`<br>`/governance/api/v1/risk-rules`<br>`/governance/api/v1/settings/certification`<br>`/governance/api/v1/settings/integrations`<br>`/governance/api/v1/teams`<br>`/governance/api/v2/collections/assignments`<br>`/governance/api/v2/collections/{collectionId}/resources`<br>`/governance/api/v2/collections`<br>`/governance/api/v2/request-settings`<br>`/governance/api/v2/requests/{requestId}`<br>`/governance/api/v2/requests`<br>`/oauth2/v1/keys`<br>`/resource-servers/api/v1/a2a-servers/{a2aServerId}/authorization-servers`<br>`/resource-servers/api/v1/a2a-servers`<br>`/resource-servers/api/v1/api-servers`<br>`/resource-servers/api/v1/client-auth-settings`<br>`/resource-servers/api/v1/mcp-servers/{mcpServerId}/tools`<br>`/resource-servers/api/v1/mcp-servers`<br>`/resource-servers/api/v1/virtual-mcp-servers/{virtualMcpServerId}/tools`<br>`/resource-servers/api/v1/virtual-mcp-servers`<br>`/workload-principals/api/v1/ai-agent-providers/priorities`<br>`/workload-principals/api/v1/ai-agent-providers/{providerId}/staging`<br>`/workload-principals/api/v1/ai-agent-providers`<br>`/workload-principals/api/v1/ai-agents/{agentId}/credentials/jwks`<br>`/workload-principals/api/v1/ai-agents`<br>`/workload-principals/api/v1/delegation-links`<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}/capabilities`<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}`<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections`<br>`/workload-principals/api/v1/virtual-mcp-servers` |

---

## 3. Slack

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes · 기본 OAuth 총 **23개**) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **자체 앱 OAuth** 또는 **App Manifest 토큰 발급**<br>(`CRED-SL-01` User + `CRED-SL-02` Bot) | **Bot Token Scopes (`xoxb-`, 기본 7개 + 선택 1개)** | `users:read`, `channels:read`, `groups:read`, `channels:history`, `groups:history`, `team:read`, `usergroups:read`<br>*(선택·기본 해제: `conversations.connect:manage` — Slack Connect `team.externalTeams.list` 조회용. ✏️ 쓰기 가능: Slack Connect 초대 승인·거절, `team.externalTeams.disconnect` 도 된다. 수집기는 목록 조회만)* | `SL-00`, `SL-02~07`, `SL-15`, `SL-90`, Slack Connect |
| | | **User Token Scopes (`xoxp-`, 기본 6개)** | `users:read`, `users.profile:read`, `channels:read`, `groups:read`, `usergroups:read`, `team:read` | 일반 워크스페이스 사용자·프로필·채널·팀 검증 |
| | | **User Token Scopes (Enterprise Grid 10개)** | `admin` ✏️(쓰기 가능: 「워크스페이스 관리」 범위로 `admin.audit.anomaly.allow.updateItem`, SCIM API 를 포함. 수집기는 읽기 호출만), `admin.users:read`, `admin.conversations:read`, `admin.teams:read`, `admin.usergroups:read`, `admin.apps:read`, `admin.roles:read`, `admin.workflows:read`, `admin.barriers:read`, `auditlogs:read` | `SL-00`(조직 팀 목록), `SL-01`, `SL-03`(비공개 채널 검색), `SL-08`, `SL-09`, `SL-11`(Audit Logs: **Enterprise 플랜**, 앱을 **조직 Owner 가 조직 단위로** 설치해야 함), `SL-13`, `SL-16~20` |
| **보조 (선택)** | **App Configuration Token**<br>(`CRED-SL-03`, `xoxe.xoxp-...` / `xoxe-1-...`) | **Configuration Token (`app_configurations:read`)** | OAuth scope가 아닌 Configuration 전용 토큰 — `api.slack.com/apps` 하단 `Your App Configuration Tokens`에서 발급 | `SL-10` (`apps.manifest.export`), `functions.distributions.permissions.list` |

### 호출별 API와 필요한 권한

손으로 짠 호출 20개(`SL-`)가 부르는 메서드와 필요한 scope 다. Web API 메서드의 주소는 `https://slack.com/api/<메서드>` 다.

- 어느 토큰으로 부르는지는 코드 기준이다(`engine/scripts/collect/providers/slack.ts`). 코드에는 호출별 scope 가 없다.
- scope 는 Slack 메서드 문서(`https://docs.slack.dev/reference/methods/<메서드>`)의 Scopes 항목이다. 감사 로그는 [Audit Logs API 문서](https://docs.slack.dev/reference/audit-logs-api/methods-actions-reference) 기준이다.
- `conversations.*` 는 문서가 대화 종류별로 적은 scope 중 수집기가 요청하는 공개·비공개 채널 것만 적었다.

| 호출 | 읽는 것 | 호출하는 API | 토큰 · 필요한 scope (문서) |
| :--- | :--- | :--- | :--- |
| `SL-00` | 엔터프라이즈·워크스페이스 | GET `admin.teams.list` | User 토큰 · `admin.teams:read` |
|  |  | GET `auth.test` | User 토큰 · scope 불필요 |
|  |  | GET `team.info` | Bot 토큰 · `team:read` |
| `SL-01` | 사용자 (관리자 조회) | GET `admin.users.list` | User 토큰 · `admin.users:read` |
| `SL-02` | 사용자·봇 (워크스페이스) | GET `users.list` | Bot 토큰 · `users:read` |
| `SL-03` | 채널 (봇 목록 + 관리자 검색) | GET `admin.conversations.search` | User 토큰 · `admin.conversations:read` |
|  |  | GET `conversations.list` | Bot 토큰 · `channels:read`, `groups:read` |
| `SL-04` | 채널 멤버 | GET `conversations.members` | Bot 토큰 · `channels:read`, `groups:read` |
| `SL-05` | 채널 메시지 (봇이 든 채널 전부, 본문은 지문만) | GET `conversations.history`<br>GET `conversations.replies` | Bot 토큰 · `channels:history`, `groups:history` |
| `SL-06` | 사용자 그룹 | GET `usergroups.list` | Bot 토큰 · `usergroups:read` |
| `SL-07` | 봇 정보 | GET `bots.info` | Bot 토큰 · `users:read` |
| `SL-08` | 앱 승인·제한 목록 | GET `admin.apps.approved.list`<br>GET `admin.apps.restricted.list` | User 토큰 · `admin.apps:read` |
| `SL-09` | 연동 기록 (Incoming Webhook 채널) | GET `team.integrationLogs` | User 토큰 · `admin` |
| `SL-10` | 앱 매니페스트 (슬래시 명령 주소·scope) | GET `apps.manifest.export` | Configuration 토큰 · `app_configurations:read` |
| `SL-11` | 감사 로그 (Audit Logs API) | GET `https://api.slack.com/audit/v1/actions` | User 토큰 · scope 불필요 |
|  |  | GET `https://api.slack.com/audit/v1/logs` | User 토큰 · `auditlogs:read` |
| `SL-13` | 조직 IdP 그룹 기본 채널 (선택) | GET `admin.usergroups.listChannels` | User 토큰 · `admin.usergroups:read` |
| `SL-15` | 사용자 그룹 멤버 (IdP 그룹 포함) | GET `usergroups.users.list` | Bot 토큰 · `usergroups:read` |
| `SL-16` | 관리 역할 배정 | GET `admin.roles.listAssignments` | User 토큰 · `admin.roles:read` |
| `SL-17` | 워크플로 (협업자, 단계, 함수) | GET `admin.workflows.search` | User 토큰 · `admin.workflows:read` |
| `SL-18` | 정보 차단 (Information Barrier) | GET `admin.barriers.list` | User 토큰 · `admin.barriers:read` |
| `SL-19` | 앱 설정 (앱 id 로 조회) | GET `admin.apps.config.lookup` | User 토큰 · `admin.apps:read` |
| `SL-20` | 앱이 등록한 함수 (앱 id 로 조회) | GET `admin.functions.list` | User 토큰 · `admin.workflows:read` |
| `SL-90` | 존재 확인 (수집하지 않는 종류) | GET `team.externalTeams.list` | Bot 토큰 · `conversations.connect:manage`, `team:read` |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 9개)은 다음과 같다.

| 토큰 · 필요한 scope (문서) | 호출하는 API |
| :--- | :--- |
| Bot 토큰 · `conversations.connect:manage` | `conversations.listConnectInvites`<br>`conversations.requestSharedInvite.list` |
| Bot 토큰 · `conversations.connect:manage`, `team:read` | `team.externalTeams.list` |
| User 토큰 · `admin.apps:read` | `admin.apps.requests.list` |
| User 토큰 · `admin.conversations:read` | `admin.conversations.ekm.listOriginalConnectedChannelInfo` |
| User 토큰 · `admin.teams:read` | `admin.teams.settings.info` |
| User 토큰 · `admin.users:read` | `admin.auth.policy.getEntities` |
| User 토큰 · `users.profile:read` | `users.profile.get` |
| User 토큰 · 문서에 이 토큰 종류의 scope 항목 없음 (Configuration token: app_configurations:read) | `functions.distributions.permissions.list` |

---

## 4. Google Workspace

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (`https://www.googleapis.com/auth/...`) 및 활성화 API | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위 (전체 수집)** | **서비스 계정 JSON 키 + 도메인 전체 위임 (DWD)**<br>(`CRED-GW-01`, 위임 scope **39개** · 활성화 API **13개**) | **GCP 프로젝트 활성화 API (13개)** | `admin.googleapis.com`, `drive.googleapis.com`, `cloudidentity.googleapis.com`, `groupssettings.googleapis.com`, `gmail.googleapis.com`, `calendar-json.googleapis.com`, `script.googleapis.com`, `forms.googleapis.com`, `alertcenter.googleapis.com`, `chromemanagement.googleapis.com`, `vault.googleapis.com`, `licensing.googleapis.com`, `drivelabels.googleapis.com` | 전수 수집 및 `SERVICE_DISABLED` 방지 |
| | | **도메인 전체 위임(DWD) Scope (39개)** | • **관리자 OAuth 15개**: `admin.directory.customer.readonly`, `admin.directory.domain.readonly`, `admin.directory.user.readonly`, `admin.directory.group.readonly`, `admin.directory.group.member.readonly`, `admin.directory.user.security` ✏️, `admin.directory.rolemanagement.readonly`, `admin.reports.audit.readonly`, `cloud-identity.inboundsso.readonly`, `drive.readonly`, `drive.metadata.readonly`, `admin.directory.orgunit.readonly`, `apps.groups.settings` ✏️, `cloud-identity.allowlisteddomains.readonly`, `cloud-identity.policies.readonly`<br>• **DWD 확장·사용자 가장 24개**: `forms.body.readonly`, `script.projects.readonly`, `script.processes`, `script.deployments.readonly`, `gmail.settings.basic` ✏️, `gmail.labels` ✏️, `calendar.acls.readonly`, `calendar.readonly`, `admin.datatransfer.readonly`, `admin.directory.device.chromebrowsers.readonly`, `admin.directory.device.chromeos.readonly`, `admin.directory.device.mobile.readonly`, `admin.directory.resource.calendar.readonly`, `admin.chrome.printers.readonly`, `apps.alerts` ✏️, `apps.licensing` ✏️, `chrome.management.appdetails.readonly`, `chrome.management.connectors.readonly`, `chrome.management.profiles.readonly`, `chrome.management.telemetry.readonly`, `cloud-identity.devices.readonly`, `drive.apps.readonly`, `drive.labels.readonly`, `ediscovery.readonly` *(중복 제외 총 39개, 대시보드 `[DWD Scope 목록 일괄 복사]` 기준)*<br>• ✏️ = **쓰기가 포함된 범위다**(수집기는 GET과 허용된 읽기용 POST만 보낸다). Google 설명: `gmail.settings.basic` 메일 설정·필터 바꾸기, `gmail.labels` 라벨 고치기, `apps.groups.settings` 그룹 설정 관리, `admin.directory.user.security` 사용자 데이터 접근 권한 관리, `apps.alerts` 알림 지우기·피드백, `apps.licensing` 라이선스 관리. `script.processes` 는 보기 전용이다. `drive.readonly` 는 읽기지만 파일 본문까지 내려받을 수 있다 | `GW-01~25`, `GW-90` + 카탈로그 확장 API |
| **2순위 (관리자 OAuth)** | **자체 GCP Desktop OAuth 2.0**<br>(`GWS_COLLECTOR_REFRESH_TOKEN`) | **관리자 동의 Scope (15개)** | 위 **관리자 OAuth 15개** (DWD 전용 사용자 가장 호출은 자동 건너뜀) | 관리자 호출 15개 즉시 수집 |

### 호출별 API와 필요한 권한

손으로 짠 호출 26개(`GW-`)가 부르는 주소와 필요한 scope 다. scope 앞의 `https://www.googleapis.com/auth/` 는 뺐다.

- 권한 열의 출처는 코드다. 요청마다 쓰는 scope 를 적어 두었다(`engine/scripts/collect/providers/gws.ts`).

| 호출 | 읽는 것 | 호출하는 API | 필요한 scope (코드) |
| :--- | :--- | :--- | :--- |
| `GW-01` | Customer | GET `https://admin.googleapis.com/admin/directory/v1/customers/my_customer` | `admin.directory.customer.readonly` |
| `GW-02` | 도메인 | GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/domains` | `admin.directory.domain.readonly` |
| `GW-03` | 사용자 | GET `https://admin.googleapis.com/admin/directory/v1/users` | `admin.directory.user.readonly` |
| `GW-04` | 그룹·그룹 멤버 | GET `https://admin.googleapis.com/admin/directory/v1/groups` | `admin.directory.group.readonly` |
|  |  | GET `https://admin.googleapis.com/admin/directory/v1/groups/{grp_id}/members` | `admin.directory.group.member.readonly` |
| `GW-05` | 사용자 승인 서드파티 앱 토큰 | GET `https://admin.googleapis.com/admin/directory/v1/users/{u_id}/tokens` | `admin.directory.user.security` |
| `GW-06` | 관리자 역할·배정 | GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roleassignments`<br>GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roles` | `admin.directory.rolemanagement.readonly` |
| `GW-07` | Drive 파일·권한 (모든 사용자) | GET `https://www.googleapis.com/drive/v3/files`<br>GET `https://www.googleapis.com/drive/v3/files/{f_id}/permissions` | `drive.metadata.readonly` |
| `GW-08` | Form (구조만, 응답 제외) | GET `https://forms.googleapis.com/v1/forms/{f_id}` | `forms.body.readonly` |
| `GW-09` | Apps Script 프로젝트·코드 지문·실행 이력 | GET `https://script.googleapis.com/v1/processes` | `script.processes` |
|  |  | GET `https://script.googleapis.com/v1/projects/{sc_id}`<br>GET `https://script.googleapis.com/v1/projects/{sc_id}/content` | `script.projects.readonly` |
| `GW-10` | Reports 감사 로그 | GET `https://admin.googleapis.com/admin/reports/v1/activity/users/all/applications/{app}` | `admin.reports.audit.readonly` |
| `GW-11` | Apps Script 배포 (executeAs·access) | GET `https://script.googleapis.com/v1/projects/{sc_id}/deployments` | `script.deployments.readonly` |
| `GW-12` | Apps Script 버전·버전별 매니페스트 | GET `https://script.googleapis.com/v1/projects/{sc_id}/content`<br>GET `https://script.googleapis.com/v1/projects/{sc_id}/versions` | `script.projects.readonly` |
| `GW-13` | Apps Script 사용자별 실행 이력 | GET `https://script.googleapis.com/v1/processes` | `script.processes` |
| `GW-14` | 웹앱 실행 시각의 토큰 사용 기록 (Reports token activity) | GET `https://admin.googleapis.com/admin/reports/v1/activity/users/{user}/applications/token` | `admin.reports.audit.readonly` |
| `GW-15` | Gmail 자동 전달 설정, 전달 주소, 메일 위임 | GET `https://gmail.googleapis.com/gmail/v1/users/me/settings/autoForwarding`<br>GET `https://gmail.googleapis.com/gmail/v1/users/me/settings/delegates`<br>GET `https://gmail.googleapis.com/gmail/v1/users/me/settings/forwardingAddresses` | `gmail.settings.basic` |
| `GW-16` | Apps Script 실행 이력 (사용자별 전체, 목록에 없는 스크립트 발견) | GET `https://script.googleapis.com/v1/processes` | `script.processes` |
| `GW-17` | SSO 프로필, IdP 인증서, SSO 배정 | GET `https://cloudidentity.googleapis.com/v1/inboundOidcSsoProfiles`<br>GET `https://cloudidentity.googleapis.com/v1/inboundSamlSsoProfiles`<br>GET `https://cloudidentity.googleapis.com/v1/inboundSsoAssignments`<br>GET `https://cloudidentity.googleapis.com/v1/{name}/idpCredentials` | `cloud-identity.inboundsso.readonly` |
| `GW-18` | 사용자 앱 비밀번호 (Asp) | GET `https://admin.googleapis.com/admin/directory/v1/users/{u}/asps` | `admin.directory.user.security` |
| `GW-19` | 공유 드라이브 및 권한 | GET `https://www.googleapis.com/drive/v3/drives` | `drive.readonly` |
|  |  | GET `https://www.googleapis.com/drive/v3/files/{d_id}/permissions` | `drive.metadata.readonly` |
| `GW-20` | 조직 단위 (OrgUnit) | GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/orgunits` | `admin.directory.orgunit.readonly` |
| `GW-21` | 그룹 설정 (Groups Settings) | GET `https://www.googleapis.com/groups/v1/groups/{email}` | `apps.groups.settings` |
| `GW-22` | 캘린더 공유 규칙 (기본 캘린더 ACL) | GET `https://www.googleapis.com/calendar/v3/calendars/primary/acl` | `calendar.acls.readonly` |
| `GW-23` | 외부 공유 허용 도메인 (Cloud Identity) | GET `https://cloudidentity.googleapis.com/v1/allowlistedDomains` | `cloud-identity.allowlisteddomains.readonly` |
| `GW-24` | 관리 정책 (Cloud Identity policies) | GET `https://cloudidentity.googleapis.com/v1/policies` | `cloud-identity.policies.readonly` |
| `GW-25` | 라이선스 배정 (Enterprise License Manager) | GET `https://licensing.googleapis.com/apps/licensing/v1/product/{product}/users` | `apps.licensing` |
| `GW-90` | 존재 확인 (수집하지 않는 종류) | GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/chromeos` | `admin.directory.device.chromeos.readonly` |
|  |  | GET `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/mobile` | `admin.directory.device.mobile.readonly` |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 36개)은 scope 별로 묶으면 다음과 같다. scope 는 코드가 API 별로 정한 값이다(`engine/scripts/collect/api-list/sources.ts`). 허용 목록에 없는 scope 가 필요한 항목은 실행 때 건너뛴다.

| 필요한 scope (코드) | 호출하는 API |
| :--- | :--- |
| `admin.chrome.printers.readonly` | `https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printServers`<br>`https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printers` |
| `admin.datatransfer.readonly` | `https://admin.googleapis.com/admin/datatransfer/v1/applications` |
| `admin.directory.device.chromebrowsers.readonly` | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/chromeBrowsers`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/enrollmentTokens` |
| `admin.directory.device.mobile.readonly` | `https://admin.googleapis.com/admin/directory/v1/customer/{customerId}/devices/mobile` |
| `admin.directory.domain.readonly` | `https://admin.googleapis.com/admin/directory/v1/customer/{customer}/domains` |
| `admin.directory.resource.calendar.readonly` | `https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/buildings`<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/calendars` |
| `apps.alerts` | `https://alertcenter.googleapis.com/v1beta1/alerts` |
| `apps.groups.settings` | `https://www.googleapis.com/groups/v1/groups/{groupUniqueId}` |
| `calendar.readonly` | `https://www.googleapis.com/calendar/v3/calendars/{calendarId}`<br>`https://www.googleapis.com/calendar/v3/colors`<br>`https://www.googleapis.com/calendar/v3/users/me/calendarList` |
| `chrome.management.appdetails.readonly` | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/apps:countChromeAppRequests` |
| `chrome.management.connectors.readonly` | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/connectorConfigs` |
| `chrome.management.profiles.readonly` | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/profiles` |
| `chrome.management.telemetry.readonly` | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/devices`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/notificationConfigs`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/users` |
| `cloud-identity.devices.readonly` | `https://cloudidentity.googleapis.com/v1/devices/{devicesId}/deviceUsers`<br>`https://cloudidentity.googleapis.com/v1/devices` |
| `drive.apps.readonly` | `https://www.googleapis.com/drive/v3/apps` |
| `drive.labels.readonly` | `https://drivelabels.googleapis.com/v2/labels/{labelsId}/permissions`<br>`https://drivelabels.googleapis.com/v2/labels` |
| `drive.readonly` | `https://www.googleapis.com/drive/v3/teamdrives` |
| `ediscovery.readonly` | `https://vault.googleapis.com/v1/matters/{matterId}/holds/{holdId}/accounts`<br>`https://vault.googleapis.com/v1/matters/{matterId}/holds`<br>`https://vault.googleapis.com/v1/matters/{matterId}/savedQueries`<br>`https://vault.googleapis.com/v1/matters` |
| `gmail.labels` | `https://gmail.googleapis.com/gmail/v1/users/{userId}/labels` |
| `gmail.settings.basic` | `https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/identities`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/keypairs`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/filters`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs/{sendAsEmail}/smimeInfo`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs` |

---

## 5. Salesforce

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (OAuth Scopes & System Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **OAuth 2.0 (PKCE)**<br>(`SALESFORCE_COLLECTOR_REFRESH_TOKEN`) | **내장 PKCE 패키지 설치 또는 자체 Connected App OAuth Scopes (2개)** | 내장 앱 사용 시 먼저 패키지 설치(`https://login.salesforce.com/packaging/installPackage.apexp?p0=04taj000000rlATAAY`, Sandbox는 `test.salesforce.com`) 후 OAuth 동의: `api` (`Manage user data via APIs`), `refresh_token` (`Perform requests at any time / offline_access`) | `SF-01~12`, `SFS-01`, `SF-90` + 카탈로그 `sObjects` 전체 |
| | | **로그인 계정 프로필/권한셋 권한** | `API Enabled`, `View Setup and Configuration`, `View All Users`, `View Roles and Role Hierarchy`, `View All Profiles`, `View All Data` (또는 `Minimum Access - API Only` + 읽기 권한셋) | `Organization`, `User`, `Profile`, `PermissionSet`, `SamlSsoConfig`, `AuthProvider`, `Flow`, `ApexClass`, `NamedCredential` SOQL/Tooling 조회 |
| **2순위** | **Client Credentials (Connected App / ECA)**<br>(`CRED-SF-01`) | **Connected App / ECA 설정** | OAuth Scope `api` + Policies → `Enable Client Credentials Flow` 체크 및 `Run As (Username)`에 위 읽기 권한 통합 사용자 지정 | 1순위와 동일 (`SF-01~12`, `SF-90` 전체) |

### 호출별 API와 필요한 권한

손으로 짠 호출 14개(`SF-`, `SFS-`)가 부르는 주소와 조회하는 객체다. 주소 앞에는 인스턴스 주소와 `/services/data/v{version}` 이 붙는다.

- 모든 호출은 OAuth scope `api` 하나로 나간다. 실제로 읽히는 범위는 로그인 계정의 프로필·권한 집합(위 표)이 정한다.
- 호출별·객체별 권한은 코드에 기록이 없다.

| 호출 | 읽는 것 | 호출하는 API | 조회하는 객체 |
| :--- | :--- | :--- | :--- |
| `SF-01` | 조직과 SAML SSO 설정 | GET `/query` | `Organization`, `SamlSsoConfig` |
| `SF-02` | 사용자, SAML 로그인 이름, MFA 방식 | GET `/query` | `TwoFactorMethodsInfo`, `User` |
| `SF-03` | 프로필 | GET `/query` | `Profile` |
| `SF-04` | 권한 집합과 배정 | GET `/query` | `PermissionSet`, `PermissionSetAssignment` |
| `SF-05` | 역할 계층 | GET `/query` | `UserRole` |
| `SF-06` | 공개 그룹, 큐와 회원 | GET `/query` | `Group`, `GroupMember` |
| `SF-07` | Connected App 과 사용자 OAuth 승인 | GET `/query` | `ConnectedApplication`, `OauthToken` |
| `SF-08` | Auth Provider 외부 인증 설정 | GET `/query` | `AuthProvider` |
| `SF-09` | Flow 정의와 활성 버전 참조 | GET `/query` | `FlowDefinitionView` |
|  |  | GET `/tooling/query` | `ApexClass`, `WorkflowOutboundMessage` |
|  |  | GET `/tooling/sobjects/Flow/{id}` |  |
|  |  | GET `/tooling/sobjects/WorkflowOutboundMessage/{id}` |  |
| `SF-10` | Named Credential 외부 목적지 | GET `/tooling/query` | `NamedCredential` |
| `SF-11` | 앱별 탭 구성 | GET `/query` | `AppDefinition`, `AppTabMember` |
| `SF-12` | Flow 버전 | GET `/query` | `FlowDefinitionView`, `FlowVersionView` |
| `SF-90` | 설정 감사 기록 | GET `/query` | `SetupAuditTrail` |
| `SFS-01` | Health Check 점수와 항목별 위험 등급 | GET `/tooling/query` | `SecurityHealthCheck`, `SecurityHealthCheckRisks` |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 504개)은 객체 목록 조회 `/sobjects` 1개와, 객체 종류만 바꿔 같은 주소 `/query` 를 부르는 SOQL 조회 503개다. 권한은 위와 같다.

---

## 6. Atlassian

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **사이트 API Token (권장)**<br>(`CRED-AT-01`, Basic Auth) | **토큰 종류 및 계정 역할** | 일반 API 토큰(`Create API token`, Unscoped) + **Jira Administrators** + **Confluence Administrators** + **Site / Org Admin** | `AT-01`, `JI-02~07`, `JI-10~11`, `CF-01~03`, `CF-10`, `JI-90`, `CF-90` + 카탈로그 전체 |
| **보조 (조직 감사)** | **Organization Admin API Key**<br>(`CRED-AT-ORG-01/02`) | **조직 API Key Scope (7개)** | `read:orgs:admin`, `read:directories:admin`, `read:groups:admin`, `read:events:admin`, `read:domains:admin`, `read:policies:admin`, `read:service-accounts-tokens:admin` | `AT-02~04`, `AT-90` (조직 정보·디렉터리·그룹·역할·도메인·정책·OAuth 클라이언트·조직 감사 이벤트) |
| **2순위** | **자체 OAuth 2.0 (3LO) 앱 연동**<br>(`ATLASSIAN_COLLECTOR_REFRESH_TOKEN`) | **3LO 핵심 OAuth Scopes (6개 + `offline_access`)** | `read:jira-user`, `read:jira-work`, `manage:jira-configuration` ✏️(쓰기 가능: 프로젝트·사용자 지정 필드 만들기 같은 Jira 관리 작업. 수집기는 읽기 호출만), `read:space:confluence`, `read:space-details:confluence`, `read:audit-log:confluence`, `offline_access` | `AT-01`, `JI-02~07`, `CF-01~02`, `CF-90` |

### 호출별 API와 필요한 권한

손으로 짠 호출 19개(`AT-`, `JI-`, `CF-`)가 부르는 주소와 필요한 권한이다. 경로만 적은 주소 앞에는 사이트 주소가 붙고, OAuth(3LO) 연결이면 `https://api.atlassian.com/ex/jira/{cloudId}` 또는 `https://api.atlassian.com/ex/confluence/{cloudId}` 가 붙는다.

- 사이트 API 토큰(1순위)은 scope 가 없고 발급 계정의 권한을 그대로 쓴다. 그래서 「필요한 계정 권한」 열에 Atlassian 문서가 그 주소에 요구한다고 적은 계정 권한을 적었다.
- 출처는 Atlassian 이 공개한 REST 명세(OpenAPI)의 각 주소 항목이다([Jira v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/), [Confluence v2](https://developer.atlassian.com/cloud/confluence/rest/v2/intro/), [Confluence v1](https://developer.atlassian.com/cloud/confluence/rest/v1/intro/), [조직 Admin API](https://developer.atlassian.com/cloud/admin/organization/rest/intro/)). 코드에는 호출별 권한이 없다.
- OAuth(3LO) scope 는 명세가 현재 값으로 적은 scope 다. [Automation 규칙 API](https://developer.atlassian.com/cloud/automation/rest/intro/) 명세에는 scope 와 권한 표기가 없다.

| 호출 | 읽는 것 | 호출하는 API | 필요한 계정 권한·키 범위 (문서) | OAuth(3LO) scope (문서) |
| :--- | :--- | :--- | :--- | :--- |
| `AT-01` | Jira 사이트 정보 | GET `/rest/api/3/serverInfo` | 없음 | 아무 scope |
| `AT-02` | 조직 디렉터리와 조직 사용자 | GET `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories`<br>GET `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users` | 조직 API 키 · `read:directories:admin` | 해당 없음 |
| `AT-03` | 조직 사용자 역할 배정 | GET `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users/{accountId}/role-assignments` | 조직 API 키 · `read:directories:admin` | 해당 없음 |
| `AT-04` | 조직 그룹 | GET `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/groups` | 조직 API 키 · `read:groups:admin` | 해당 없음 |
| `AT-90` | Atlassian 조직 감사 기록(Guard · Atlassian Guard Standard·Premium 구독 또는 Enterprise 플랜 조직만, 없으면 0건) | GET `https://api.atlassian.com/admin/v1/orgs/{orgId}/events` | 조직 API 키 · `read:events:admin` | 해당 없음 |
| `CF-01` | Confluence 스페이스 | GET `/wiki/api/v2/spaces` | Confluence 사이트 접근 (Can use), 볼 수 있는 스페이스만 반환 | `read:space:confluence` |
| `CF-02` | Confluence 스페이스 권한 | GET `/wiki/api/v2/spaces/{s_id}/permissions` | 스페이스 보기 권한 | `read:space:confluence` |
| `CF-03` | Confluence 사용자별 소속 그룹 | GET `/wiki/rest/api/user/memberof` | Confluence 사이트 접근 (Can use) | `read:confluence-user` |
| `CF-10` | Confluence Automation 규칙 목록·정의 참조 | GET `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>GET `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}` | 명세에 권한 표기 없음 | 명세에 scope 표기 없음 |
|  |  | GET `{site}/_edge/tenant_info` (cloudId 조회) | 확인 못 함 | 확인 못 함 |
| `CF-90` | Confluence 감사 기록 | GET `/wiki/rest/api/audit` | Confluence Administrator (전역) | `read:audit-log:confluence` |
| `JI-02` | Jira 사용자 | GET `/rest/api/3/users/search` | Browse users and groups (전역) | `read:jira-user` |
| `JI-03` | 그룹과 회원 | GET `/rest/api/3/group/bulk` | Browse users and groups (전역) | `read:jira-user` |
|  |  | GET `/rest/api/3/group/member` | Browse users and groups (전역) 또는 Administer Jira (전역) | `manage:jira-configuration` |
| `JI-04` | 프로젝트 | GET `/rest/api/3/project/search` | Browse Projects·Administer Projects (프로젝트) 또는 Administer Jira (전역) 이 있는 프로젝트만 반환 | `read:jira-work` |
| `JI-05` | 프로젝트 역할과 구성원 | GET `/rest/api/3/project/{p_id}/role`<br>GET `/rest/api/3/project/{p_id}/role/{roleId}` | Administer Projects (프로젝트) 또는 Administer Jira (전역) | `read:jira-work` |
| `JI-06` | 권한 스킴과 프로젝트별 스킴 | GET `/rest/api/3/permissionscheme` | Jira 접근 권한 | `read:jira-work` |
|  |  | GET `/rest/api/3/project/{p_id}/permissionscheme` | Administer Jira (전역) 또는 Administer Projects (프로젝트) | `read:jira-work` |
| `JI-07` | 필터와 공유 | GET `/rest/api/3/filter/search` | 없음 (볼 수 있는 필터만 반환) | `read:jira-work` |
| `JI-10` | Jira Automation 규칙 목록·정의 참조 | GET `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>GET `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}` | 명세에 권한 표기 없음 | 명세에 scope 표기 없음 |
|  |  | GET `{site}/_edge/tenant_info` (cloudId 조회) | 확인 못 함 | 확인 못 함 |
| `JI-11` | 워크플로와 워크플로별 편집 규칙 | GET `/rest/api/3/workflow/search` | Administer Jira (전역) | `manage:jira-project` |
|  |  | GET `/rest/api/3/workflows/capabilities` | Administer Jira (전체 워크플로) 또는 Administer Projects (프로젝트 범위 워크플로) | `manage:jira-configuration` |
| `JI-90` | Jira 감사 기록 | GET `/rest/api/3/auditing/record` | Administer Jira (전역) | `manage:jira-configuration` |

카탈로그 호출(`RG-`, `engine/scripts/collect/api-list/api-list.jsonl` 의 승인 항목 42개)은 다음과 같다. scope 는 그 파일의 `scopes.required` 값이고, 조직 API 키 호출의 범위는 그 파일에 없다.

| 호출하는 API | 자격증명 | OAuth(3LO) scope (대장) |
| :--- | :--- | :--- |
| `/admin-key` | 사이트 API 토큰 | 대장에 scope 없음 |
| `/rest/agile/1.0/board` | 사이트 API 토큰 | 대장에 scope 없음 |
| `/rest/agile/1.0/board/{boardId}/configuration` | 사이트 API 토큰 | 대장에 scope 없음 |
| `/rest/agile/1.0/board/{boardId}/quickfilter` | 사이트 API 토큰 | 대장에 scope 없음 |
| `/rest/api/3/applicationrole` | 사이트 API 토큰 | `manage:jira-configuration`, `read:application-role:jira` |
| `/rest/api/3/classification-levels` | 사이트 API 토큰 | `read:jira-work`, `read:project:jira` |
| `/rest/api/3/configuration/timetracking/list` | 사이트 API 토큰 | `manage:jira-configuration`, `read:issue.time-tracking:jira` |
| `/rest/api/3/dashboard` | 사이트 API 토큰 | `read:application-role:jira`, `read:avatar:jira`, `read:dashboard:jira`, `read:group:jira`, `read:issue-type-hierarchy:jira`, `read:issue-type:jira`, `read:jira-work`, `read:project-category:jira`, `read:project-role:jira`, `read:project-version:jira`, `read:project.component:jira`, `read:project:jira`, `read:user:jira` |
| `/rest/api/3/fieldconfigurationscheme` | 사이트 API 토큰 | `manage:jira-configuration`, `read:field-configuration-scheme:jira` |
| `/rest/api/3/issuesecurityschemes/level` | 사이트 API 토큰 | `manage:jira-configuration`, `read:issue-security-level:jira`, `read:issue-security-scheme:jira` |
| `/rest/api/3/issuesecurityschemes/level/member` | 사이트 API 토큰 | `manage:jira-configuration`, `read:issue-security-level:jira`, `read:issue-security-scheme:jira` |
| `/rest/api/3/issuetypescreenscheme` | 사이트 API 토큰 | `manage:jira-configuration`, `read:issue-type-screen-scheme:jira` |
| `/rest/api/3/issuetypescreenscheme/{issueTypeScreenSchemeId}/project` | 사이트 API 토큰 | `manage:jira-configuration`, `read:avatar:jira`, `read:project-category:jira`, `read:project:jira` |
| `/rest/api/3/notificationscheme` | 사이트 API 토큰 | `manage:jira-configuration`, `read:avatar:jira`, `read:field-configuration:jira`, `read:field:jira`, `read:group:jira`, `read:notification-scheme:jira`, `read:project-category:jira`, `read:project-role:jira`, `read:project:jira`, `read:user:jira` |
| `/rest/api/3/permissions` | 사이트 API 토큰 | `manage:jira-configuration`, `read:permission:jira` |
| `/rest/api/3/plans/plan` | 사이트 API 토큰 | `read:jira-work` |
| `/rest/api/3/plans/plan/{planId}/team` | 사이트 API 토큰 | `read:jira-work` |
| `/rest/api/3/priorityscheme` | 사이트 API 토큰 | `manage:jira-configuration`, `read:priority-scheme:jira` |
| `/rest/api/3/project/{projectIdOrKey}/components` | 사이트 API 토큰 | `read:application-role:jira`, `read:avatar:jira`, `read:group:jira`, `read:jira-work`, `read:project.component:jira`, `read:project:jira`, `read:user:jira` |
| `/rest/api/3/project/{projectIdOrKey}/features` | 사이트 API 토큰 | `read:jira-work`, `read:project.feature:jira` |
| `/rest/api/3/project/{projectIdOrKey}/statuses` | 사이트 API 토큰 | `read:issue-status:jira`, `read:issue-type:jira`, `read:jira-work`, `read:status:jira` |
| `/rest/api/3/project/{projectIdOrKey}/versions` | 사이트 API 토큰 | `read:jira-work`, `read:project-version:jira` |
| `/rest/api/3/project/{projectKeyOrId}/issuesecuritylevelscheme` | 사이트 API 토큰 | `read:issue-security-level:jira`, `read:issue-security-scheme:jira`, `read:jira-work` |
| `/rest/api/3/projectCategory` | 사이트 API 토큰 | `read:jira-work`, `read:project-category:jira` |
| `/rest/api/3/screens` | 사이트 API 토큰 | `manage:jira-project`, `read:avatar:jira`, `read:project-category:jira`, `read:project:jira`, `read:screen:jira` |
| `/rest/api/3/screens/{screenId}/tabs` | 사이트 API 토큰 | `manage:jira-project`, `read:screen-tab:jira` |
| `/rest/api/3/uiModifications` | 사이트 API 토큰 | `read:app-data:jira`, `read:jira-work` |
| `/rest/api/3/webhook` | 사이트 API 토큰 | `manage:jira-webhook`, `read:jira-work`, `read:jql:jira`, `read:webhook:jira` |
| `/rest/api/3/workflows/defaultEditor` | 사이트 API 토큰 | `manage:jira-configuration`, `read:workflow:jira` |
| `/rest/api/3/workflowscheme` | 사이트 API 토큰 | `manage:jira-configuration`, `read:application-role:jira`, `read:avatar:jira`, `read:group:jira`, `read:issue-type:jira`, `read:project-category:jira`, `read:project:jira`, `read:user:jira`, `read:workflow-scheme:jira` |
| `/rest/api/3/workflowscheme/{id}/default` | 사이트 API 토큰 | `manage:jira-configuration`, `read:workflow-scheme:jira`, `read:workflow:jira` |
| `/rest/servicedeskapi/info` | 사이트 API 토큰 | 대장에 scope 없음 |
| `/space-roles` | 사이트 API 토큰 | `read:space.permission:confluence` |
| `/wiki/rest/api/settings/systemInfo` | 사이트 API 토큰 | `manage:confluence-configuration`, `read:configuration:confluence` |
| `/wiki/rest/api/template/blueprint` | 사이트 API 토큰 | `read:confluence-content.summary`, `read:content-details:confluence`, `read:template:confluence` |
| `/wiki/rest/api/user/{userId}/property` | 사이트 API 토큰 | `read:user.property:confluence` |
| `/wiki/rest/api/user/current` | 사이트 API 토큰 | `read:confluence-user`, `read:content-details:confluence` |
| `/orgs/{orgId}/oauth-clients` | 조직 API 키 | 해당 없음 |
| `/orgs/{orgId}/service-accounts` | 조직 API 키 | 해당 없음 |
| `/v1/orgs` | 조직 API 키 | 해당 없음 |
| `/v1/orgs/{orgId}/domains` | 조직 API 키 | 해당 없음 |
| `/v1/orgs/{orgId}/policies` | 조직 API 키 | 해당 없음 |

---

## 7. Gemini Enterprise

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & IAM Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위 (기본)** | **서비스 계정 JSON 키**<br>(`CRED-GCP-01`, `GCP_COLLECTOR_SA_KEY` · `GCP_COLLECTOR_SA_KEY_FILE`) | **읽기 전용 IAM 역할** | `roles/browser`, `roles/cloudasset.viewer` *(프로젝트 · 조직 범위 유효 IAM은 조직)*, `roles/iam.securityReviewer` *(프로젝트 · workforce pool은 조직)*, `roles/discoveryengine.viewer`, `roles/aiplatform.viewer`, `roles/logging.privateLogViewer`, Agent Registry(`GCP-04`)·Agent Identity(`GCP-05`) 각 서비스 Viewer 역할<br>*(선택·Antigravity 사용 기록: `roles/logging.privateLogViewer`(감사 로그), `roles/logging.viewer`(추론 응답))* | `GCP-01~08` (프로젝트·조직 목록·IAM·서비스 계정·Cloud Asset·Cloud Logging·Gemini Enterprise 에이전트) |
| **2순위 (대안 · 키 생성 불가 조직)** | **데스크톱 OAuth 2.0 (사람 동의형)**<br>(`GCP_COLLECTOR_CLIENT_ID` · `GCP_COLLECTOR_CLIENT_SECRET` · `GCP_COLLECTOR_REFRESH_TOKEN`) | **OAuth Scope (1개)** | 조직 정책(`iam.disableServiceAccountKeyCreation` 등)으로 키 생성이 막힌 조직만 사용. `https://www.googleapis.com/auth/cloud-platform` *(범위 자체는 쓰기를 포함하며, 실제 API 권한은 동의 계정의 위 읽기 전용 IAM 역할로 제한)* | `GCP-01~08` |

### 호출별 API와 필요한 권한

호출 8개(`GCP-`)가 부르는 주소다.

- 기본 방법은 서비스 계정 JSON 키(`GCP_COLLECTOR_SA_KEY`)이며, 키 생성이 조직 정책으로 막힌 조직만 대안으로 OAuth 2.0 갱신 토큰(`cloud-platform` scope)을 쓴다. 두 방법 모두 실제로 읽히는 범위는 서비스 계정 또는 동의 계정의 읽기 전용 IAM 역할(위 표)이 정한다.
- 서비스 계정을 만든 프로젝트에서 API 를 켠다: `cloudresourcemanager.googleapis.com`, `cloudasset.googleapis.com`, `iam.googleapis.com`, `discoveryengine.googleapis.com`, `aiplatform.googleapis.com`, `logging.googleapis.com`. 꺼져 있으면 해당 호출이 403 `SERVICE_DISABLED` 로 실패한다.
- `GCP-07` 은 Discovery Engine API 의 데이터 접근 감사 로그(`DATA_READ`·`DATA_WRITE`)를 읽는다. 이 로그는 기본값이 꺼짐이라 IAM 및 관리자 → 감사 로그에서 켜야 하고, 켜지 않으면 오류 없이 0건으로 끝난다. 켠 뒤의 기록만 쌓인다. 사용자 활동 로그(`gemini_enterprise_user_activity`)는 Gemini Enterprise 앱의 관측 가능성(Observability) 설정에서 로그 기록을 켜야 쌓인다.
- `GCP_PROJECTS` 를 비우면 `GCP-01` 이 `projects:search` 로 프로젝트를 찾는다. 서비스 계정(또는 동의 계정)이 볼 수 있는 프로젝트만 나오므로, 조직 전체를 보려면 조직에 `roles/browser` 를 주거나 `GCP_PROJECTS` 에 프로젝트 ID 를 적는다.
- 호출별 IAM 권한은 코드에 기록이 없다.
- `GCP-07` 만 POST 이고, 로그를 조회하는 읽기 호출이다. 나머지는 GET 이다.

| 호출 | 읽는 것 | 호출하는 API |
| :--- | :--- | :--- |
| `GCP-01` | 프로젝트·조직 목록 | GET `https://cloudresourcemanager.googleapis.com/v3/folders/{id}`<br>GET `https://cloudresourcemanager.googleapis.com/v3/projects/{id}`<br>GET `https://cloudresourcemanager.googleapis.com/v3/projects:search` |
| `GCP-02` | IAM: 역할, 서비스 계정, 풀, OAuth 클라이언트 | GET `https://iam.googleapis.com/v1/{name}` (roles)<br>GET `https://iam.googleapis.com/v1/{parent}/credentials`<br>GET `https://iam.googleapis.com/v1/{parent}/keys`<br>GET `https://iam.googleapis.com/v1/{parent}/oauthClients`<br>GET `https://iam.googleapis.com/v1/{parent}/providers`<br>GET `https://iam.googleapis.com/v1/{parent}/roles`<br>GET `https://iam.googleapis.com/v1/{parent}/scimTenants`<br>GET `https://iam.googleapis.com/v1/{parent}/serviceAccounts`<br>GET `https://iam.googleapis.com/v1/{parent}/tokens`<br>GET `https://iam.googleapis.com/v1/{parent}/workforcePools`<br>GET `https://iam.googleapis.com/v1/{parent}/workloadIdentityPools` |
| `GCP-03` | Gemini Enterprise (Discovery Engine) | GET `https://discoveryengine.googleapis.com/v1alpha/{name}` (billing_account_license_configs)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{name}` (notebook_sources)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/aclConfig` (acl_config)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/agents`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolveExperiments`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolvePrograms`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/assistants`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/authorizations`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/branches`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/cannedQueries`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/cmekConfigs`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/collections`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/controls`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/conversations`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/customModels`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/dataConnector` (data_connector)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/dataStores`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/documents`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/engines`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/files`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/identityMappingStores`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/licenseConfigs`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/notebooks:listRecentlyViewed`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQueries`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQuerySets`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/schemas`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/servingConfigs`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/sessions`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/siteSearchEngine/targetSites`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/userLicenses`<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/userStores/default_user_store` (user_store)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}/widgetConfigs/default_search_widget_config` (widget_config)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy` (agent_iam)<br>GET `https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy` (engine_iam) |
| `GCP-04` | Agent Registry | GET `https://agentregistry.googleapis.com/v1/{parent}/agents`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/aiApplications`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/bindings`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/endpoints`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/locations`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/mcpServers`<br>GET `https://agentregistry.googleapis.com/v1/{parent}/services` |
| `GCP-05` | Agent Identity | GET `https://agentidentity.googleapis.com/v1/{parent}/authProviders`<br>GET `https://agentidentity.googleapis.com/v1/{parent}/authorizations`<br>GET `https://agentidentity.googleapis.com/v1/{parent}/locations` |
| `GCP-06` | Agent Platform reasoningEngines | GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/memories`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/reasoningEngines`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/revisions`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentSnapshots`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentTemplates`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironments`<br>GET `https://{region}-aiplatform.googleapis.com/v1/{parent}/sessions` |
| `GCP-07` | Gemini Enterprise 감사 로그 (Cloud Logging) | POST `https://logging.googleapis.com/v2/entries:list` |
| `GCP-08` | 프로젝트·조직 IAM 명단 | GET `https://cloudasset.googleapis.com/v1/{scope}/effectiveIamPolicies:batchGet`<br>GET `https://iam.googleapis.com/v1/{name}` (roles, `GCP-02` 가 먼저 끝난 경우 추가 발견 역할 보완) |

---

## 8. 1Password

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **Service Account Token**<br>(`CRED-OP-01`, `ONEPASSWORD_SERVICE_ACCOUNT_TOKEN`) | **서비스 계정 금고 권한** | Developer > Directory > Service Accounts 발급 토큰 + 수집 대상 금고(Vault)마다 **`Read Items`** 부여 | `OP-01` (계정·사용자·그룹·그룹 구성원), `OP-02` (금고·금고 권한·항목 메타데이터) |
| **보조 (감사 이벤트)** | **Events Reporting Token**<br>(`CRED-OP-02`, `ONEPASSWORD_EVENTS_TOKEN`) | **Events API 토큰** | Integrations > Events Reporting 발급 토큰 | `OP-03` (Sign-in attempts · Audit events · Item usages) |

### 호출별 API와 필요한 권한

호출 3개(`OP-`)가 실행하는 명령과 주소다.

- `OP-01`, `OP-02` 는 서비스 계정 토큰으로 1Password CLI·SDK 의 읽기 명령을 실행한다. `OP-03` 은 Events Reporting 토큰으로 Events API 를 부른다.
- Events API 는 1Password Business 이상에서만 된다. 토큰은 Owner 또는 Administrator 가 발급한다.
- 명령별 권한은 코드에 기록이 없다.

| 호출 | 읽는 것 | 호출하는 API |
| :--- | :--- | :--- |
| `OP-01` | 계정, 사용자, 그룹, 그룹 멤버십 | `op group list`<br>`op group user list {group}`<br>`op user list`<br>`op whoami` |
| `OP-02` | 금고, 금고 권한, 항목 메타 | `op item list --vault {vault} --include-archive`<br>`op vault list`<br>`vaults.get({vault}, accessors)` |
| `OP-03` | 감사 이벤트 (Events API v3 beta) | GET `https://events.1password.com/api/v3/auditevents` |

---

## 9. Microsoft 365

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Application Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **Microsoft Entra 앱 등록 (Client Credentials)**<br>(`CRED-M365-01`, `M365_TENANT_ID` · `M365_CLIENT_ID` · `M365_CLIENT_SECRET`) | **Microsoft Graph 애플리케이션 권한 29종 + Office 365 Management API 권한 1종 (관리자 동의, 이름은 아래 「부여할 권한 목록」)** | Entra 앱 등록 > API permissions > Microsoft Graph Application permissions 29종과 Office 365 Management APIs 권한 1종 부여 후 Admin consent 승인 | `M365-01~34` |

### 호출별 API와 필요한 권한

호출 34개(`M365-`)가 부르는 주소와 필요한 권한이다. 경로만 적은 주소 앞에는 `https://graph.microsoft.com/v1.0` 이 붙는다.

- `M365-16`(로그인 기록)은 Microsoft Entra ID P1 또는 P2 라이선스가 있는 테넌트에서만 된다. Entra ID Free 테넌트는 권한이 있어도 403 으로 거절된다.

- 권한 열의 출처는 Microsoft Graph 권한 데이터다([permissions.json](https://github.com/microsoftgraph/microsoft-graph-devx-content/blob/master/permissions/new/permissions.json)). 그 주소를 GET 으로 읽을 수 있다고 적힌 애플리케이션 권한 중 읽기 전용만 전부 적었다. 권한마다 돌려주는 범위가 같은지는 확인하지 않았다. 코드에는 호출별 권한이 없다.
- 권한 데이터에 주소가 없는 4개는 Microsoft 문서의 권한 표로 적고 「(문서)」로 표시했다.

| 호출 | 읽는 것 | 호출하는 API | 읽을 수 있는 애플리케이션 권한 (문서) |
| :--- | :--- | :--- | :--- |
| `M365-01` | Organization | GET `/organization` | `Directory.Read.All`, `Organization.Read.All`, `User.Read.All` |
| `M365-02` | Users | GET `/users` | `Directory.Read.All`, `User.Read.All`, `User.ReadBasic.All` |
| `M365-03` | User details (licenseDetails, manager, authentication methods) | GET `/users/{uid}/authentication/methods` | `UserAuthenticationMethod.Read.All` |
|  |  | GET `/users/{uid}/licenseDetails` | `Directory.Read.All`, `LicenseAssignment.Read.All`, `User.Read.All` |
|  |  | GET `/users/{uid}/manager` | `Directory.Read.All`, `User.Read.All` |
| `M365-04` | Groups (members, owners) | GET `/groups` | `Directory.Read.All`, `Group.Read.All`, `Group.ReadBasic.All`, `GroupMember.Read.All` |
|  |  | GET `/groups/{gid}/members` | `Directory.Read.All`, `Group.Read.All`, `Group.ReadBasic.All`, `GroupMember.Read.All`, `GroupMember.ReadBasic.All` |
|  |  | GET `/groups/{gid}/owners` | `Directory.Read.All`, `Group.Read.All`, `GroupMember.Read.All` |
| `M365-05` | Applications (owners, federatedIdentityCredentials) | GET `/applications`<br>GET `/applications/{aid}/owners` | `Application.Read.All`, `Directory.Read.All` |
|  |  | GET `/applications/{aid}/federatedIdentityCredentials` | `Application.Read.All` |
| `M365-06` | ServicePrincipals (appRoleAssignedTo, appRoleAssignments) | GET `/servicePrincipals`<br>GET `/servicePrincipals/{spid}/appRoleAssignedTo`<br>GET `/servicePrincipals/{spid}/appRoleAssignments` | `Application.Read.All`, `Directory.Read.All` |
| `M365-07` | OAuth2PermissionGrants | GET `/oauth2PermissionGrants` | `Directory.Read.All` |
| `M365-08` | Directory Roles and Assignments | GET `/directoryRoles`<br>GET `/roleManagement/directory/roleAssignments` | `Directory.Read.All`, `RoleManagement.Read.Directory` |
|  |  | GET `/roleManagement/directory/roleDefinitions` | `Directory.Read.All`, `RoleManagement.Read.All`, `RoleManagement.Read.Directory` |
|  |  | GET `/roleManagement/directory/roleEligibilitySchedules` | `RoleEligibilitySchedule.Read.Directory`, `RoleManagement.Read.All`, `RoleManagement.Read.Directory` |
| `M365-09` | AdministrativeUnits (members) | GET `/directory/administrativeUnits`<br>GET `/directory/administrativeUnits/{au_id}/members` | `AdministrativeUnit.Read.All`, `Directory.Read.All` |
| `M365-10` | Licenses and Domains | GET `/domains` | `Directory.Read.All`, `Domain.Read.All` |
|  |  | GET `/subscribedSkus` | `Directory.Read.All`, `LicenseAssignment.Read.All`, `Organization.Read.All` |
| `M365-11` | ConditionalAccess (policies, namedLocations) | GET `/identity/conditionalAccess/namedLocations`<br>GET `/identity/conditionalAccess/policies` | `Policy.Read.All` |
| `M365-12` | Devices | GET `/devices` | `Device.Read.All`, `Directory.Read.All` |
| `M365-13` | SharePoint sites and drives | GET `/sites/getAllSites` | `Sites.Read.All` |
|  |  | GET `/sites/{s_id}/drives` | `Files.Read.All`, `Sites.Read.All` |
| `M365-14` | Teams (details, channels, members) | GET `/groups` (Team 인 그룹만 걸러 팀 목록으로 씀) | `Directory.Read.All`, `Group.Read.All`, `Group.ReadBasic.All`, `GroupMember.Read.All` |
|  |  | GET `/teams/{tid}` | `Directory.Read.All`, `Group.Read.All`, `Team.ReadBasic.All`, `TeamSettings.Read.All` |
|  |  | GET `/teams/{tid}/channels` | `Channel.ReadBasic.All`, `ChannelSettings.Read.All`, `Directory.Read.All`, `Group.Read.All` |
|  |  | GET `/teams/{tid}/members` | `TeamMember.Read.All` |
| `M365-15` | Drive items and sharing permissions | GET `/drives/{driveId}/items/{item_id}/children`<br>GET `/drives/{driveId}/items/{item_id}/permissions`<br>GET `/users/{u_id}/drive` | `Files.Read.All`, `Sites.Read.All` |
|  |  | GET `/drives/{driveId}/root/children` | `Files.Read.All`, `Sites.Read.All` ([문서](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children)) |
| `M365-16` | SignIn logs | GET `/auditLogs/signIns` | `AuditLog.Read.All` |
| `M365-17` | Directory audit logs | GET `/auditLogs/directoryAudits` | `AuditLog.Read.All`, `Directory.Read.All` |
| `M365-18` | Security alerts and incidents | GET `/security/alerts_v2` | `SecurityAlert.Read.All` |
|  |  | GET `/security/incidents` | `SecurityIncident.Read.All` |
| `M365-19` | Cross-tenant access policy | GET `/policies/crossTenantAccessPolicy`<br>GET `/policies/crossTenantAccessPolicy/default`<br>GET `/policies/crossTenantAccessPolicy/partners`<br>GET `/policies/crossTenantAccessPolicy/partners/{tenantId}/identitySynchronization` | `Policy.Read.All` |
| `M365-20` | Delegated admin relationships | GET `/tenantRelationships/delegatedAdminRelationships` | `DelegatedAdminRelationship.Read.All` |
| `M365-21` | Directory synchronization | GET `/directory/onPremisesSynchronization` | `OnPremDirectorySynchronization.Read.All` ([문서](https://learn.microsoft.com/en-us/graph/api/onpremisesdirectorysynchronization-get)는 위임 권한만 적음. 아래 참고) |
| `M365-22` | Role management policies | GET `/policies/roleManagementPolicies`<br>GET `/policies/roleManagementPolicyAssignments` | `RoleManagement.Read.All`, `RoleManagement.Read.Directory` |
| `M365-23` | Tenant authorization and authentication policies | GET `/policies/adminConsentRequestPolicy` | `Directory.Read.All`, `Policy.Read.All` |
|  |  | GET `/policies/authenticationMethodsPolicy` | `Policy.Read.All`, `Policy.Read.AuthenticationMethod` |
|  |  | GET `/policies/authorizationPolicy`<br>GET `/policies/identitySecurityDefaultsEnforcementPolicy` | `Policy.Read.All` |
|  |  | GET `/policies/permissionGrantPolicies` | `Policy.Read.PermissionGrant` |
|  |  | GET `/policies/permissionGrantPolicies/{pid}/excludes`<br>GET `/policies/permissionGrantPolicies/{pid}/includes` | `Directory.Read.All`, `Policy.Read.PermissionGrant` |
| `M365-24` | Application token and sign-in policies | GET `/policies/tokenLifetimePolicies`<br>GET `/policies/tokenIssuancePolicies`<br>GET `/policies/claimsMappingPolicies`<br>GET `/policies/homeRealmDiscoveryPolicies`<br>GET `/policies/activityBasedTimeoutPolicies` | `Policy.Read.All` |
|  |  | GET `/policies/tokenLifetimePolicies/{id}/appliesTo`<br>GET `/policies/tokenIssuancePolicies/{id}/appliesTo`<br>GET `/policies/claimsMappingPolicies/{id}/appliesTo`<br>GET `/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` | `Application.Read.All`, `Directory.Read.All`, `Policy.Read.All` |
|  |  | GET `/policies/activityBasedTimeoutPolicies/{id}/appliesTo` | v1.0 문서에 이 호출 없음. 정책 조회는 `Policy.Read.All` ([문서](https://learn.microsoft.com/en-us/graph/api/activitybasedtimeoutpolicy-get)) |
| `M365-25` | Domain federation and certificate-based auth | GET `/domains/{d_id}/federationConfiguration` | `Domain-InternalFederation.Read.All` |
|  |  | GET `/organization/{tenantId}/certificateBasedAuthConfiguration` | `Organization.Read.All` |
| `M365-26` | Teams apps and resource-specific consent | GET `/teams/{tid}/installedApps` | `Directory.Read.All`, `Group.Read.All`, `TeamsAppInstallation.Read.All` |
|  |  | GET `/teams/{tid}/permissionGrants` | `TeamsAppInstallation.Read.All` |
| `M365-27` | Graph connectors | GET `/external/connections` | `ExternalConnection.Read.All` |
| `M365-28` | SharePoint tenant settings | GET `/admin/sharepoint/settings` | `SharePointTenantSettings.Read.All` |
| `M365-29` | Mailbox rules and settings | GET `/users/{uid}/mailFolders/inbox/messageRules`<br>GET `/users/{uid}/mailboxSettings` | `MailboxSettings.Read` |
| `M365-30` | Directory group settings | GET `/groupSettings` | `Directory.Read.All`, `Group.Read.All`, `GroupSettings.Read.All` |
| `M365-31` | BitLocker and LAPS metadata | GET `/directory/deviceLocalCredentials` | `DeviceLocalCredential.ReadBasic.All`, `DeviceLocalCredential.Read.All` ([문서](https://learn.microsoft.com/en-us/graph/api/directory-list-devicelocalcredentials)) |
|  |  | GET `/informationProtection/bitlocker/recoveryKeys` | `BitlockerKey.Read.All`, `BitlockerKey.ReadBasic.All` |
| `M365-32` | Authentication method registration details | GET `/reports/authenticationMethods/userRegistrationDetails` | `AuditLog.Read.All` |
| `M365-33` | Unified audit log (Management Activity API) | GET `https://manage.office.com/api/v1.0/{tenantId}/activity/feed/subscriptions/content`<br>GET 응답의 `contentUri` (`https://manage.office.com/...`) | Office 365 Management APIs 권한 (Graph 권한 데이터 대상 아님) |
| `M365-34` | Domain DNS mail authentication | 검증된 도메인마다 DNS 조회: TXT(도메인, `_dmarc`), CNAME(`selector1._domainkey`, `selector2._domainkey`), MX (API 호출 아님) | 필요 없음 |

### 부여할 권한 목록

Entra 앱 등록의 API permissions 에 아래 애플리케이션 권한을 넣고 관리자 동의를 누른다. 전부 읽기 전용이다.

- 수집 호출이 쓰는 권한만 적었다(Microsoft Graph 29종, Office 365 Management APIs 1종). 시험 수집 앱에는 수집 호출이 쓰지 않는 Graph 권한 8종이 더 있었고, 그 상태로 2026-11-29 에 `M365-01`~`M365-33` 을 수집했을 때 실행 기록에 401·403 은 없다. 이 목록만으로 수집해 보지는 않았다. `M365-34` 는 DNS 조회라 권한이 필요 없다.
- 「읽을 수 있는 호출」 열은 [Microsoft Graph 권한 데이터](https://github.com/microsoftgraph/microsoft-graph-devx-content/blob/master/permissions/new/permissions.json)에서 그 권한으로 읽을 수 있다고 적힌 호출이다. 한 호출을 여러 권한으로 읽을 수 있으면 모두에 적었다.

**Microsoft Graph (29종)**

| 권한 | 이 권한으로 읽을 수 있는 호출 |
| :--- | :--- |
| `AdministrativeUnit.Read.All` | `M365-09` |
| `Application.Read.All` | `M365-05`, `M365-06`, `M365-24` |
| `AuditLog.Read.All` | `M365-16`, `M365-17`, `M365-32` |
| `BitlockerKey.ReadBasic.All` | `M365-31` |
| `Channel.ReadBasic.All` | `M365-14` |
| `DelegatedAdminRelationship.Read.All` | `M365-20` |
| `Device.Read.All` | `M365-12` |
| `DeviceLocalCredential.ReadBasic.All` | `M365-31` |
| `Directory.Read.All` | `M365-01`, `M365-02`, `M365-03`, `M365-04`, `M365-05`, `M365-06`, `M365-07`, `M365-08`, `M365-09`, `M365-10`, `M365-12`, `M365-14`, `M365-17`, `M365-23`, `M365-24`, `M365-26`, `M365-30` |
| `Domain.Read.All` | `M365-10` |
| `Domain-InternalFederation.Read.All` | `M365-25` |
| `ExternalConnection.Read.All` | `M365-27` |
| `Files.Read.All` | `M365-13`, `M365-15` |
| `Group.Read.All` | `M365-04`, `M365-14`, `M365-26`, `M365-30` |
| `MailboxSettings.Read` | `M365-29` |
| `OnPremDirectorySynchronization.Read.All` | `M365-21` |
| `Organization.Read.All` | `M365-01`, `M365-10`, `M365-25` |
| `Policy.Read.All` | `M365-11`, `M365-19`, `M365-23`, `M365-24` |
| `Policy.Read.PermissionGrant` | `M365-23` |
| `RoleManagement.Read.All` | `M365-08`, `M365-22` |
| `SecurityAlert.Read.All` | `M365-18` |
| `SecurityIncident.Read.All` | `M365-18` |
| `SharePointTenantSettings.Read.All` | `M365-28` |
| `Sites.Read.All` | `M365-13`, `M365-15` |
| `Team.ReadBasic.All` | `M365-14` |
| `TeamMember.Read.All` | `M365-14` |
| `TeamsAppInstallation.Read.All` | `M365-26` |
| `User.Read.All` | `M365-01`, `M365-02`, `M365-03` |
| `UserAuthenticationMethod.Read.All` | `M365-03` |

- `DeviceLocalCredential.ReadBasic.All` 은 Microsoft 문서의 [deviceLocalCredentials 목록](https://learn.microsoft.com/en-us/graph/api/directory-list-devicelocalcredentials) 권한 표 기준이다.
- `OnPremDirectorySynchronization.Read.All`: Microsoft 문서의 [onPremisesDirectorySynchronization 조회](https://learn.microsoft.com/en-us/graph/api/onpremisesdirectorysynchronization-get)는 애플리케이션 권한을 지원하지 않는다고 적는다. 2026-11-29 수집에서는 이 권한이 있는 앱으로 `M365-21` 이 200 으로 받아졌다.
- `M365-24` 의 `/policies/activityBasedTimeoutPolicies/{id}/appliesTo` 는 v1.0 문서의 activityBasedTimeoutPolicy 메서드 목록에 없고 관계도 「None」이다. 그래서 이 호출에 필요한 권한은 문서로 정할 수 없다.
- `DelegatedAdminRelationship.Read.All`(`M365-20`), `Domain-InternalFederation.Read.All`(`M365-25` 의 `federationConfiguration`), `TeamsAppInstallation.Read.All`(`M365-26` 의 `permissionGrants`)은 Graph 권한 데이터가 그 호출에 적는 권한이다. 2026-11-29 수집에서 `M365-20` 과 `M365-26` 의 `permissionGrants` 는 200(0건), `federationConfiguration` 은 404 였다.

**Office 365 Management APIs (1종)**

| 권한 | 쓰는 호출 |
| :--- | :--- |
| `ActivityFeed.Read` | `M365-33` |

---

## 10. AWS (Amazon Web Services)

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 설정 | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **전용 읽기 전용 IAM 역할 + `ExternalId` 위임 (`AssumeRole`)**<br>임시 자격증명은 만료 5분 전에 자동 재발급<br>(`AWS_ROLE_ARN`, `AWS_EXTERNAL_ID`, `CRED-AWS-01`) | **역할: 신뢰 정책 + 최소 권한 정책 / IAM 사용자: `sts:AssumeRole` 정책만** | 대시보드 **[SaaS 연결 → AWS]** 의 **[최소 권한 정책 복사]**(역할)·**[신뢰 정책 복사]**(역할 신뢰 관계)를 전용 IAM 역할(`arn:aws:iam::111122223333:role/...`)에 붙이고, 액세스 키를 가진 호출자 IAM 사용자에는 읽기 정책이 아니라 **[호출 주체 정책 복사]**(`sts:AssumeRole`)만 붙임 | `AWS-01~16` (선택한 묶음 전체) |
| **2순위** | **전용 IAM 사용자 액세스 키**<br>(`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `CRED-AWS-01`) | **최소 권한 정책** | 역할 위임이 어려운 경우에만(임시 키는 갱신되지 않음) 위 최소 권한 정책을 붙인 **수집 전용 IAM 사용자**의 액세스 키 발급 (**루트 계정 키·`AdministratorAccess` 관리자 키 절대 금지**) | `AWS-01~16` (선택한 묶음 전체) |

### 수집 범위(묶음)별 IAM Action (`awsScope.ts` 기준)

대시보드 **[SaaS 연결 → AWS]** 에서 묶음을 체크하면 `AWS_SERVICES` 로 저장되며, **[최소 권한 정책 복사]**(역할)·**[신뢰 정책 복사]**(역할 신뢰 관계)·**[호출 주체 정책 복사]**(액세스 키를 가진 IAM 사용자용 `sts:AssumeRole` 정책) 버튼으로 각 대상에 맞는 정책 JSON을 복사할 수 있습니다. 역할 위임 시 IAM 사용자에는 읽기 정책을 붙이지 않습니다.

| 묶음 | 기본 | 호출 | 필요한 IAM action |
| :--- | :---: | :--- | :--- |
| `identity` | 켬 | `AWS-01`, `AWS-02`, `AWS-07`, `AWS-08` | `sts:GetCallerIdentity`, `ec2:DescribeRegions`, `iam:ListUsers`, `iam:ListAccessKeys`, `iam:ListAttachedUserPolicies`, `iam:ListUserPolicies`, `iam:GetUserPolicy`, `iam:ListGroupsForUser`, `iam:ListRoles`, `iam:ListAttachedRolePolicies`, `iam:ListRolePolicies`, `iam:GetRolePolicy`, `iam:ListGroups`, `iam:ListAttachedGroupPolicies`, `iam:ListGroupPolicies`, `iam:GetGroupPolicy`, `iam:GetPolicy`, `iam:GetPolicyVersion`, `iam:ListSAMLProviders`, `iam:GetSAMLProvider`, `iam:ListOpenIDConnectProviders`, `iam:GetOpenIDConnectProvider` |
| `network` | 켬 | `AWS-03` | `ec2:DescribeRegions`, `ec2:DescribeVpcs`, `ec2:DescribeSubnets`, `ec2:DescribeSecurityGroups`, `ec2:DescribeInstances`, `iam:ListInstanceProfiles` |
| `database` | 켬 | `AWS-04` | `ec2:DescribeRegions`, `rds:DescribeDBInstances` |
| `storage` | 켬 | `AWS-05` | `s3:ListAllMyBuckets`, `s3:GetBucketLocation`, `s3:GetBucketPublicAccessBlock`, `s3:GetBucketPolicy` |
| `serverless` | 켬 | `AWS-06` | `ec2:DescribeRegions`, `lambda:ListFunctions`, `lambda:ListFunctionUrlConfigs` |
| `identity_center` | 끔 | `AWS-09` | `ec2:DescribeRegions`, `sso:ListInstances`, `sso:ListPermissionSets`, `sso:DescribePermissionSet`, `sso:GetPermissionSet`, `sso:GetApplicationInstance`, `sso:ListAccountsForProvisionedPermissionSet`, `sso:ListApplicationInstances`, `sso:ListAccountAssignments`, `sso:ListProfileAssociations`, `identitystore:ListUsers`, `sso-directory:ListUsers`, `sso-directory:SearchUsers`, `identitystore:ListGroups`, `sso-directory:ListGroups`, `sso-directory:SearchGroups`, `identitystore:ListGroupMemberships`, `sso-directory:ListMembersInGroup` |
| `secrets_kms` | 끔 | `AWS-10` | `ec2:DescribeRegions`, `kms:ListKeys`, `kms:DescribeKey`, `kms:ListAliases`, `secretsmanager:ListSecrets` |
| `chatbot` | 끔 | `AWS-11` | `chatbot:DescribeSlackWorkspaces`, `chatbot:DescribeSlackChannelConfigurations`, `chatbot:ListMicrosoftTeamsConfiguredTeams`, `chatbot:ListMicrosoftTeamsChannelConfigurations` |
| `appflow` | 끔 | `AWS-12` | `ec2:DescribeRegions`, `appflow:DescribeConnectorProfiles`, `appflow:ListFlows` |
| `eventbridge` | 끔 | `AWS-13`, `AWS-15` | `ec2:DescribeRegions`, `events:ListEventSources`, `events:ListEventBuses`, `events:ListApiDestinations`, `events:ListConnections` |
| `sns` | 끔 | `AWS-14` | `ec2:DescribeRegions`, `sns:ListTopics`, `sns:ListSubscriptions` |
| `codebuild` | 끔 | `AWS-16` | `ec2:DescribeRegions`, `codebuild:ListProjects`, `codebuild:BatchGetProjects` |

* **비밀·쓰기 권한 제외**: `secretsmanager:GetSecretValue`, `kms:Decrypt`, `s3:GetObject` 와 쓰기 권한(`Put*`, `Create*`, `Delete*`, `Update*`, `Attach*`, `Tag*`)은 포함하지 않습니다.
* **리전**: 기본 리전(`AWS_REGION`, 기본 `ap-northeast-2`)으로 STS 를 호출하고, `AWS_REGIONS` 가 비어 있으면 `ec2:DescribeRegions` 로 켜진 리전 전체를 수집합니다(SCP 등으로 막힌 리전은 건너뛰고 기록만 남김). IAM·S3 목록은 전역 1회만 호출하며, S3 버킷 정책·퍼블릭 액세스 차단은 `s3:GetBucketLocation` 결과 리전으로 호출합니다.
* **알려진 한계**: 단일 계정(`AWS_ACCOUNT_ID` 또는 STS 계정)만 수집하며, 상용 `aws` 파티션(`arn:aws:...`)만 지원합니다(`aws-cn`, `aws-us-gov` 미지원). 조직 SCP·권한 경계가 막는 호출은 `partial`/`failed` 로 남으며, 수집된 IAM·버킷 정책 해석은 `Allow` 문 위주로 펼칩니다.

---

## 11. Vercel

`CRED-VC-01`은 팀 범위의 Access Token(`VERCEL_ACCESS_TOKEN`)과 `VERCEL_TEAM_ID`를 사용합니다. ✏️ 팀 범위 토큰은 팀 리소스를 읽고 쓸 수 있으며, 가능한 작업은 팀 내 계정 역할을 따릅니다. 수집기는 읽기 호출만 하고, 아래 호출은 모두 GET입니다. [토큰 범위](https://vercel.com/docs/accounts/access-tokens) · [연결 및 문제 해결](saas-collection-guide.md#saas-8-vercel)

| 호출 | REST 경로 | 필요한 범위 |
| --- | --- | --- |
| `VC-team`, `VC-members` | `/v2/teams/{teamId}`, `/v3/teams/{teamId}/members` | 팀 및 멤버 조회 |
| `VC-projects`, `VC-project`, `VC-environments`, `VC-projectMembers` | `/v10/projects`, `/v9/projects/{id}`, `/v9/projects/{id}/custom-environments`, `/v1/projects/{id}/members` | 프로젝트와 각 설정 조회. 플랜과 역할에 따라 일부 제한 |
| `VC-groups`, `VC-groupMembers`, `VC-groupProjects` | `/v1/access-groups`, `/v1/access-groups/{id}/members`, `/v1/access-groups/{id}/projects` | Enterprise Access Groups 조회 |
| `VC-domains`, `VC-projectDomains`, `VC-aliases`, `VC-deployments` | `/v5/domains`, `/v9/projects/{id}/domains`, `/v4/aliases`, `/v4/aliases/{domain}`, `/v7/deployments`, `/v13/deployments/{id}` | 팀·프로젝트의 도메인과 배포 조회 |
| `VC-firewall`, `VC-firewallBypass`, `VC-connectNetworks` | `/v1/security/firewall/config`, `/v1/security/firewall/bypass`, `/v1/connect/networks` | 프로젝트 방화벽 조회. 시스템 우회 규칙은 Pro·Enterprise, Secure Compute는 Enterprise 유료 옵션 |
| `VC-integrations`, `VC-webhooks`, `VC-drains`, `VC-token` | `/v1/integrations/configurations`, `/v1/webhooks`, `/v1/drains`, `/v5/user/tokens/current` | 연동 및 현재 토큰의 메타데이터 조회. Log Drains는 Pro·Enterprise |

Vercel 감사 로그는 위 호출 범위에 포함되지 않습니다. [Vercel REST API](https://vercel.com/docs/rest-api) · [감사 로그](https://vercel.com/docs/audit-log) · [Log Drains](https://vercel.com/docs/drains/using-drains)
