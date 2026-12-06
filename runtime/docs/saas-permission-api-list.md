# SaaS별 권한과 수집 API

[saas-adapter-scopes.md](saas-adapter-scopes.md) 의 표를 권한 기준으로 다시 묶은 목록이다. 연결 방법, 권한의 출처, 확인하지 못한 항목은 그 문서에 있다.

- 권한 하나에 그 권한으로 부르는 호출과 API 를 모았다. 「카탈로그」는 `api-list.jsonl` 승인 항목(`RG-`) 호출이다.
- ✏️ 는 쓰기도 허용하는 권한이다. 수집기는 읽기 호출만 보낸다.
- 주소 앞의 `GET` 은 뺐다. GET 이 아닌 것만 방식을 적었다.
- API 뒤의 설명은 그 호출이 읽는 것이다. 카탈로그 API 는 `api-list.jsonl` 의 객체 종류 이름(`object_types`)을 적었고, 이름이 아닌 값(응답 경로)은 비웠다.

## GitHub

손으로 짠 호출 39개, 카탈로그 API 55개.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `Enterprise Custom enterprise roles: read` | 카탈로그 | `/enterprises/{enterprise}/enterprise-roles` — enterprise-role |
| `Enterprise Enterprise AI controls: read` | 카탈로그 | `/enterprises/{enterprise}/copilot/custom-agents/source` — custom-agents |
| `Enterprise Enterprise billing: read` | 카탈로그 | `/enterprises/{enterprise}/settings/billing/budgets` — get-budget |
| `Enterprise Enterprise bypass requests: read` | 카탈로그 | `/enterprises/{enterprise}/bypass-requests/push-rules` — push-rule-bypass-request |
| `Enterprise Enterprise Licensing: read` | 카탈로그 | `/enterprises/{enterprise}/visual-studio-subscriptions` — visual-studio-subscriptions |
| `Enterprise Enterprise organization installations: read` | 카탈로그 | `/enterprises/{enterprise}/apps/organizations/{org}/installations` |
| `Enterprise Enterprise SCIM: read` | 카탈로그 | `/scim/v2/enterprises/{enterprise}/Groups` |
| `Organization Administration: read` | `GH-14`, `GH-17`, `GH-22`, `GHS-01`, `GHS-02` | `/orgs/{org}/installations` — App 설치<br>`/orgs/{org}/audit-log` — 조직 감사 로그<br>`/orgs/{org}/credential-authorizations` — SAML 자격증명 승인 (선택)<br>`/orgs/{org}/actions/permissions` — 조직 Actions 권한<br>`/orgs/{org}/actions/permissions/workflow` — 조직 워크플로 기본 권한 |
| `Organization Administration: read + Organization Custom repository roles: read` | `GH-07` | `/orgs/{org}/custom-repository-roles` — 조직 사용자 정의 저장소 역할 |
| `Organization Administration: write` ✏️ | `GH-08`, 카탈로그 | `/orgs/{org}/rulesets` — 룰셋 (저장소·조직)<br>`/orgs/{org}/rulesets/{s_id}` — 룰셋 (저장소·조직)<br>`/orgs/{org}/rulesets/rule-suites` — rule-suite |
| `Organization Campaigns: read` | 카탈로그 | `/orgs/{org}/campaigns` — campaign-summary |
| `Organization Copilot Spaces: read` | 카탈로그 | `/orgs/{org}/copilot-spaces/{space_number}/resources` — copilot-space-resource<br>`/orgs/{org}/copilot-spaces` — copilot-space |
| `Organization Custom organization roles: read` | `GH-27` | `/orgs/{org}/organization-roles` — 조직 역할과 배정 |
| `Organization Custom properties: read` | `GH-90` | `/orgs/{org}/properties/schema` — 존재 확인 (수집하지 않는 종류) |
| `Organization GitHub Copilot Business: read` | 카탈로그 | `/orgs/{org}/copilot-spaces/{space_number}/collaborators` — {}_2 |
| `Organization Issue Fields: read` | 카탈로그 | `/orgs/{org}/issue-fields` — issue-fields |
| `Organization Issue Types: read` | 카탈로그 | `/orgs/{org}/issue-types` — issue-types |
| `Organization Members: read` | `GH-02`, `GH-04`, `GH-27`, `GH-29`, `GH-35`, 카탈로그 | `/orgs/{org}/members` — 조직 멤버 (전체·관리자)<br>`/orgs/{org}/teams` — 팀·팀 멤버·팀 저장소<br>`/orgs/{org}/teams/{slug}/members` — 팀·팀 멤버·팀 저장소<br>`/orgs/{org}/teams/{slug}/repos` — 팀·팀 멤버·팀 저장소<br>`/orgs/{org}/organization-roles/{role_id}/teams` — 조직 역할과 배정<br>`/orgs/{org}/organization-roles/{role_id}/users` — 조직 역할과 배정<br>`/orgs/{org}/invitations` — 조직 초대 (대기 중)<br>`/orgs/{org}/outside_collaborators` — 외부 협력자 (전체·2FA 미사용)<br>`/scim/v2/organizations/{org}/Users` |
| `Organization Members: write` ✏️ | `GH-28` | `/orgs/{org}/external-group/{group_id}` — 외부 그룹 (Enterprise Managed Users 조직만)<br>`/orgs/{org}/external-groups` — 외부 그룹 (Enterprise Managed Users 조직만) |
| `Organization Organization codespaces secrets: read` | `GH-90`, 카탈로그 | `/orgs/{org}/codespaces/secrets` — 존재 확인 (수집하지 않는 종류) |
| `Organization Organization dependabot secrets: read` | `GH-25` | `/orgs/{org}/dependabot/secrets` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다)<br>`/orgs/{org}/dependabot/secrets/{name}/repositories` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다) |
| `Organization Organization dismissal requests for code scanning: read` | 카탈로그 | `/orgs/{org}/dismissal-requests/code-scanning` — code-scanning-alert-dismissal-request |
| `Organization Organization dismissal requests for Dependabot: read` | 카탈로그 | `/orgs/{org}/dismissal-requests/dependabot` — dependabot-alert-dismissal-request |
| `Organization Organization private registries: read` | `GH-90` | `/orgs/{org}/private-registries` — 존재 확인 (수집하지 않는 종류) |
| `Organization Personal access token requests: read` | `GH-13` | `/orgs/{org}/personal-access-token-requests` — PAT 승인·요청 (App 전용) |
| `Organization Personal access tokens: read` | `GH-13` | `/orgs/{org}/personal-access-tokens` — PAT 승인·요청 (App 전용)<br>`/orgs/{org}/personal-access-tokens/{g_id}/repositories` — PAT 승인·요청 (App 전용) |
| `Organization Projects: read` | 카탈로그 | `/orgs/{org}/projectsV2/{project_number}/fields` — projects-v2-field<br>`/orgs/{org}/projectsV2/{project_number}/items` — projects-v2-item-with-content<br>`/orgs/{org}/projectsV2` — projects-v2 |
| `Organization Secrets: read` | `GH-25` | `/orgs/{org}/actions/secrets` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다)<br>`/orgs/{org}/actions/secrets/{name}/repositories` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다) |
| `Organization Self-hosted runners: read` | `GH-32` | `/orgs/{org}/actions/runner-groups` — 자체 호스팅 러너, 러너 그룹<br>`/orgs/{org}/actions/runner-groups/{g_id}/repositories` — 자체 호스팅 러너, 러너 그룹<br>`/orgs/{org}/actions/runner-groups/{g_id}/runners` — 자체 호스팅 러너, 러너 그룹 |
| `Organization Variables: read` | `GH-34`, 카탈로그 | `/orgs/{org}/actions/variables` — Actions 변수 메타데이터 (값은 지문으로만) |
| `Organization Webhooks: read` | `GH-15` | `/orgs/{org}/hooks` — 웹훅 (주소는 host·지문만) |
| `Repository Actions: read` | `GH-10`, `GH-24`, `GH-30`, `GH-34`, 카탈로그 | `/repos/{org}/{repo}/actions/workflows` — 워크플로 목록·정의 메타데이터<br>`/repos/{org}/{repo}/environments` — 배포 환경<br>`/repos/{org}/{repo}/environments/{environment}` — 배포 브랜치 정책, 배포 보호 규칙<br>`/repos/{org}/{repo}/environments/{environment}/deployment-branch-policies` — 배포 브랜치 정책, 배포 보호 규칙<br>`/repos/{org}/{repo}/environments/{environment}/deployment_protection_rules` — 배포 브랜치 정책, 배포 보호 규칙<br>`/repos/{owner}/{repo}/actions/artifacts` — artifact<br>`/repos/{owner}/{repo}/actions/caches` — caches |
| `Repository Administration: read` | `GH-09`, `GH-26`, `GHS-05`, 카탈로그 | `/repos/{org}/{repo}/branches/{default_branch}/protection` — 기본 브랜치 보호 규칙 (없으면 404 기록)<br>`/repos/{org}/{repo}/keys` — 배포 키 (공개키는 지문만)<br>`/repos/{org}/{repo}/code-scanning/default-setup` — 저장소 코드 스캐닝 기본 설정<br>`/repos/{owner}/{repo}/autolinks` — autolink<br>`/repos/{owner}/{repo}/branches/{branch}/protection/required_status_checks` — status-check-policy<br>`/repos/{owner}/{repo}/immutable-releases` — check-immutable-releases |
| `Repository Administration: read + User Private repository invitations: read` | `GH-90` | `/repos/{org}/{repo}/invitations` — 존재 확인 (수집하지 않는 종류) |
| `Repository Code quality: read` | 카탈로그 | `/repos/{owner}/{repo}/code-quality/findings` — code-quality-finding |
| `Repository Codespaces secrets: write` ✏️ | 카탈로그 | `/repos/{owner}/{repo}/codespaces/secrets` — repo-codespaces-secret |
| `Repository Contents: read` | `GH-10`, `GH-11`, `GH-90`, 카탈로그 | `/repos/{org}/{repo}/commits/{default_branch}` — 워크플로 목록·정의 메타데이터<br>`/repos/{org}/{repo}/contents/{filePath}` — 워크플로 목록·정의 메타데이터<br>`/repos/{org}/{repo}/commits` — 커밋 (목록·상세, diff 제외)<br>`/repos/{org}/{repo}/commits/{sha}` — 커밋 (목록·상세, diff 제외)<br>`/repos/{org}/{repo}/releases` — 존재 확인 (수집하지 않는 종류)<br>`/repos/{owner}/{repo}/branches` — branch-protection, branch-with-protection<br>`/repos/{owner}/{repo}/code-scanning/codeql/databases` — code-scanning-codeql-database |
| `Repository Contents: read + Repository Pull requests: read` | `GH-12` | `/repos/{org}/{repo}/pulls/{number}` — Pull Request (상세·리뷰·타임라인) |
| `Repository Dependabot alerts: read` | 카탈로그 | `/repos/{owner}/{repo}/dependabot/alerts` — dependabot-alert |
| `Repository Dependabot secrets: read` | `GH-25` | `/repos/{org}/{repo}/dependabot/secrets` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다) |
| `Repository Deployments: read` | 카탈로그 | `/repos/{owner}/{repo}/deployments` — deployment |
| `Repository Environments: read` | `GH-25`, `GH-34` | `/repos/{org}/{repo}/environments/{environment}/secrets` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다)<br>`/repos/{org}/{repo}/environments/{environment}/variables` — Actions 변수 메타데이터 (값은 지문으로만) |
| `Repository Issues: read + Repository Pull requests: read` | `GH-12` | `/repos/{org}/{repo}/issues/{number}/timeline` — Pull Request (상세·리뷰·타임라인) |
| `Repository Metadata: read` | `GH-05`, `GH-06`, `GH-08`, `GHS-03`, `GHS-04` | `/orgs/{org}/repos` — 저장소<br>`/repos/{org}/{repo}` — 저장소<br>`/repos/{org}/{repo}/collaborators` — 저장소 직접 협업자<br>`/repos/{org}/{repo}/rulesets` — 룰셋 (저장소·조직)<br>`/repos/{org}/{repo}/rulesets/{s_id}` — 룰셋 (저장소·조직)<br>`/repos/{org}/{repo}/rules/branches/{default_branch}` — 기본 브랜치에 적용되는 규칙 (룰셋 포함) |
| `Repository Pull requests: read` | `GH-12`, 카탈로그 | `/repos/{org}/{repo}/pulls` — Pull Request (상세·리뷰·타임라인)<br>`/repos/{org}/{repo}/pulls/{number}/reviews` — Pull Request (상세·리뷰·타임라인)<br>`/repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers` — pull-request-review-request<br>`/repos/{owner}/{repo}/pulls/{pull_number}/reviews` — pull-request-review<br>`/repos/{owner}/{repo}/stacks/{stack_number}` — pull-request-stack-pull-request.base.repo<br>`/repos/{owner}/{repo}/stacks` — stacks |
| `Repository Repository security advisories: write` ✏️ | 카탈로그 | `/orgs/{org}/security-advisories` — repository-advisory |
| `Repository Secrets: read` | `GH-25` | `/repos/{org}/{repo}/actions/secrets` — Actions, Dependabot 비밀값 (이름과 날짜만, 값은 API 가 주지 않는다) |
| `Repository Variables: read` | `GH-34`, 카탈로그 | `/repos/{org}/{repo}/actions/variables` — Actions 변수 메타데이터 (값은 지문으로만)<br>`/repos/{owner}/{repo}/actions/organization-variables` — actions-variable |
| `Repository Webhooks: read` | `GH-15` | `/repos/{org}/{repo}/hooks` — 웹훅 (주소는 host·지문만) |

**문서에 개별 권한이 없는 호출**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| `GH-01` | Organization | `/orgs/{org}` |
| `GH-03` | 사용자 보강 | `/users/{login}` |
| `GH-14` | App 설치 | `/apps/{slug}` |
| `GH-19` | 엔터프라이즈 감사 로그 (조직 필터) | `/enterprises/{enterprise}/audit-log` |
| `GH-20` | 엔터프라이즈 SAML 외부 신원 (GraphQL) | `POST /graphql` |
| `GH-21` | 검증 도메인 이메일 (GraphQL) | `POST /graphql` |
| `GH-23` | Enterprise (GraphQL) | `POST /graphql` |
| `GH-31` | IP 허용 목록, 조직 SAML IdP, 검증 도메인 (GraphQL) | `POST /graphql` |
| `GH-33` | 패키지 | `/orgs/{org}/packages` |
| 카탈로그 |  | `/agents/repos/{owner}/{repo}/automations`<br>`/enterprises/{enterprise}/actions/hosted-runners/images/custom/{image_definition_id}/versions` — actions-hosted-runner-custom-image-version<br>`/enterprises/{enterprise}/actions/hosted-runners/images/custom` — actions-hosted-runner-custom-image<br>`/enterprises/{enterprise}/actions/hosted-runners` — actions-hosted-runner<br>`/enterprises/{enterprise}/actions/oidc/customization/properties/repo` — repo<br>`/enterprises/{enterprise}/actions/policies` — actions-policy<br>`/enterprises/{enterprise}/actions/runner-groups` — runner-groups-enterprise<br>`/enterprises/{enterprise}/announcement` — announcement-banner<br>`/enterprises/{enterprise}/audit-log/streams` — get-audit-log-stream-config<br>`/enterprises/{enterprise}/bypass-requests/secret-scanning` — secret-scanning-bypass-request<br>`/enterprises/{enterprise}/code-scanning/alerts` — code-scanning-alert<br>`/enterprises/{enterprise}/code-security/configurations` — code-security-configuration<br>`/enterprises/{enterprise}/dismissal-requests/secret-scanning` — secret-scanning-dismissal-request<br>`/enterprises/{enterprise}/network-configurations` — network-configuration<br>`/enterprises/{enterprise}/secret-scanning/alerts` — secret-scanning-alert-with-metadata<br>`/enterprises/{enterprise}/secret-scanning/custom-patterns` — custom-patterns |

## Okta

손으로 짠 호출 24개, 카탈로그 API 90개.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `okta.agentPools.read` | `OK-23` | `/api/v1/agentPools` — 에이전트 풀 (AD, LDAP 연동 에이전트) |
| `okta.apiTokens.read` | `OK-16` | `/api/v1/api-tokens` — API 토큰 (토큰 값은 API 가 주지 않는다) |
| `okta.appGrants.read` | 카탈로그 | `/api/v1/apps/{appId}/grants` — OAuth2ScopeConsentGrant |
| `okta.apps.read` | `OK-07`, `OK-08`, `OK-13`, 카탈로그 | `/api/v1/apps` — 앱·앱 사용자·앱 그룹 배정<br>`/api/v1/apps/{a_id}/groups` — 앱·앱 사용자·앱 그룹 배정<br>`/api/v1/apps/{a_id}/users` — 앱·앱 사용자·앱 그룹 배정<br>`/.well-known/app-authenticator-configuration` — OAuth 클라이언트·앱 공개 키<br>`/api/v1/apps/{a_id}/credentials/jwks` — OAuth 클라이언트·앱 공개 키<br>`/oauth2/v1/clients` — OAuth 클라이언트·앱 공개 키<br>`/api/v1/apps/{a_id}/group-push/mappings` — Group Push 매핑<br>`/api/v1/apps/{appId}/connections/default` — ProvisioningConnectionResponse<br>`/api/v1/apps/{appId}/credentials/csrs` — Csr<br>`/api/v1/apps/{appId}/credentials/jwks` — OAuth2ClientJsonEncryptionKeyResponse, OAuth2ClientJsonWebKeyECResponse<br>`/api/v1/apps/{appId}/credentials/keys` — JsonWebKey<br>`/api/v1/apps/{appId}/cwo/connections` — OrgCrossAppAccessConnection<br>`/api/v1/apps/{appId}/federated-claims` — FederatedClaimRequestBody |
| `okta.authenticators.read` | `OK-22`, 카탈로그 | `/api/v1/authenticators` — 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역<br>`/api/v1/authenticators/{a_id}/aaguids` — 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역<br>`/api/v1/authenticators/{authenticatorId}/methods` — AuthenticatorMethodBase |
| `okta.authorizationServers.read` | `OK-90`, 카탈로그 | `/api/v1/authorizationServers` — 존재 확인 (수집하지 않는 종류)<br>`/api/v1/authorizationServers/{authServerId}/claims` — OAuth2Claim<br>`/api/v1/authorizationServers/{authServerId}/credentials/keys` — AuthorizationServerJsonWebKey<br>`/api/v1/authorizationServers/{authServerId}/policies/{policyId}/rules` — AuthorizationServerPolicyRule<br>`/api/v1/authorizationServers/{authServerId}/policies` — AuthorizationServerPolicy<br>`/api/v1/authorizationServers/{authServerId}/resourceservercredentials/keys` — OAuth2ResourceServerJsonWebKey<br>`/api/v1/authorizationServers/{authServerId}/scopes` — OAuth2Scope |
| `okta.behaviors.read` | `OK-90` | `/api/v1/behaviors` — 존재 확인 (수집하지 않는 종류) |
| `okta.brands.read` | 카탈로그 | `/api/v1/brands/{brandId}/themes` — ThemeResponse<br>`/api/v1/brands` — BrandWithEmbedded |
| `okta.captchas.read` | `OK-90` | `/api/v1/captchas` — 존재 확인 (수집하지 않는 종류) |
| `okta.clients.read` | `OK-08` | `/.well-known/app-authenticator-configuration` — OAuth 클라이언트·앱 공개 키<br>`/api/v1/apps/{a_id}/credentials/jwks` — OAuth 클라이언트·앱 공개 키<br>`/oauth2/v1/clients` — OAuth 클라이언트·앱 공개 키 |
| `okta.customTelephonyProvider.read` | 카탈로그 | `/api/v1/telephony-providers` — CustomTelephonyProviderCredentialResponse |
| `okta.deviceAssurance.read` | `OK-22` | `/api/v1/device-assurances` — 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.deviceIntegrations.read` | 카탈로그 | `/api/v1/device-integrations` — DeviceIntegrations |
| `okta.devicePostureChecks.read` | 카탈로그 | `/api/v1/device-posture-checks/default` — DevicePostureCheck |
| `okta.devices.read` | `OK-90`, 카탈로그 | `/api/v1/devices` — 존재 확인 (수집하지 않는 종류)<br>`/api/v1/devices/{deviceId}/os-accounts` — AccountLinkedEnrollment, MacOSAccountProfile, OSAccountMacOS, WindowsOSAccountProfile |
| `okta.domains.read` | `OK-90` | `/api/v1/domains` — 존재 확인 (수집하지 않는 종류) |
| `okta.emailDomains.read` | `OK-90` | `/api/v1/email-domains` — 존재 확인 (수집하지 않는 종류) |
| `okta.emailServers.read` | `OK-21` | `/api/v1/email-servers` — 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |
| `okta.eventHooks.read` | `OK-17` | `/api/v1/eventHooks` — 이벤트 훅, 인라인 훅, 로그 스트림 |
| `okta.groups.read` | `OK-03`, `OK-11`, `OK-13`, 카탈로그 | `/api/v1/groups` — 그룹·그룹 멤버<br>`/api/v1/groups/{g_id}/users` — 그룹·그룹 멤버<br>`/api/v1/groups/rules` — 그룹 규칙<br>`/api/v1/apps/{a_id}/group-push/mappings` — Group Push 매핑<br>`/api/v1/groups/{groupId}/owners` — owners |
| `okta.idps.read` | `OK-18`, `OK-20`, 카탈로그 | `/api/v1/idps` — 외부 IdP<br>`/api/v1/idps/credentials/keys` — IdP 서명 키 (인증서는 지문만)<br>`/api/v1/idps/{idpId}/credentials/csrs` — IdPCsr |
| `okta.inlineHooks.read` | `OK-17`, 카탈로그 | `/api/v1/inlineHooks` — 이벤트 훅, 인라인 훅, 로그 스트림<br>`/api/v1/hook-keys` — HookKey |
| `okta.linkedObjects.read` | 카탈로그 | `/api/v1/meta/schemas/user/linkedObjects` — LinkedObject |
| `okta.logs.read` | `OK-12` | `/api/v1/logs` — System Log |
| `okta.logStreams.read` | `OK-17` | `/api/v1/logStreams` — 이벤트 훅, 인라인 훅, 로그 스트림 |
| `okta.networkZones.read` | `OK-22` | `/api/v1/zones` — 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.oauthIntegrations.read` | `OK-15` | `/integrations/api/v1/api-services` — API 서비스 통합 인스턴스, 비밀값<br>`/integrations/api/v1/api-services/{inst_id}/secrets` — API 서비스 통합 인스턴스, 비밀값 |
| `okta.orgs.read` | `OK-01`, 카탈로그 | `/api/v1/org` — org<br>`/api/v1/org/privacy/oktaSupport/cases` — cases<br>`/api/v1/org/settings/clientPrivilegesSetting` — ClientPrivilegesSetting<br>`/attack-protection/api/v1/user-lockout-settings` — UserLockoutSettings |
| `okta.policies.read` | `OK-10`, 카탈로그 | `/api/v1/policies` — 정책·정책 규칙<br>`/api/v1/policies/{p_id}/rules` — 정책·정책 규칙<br>`/api/v1/policies/{policyId}/mappings` — PolicyMapping |
| `okta.principalRateLimits.read` | 카탈로그 | `/api/v1/principal-rate-limits` — PrincipalRateLimitEntity |
| `okta.profileMappings.read` | `OK-19` | `/api/v1/mappings` — 프로필 매핑 (식)<br>`/api/v1/mappings/{m_id}` — 프로필 매핑 (식) |
| `okta.pushProviders.read` | `OK-90` | `/api/v1/push-providers` — 존재 확인 (수집하지 않는 종류) |
| `okta.rateLimits.read` | 카탈로그 | `/api/v1/rate-limit-settings/per-client` — PerClientRateLimitSettings |
| `okta.realmAssignments.read` | 카탈로그 | `/api/v1/realm-assignments` — RealmAssignment |
| `okta.realms.read` | `OK-90`, 카탈로그 | `/api/v1/realms` — 존재 확인 (수집하지 않는 종류) |
| `okta.roles.read` | `OK-05`, `OK-06`, 카탈로그 | `/api/v1/iam/resource-sets` — IAM 역할·리소스 세트<br>`/api/v1/iam/resource-sets/{s_id}/bindings` — IAM 역할·리소스 세트<br>`/api/v1/iam/resource-sets/{s_id}/resources` — IAM 역할·리소스 세트<br>`/api/v1/iam/roles` — IAM 역할·리소스 세트<br>`/api/v1/iam/roles/{r_id}/permissions` — IAM 역할·리소스 세트<br>`/api/v1/groups/{g_id}/roles` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/api/v1/groups/{g_id}/roles/{r_id}/targets/groups` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/api/v1/iam/assignees/users` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/api/v1/users/{id}/roles` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/api/v1/users/{id}/roles/{r_id}/targets/groups` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/oauth2/v1/clients/{cid}/roles` — 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위<br>`/api/v1/iam/governance/bundles/{bundleId}/entitlements/{entitlementId}/values` — EntitlementValue<br>`/api/v1/iam/governance/bundles/{bundleId}/entitlements` — BundleEntitlement<br>`/api/v1/iam/governance/bundles` — GovernanceBundle |
| `okta.schemas.read` | `OK-14`, 카탈로그 | `/api/v1/meta/schemas/user/default` — 사용자 프로필 스키마<br>`/api/v1/meta/schemas/group/default` — GroupSchema |
| `okta.securityEventsProviders.read` | `OK-21` | `/api/v1/security-events-providers` — 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |
| `okta.serviceAccounts.okta.read` | 카탈로그 | `/privileged-access/api/v1/okta-service-accounts` — OktaManagedUserAccountResponse |
| `okta.serviceAccounts.read` | 카탈로그 | `/privileged-access/api/v1/service-accounts` — AppServiceAccount |
| `okta.templates.read` | 카탈로그 | `/api/v1/brands/{brandId}/templates/email/{templateName}/customizations` — EmailCustomization<br>`/api/v1/brands/{brandId}/templates/email` — EmailTemplateResponse<br>`/api/v1/templates/sms` — SmsTemplate |
| `okta.threatInsights.read` | `OK-90` | `/api/v1/threats/configuration` — 존재 확인 (수집하지 않는 종류) |
| `okta.trustedOrigins.read` | `OK-22` | `/api/v1/trustedOrigins` — 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.uischemas.read` | 카탈로그 | `/api/v1/meta/uischemas` — UISchemasResponseObject |
| `okta.users.read` | `OK-02`, `OK-04`, `OK-09`, 카탈로그 | `/api/v1/users` — 사용자<br>`/api/v1/users/{u_id}/factors` — 사용자 인증 수단 (factor)<br>`/api/v1/users/{u_id}/clients` — 사용자 위임 앱 토큰<br>`/api/v1/users/{u_id}/clients/{client_id}/tokens` — 사용자 위임 앱 토큰<br>`/api/v1/org/factors/yubikey_token/tokens` — UserFactorYubikeyOtpToken<br>`/api/v1/users/{id}/appLinks` — AssignedAppLink<br>`/api/v1/users/{userId}/authenticator-enrollments` — AuthenticatorEnrollment_2<br>`/webauthn-registration/api/v1/users/{userId}/enrollments` — enrollments |
| `okta.userTypes.read` | 카탈로그 | `/api/v1/meta/types/user` — UserType |
| `ssf.read` | `OK-21` | `/api/v1/ssf/stream` — 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |

**문서에 개별 권한이 없는 호출**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| 카탈로그 |  | `/.well-known/apple-app-site-association` — PublicAppleAppSiteWellKnownURI<br>`/.well-known/webauthn` — PublicWebauthnSiteWellKnownURI<br>`/governance/api/v1/campaigns` — campaign-full<br>`/governance/api/v1/delegates` — delegate-appointment, delegate-appointment-delegate<br>`/governance/api/v1/entitlement-bundles` — entitlement-bundle-full-with-entitlements<br>`/governance/api/v1/labels` — label<br>`/governance/api/v1/principal-access` — bundle, target-resource<br>`/governance/api/v1/principal-entitlements` — entitlements-full-with-parent<br>`/governance/api/v1/request-types` — request-type-full<br>`/governance/api/v1/requests` — request-full-api-compatible<br>`/governance/api/v1/resource-owners/catalog/resources` — resource-owner-resource<br>`/governance/api/v1/resource-owners` — resource-owner-principal<br>`/governance/api/v1/reviews/{reviewId}` — note, reviewer-entitlement-bundle, reviewer-entitlement-value, reviewer-group-profile, reviewer-level-info-full<br>`/governance/api/v1/reviews` — review-full, reviewer-entitlement<br>`/governance/api/v1/risk-rules` — risk-rule-response<br>`/governance/api/v1/settings/certification` — org-certification-settings<br>`/governance/api/v1/settings/integrations` — integrations<br>`/governance/api/v1/teams` — team<br>`/governance/api/v2/collections/assignments` — assignments<br>`/governance/api/v2/collections/{collectionId}/resources` — collection-resource-full-v2<br>`/governance/api/v2/collections` — collection-full<br>`/governance/api/v2/request-settings` — SlackIntegrationSettings<br>`/governance/api/v2/requests/{requestId}` — requested<br>`/governance/api/v2/requests` — request-full<br>`/oauth2/v1/keys` — JsonWebKey_2<br>`/resource-servers/api/v1/a2a-servers/{a2aServerId}/authorization-servers` — A2AServerAuthorizationServer<br>`/resource-servers/api/v1/a2a-servers` — A2AServer<br>`/resource-servers/api/v1/api-servers` — ApiServer<br>`/resource-servers/api/v1/client-auth-settings` — ClientAuthSettings<br>`/resource-servers/api/v1/mcp-servers/{mcpServerId}/tools` — MCPServerTool<br>`/resource-servers/api/v1/mcp-servers` — MCPServer<br>`/resource-servers/api/v1/virtual-mcp-servers/{virtualMcpServerId}/tools` — VirtualMCPCapabilityBase<br>`/resource-servers/api/v1/virtual-mcp-servers` — VirtualMCPAttachedAgentSummary, VirtualMCPResourceConnectionSummary.resource, VirtualMCPServerResource<br>`/workload-principals/api/v1/ai-agent-providers/priorities` — AIAgentProviderSourcePriority<br>`/workload-principals/api/v1/ai-agent-providers/{providerId}/staging` — AIAgentStaging<br>`/workload-principals/api/v1/ai-agent-providers` — AIAgentProvider<br>`/workload-principals/api/v1/ai-agents/{agentId}/credentials/jwks` — credentials<br>`/workload-principals/api/v1/ai-agents` — AIAgent<br>`/workload-principals/api/v1/delegation-links` — DelegationLinkWithLinks<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}/capabilities` — VirtualMCPCapability<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}` — ManagedSTSAccessTokenApiServerResourceData<br>`/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections` — STSAccessTokenConnection_2<br>`/workload-principals/api/v1/virtual-mcp-servers` — VirtualMCP |

## Slack

손으로 짠 호출 20개, 카탈로그 API 9개.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `admin (User 토큰)` ✏️ | `SL-09` | `team.integrationLogs` — 연동 기록 (Incoming Webhook 채널) |
| `admin.apps:read (User 토큰)` | `SL-08`, `SL-19`, 카탈로그 | `admin.apps.approved.list` — 앱 승인·제한 목록<br>`admin.apps.restricted.list` — 앱 승인·제한 목록<br>`admin.apps.config.lookup` — 앱 설정 (앱 id 로 조회)<br>`admin.apps.requests.list` |
| `admin.barriers:read (User 토큰)` | `SL-18` | `admin.barriers.list` — 정보 차단 (Information Barrier) |
| `admin.conversations:read (User 토큰)` | `SL-03`, 카탈로그 | `admin.conversations.search` — 채널 (봇 목록 + 관리자 검색)<br>`admin.conversations.ekm.listOriginalConnectedChannelInfo` |
| `admin.roles:read (User 토큰)` | `SL-16` | `admin.roles.listAssignments` — 관리 역할 배정 |
| `admin.teams:read (User 토큰)` | `SL-00`, 카탈로그 | `admin.teams.list` — 엔터프라이즈·워크스페이스<br>`admin.teams.settings.info` |
| `admin.usergroups:read (User 토큰)` | `SL-13` | `admin.usergroups.listChannels` — 조직 IdP 그룹 기본 채널 (선택) |
| `admin.users:read (User 토큰)` | `SL-01`, 카탈로그 | `admin.users.list` — 사용자 (관리자 조회)<br>`admin.auth.policy.getEntities` |
| `admin.workflows:read (User 토큰)` | `SL-17`, `SL-20` | `admin.workflows.search` — 워크플로 (협업자, 단계, 함수)<br>`admin.functions.list` — 앱이 등록한 함수 (앱 id 로 조회) |
| `app_configurations:read (Configuration 토큰)` | `SL-10` | `apps.manifest.export` — 앱 매니페스트 (슬래시 명령 주소·scope) |
| `auditlogs:read (User 토큰)` | `SL-11` | `https://api.slack.com/audit/v1/logs` — 감사 로그 (Audit Logs API) |
| `channels:history (Bot 토큰)` | `SL-05` | `conversations.history` — 채널 메시지 (봇이 든 채널 전부, 본문은 지문만)<br>`conversations.replies` — 채널 메시지 (봇이 든 채널 전부, 본문은 지문만) |
| `channels:read (Bot 토큰)` | `SL-03`, `SL-04` | `conversations.list` — 채널 (봇 목록 + 관리자 검색)<br>`conversations.members` — 채널 멤버 |
| `conversations.connect:manage (Bot 토큰)` ✏️ | `SL-90`, 카탈로그 | `team.externalTeams.list` — 존재 확인 (수집하지 않는 종류)<br>`conversations.listConnectInvites`<br>`conversations.requestSharedInvite.list` |
| `groups:history (Bot 토큰)` | `SL-05` | `conversations.history` — 채널 메시지 (봇이 든 채널 전부, 본문은 지문만)<br>`conversations.replies` — 채널 메시지 (봇이 든 채널 전부, 본문은 지문만) |
| `groups:read (Bot 토큰)` | `SL-03`, `SL-04` | `conversations.list` — 채널 (봇 목록 + 관리자 검색)<br>`conversations.members` — 채널 멤버 |
| `team:read (Bot 토큰)` | `SL-00`, `SL-90`, 카탈로그 | `team.info` — 엔터프라이즈·워크스페이스<br>`team.externalTeams.list` — 존재 확인 (수집하지 않는 종류) |
| `usergroups:read (Bot 토큰)` | `SL-06`, `SL-15` | `usergroups.list` — 사용자 그룹<br>`usergroups.users.list` — 사용자 그룹 멤버 (IdP 그룹 포함) |
| `users:read (Bot 토큰)` | `SL-02`, `SL-07` | `users.list` — 사용자·봇 (워크스페이스)<br>`bots.info` — 봇 정보 |
| `users.profile:read (User 토큰)` | 카탈로그 | `users.profile.get` |

## Google Workspace

손으로 짠 호출 26개, 카탈로그 API 36개.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `admin.chrome.printers.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printServers` — PrintServer<br>`https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printers` — Printer |
| `admin.datatransfer.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/datatransfer/v1/applications` — Application |
| `admin.directory.customer.readonly` | `GW-01` | `https://admin.googleapis.com/admin/directory/v1/customers/my_customer` — Customer |
| `admin.directory.device.chromebrowsers.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/chromeBrowsers` — GoogleChromeManagementVersionsV1ChromeBrowser<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/enrollmentTokens` — GoogleChromeManagementVersionsV1EnrollmentToken |
| `admin.directory.device.chromeos.readonly` | `GW-90` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/chromeos` — 존재 확인 (수집하지 않는 종류) |
| `admin.directory.device.mobile.readonly` | `GW-90`, 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/mobile` — 존재 확인 (수집하지 않는 종류)<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customerId}/devices/mobile` — MobileDevice |
| `admin.directory.domain.readonly` | `GW-02`, 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/domains` — 도메인<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customer}/domains` — Domains |
| `admin.directory.group.member.readonly` | `GW-04` | `https://admin.googleapis.com/admin/directory/v1/groups/{grp_id}/members` — 그룹·그룹 멤버 |
| `admin.directory.group.readonly` | `GW-04` | `https://admin.googleapis.com/admin/directory/v1/groups` — 그룹·그룹 멤버 |
| `admin.directory.orgunit.readonly` | `GW-20` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/orgunits` — 조직 단위 (OrgUnit) |
| `admin.directory.resource.calendar.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/buildings` — Building<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/calendars` — CalendarResource |
| `admin.directory.rolemanagement.readonly` | `GW-06` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roleassignments` — 관리자 역할·배정<br>`https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roles` — 관리자 역할·배정 |
| `admin.directory.user.readonly` | `GW-03` | `https://admin.googleapis.com/admin/directory/v1/users` — 사용자 |
| `admin.directory.user.security` ✏️ | `GW-05`, `GW-18` | `https://admin.googleapis.com/admin/directory/v1/users/{u_id}/tokens` — 사용자 승인 서드파티 앱 토큰<br>`https://admin.googleapis.com/admin/directory/v1/users/{u}/asps` — 사용자 앱 비밀번호 (Asp) |
| `admin.reports.audit.readonly` | `GW-10`, `GW-14` | `https://admin.googleapis.com/admin/reports/v1/activity/users/all/applications/{app}` — Reports 감사 로그<br>`https://admin.googleapis.com/admin/reports/v1/activity/users/{user}/applications/token` — 웹앱 실행 시각의 토큰 사용 기록 (Reports token activity) |
| `apps.alerts` ✏️ | 카탈로그 | `https://alertcenter.googleapis.com/v1beta1/alerts` — Alert |
| `apps.groups.settings` ✏️ | `GW-21`, 카탈로그 | `https://www.googleapis.com/groups/v1/groups/{email}` — 그룹 설정 (Groups Settings)<br>`https://www.googleapis.com/groups/v1/groups/{groupUniqueId}` |
| `apps.licensing` ✏️ | `GW-25` | `https://licensing.googleapis.com/apps/licensing/v1/product/{product}/users` — 라이선스 배정 (Enterprise License Manager) |
| `calendar.acls.readonly` | `GW-22` | `https://www.googleapis.com/calendar/v3/calendars/primary/acl` — 캘린더 공유 규칙 (기본 캘린더 ACL) |
| `calendar.readonly` | 카탈로그 | `https://www.googleapis.com/calendar/v3/calendars/{calendarId}`<br>`https://www.googleapis.com/calendar/v3/colors`<br>`https://www.googleapis.com/calendar/v3/users/me/calendarList` |
| `chrome.management.appdetails.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/apps:countChromeAppRequests` |
| `chrome.management.connectors.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/connectorConfigs` — GoogleChromeManagementVersionsV1ConnectorConfig |
| `chrome.management.profiles.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/profiles` — GoogleChromeManagementVersionsV1ChromeBrowserProfile |
| `chrome.management.telemetry.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/devices` — GoogleChromeManagementV1TelemetryDevice<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/notificationConfigs` — notificationConfigs<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/users` — GoogleChromeManagementV1TelemetryUser |
| `cloud-identity.allowlisteddomains.readonly` | `GW-23` | `https://cloudidentity.googleapis.com/v1/allowlistedDomains` — 외부 공유 허용 도메인 (Cloud Identity) |
| `cloud-identity.devices.readonly` | 카탈로그 | `https://cloudidentity.googleapis.com/v1/devices/{devicesId}/deviceUsers` — GoogleAppsCloudidentityDevicesV1DeviceUser<br>`https://cloudidentity.googleapis.com/v1/devices` — GoogleAppsCloudidentityDevicesV1Device |
| `cloud-identity.inboundsso.readonly` | `GW-17` | `https://cloudidentity.googleapis.com/v1/inboundOidcSsoProfiles` — SSO 프로필, IdP 인증서, SSO 배정<br>`https://cloudidentity.googleapis.com/v1/inboundSamlSsoProfiles` — SSO 프로필, IdP 인증서, SSO 배정<br>`https://cloudidentity.googleapis.com/v1/inboundSsoAssignments` — SSO 프로필, IdP 인증서, SSO 배정<br>`https://cloudidentity.googleapis.com/v1/{name}/idpCredentials` — SSO 프로필, IdP 인증서, SSO 배정 |
| `cloud-identity.policies.readonly` | `GW-24` | `https://cloudidentity.googleapis.com/v1/policies` — 관리 정책 (Cloud Identity policies) |
| `drive.apps.readonly` | 카탈로그 | `https://www.googleapis.com/drive/v3/apps` |
| `drive.labels.readonly` | 카탈로그 | `https://drivelabels.googleapis.com/v2/labels/{labelsId}/permissions` — permissions<br>`https://drivelabels.googleapis.com/v2/labels` — GoogleAppsDriveLabelsV2Label |
| `drive.metadata.readonly` | `GW-07`, `GW-19` | `https://www.googleapis.com/drive/v3/files` — Drive 파일·권한 (모든 사용자)<br>`https://www.googleapis.com/drive/v3/files/{f_id}/permissions` — Drive 파일·권한 (모든 사용자)<br>`https://www.googleapis.com/drive/v3/files/{d_id}/permissions` — 공유 드라이브 및 권한 |
| `drive.readonly` | `GW-19`, 카탈로그 | `https://www.googleapis.com/drive/v3/drives` — 공유 드라이브 및 권한<br>`https://www.googleapis.com/drive/v3/teamdrives` |
| `ediscovery.readonly` | 카탈로그 | `https://vault.googleapis.com/v1/matters/{matterId}/holds/{holdId}/accounts` — accounts<br>`https://vault.googleapis.com/v1/matters/{matterId}/holds` — Hold<br>`https://vault.googleapis.com/v1/matters/{matterId}/savedQueries` — SavedQuery<br>`https://vault.googleapis.com/v1/matters` — Matter |
| `forms.body.readonly` | `GW-08` | `https://forms.googleapis.com/v1/forms/{f_id}` — Form (구조만, 응답 제외) |
| `gmail.labels` ✏️ | 카탈로그 | `https://gmail.googleapis.com/gmail/v1/users/{userId}/labels` — Label |
| `gmail.settings.basic` ✏️ | `GW-15`, 카탈로그 | `https://gmail.googleapis.com/gmail/v1/users/me/settings/autoForwarding` — Gmail 자동 전달 설정, 전달 주소, 메일 위임<br>`https://gmail.googleapis.com/gmail/v1/users/me/settings/delegates` — Gmail 자동 전달 설정, 전달 주소, 메일 위임<br>`https://gmail.googleapis.com/gmail/v1/users/me/settings/forwardingAddresses` — Gmail 자동 전달 설정, 전달 주소, 메일 위임<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/identities` — CseIdentity<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/keypairs` — CseKeyPair<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/filters` — Filter<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs/{sendAsEmail}/smimeInfo` — SmimeInfo<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs` — SendAs |
| `script.deployments.readonly` | `GW-11` | `https://script.googleapis.com/v1/projects/{sc_id}/deployments` — Apps Script 배포 (executeAs·access) |
| `script.processes` | `GW-09`, `GW-13`, `GW-16` | `https://script.googleapis.com/v1/processes` — Apps Script 프로젝트·코드 지문·실행 이력 |
| `script.projects.readonly` | `GW-09`, `GW-12` | `https://script.googleapis.com/v1/projects/{sc_id}` — Apps Script 프로젝트·코드 지문·실행 이력<br>`https://script.googleapis.com/v1/projects/{sc_id}/content` — Apps Script 프로젝트·코드 지문·실행 이력<br>`https://script.googleapis.com/v1/projects/{sc_id}/versions` — Apps Script 버전·버전별 매니페스트 |

## Salesforce

손으로 짠 호출 14개, 카탈로그 504개(객체 목록 `/sobjects` 1개, 객체마다 같은 주소 `/query` 로 부르는 SOQL 조회 503개).

OAuth scope `api` ✏️ 하나로 모든 호출이 나간다. 실제로 읽히는 범위는 로그인 계정의 프로필·권한 집합(`API Enabled`, `View Setup and Configuration`, `View All Users`, `View Roles and Role Hierarchy`, `View All Profiles`, `View All Data`)이 정한다.

**호출과 API**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| `SF-01` | 조직과 SAML SSO 설정 | `/query` |
| `SF-02` | 사용자, SAML 로그인 이름, MFA 방식 | `/query` |
| `SF-03` | 프로필 | `/query` |
| `SF-04` | 권한 집합과 배정 | `/query` |
| `SF-05` | 역할 계층 | `/query` |
| `SF-06` | 공개 그룹, 큐와 회원 | `/query` |
| `SF-07` | Connected App 과 사용자 OAuth 승인 | `/query` |
| `SF-08` | Auth Provider 외부 인증 설정 | `/query` |
| `SF-09` | Flow 정의와 활성 버전 참조 | `/query`<br>`/tooling/query`<br>`/tooling/sobjects/Flow/{id}`<br>`/tooling/sobjects/WorkflowOutboundMessage/{id}` |
| `SF-10` | Named Credential 외부 목적지 | `/tooling/query` |
| `SF-11` | 앱별 탭 구성 | `/query` |
| `SF-12` | Flow 버전 | `/query` |
| `SF-90` | 설정 감사 기록 | `/query` |
| `SFS-01` | Health Check 점수와 항목별 위험 등급 | `/tooling/query` |

## Atlassian

손으로 짠 호출 19개, 카탈로그 API 42개.

사이트 API 토큰은 scope 가 없고 발급 계정 권한을 그대로 쓴다. 아래 권한 열은 Atlassian 명세가 그 주소에 요구하는 계정 권한 또는 조직 API 키 범위다. OAuth(3LO) scope 는 `saas-adapter-scopes.md` 에 있다.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `사이트 API 토큰` | 카탈로그 | `/admin-key` — AdminKeyResponse<br>`/rest/agile/1.0/board` — board<br>`/rest/agile/1.0/board/{boardId}/configuration`<br>`/rest/agile/1.0/board/{boardId}/quickfilter` — quickfilter<br>`/rest/api/3/applicationrole` — ApplicationRole<br>`/rest/api/3/classification-levels` — DataClassificationTagBean<br>`/rest/api/3/configuration/timetracking/list` — TimeTrackingProvider<br>`/rest/api/3/dashboard` — Dashboard<br>`/rest/api/3/fieldconfigurationscheme` — fieldconfigurationscheme<br>`/rest/api/3/issuesecurityschemes/level` — SecurityLevel<br>`/rest/api/3/issuesecurityschemes/level/member` — SecurityLevelMember<br>`/rest/api/3/issuetypescreenscheme` — issuetypescreenscheme<br>`/rest/api/3/issuetypescreenscheme/{issueTypeScreenSchemeId}/project` — ProjectDetails<br>`/rest/api/3/notificationscheme` — NotificationScheme<br>`/rest/api/3/permissions` — Permissions<br>`/rest/api/3/plans/plan` — GetPlanResponse<br>`/rest/api/3/plans/plan/{planId}/team` — GetTeamResponseForPage<br>`/rest/api/3/priorityscheme` — priorityscheme<br>`/rest/api/3/project/{projectIdOrKey}/components` — ProjectComponent<br>`/rest/api/3/project/{projectIdOrKey}/features` — features<br>`/rest/api/3/project/{projectIdOrKey}/statuses` — IssueTypeWithStatus<br>`/rest/api/3/project/{projectIdOrKey}/versions` — Version<br>`/rest/api/3/project/{projectKeyOrId}/issuesecuritylevelscheme` — SecurityScheme<br>`/rest/api/3/projectCategory` — ProjectCategory<br>`/rest/api/3/screens` — screens<br>`/rest/api/3/screens/{screenId}/tabs` — tabs<br>`/rest/api/3/uiModifications` — uiModifications<br>`/rest/api/3/webhook` — Webhook<br>`/rest/api/3/workflows/defaultEditor` — DefaultWorkflowEditorResponse<br>`/rest/api/3/workflowscheme` — WorkflowScheme<br>`/rest/api/3/workflowscheme/{id}/default` — DefaultWorkflow<br>`/rest/servicedeskapi/info` — SoftwareInfoDTO<br>`/space-roles` — space-roles<br>`/wiki/rest/api/settings/systemInfo` — SystemInfoEntity<br>`/wiki/rest/api/template/blueprint` — ContentTemplate<br>`/wiki/rest/api/user/{userId}/property`<br>`/wiki/rest/api/user/current` — space, version |
| `스페이스 보기 권한` | `CF-02` | `/wiki/api/v2/spaces/{s_id}/permissions` — Confluence 스페이스 권한 |
| `조직 API 키` | 카탈로그 | `/orgs/{orgId}/oauth-clients` — OAuthClient<br>`/orgs/{orgId}/service-accounts` — service-accounts<br>`/v1/orgs` — Org<br>`/v1/orgs/{orgId}/domains` — Domain<br>`/v1/orgs/{orgId}/policies` — Policy |
| `조직 API 키 · read:directories:admin` | `AT-02`, `AT-03` | `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories` — 조직 디렉터리와 조직 사용자<br>`https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users` — 조직 디렉터리와 조직 사용자<br>`https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users/{accountId}/role-assignments` — 조직 사용자 역할 배정 |
| `조직 API 키 · read:events:admin` | `AT-90` | `https://api.atlassian.com/admin/v1/orgs/{orgId}/events` — Atlassian 조직 감사 기록(Guard) |
| `조직 API 키 · read:groups:admin` | `AT-04` | `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/groups` — 조직 그룹 |
| `Administer Jira (전역)` | `JI-11`, `JI-90` | `/rest/api/3/workflow/search` — 워크플로와 워크플로별 편집 규칙<br>`/rest/api/3/auditing/record` — Jira 감사 기록 |
| `Administer Jira (전역) 또는 Administer Projects (프로젝트)` | `JI-06` | `/rest/api/3/project/{p_id}/permissionscheme` — 권한 스킴과 프로젝트별 스킴 |
| `Administer Jira (전체 워크플로) 또는 Administer Projects (프로젝트 범위 워크플로)` | `JI-11` | `/rest/api/3/workflows/capabilities` — 워크플로와 워크플로별 편집 규칙 |
| `Administer Projects (프로젝트) 또는 Administer Jira (전역)` | `JI-05` | `/rest/api/3/project/{p_id}/role` — 프로젝트 역할과 구성원<br>`/rest/api/3/project/{p_id}/role/{roleId}` — 프로젝트 역할과 구성원 |
| `Browse Projects·Administer Projects (프로젝트) 또는 Administer Jira (전역) 이 있는 프로젝트만 반환` | `JI-04` | `/rest/api/3/project/search` — 프로젝트 |
| `Browse users and groups (전역)` | `JI-02`, `JI-03` | `/rest/api/3/users/search` — Jira 사용자<br>`/rest/api/3/group/bulk` — 그룹과 회원 |
| `Browse users and groups (전역) 또는 Administer Jira (전역)` | `JI-03` | `/rest/api/3/group/member` — 그룹과 회원 |
| `Confluence 사이트 접근 (Can use)` | `CF-03` | `/wiki/rest/api/user/memberof` — Confluence 사용자별 소속 그룹 |
| `Confluence 사이트 접근 (Can use), 볼 수 있는 스페이스만 반환` | `CF-01` | `/wiki/api/v2/spaces` — Confluence 스페이스 |
| `Confluence Administrator (전역)` | `CF-90` | `/wiki/rest/api/audit` — Confluence 감사 기록 |
| `Jira 접근 권한` | `JI-06` | `/rest/api/3/permissionscheme` — 권한 스킴과 프로젝트별 스킴 |

**문서에 개별 권한이 없는 호출**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| `AT-01` | Jira 사이트 정보 | `/rest/api/3/serverInfo` |
| `CF-10` | Confluence Automation 규칙 목록·정의 참조 | `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>`https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}`<br>`{site}/_edge/tenant_info (cloudId 조회)` |
| `JI-07` | 필터와 공유 | `/rest/api/3/filter/search` |
| `JI-10` | Jira Automation 규칙 목록·정의 참조 | `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>`https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}`<br>`{site}/_edge/tenant_info (cloudId 조회)` |

## Gemini Enterprise

손으로 짠 호출 7개.

OAuth scope `cloud-platform` ✏️ 하나로 모든 호출이 나간다. 실제로 읽히는 범위는 동의 계정의 IAM 역할이 정한다. 역할 이름은 문서에 없다.

**호출과 API**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| `GCP-01` | 프로젝트와 IAM 명단 | `https://cloudasset.googleapis.com/v1/{scope}/effectiveIamPolicies:batchGet`<br>`https://cloudresourcemanager.googleapis.com/v3/folders/{id}`<br>`https://cloudresourcemanager.googleapis.com/v3/projects/{id}`<br>`https://cloudresourcemanager.googleapis.com/v3/projects:search` |
| `GCP-02` | IAM: 역할, 서비스 계정, 풀, OAuth 클라이언트 | `https://iam.googleapis.com/v1/{name} (roles)`<br>`https://iam.googleapis.com/v1/{parent}/credentials`<br>`https://iam.googleapis.com/v1/{parent}/keys`<br>`https://iam.googleapis.com/v1/{parent}/oauthClients`<br>`https://iam.googleapis.com/v1/{parent}/providers`<br>`https://iam.googleapis.com/v1/{parent}/roles`<br>`https://iam.googleapis.com/v1/{parent}/scimTenants`<br>`https://iam.googleapis.com/v1/{parent}/serviceAccounts`<br>`https://iam.googleapis.com/v1/{parent}/tokens`<br>`https://iam.googleapis.com/v1/{parent}/workforcePools`<br>`https://iam.googleapis.com/v1/{parent}/workloadIdentityPools` |
| `GCP-03` | Gemini Enterprise (Discovery Engine) | `https://discoveryengine.googleapis.com/v1alpha/{name} (billing_account_license_configs)`<br>`https://discoveryengine.googleapis.com/v1alpha/{name} (notebook_sources)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/aclConfig (acl_config)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/agents`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolveExperiments`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolvePrograms`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/assistants`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/authorizations`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/branches`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/cannedQueries`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/cmekConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/collections`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/controls`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/conversations`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/customModels`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/dataConnector (data_connector)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/dataStores`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/documents`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/engines`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/files`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/identityMappingStores`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/licenseConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/notebooks:listRecentlyViewed`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQueries`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQuerySets`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/schemas`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/servingConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sessions`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/siteSearchEngine/targetSites`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/userLicenses`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/userStores/default_user_store (user_store)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/widgetConfigs/default_search_widget_config (widget_config)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy (agent_iam)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy (engine_iam)` |
| `GCP-04` | Agent Registry | `https://agentregistry.googleapis.com/v1/{parent}/agents`<br>`https://agentregistry.googleapis.com/v1/{parent}/aiApplications`<br>`https://agentregistry.googleapis.com/v1/{parent}/bindings`<br>`https://agentregistry.googleapis.com/v1/{parent}/endpoints`<br>`https://agentregistry.googleapis.com/v1/{parent}/locations`<br>`https://agentregistry.googleapis.com/v1/{parent}/mcpServers`<br>`https://agentregistry.googleapis.com/v1/{parent}/services` |
| `GCP-05` | Agent Identity | `https://agentidentity.googleapis.com/v1/{parent}/authProviders`<br>`https://agentidentity.googleapis.com/v1/{parent}/authorizations`<br>`https://agentidentity.googleapis.com/v1/{parent}/locations` |
| `GCP-06` | Agent Platform reasoningEngines | `https://{region}-aiplatform.googleapis.com/v1/{parent}/memories`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/reasoningEngines`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/revisions`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentSnapshots`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentTemplates`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironments`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sessions` |
| `GCP-07` | Gemini Enterprise 감사 로그 (Cloud Logging) | `POST https://logging.googleapis.com/v2/entries:list` |

## 1Password

손으로 짠 호출 3개.

`OP-01`, `OP-02` 는 서비스 계정 토큰(금고마다 `Read Items`), `OP-03` 은 Events Reporting 토큰으로 부른다.

**호출과 API**

| 호출 | 읽는 것 | API |
| :--- | :--- | :--- |
| `OP-01` | 계정, 사용자, 그룹, 그룹 멤버십 | `op group list`<br>`op group user list {group}`<br>`op user list`<br>`op whoami` |
| `OP-02` | 금고, 금고 권한, 항목 메타 | `op item list --vault {vault} --include-archive`<br>`op vault list`<br>`vaults.get({vault}, accessors)` |
| `OP-03` | 감사 이벤트 (Events API v3 beta) | `https://events.1password.com/api/v3/auditevents` |

## Microsoft 365

손으로 짠 호출 34개.

Microsoft Graph 26종과 Office 365 Management APIs 3종을 부여한다(`ActivityFeed.Read`, `ActivityFeed.ReadDlp`, `ServiceHealth.Read`). 한 API 를 여러 권한으로 읽을 수 있으면 그 권한들에 모두 나온다. `ActivityFeed.ReadDlp`, `ServiceHealth.Read` 는 수집 코드가 쓰는 곳을 찾지 못했다.

| 권한 | 호출 | API |
| :--- | :--- | :--- |
| `AdministrativeUnit.Read.All` | `M365-09` | `/directory/administrativeUnits` — AdministrativeUnits (members)<br>`/directory/administrativeUnits/{au_id}/members` — AdministrativeUnits (members) |
| `Application.Read.All` | `M365-05`, `M365-06`, `M365-24` | `/applications` — Applications (owners, federatedIdentityCredentials)<br>`/applications/{aid}/owners` — Applications (owners, federatedIdentityCredentials)<br>`/applications/{aid}/federatedIdentityCredentials` — Applications (owners, federatedIdentityCredentials)<br>`/servicePrincipals` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/servicePrincipals/{spid}/appRoleAssignedTo` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/servicePrincipals/{spid}/appRoleAssignments` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/policies/tokenLifetimePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/tokenIssuancePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/claimsMappingPolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` — Application token and sign-in policies |
| `AuditLog.Read.All` | `M365-16`, `M365-17`, `M365-32` | `/auditLogs/signIns` — SignIn logs<br>`/auditLogs/directoryAudits` — Directory audit logs<br>`/reports/authenticationMethods/userRegistrationDetails` — Authentication method registration details |
| `BitlockerKey.ReadBasic.All` | `M365-31` | `/informationProtection/bitlocker/recoveryKeys` — BitLocker and LAPS metadata |
| `Channel.ReadBasic.All` | `M365-14` | `/teams/{tid}/channels` — Teams (details, channels, members) |
| `Device.Read.All` | `M365-12` | `/devices` — Devices |
| `DeviceLocalCredential.ReadBasic.All` | `M365-31` | `/directory/deviceLocalCredentials` — BitLocker and LAPS metadata |
| `Directory.Read.All` | `M365-01`, `M365-02`, `M365-03`, `M365-04`, `M365-05`, `M365-06`, `M365-07`, `M365-08`, `M365-09`, `M365-10`, `M365-12`, `M365-14`, `M365-17`, `M365-23`, `M365-24`, `M365-26`, `M365-30` | `/organization` — Organization<br>`/users` — Users<br>`/users/{uid}/licenseDetails` — User details (licenseDetails, manager, authentication methods)<br>`/users/{uid}/manager` — User details (licenseDetails, manager, authentication methods)<br>`/groups` — Groups (members, owners)<br>`/groups/{gid}/members` — Groups (members, owners)<br>`/groups/{gid}/owners` — Groups (members, owners)<br>`/applications` — Applications (owners, federatedIdentityCredentials)<br>`/applications/{aid}/owners` — Applications (owners, federatedIdentityCredentials)<br>`/servicePrincipals` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/servicePrincipals/{spid}/appRoleAssignedTo` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/servicePrincipals/{spid}/appRoleAssignments` — ServicePrincipals (appRoleAssignedTo, appRoleAssignments)<br>`/oauth2PermissionGrants` — OAuth2PermissionGrants<br>`/directoryRoles` — Directory Roles and Assignments<br>`/roleManagement/directory/roleAssignments` — Directory Roles and Assignments<br>`/roleManagement/directory/roleDefinitions` — Directory Roles and Assignments<br>`/directory/administrativeUnits` — AdministrativeUnits (members)<br>`/directory/administrativeUnits/{au_id}/members` — AdministrativeUnits (members)<br>`/domains` — Licenses and Domains<br>`/subscribedSkus` — Licenses and Domains<br>`/devices` — Devices<br>`/groups (Team 인 그룹만 걸러 팀 목록으로 씀)` — Teams (details, channels, members)<br>`/teams/{tid}` — Teams (details, channels, members)<br>`/teams/{tid}/channels` — Teams (details, channels, members)<br>`/auditLogs/directoryAudits` — Directory audit logs<br>`/policies/adminConsentRequestPolicy` — Tenant authorization and authentication policies<br>`/policies/permissionGrantPolicies/{pid}/excludes` — Tenant authorization and authentication policies<br>`/policies/permissionGrantPolicies/{pid}/includes` — Tenant authorization and authentication policies<br>`/policies/tokenLifetimePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/tokenIssuancePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/claimsMappingPolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/teams/{tid}/installedApps` — Teams apps and resource-specific consent<br>`/groupSettings` — Directory group settings |
| `Domain.Read.All` | `M365-10` | `/domains` — Licenses and Domains |
| `ExternalConnection.Read.All` | `M365-27` | `/external/connections` — Graph connectors |
| `Files.Read.All` | `M365-13`, `M365-15` | `/sites/{s_id}/drives` — SharePoint sites and drives<br>`/drives/{driveId}/items/{item_id}/children` — Drive items and sharing permissions<br>`/drives/{driveId}/items/{item_id}/permissions` — Drive items and sharing permissions<br>`/users/{u_id}/drive` — Drive items and sharing permissions |
| `Group.Read.All` | `M365-04`, `M365-14`, `M365-26`, `M365-30` | `/groups` — Groups (members, owners)<br>`/groups/{gid}/members` — Groups (members, owners)<br>`/groups/{gid}/owners` — Groups (members, owners)<br>`/groups (Team 인 그룹만 걸러 팀 목록으로 씀)` — Teams (details, channels, members)<br>`/teams/{tid}` — Teams (details, channels, members)<br>`/teams/{tid}/channels` — Teams (details, channels, members)<br>`/teams/{tid}/installedApps` — Teams apps and resource-specific consent<br>`/groupSettings` — Directory group settings |
| `MailboxSettings.Read` | `M365-29` | `/users/{uid}/mailFolders/inbox/messageRules` — Mailbox rules and settings<br>`/users/{uid}/mailboxSettings` — Mailbox rules and settings |
| `OnPremDirectorySynchronization.Read.All` | `M365-21` | `/directory/onPremisesSynchronization` — Directory synchronization |
| `Organization.Read.All` | `M365-01`, `M365-10`, `M365-25` | `/organization` — Organization<br>`/subscribedSkus` — Licenses and Domains<br>`/organization/{tenantId}/certificateBasedAuthConfiguration` — Domain federation and certificate-based auth |
| `Policy.Read.All` | `M365-11`, `M365-19`, `M365-23`, `M365-24` | `/identity/conditionalAccess/namedLocations` — ConditionalAccess (policies, namedLocations)<br>`/identity/conditionalAccess/policies` — ConditionalAccess (policies, namedLocations)<br>`/policies/crossTenantAccessPolicy` — Cross-tenant access policy<br>`/policies/crossTenantAccessPolicy/default` — Cross-tenant access policy<br>`/policies/crossTenantAccessPolicy/partners` — Cross-tenant access policy<br>`/policies/crossTenantAccessPolicy/partners/{tenantId}/identitySynchronization` — Cross-tenant access policy<br>`/policies/adminConsentRequestPolicy` — Tenant authorization and authentication policies<br>`/policies/authenticationMethodsPolicy` — Tenant authorization and authentication policies<br>`/policies/authorizationPolicy` — Tenant authorization and authentication policies<br>`/policies/identitySecurityDefaultsEnforcementPolicy` — Tenant authorization and authentication policies<br>`/policies/tokenLifetimePolicies` — Application token and sign-in policies<br>`/policies/tokenIssuancePolicies` — Application token and sign-in policies<br>`/policies/claimsMappingPolicies` — Application token and sign-in policies<br>`/policies/homeRealmDiscoveryPolicies` — Application token and sign-in policies<br>`/policies/activityBasedTimeoutPolicies` — Application token and sign-in policies<br>`/policies/tokenLifetimePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/tokenIssuancePolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/claimsMappingPolicies/{id}/appliesTo` — Application token and sign-in policies<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` — Application token and sign-in policies |
| `Policy.Read.PermissionGrant` | `M365-23` | `/policies/permissionGrantPolicies` — Tenant authorization and authentication policies<br>`/policies/permissionGrantPolicies/{pid}/excludes` — Tenant authorization and authentication policies<br>`/policies/permissionGrantPolicies/{pid}/includes` — Tenant authorization and authentication policies |
| `RoleManagement.Read.All` | `M365-08`, `M365-22` | `/roleManagement/directory/roleDefinitions` — Directory Roles and Assignments<br>`/roleManagement/directory/roleEligibilitySchedules` — Directory Roles and Assignments<br>`/policies/roleManagementPolicies` — Role management policies<br>`/policies/roleManagementPolicyAssignments` — Role management policies |
| `SecurityAlert.Read.All` | `M365-18` | `/security/alerts_v2` — Security alerts and incidents |
| `SecurityIncident.Read.All` | `M365-18` | `/security/incidents` — Security alerts and incidents |
| `SharePointTenantSettings.Read.All` | `M365-28` | `/admin/sharepoint/settings` — SharePoint tenant settings |
| `Sites.Read.All` | `M365-13`, `M365-15` | `/sites/getAllSites` — SharePoint sites and drives<br>`/sites/{s_id}/drives` — SharePoint sites and drives<br>`/drives/{driveId}/items/{item_id}/children` — Drive items and sharing permissions<br>`/drives/{driveId}/items/{item_id}/permissions` — Drive items and sharing permissions<br>`/users/{u_id}/drive` — Drive items and sharing permissions |
| `Team.ReadBasic.All` | `M365-14` | `/teams/{tid}` — Teams (details, channels, members) |
| `TeamMember.Read.All` | `M365-14` | `/teams/{tid}/members` — Teams (details, channels, members) |
| `User.Read.All` | `M365-01`, `M365-02`, `M365-03` | `/organization` — Organization<br>`/users` — Users<br>`/users/{uid}/licenseDetails` — User details (licenseDetails, manager, authentication methods)<br>`/users/{uid}/manager` — User details (licenseDetails, manager, authentication methods) |
| `UserAuthenticationMethod.Read.All` | `M365-03` | `/users/{uid}/authentication/methods` — User details (licenseDetails, manager, authentication methods) |
| `ActivityFeed.Read` | `M365-33` | `https://manage.office.com/api/v1.0/{tenantId}/activity/feed/subscriptions/content` — Unified audit log (Management Activity API)<br>`응답의 contentUri (https://manage.office.com/...)` — Unified audit log (Management Activity API) |

## AWS


화면의 [최소 권한 정책 복사]로 고른 묶음의 IAM action 이 담긴 정책을 받는다.

| 묶음 | 기본 | 호출 | IAM action |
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
