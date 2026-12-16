# SaaS별 권한과 수집 API

[saas-adapter-scopes.md](saas-adapter-scopes.md) 의 표를 권한 기준으로 다시 묶은 목록이다. 연결 방법, 권한의 출처, 확인하지 못한 항목은 그 문서에 있다.

- 권한 하나에 그 권한으로 부르는 호출과 API 를 모았다. 「카탈로그」는 `api-list.jsonl` 승인 항목(`RG-`) 호출이다.
- ✏️ 는 쓰기가 포함된 권한이다. 수집기는 GET 과 허용된 읽기용 POST 만 보낸다.
- 주소 앞의 `GET` 은 뺐다. GET 이 아닌 것만 방식을 적었다.
- 설명 열은 그 호출들이 읽는 것이다. 카탈로그 API 는 `api-list.jsonl` 의 객체 종류 이름(`object_types`)이다. 그 값이 이름이 아니면 응답 필드 이름이나 주소 끝 마디를 적었다.

## GitHub

조직 감사 로그(`GH-17`, `/orgs/{org}/audit-log`)는 GitHub Enterprise Cloud 조직에서만 된다.

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `Enterprise Custom enterprise roles: read` | 카탈로그 | `/enterprises/{enterprise}/enterprise-roles` | enterprise-role |
| `Enterprise Enterprise AI controls: read` | 카탈로그 | `/enterprises/{enterprise}/copilot/custom-agents/source` | custom-agents |
| `Enterprise Enterprise billing: read` | 카탈로그 | `/enterprises/{enterprise}/settings/billing/budgets` | get-budget |
| `Enterprise Enterprise bypass requests: read` | 카탈로그 | `/enterprises/{enterprise}/bypass-requests/push-rules` | push-rule-bypass-request |
| `Enterprise Enterprise Licensing: read` | 카탈로그 | `/enterprises/{enterprise}/visual-studio-subscriptions` | visual-studio-subscriptions |
| `Enterprise Enterprise organization installations: read` | 카탈로그 | `/enterprises/{enterprise}/apps/organizations/{org}/installations` | installations |
| `Enterprise Enterprise SCIM: read` | 카탈로그 | `/scim/v2/enterprises/{enterprise}/Groups` | Groups |
| `Organization Administration: read` | `GH-14`, `GH-17`, `GH-22`, `GHS-01`, `GHS-02` | `/orgs/{org}/installations`<br>`/orgs/{org}/audit-log`<br>`/orgs/{org}/credential-authorizations`<br>`/orgs/{org}/actions/permissions`<br>`/orgs/{org}/actions/permissions/workflow` | App 설치, 조직 감사 로그, SAML 자격증명 승인, 조직 Actions 권한, 조직 워크플로 기본 권한 |
| `Organization Administration: read + Organization Custom repository roles: read` | `GH-07` | `/orgs/{org}/custom-repository-roles` | 조직 사용자 정의 저장소 역할 |
| `Organization Administration: write` ✏️ | `GH-08`, 카탈로그 | `/orgs/{org}/rulesets`<br>`/orgs/{org}/rulesets/{s_id}`<br>`/orgs/{org}/rulesets/rule-suites` | 룰셋, rule-suite |
| `Organization Campaigns: read` | 카탈로그 | `/orgs/{org}/campaigns` | campaign-summary |
| `Organization Copilot Spaces: read` | 카탈로그 | `/orgs/{org}/copilot-spaces/{space_number}/resources`<br>`/orgs/{org}/copilot-spaces` | copilot-space-resource, copilot-space |
| `Organization Custom organization roles: read` | `GH-27` | `/orgs/{org}/organization-roles` | 조직 역할과 배정 |
| `Organization Custom properties: read` | `GH-90` | `/orgs/{org}/properties/schema` | 존재 확인 |
| `Organization GitHub Copilot Business: read` | 카탈로그 | `/orgs/{org}/copilot-spaces/{space_number}/collaborators` | {}_2 |
| `Organization Issue Fields: read` | 카탈로그 | `/orgs/{org}/issue-fields` | issue-fields |
| `Organization Issue Types: read` | 카탈로그 | `/orgs/{org}/issue-types` | issue-types |
| `Organization Members: read` | `GH-02`, `GH-04`, `GH-27`, `GH-29`, `GH-35`, 카탈로그 | `/orgs/{org}/members`<br>`/orgs/{org}/teams`<br>`/orgs/{org}/teams/{slug}/members`<br>`/orgs/{org}/teams/{slug}/repos`<br>`/orgs/{org}/organization-roles/{role_id}/teams`<br>`/orgs/{org}/organization-roles/{role_id}/users`<br>`/orgs/{org}/invitations`<br>`/orgs/{org}/outside_collaborators`<br>`/scim/v2/organizations/{org}/Users` | 조직 멤버, 팀·팀 멤버·팀 저장소, 조직 역할과 배정, 조직 초대, 외부 협력자, Users |
| `Organization Members: write` ✏️ | `GH-28` | `/orgs/{org}/external-group/{group_id}`<br>`/orgs/{org}/external-groups` | 외부 그룹 |
| `Organization Organization codespaces secrets: read` | `GH-90`, 카탈로그 | `/orgs/{org}/codespaces/secrets` | 존재 확인 (수집하지 않는 종류) |
| `Organization Organization dependabot secrets: read` | `GH-25` | `/orgs/{org}/dependabot/secrets`<br>`/orgs/{org}/dependabot/secrets/{name}/repositories` | Actions, Dependabot 비밀값 |
| `Organization Organization dismissal requests for code scanning: read` | 카탈로그 | `/orgs/{org}/dismissal-requests/code-scanning` | code-scanning-alert-dismissal-request |
| `Organization Organization dismissal requests for Dependabot: read` | 카탈로그 | `/orgs/{org}/dismissal-requests/dependabot` | dependabot-alert-dismissal-request |
| `Organization Organization private registries: read` | `GH-90` | `/orgs/{org}/private-registries` | 존재 확인 |
| `Organization Personal access token requests: read` | `GH-13` | `/orgs/{org}/personal-access-token-requests` | PAT 승인·요청 |
| `Organization Personal access tokens: read` | `GH-13` | `/orgs/{org}/personal-access-tokens`<br>`/orgs/{org}/personal-access-tokens/{g_id}/repositories` | PAT 승인·요청 |
| `Organization Projects: read` | 카탈로그 | `/orgs/{org}/projectsV2/{project_number}/fields`<br>`/orgs/{org}/projectsV2/{project_number}/items`<br>`/orgs/{org}/projectsV2` | projects-v2-field, projects-v2-item-with-content, projects-v2 |
| `Organization Secrets: read` | `GH-25` | `/orgs/{org}/actions/secrets`<br>`/orgs/{org}/actions/secrets/{name}/repositories` | Actions, Dependabot 비밀값 |
| `Organization Self-hosted runners: read` | `GH-32` | `/orgs/{org}/actions/runner-groups`<br>`/orgs/{org}/actions/runner-groups/{g_id}/repositories`<br>`/orgs/{org}/actions/runner-groups/{g_id}/runners` | 자체 호스팅 러너, 러너 그룹 |
| `Organization Variables: read` | `GH-34`, 카탈로그 | `/orgs/{org}/actions/variables` | Actions 변수 메타데이터 (값은 지문으로만) |
| `Organization Webhooks: read` | `GH-15` | `/orgs/{org}/hooks` | 웹훅 |
| `Repository Actions: read` | `GH-10`, `GH-24`, `GH-30`, `GH-34`, 카탈로그 | `/repos/{org}/{repo}/actions/workflows`<br>`/repos/{org}/{repo}/environments`<br>`/repos/{org}/{repo}/environments/{environment}`<br>`/repos/{org}/{repo}/environments/{environment}/deployment-branch-policies`<br>`/repos/{org}/{repo}/environments/{environment}/deployment_protection_rules`<br>`/repos/{owner}/{repo}/actions/artifacts`<br>`/repos/{owner}/{repo}/actions/caches` | 워크플로 목록·정의 메타데이터, 배포 환경, 배포 브랜치 정책, 배포 보호 규칙, artifact, caches |
| `Repository Administration: read` | `GH-09`, `GH-26`, `GHS-05`, 카탈로그 | `/repos/{org}/{repo}/branches/{default_branch}/protection`<br>`/repos/{org}/{repo}/keys`<br>`/repos/{org}/{repo}/code-scanning/default-setup`<br>`/repos/{owner}/{repo}/autolinks`<br>`/repos/{owner}/{repo}/branches/{branch}/protection/required_status_checks`<br>`/repos/{owner}/{repo}/immutable-releases` | 기본 브랜치 보호 규칙, 배포 키, 저장소 코드 스캐닝 기본 설정, autolink, status-check-policy, check-immutable-releases |
| `Repository Administration: read + User Private repository invitations: read` | `GH-90` | `/repos/{org}/{repo}/invitations` | 존재 확인 |
| `Repository Code quality: read` | 카탈로그 | `/repos/{owner}/{repo}/code-quality/findings` | code-quality-finding |
| `Repository Codespaces secrets: write` ✏️ | 카탈로그 | `/repos/{owner}/{repo}/codespaces/secrets` | repo-codespaces-secret |
| `Repository Contents: read` | `GH-10`, `GH-11`, `GH-90`, 카탈로그 | `/repos/{org}/{repo}/commits/{default_branch}`<br>`/repos/{org}/{repo}/contents/{filePath}`<br>`/repos/{org}/{repo}/commits`<br>`/repos/{org}/{repo}/commits/{sha}`<br>`/repos/{org}/{repo}/releases`<br>`/repos/{owner}/{repo}/branches`<br>`/repos/{owner}/{repo}/code-scanning/codeql/databases` | 워크플로 목록·정의 메타데이터, 커밋, 존재 확인, branch-protection, branch-with-protection, code-scanning-codeql-database |
| `Repository Contents: read + Repository Pull requests: read` | `GH-12` | `/repos/{org}/{repo}/pulls/{number}` | Pull Request |
| `Repository Dependabot alerts: read` | 카탈로그 | `/repos/{owner}/{repo}/dependabot/alerts` | dependabot-alert |
| `Repository Dependabot secrets: read` | `GH-25` | `/repos/{org}/{repo}/dependabot/secrets` | Actions, Dependabot 비밀값 |
| `Repository Deployments: read` | 카탈로그 | `/repos/{owner}/{repo}/deployments` | deployment |
| `Repository Environments: read` | `GH-25`, `GH-34` | `/repos/{org}/{repo}/environments/{environment}/secrets`<br>`/repos/{org}/{repo}/environments/{environment}/variables` | Actions, Dependabot 비밀값, Actions 변수 메타데이터 |
| `Repository Issues: read + Repository Pull requests: read` | `GH-12` | `/repos/{org}/{repo}/issues/{number}/timeline` | Pull Request |
| `Repository Metadata: read` | `GH-05`, `GH-06`, `GH-08`, `GHS-03`, `GHS-04` | `/orgs/{org}/repos`<br>`/repos/{org}/{repo}`<br>`/repos/{org}/{repo}/collaborators`<br>`/repos/{org}/{repo}/rulesets`<br>`/repos/{org}/{repo}/rulesets/{s_id}`<br>`/repos/{org}/{repo}/rules/branches/{default_branch}` | 저장소, 저장소 직접 협업자, 룰셋, 기본 브랜치에 적용되는 규칙 |
| `Repository Pull requests: read` | `GH-12`, 카탈로그 | `/repos/{org}/{repo}/pulls`<br>`/repos/{org}/{repo}/pulls/{number}/reviews`<br>`/repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers`<br>`/repos/{owner}/{repo}/pulls/{pull_number}/reviews`<br>`/repos/{owner}/{repo}/stacks/{stack_number}`<br>`/repos/{owner}/{repo}/stacks` | Pull Request, pull-request-review-request, pull-request-review, pull-request-stack-pull-request.base.repo, stacks |
| `Repository Repository security advisories: write` ✏️ | 카탈로그 | `/orgs/{org}/security-advisories` | repository-advisory |
| `Repository Secrets: read` | `GH-25` | `/repos/{org}/{repo}/actions/secrets` | Actions, Dependabot 비밀값 |
| `Repository Variables: read` | `GH-34`, 카탈로그 | `/repos/{org}/{repo}/actions/variables`<br>`/repos/{owner}/{repo}/actions/organization-variables` | Actions 변수 메타데이터, actions-variable |
| `Repository Webhooks: read` | `GH-15` | `/repos/{org}/{repo}/hooks` | 웹훅 |

**문서에 개별 권한이 없는 호출**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| `GH-01` | `/orgs/{org}` | Organization |
| `GH-03` | `/users/{login}` | 사용자 보강 |
| `GH-12` | `POST /graphql` | Pull Request 병합 여부·병합자, 리뷰 |
| `GH-14` | `/apps/{slug}` | App 설치 |
| `GH-19` | `/enterprises/{enterprise}/audit-log` | 엔터프라이즈 감사 로그 |
| `GH-20` | `POST /graphql` | 엔터프라이즈 SAML 외부 신원 |
| `GH-21` | `POST /graphql` | 검증 도메인 이메일 |
| `GH-23` | `POST /graphql` | Enterprise |
| `GH-31` | `POST /graphql` | IP 허용 목록, 조직 SAML IdP, 검증 도메인 |
| `GH-33` | `/orgs/{org}/packages` | 패키지 |
| 카탈로그 | `/agents/repos/{owner}/{repo}/automations` | automations |
| 카탈로그 | `/enterprises/{enterprise}/actions/hosted-runners/images/custom/{image_definition_id}/versions` | actions-hosted-runner-custom-image-version |
| 카탈로그 | `/enterprises/{enterprise}/actions/hosted-runners/images/custom` | actions-hosted-runner-custom-image |
| 카탈로그 | `/enterprises/{enterprise}/actions/hosted-runners` | actions-hosted-runner |
| 카탈로그 | `/enterprises/{enterprise}/actions/oidc/customization/properties/repo` | repo |
| 카탈로그 | `/enterprises/{enterprise}/actions/policies` | actions-policy |
| 카탈로그 | `/enterprises/{enterprise}/actions/runner-groups` | runner-groups-enterprise |
| 카탈로그 | `/enterprises/{enterprise}/announcement` | announcement-banner, announcement |
| 카탈로그 | `/enterprises/{enterprise}/audit-log/streams` | get-audit-log-stream-config |
| 카탈로그 | `/enterprises/{enterprise}/bypass-requests/secret-scanning` | secret-scanning-bypass-request |
| 카탈로그 | `/enterprises/{enterprise}/code-scanning/alerts` | code-scanning-alert |
| 카탈로그 | `/enterprises/{enterprise}/code-security/configurations` | code-security-configuration |
| 카탈로그 | `/enterprises/{enterprise}/dismissal-requests/secret-scanning` | secret-scanning-dismissal-request |
| 카탈로그 | `/enterprises/{enterprise}/network-configurations` | network-configuration |
| 카탈로그 | `/enterprises/{enterprise}/secret-scanning/alerts` | secret-scanning-alert-with-metadata |
| 카탈로그 | `/enterprises/{enterprise}/secret-scanning/custom-patterns` | custom-patterns |

## Okta

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `okta.agentPools.read` | `OK-23` | `/api/v1/agentPools` | 에이전트 풀 |
| `okta.apiTokens.read` | `OK-16` | `/api/v1/api-tokens` | API 토큰 |
| `okta.appGrants.read` | 카탈로그 | `/api/v1/apps/{appId}/grants` | OAuth2ScopeConsentGrant |
| `okta.apps.read` | `OK-07`, `OK-08`, `OK-13`, 카탈로그 | `/api/v1/apps`<br>`/api/v1/apps/{a_id}/groups`<br>`/api/v1/apps/{a_id}/users`<br>`/.well-known/app-authenticator-configuration`<br>`/api/v1/apps/{a_id}/credentials/jwks`<br>`/oauth2/v1/clients`<br>`/api/v1/apps/{a_id}/group-push/mappings`<br>`/api/v1/apps/{appId}/connections/default`<br>`/api/v1/apps/{appId}/credentials/csrs`<br>`/api/v1/apps/{appId}/credentials/jwks`<br>`/api/v1/apps/{appId}/credentials/keys`<br>`/api/v1/apps/{appId}/cwo/connections`<br>`/api/v1/apps/{appId}/federated-claims` | 앱·앱 사용자·앱 그룹 배정, OAuth 클라이언트·앱 공개 키, Group Push 매핑, ProvisioningConnectionResponse, Csr, OAuth2ClientJsonEncryptionKeyResponse, OAuth2ClientJsonWebKeyECResponse, JsonWebKey, OrgCrossAppAccessConnection, FederatedClaimRequestBody |
| `okta.authenticators.read` | `OK-22`, 카탈로그 | `/api/v1/authenticators`<br>`/api/v1/authenticators/{a_id}/aaguids`<br>`/api/v1/authenticators/{authenticatorId}/methods` | 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역, AuthenticatorMethodBase |
| `okta.authorizationServers.read` | `OK-90`, 카탈로그 | `/api/v1/authorizationServers`<br>`/api/v1/authorizationServers/{authServerId}/claims`<br>`/api/v1/authorizationServers/{authServerId}/credentials/keys`<br>`/api/v1/authorizationServers/{authServerId}/policies/{policyId}/rules`<br>`/api/v1/authorizationServers/{authServerId}/policies`<br>`/api/v1/authorizationServers/{authServerId}/resourceservercredentials/keys`<br>`/api/v1/authorizationServers/{authServerId}/scopes` | 존재 확인, OAuth2Claim, AuthorizationServerJsonWebKey, AuthorizationServerPolicyRule, AuthorizationServerPolicy, OAuth2ResourceServerJsonWebKey, OAuth2Scope |
| `okta.behaviors.read` | `OK-90` | `/api/v1/behaviors` | 존재 확인 |
| `okta.brands.read` | 카탈로그 | `/api/v1/brands/{brandId}/themes`<br>`/api/v1/brands` | ThemeResponse, BrandWithEmbedded |
| `okta.captchas.read` | `OK-90` | `/api/v1/captchas` | 존재 확인 |
| `okta.clients.read` | `OK-08` | `/.well-known/app-authenticator-configuration`<br>`/api/v1/apps/{a_id}/credentials/jwks`<br>`/oauth2/v1/clients` | OAuth 클라이언트·앱 공개 키 |
| `okta.customTelephonyProvider.read` | 카탈로그 | `/api/v1/telephony-providers` | CustomTelephonyProviderCredentialResponse |
| `okta.deviceAssurance.read` | `OK-22` | `/api/v1/device-assurances` | 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.deviceIntegrations.read` | 카탈로그 | `/api/v1/device-integrations` | DeviceIntegrations |
| `okta.devicePostureChecks.read` | 카탈로그 | `/api/v1/device-posture-checks/default` | DevicePostureCheck |
| `okta.devices.read` | `OK-90`, 카탈로그 | `/api/v1/devices`<br>`/api/v1/devices/{deviceId}/os-accounts` | 존재 확인, AccountLinkedEnrollment, MacOSAccountProfile, OSAccountMacOS, WindowsOSAccountProfile |
| `okta.domains.read` | `OK-90` | `/api/v1/domains` | 존재 확인 |
| `okta.emailDomains.read` | `OK-90` | `/api/v1/email-domains` | 존재 확인 |
| `okta.emailServers.read` | `OK-21` | `/api/v1/email-servers` | 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |
| `okta.eventHooks.read` | `OK-17` | `/api/v1/eventHooks` | 이벤트 훅, 인라인 훅, 로그 스트림 |
| `okta.groups.read` | `OK-03`, `OK-11`, `OK-13`, 카탈로그 | `/api/v1/groups`<br>`/api/v1/groups/{g_id}/users`<br>`/api/v1/groups/rules`<br>`/api/v1/apps/{a_id}/group-push/mappings`<br>`/api/v1/groups/{groupId}/owners` | 그룹·그룹 멤버, 그룹 규칙, Group Push 매핑, owners |
| `okta.idps.read` | `OK-18`, `OK-20`, 카탈로그 | `/api/v1/idps`<br>`/api/v1/idps/credentials/keys`<br>`/api/v1/idps/{idpId}/credentials/csrs` | 외부 IdP, IdP 서명 키, IdPCsr |
| `okta.inlineHooks.read` | `OK-17`, 카탈로그 | `/api/v1/inlineHooks`<br>`/api/v1/hook-keys` | 이벤트 훅, 인라인 훅, 로그 스트림, HookKey |
| `okta.linkedObjects.read` | 카탈로그 | `/api/v1/meta/schemas/user/linkedObjects` | LinkedObject |
| `okta.logs.read` | `OK-12` | `/api/v1/logs` | System Log |
| `okta.logStreams.read` | `OK-17` | `/api/v1/logStreams` | 이벤트 훅, 인라인 훅, 로그 스트림 |
| `okta.networkZones.read` | `OK-22` | `/api/v1/zones` | 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.oauthIntegrations.read` | `OK-15` | `/integrations/api/v1/api-services`<br>`/integrations/api/v1/api-services/{inst_id}/credentials/secrets` | API 서비스 통합 인스턴스, 비밀값 |
| `okta.orgs.read` | `OK-01`, 카탈로그 | `/api/v1/org`<br>`/api/v1/org/privacy/oktaSupport/cases`<br>`/api/v1/org/settings/clientPrivilegesSetting`<br>`/attack-protection/api/v1/user-lockout-settings` | org, cases, ClientPrivilegesSetting, UserLockoutSettings |
| `okta.policies.read` | `OK-10`, 카탈로그 | `/api/v1/policies`<br>`/api/v1/policies/{p_id}/rules`<br>`/api/v1/policies/{policyId}/mappings` | 정책·정책 규칙, PolicyMapping |
| `okta.principalRateLimits.read` | 카탈로그 | `/api/v1/principal-rate-limits` | PrincipalRateLimitEntity |
| `okta.profileMappings.read` | `OK-19` | `/api/v1/mappings`<br>`/api/v1/mappings/{m_id}` | 프로필 매핑 |
| `okta.pushProviders.read` | `OK-90` | `/api/v1/push-providers` | 존재 확인 |
| `okta.rateLimits.read` | 카탈로그 | `/api/v1/rate-limit-settings/per-client` | PerClientRateLimitSettings |
| `okta.realmAssignments.read` | 카탈로그 | `/api/v1/realm-assignments` | RealmAssignment |
| `okta.realms.read` | `OK-90`, 카탈로그 | `/api/v1/realms` | 존재 확인 (수집하지 않는 종류) |
| `okta.roles.read` | `OK-05`, `OK-06`, 카탈로그 | `/api/v1/iam/resource-sets`<br>`/api/v1/iam/resource-sets/{s_id}/bindings`<br>`/api/v1/iam/resource-sets/{s_id}/resources`<br>`/api/v1/iam/roles`<br>`/api/v1/iam/roles/{r_id}/permissions`<br>`/api/v1/groups/{g_id}/roles`<br>`/api/v1/groups/{g_id}/roles/{r_id}/targets/groups`<br>`/api/v1/iam/assignees/users`<br>`/api/v1/users/{id}/roles`<br>`/api/v1/users/{id}/roles/{r_id}/targets/groups`<br>`/oauth2/v1/clients/{cid}/roles`<br>`/api/v1/iam/governance/bundles/{bundleId}/entitlements/{entitlementId}/values`<br>`/api/v1/iam/governance/bundles/{bundleId}/entitlements`<br>`/api/v1/iam/governance/bundles` | IAM 역할·리소스 세트, 관리자 역할 배정 (사용자·그룹·서비스 앱)과 대상 범위, EntitlementValue, BundleEntitlement, GovernanceBundle |
| `okta.schemas.read` | `OK-14`, 카탈로그 | `/api/v1/meta/schemas/user/default`<br>`/api/v1/meta/schemas/group/default` | 사용자 프로필 스키마, GroupSchema |
| `okta.securityEventsProviders.read` | `OK-21` | `/api/v1/security-events-providers` | 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |
| `okta.serviceAccounts.okta.read` | 카탈로그 | `/privileged-access/api/v1/okta-service-accounts` | OktaManagedUserAccountResponse |
| `okta.serviceAccounts.read` | 카탈로그 | `/privileged-access/api/v1/service-accounts` | AppServiceAccount |
| `okta.templates.read` | 카탈로그 | `/api/v1/brands/{brandId}/templates/email/{templateName}/customizations`<br>`/api/v1/brands/{brandId}/templates/email`<br>`/api/v1/templates/sms` | EmailCustomization, EmailTemplateResponse, SmsTemplate |
| `okta.threatInsights.read` | `OK-90` | `/api/v1/threats/configuration` | 존재 확인 |
| `okta.trustedOrigins.read` | `OK-22` | `/api/v1/trustedOrigins` | 인증기, 신뢰 출처, 기기 보증 정책, 네트워크 영역 |
| `okta.uischemas.read` | 카탈로그 | `/api/v1/meta/uischemas` | UISchemasResponseObject |
| `okta.users.read` | `OK-02`, `OK-04`, `OK-09`, 카탈로그 | `/api/v1/users`<br>`/api/v1/users/{u_id}/factors`<br>`/api/v1/users/{u_id}/clients`<br>`/api/v1/users/{u_id}/clients/{client_id}/tokens`<br>`/api/v1/org/factors/yubikey_token/tokens`<br>`/api/v1/users/{id}/appLinks`<br>`/api/v1/users/{userId}/authenticator-enrollments`<br>`/webauthn-registration/api/v1/users/{userId}/enrollments` | 사용자, 사용자 인증 수단, 사용자 위임 앱 토큰, UserFactorYubikeyOtpToken, AssignedAppLink, AuthenticatorEnrollment_2, enrollments |
| `okta.userTypes.read` | 카탈로그 | `/api/v1/meta/types/user` | UserType |
| `ssf.read` | `OK-21` | `/api/v1/ssf/stream` | 보안 이벤트 수신, SSF 송신 스트림, 메일 서버 |

**문서에 개별 권한이 없는 호출**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| 카탈로그 | `/.well-known/apple-app-site-association` | PublicAppleAppSiteWellKnownURI |
| 카탈로그 | `/.well-known/webauthn` | PublicWebauthnSiteWellKnownURI |
| 카탈로그 | `/governance/api/v1/campaigns` | campaign-full |
| 카탈로그 | `/governance/api/v1/delegates` | delegate-appointment, delegate-appointment-delegate |
| 카탈로그 | `/governance/api/v1/entitlement-bundles` | entitlement-bundle-full-with-entitlements |
| 카탈로그 | `/governance/api/v1/labels` | label |
| 카탈로그 | `/governance/api/v1/principal-access` | bundle, target-resource |
| 카탈로그 | `/governance/api/v1/principal-entitlements` | entitlements-full-with-parent |
| 카탈로그 | `/governance/api/v1/request-types` | request-type-full |
| 카탈로그 | `/governance/api/v1/requests` | request-full-api-compatible |
| 카탈로그 | `/governance/api/v1/resource-owners/catalog/resources` | resource-owner-resource |
| 카탈로그 | `/governance/api/v1/resource-owners` | resource-owner-principal |
| 카탈로그 | `/governance/api/v1/reviews/{reviewId}` | note, reviewer-entitlement-bundle, reviewer-entitlement-value, reviewer-group-profile, reviewer-level-info-full |
| 카탈로그 | `/governance/api/v1/reviews` | review-full, reviewer-entitlement |
| 카탈로그 | `/governance/api/v1/risk-rules` | risk-rule-response |
| 카탈로그 | `/governance/api/v1/settings/certification` | org-certification-settings |
| 카탈로그 | `/governance/api/v1/settings/integrations` | integrations |
| 카탈로그 | `/governance/api/v1/teams` | team |
| 카탈로그 | `/governance/api/v2/collections/assignments` | assignments |
| 카탈로그 | `/governance/api/v2/collections/{collectionId}/resources` | collection-resource-full-v2 |
| 카탈로그 | `/governance/api/v2/collections` | collection-full |
| 카탈로그 | `/governance/api/v2/request-settings` | SlackIntegrationSettings |
| 카탈로그 | `/governance/api/v2/requests/{requestId}` | requested |
| 카탈로그 | `/governance/api/v2/requests` | request-full |
| 카탈로그 | `/oauth2/v1/keys` | JsonWebKey_2 |
| 카탈로그 | `/resource-servers/api/v1/a2a-servers/{a2aServerId}/authorization-servers` | A2AServerAuthorizationServer |
| 카탈로그 | `/resource-servers/api/v1/a2a-servers` | A2AServer |
| 카탈로그 | `/resource-servers/api/v1/api-servers` | ApiServer |
| 카탈로그 | `/resource-servers/api/v1/client-auth-settings` | ClientAuthSettings |
| 카탈로그 | `/resource-servers/api/v1/mcp-servers/{mcpServerId}/tools` | MCPServerTool |
| 카탈로그 | `/resource-servers/api/v1/mcp-servers` | MCPServer |
| 카탈로그 | `/resource-servers/api/v1/virtual-mcp-servers/{virtualMcpServerId}/tools` | VirtualMCPCapabilityBase |
| 카탈로그 | `/resource-servers/api/v1/virtual-mcp-servers` | VirtualMCPAttachedAgentSummary, VirtualMCPResourceConnectionSummary.resource, VirtualMCPServerResource |
| 카탈로그 | `/workload-principals/api/v1/ai-agent-providers/priorities` | AIAgentProviderSourcePriority |
| 카탈로그 | `/workload-principals/api/v1/ai-agent-providers/{providerId}/staging` | AIAgentStaging |
| 카탈로그 | `/workload-principals/api/v1/ai-agent-providers` | AIAgentProvider |
| 카탈로그 | `/workload-principals/api/v1/ai-agents/{agentId}/credentials/jwks` | credentials |
| 카탈로그 | `/workload-principals/api/v1/ai-agents` | AIAgent |
| 카탈로그 | `/workload-principals/api/v1/delegation-links` | DelegationLinkWithLinks |
| 카탈로그 | `/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}/capabilities` | VirtualMCPCapability |
| 카탈로그 | `/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections/{connectionId}` | ManagedSTSAccessTokenApiServerResourceData |
| 카탈로그 | `/workload-principals/api/v1/virtual-mcp-servers/{virtualMcpServerId}/connections` | STSAccessTokenConnection_2 |
| 카탈로그 | `/workload-principals/api/v1/virtual-mcp-servers` | VirtualMCP |

## Slack

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `admin (User 토큰)` ✏️ | `SL-09` | `team.integrationLogs` | 연동 기록 |
| `admin.apps:read (User 토큰)` | `SL-08`, `SL-19`, 카탈로그 | `admin.apps.approved.list`<br>`admin.apps.restricted.list`<br>`admin.apps.config.lookup`<br>`admin.apps.requests.list` | 앱 승인·제한 목록, 앱 설정, app_requests |
| `admin.barriers:read (User 토큰)` | `SL-18` | `admin.barriers.list` | 정보 차단 |
| `admin.conversations:read (User 토큰)` | `SL-03`, 카탈로그 | `admin.conversations.search`<br>`admin.conversations.ekm.listOriginalConnectedChannelInfo` | 채널, channels |
| `admin.roles:read (User 토큰)` | `SL-16` | `admin.roles.listAssignments` | 관리 역할 배정 |
| `admin.teams:read (User 토큰)` | `SL-00`, 카탈로그 | `admin.teams.list`<br>`admin.teams.settings.info` | 엔터프라이즈·워크스페이스, team_2 |
| `admin.usergroups:read (User 토큰)` | `SL-13` | `admin.usergroups.listChannels` | 조직 IdP 그룹 기본 채널 |
| `admin.users:read (User 토큰)` | `SL-01`, 카탈로그 | `admin.users.list`<br>`admin.auth.policy.getEntities` | 사용자, entities |
| `admin.workflows:read (User 토큰)` | `SL-17`, `SL-20` | `admin.workflows.search`<br>`admin.functions.list` | 워크플로, 앱이 등록한 함수 |
| `app_configurations:read (Configuration 토큰)` | `SL-10` | `apps.manifest.export` | 앱 매니페스트 |
| `auditlogs:read (User 토큰)` | `SL-11` | `https://api.slack.com/audit/v1/logs` | 감사 로그 |
| `channels:history (Bot 토큰)` | `SL-05` | `conversations.history`<br>`conversations.replies` | 채널 메시지 |
| `channels:read (Bot 토큰)` | `SL-03`, `SL-04` | `conversations.list`<br>`conversations.members` | 채널, 채널 멤버 |
| `conversations.connect:manage (Bot 토큰)` ✏️ | `SL-90`, 카탈로그 | `team.externalTeams.list`<br>`conversations.listConnectInvites`<br>`conversations.requestSharedInvite.list` | 존재 확인 (수집하지 않는 종류), invites, invite_requests |
| `groups:history (Bot 토큰)` | `SL-05` | `conversations.history`<br>`conversations.replies` | 채널 메시지 |
| `groups:read (Bot 토큰)` | `SL-03`, `SL-04` | `conversations.list`<br>`conversations.members` | 채널, 채널 멤버 |
| `team:read (Bot 토큰)` | `SL-00`, `SL-90`, 카탈로그 | `team.info`<br>`team.externalTeams.list` | 엔터프라이즈·워크스페이스, 존재 확인 (수집하지 않는 종류) |
| `usergroups:read (Bot 토큰)` | `SL-06`, `SL-15` | `usergroups.list`<br>`usergroups.users.list` | 사용자 그룹, 사용자 그룹 멤버 |
| `users:read (Bot 토큰)` | `SL-02`, `SL-07` | `users.list`<br>`bots.info` | 사용자·봇, 봇 정보 |
| `users.profile:read (User 토큰)` | 카탈로그 | `users.profile.get` | profile |

## Google Workspace

기본 위임 범위(`DEFAULT_GWS_GRANTED_SCOPES`) 중 `admin.directory.user.security`, `apps.alerts`, `apps.groups.settings`, `apps.licensing`, `gmail.labels`, `gmail.settings.basic` 6개는 쓰기가 포함된 범위다(수집기는 GET 과 허용된 읽기용 POST 만 보낸다).

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `admin.chrome.printers.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printServers`<br>`https://admin.googleapis.com/admin/directory/v1/customers/{customersId}/chrome/printers` | PrintServer, Printer |
| `admin.datatransfer.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/datatransfer/v1/applications` | Application |
| `admin.directory.customer.readonly` | `GW-01` | `https://admin.googleapis.com/admin/directory/v1/customers/my_customer` | Customer |
| `admin.directory.device.chromebrowsers.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/chromeBrowsers`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/enrollmentTokens` | GoogleChromeManagementVersionsV1ChromeBrowser, GoogleChromeManagementVersionsV1EnrollmentToken |
| `admin.directory.device.chromeos.readonly` | `GW-90` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/chromeos` | 존재 확인 |
| `admin.directory.device.mobile.readonly` | `GW-90`, 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/mobile`<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customerId}/devices/mobile` | 존재 확인, MobileDevice |
| `admin.directory.domain.readonly` | `GW-02`, 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/domains`<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customer}/domains` | 도메인, Domains |
| `admin.directory.group.member.readonly` | `GW-04` | `https://admin.googleapis.com/admin/directory/v1/groups/{grp_id}/members` | 그룹·그룹 멤버 |
| `admin.directory.group.readonly` | `GW-04` | `https://admin.googleapis.com/admin/directory/v1/groups` | 그룹·그룹 멤버 |
| `admin.directory.orgunit.readonly` | `GW-20` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/orgunits` | 조직 단위 |
| `admin.directory.resource.calendar.readonly` | 카탈로그 | `https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/buildings`<br>`https://admin.googleapis.com/admin/directory/v1/customer/{customer}/resources/calendars` | Building, CalendarResource |
| `admin.directory.rolemanagement.readonly` | `GW-06` | `https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roleassignments`<br>`https://admin.googleapis.com/admin/directory/v1/customer/my_customer/roles` | 관리자 역할·배정 |
| `admin.directory.user.readonly` | `GW-03` | `https://admin.googleapis.com/admin/directory/v1/users` | 사용자 |
| `admin.directory.user.security` ✏️ | `GW-05`, `GW-18` | `https://admin.googleapis.com/admin/directory/v1/users/{u_id}/tokens`<br>`https://admin.googleapis.com/admin/directory/v1/users/{u}/asps` | 사용자 승인 서드파티 앱 토큰, 사용자 앱 비밀번호 |
| `admin.reports.audit.readonly` | `GW-10`, `GW-14` | `https://admin.googleapis.com/admin/reports/v1/activity/users/all/applications/{app}`<br>`https://admin.googleapis.com/admin/reports/v1/activity/users/{user}/applications/token` | Reports 감사 로그, 웹앱 실행 시각의 토큰 사용 기록 |
| `apps.alerts` ✏️ | 카탈로그 | `https://alertcenter.googleapis.com/v1beta1/alerts` | Alert |
| `apps.groups.settings` ✏️ | `GW-21`, 카탈로그 | `https://www.googleapis.com/groups/v1/groups/{email}`<br>`https://www.googleapis.com/groups/v1/groups/{groupUniqueId}` | 그룹 설정, Groups |
| `apps.licensing` ✏️ | `GW-25` | `https://licensing.googleapis.com/apps/licensing/v1/product/{product}/users` | 라이선스 배정 |
| `calendar.acls.readonly` | `GW-22` | `https://www.googleapis.com/calendar/v3/calendars/primary/acl` | 캘린더 공유 규칙 |
| `calendar.readonly` | 카탈로그 | `https://www.googleapis.com/calendar/v3/calendars/{calendarId}`<br>`https://www.googleapis.com/calendar/v3/colors`<br>`https://www.googleapis.com/calendar/v3/users/me/calendarList` | Calendar, Colors, CalendarListEntry |
| `chrome.management.appdetails.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/apps:countChromeAppRequests` | apps:countChromeAppRequests |
| `chrome.management.connectors.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/connectorConfigs` | GoogleChromeManagementVersionsV1ConnectorConfig |
| `chrome.management.profiles.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/profiles` | GoogleChromeManagementVersionsV1ChromeBrowserProfile |
| `chrome.management.telemetry.readonly` | 카탈로그 | `https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/devices`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/notificationConfigs`<br>`https://chromemanagement.googleapis.com/v1/customers/{customersId}/telemetry/users` | GoogleChromeManagementV1TelemetryDevice, notificationConfigs, GoogleChromeManagementV1TelemetryUser |
| `cloud-identity.allowlisteddomains.readonly` | `GW-23` | `https://cloudidentity.googleapis.com/v1/allowlistedDomains` | 외부 공유 허용 도메인 |
| `cloud-identity.devices.readonly` | 카탈로그 | `https://cloudidentity.googleapis.com/v1/devices/{devicesId}/deviceUsers`<br>`https://cloudidentity.googleapis.com/v1/devices` | GoogleAppsCloudidentityDevicesV1DeviceUser, GoogleAppsCloudidentityDevicesV1Device |
| `cloud-identity.inboundsso.readonly` | `GW-17` | `https://cloudidentity.googleapis.com/v1/inboundOidcSsoProfiles`<br>`https://cloudidentity.googleapis.com/v1/inboundSamlSsoProfiles`<br>`https://cloudidentity.googleapis.com/v1/inboundSsoAssignments`<br>`https://cloudidentity.googleapis.com/v1/{name}/idpCredentials` | SSO 프로필, IdP 인증서, SSO 배정 |
| `cloud-identity.policies.readonly` | `GW-24` | `https://cloudidentity.googleapis.com/v1/policies` | 관리 정책 |
| `drive.apps.readonly` | 카탈로그 | `https://www.googleapis.com/drive/v3/apps` | App |
| `drive.labels.readonly` | 카탈로그 | `https://drivelabels.googleapis.com/v2/labels/{labelsId}/permissions`<br>`https://drivelabels.googleapis.com/v2/labels` | permissions, GoogleAppsDriveLabelsV2Label |
| `drive.metadata.readonly` | `GW-07`, `GW-19` | `https://www.googleapis.com/drive/v3/files`<br>`https://www.googleapis.com/drive/v3/files/{f_id}/permissions`<br>`https://www.googleapis.com/drive/v3/files/{d_id}/permissions` | Drive 파일·권한, 공유 드라이브 및 권한 |
| `drive.readonly` | `GW-19`, 카탈로그 | `https://www.googleapis.com/drive/v3/drives`<br>`https://www.googleapis.com/drive/v3/teamdrives` | 공유 드라이브 및 권한, TeamDrive |
| `ediscovery.readonly` | 카탈로그 | `https://vault.googleapis.com/v1/matters/{matterId}/holds/{holdId}/accounts`<br>`https://vault.googleapis.com/v1/matters/{matterId}/holds`<br>`https://vault.googleapis.com/v1/matters/{matterId}/savedQueries`<br>`https://vault.googleapis.com/v1/matters` | accounts, Hold, SavedQuery, Matter |
| `forms.body.readonly` | `GW-08` | `https://forms.googleapis.com/v1/forms/{f_id}` | Form |
| `gmail.labels` ✏️ | 카탈로그 | `https://gmail.googleapis.com/gmail/v1/users/{userId}/labels` | Label |
| `gmail.settings.basic` ✏️ | `GW-15`, 카탈로그 | `https://gmail.googleapis.com/gmail/v1/users/me/settings/autoForwarding`<br>`https://gmail.googleapis.com/gmail/v1/users/me/settings/delegates`<br>`https://gmail.googleapis.com/gmail/v1/users/me/settings/forwardingAddresses`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/identities`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/cse/keypairs`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/filters`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs/{sendAsEmail}/smimeInfo`<br>`https://gmail.googleapis.com/gmail/v1/users/{userId}/settings/sendAs` | Gmail 자동 전달 설정, 전달 주소, 메일 위임, CseIdentity, CseKeyPair, Filter, SmimeInfo, SendAs |
| `script.deployments.readonly` | `GW-11` | `https://script.googleapis.com/v1/projects/{sc_id}/deployments` | Apps Script 배포 |
| `script.processes` | `GW-09`, `GW-13`, `GW-16` | `https://script.googleapis.com/v1/processes` | Apps Script 프로젝트·코드 지문·실행 이력 |
| `script.projects.readonly` | `GW-09`, `GW-12` | `https://script.googleapis.com/v1/projects/{sc_id}`<br>`https://script.googleapis.com/v1/projects/{sc_id}/content`<br>`https://script.googleapis.com/v1/projects/{sc_id}/versions` | Apps Script 프로젝트·코드 지문·실행 이력, Apps Script 버전·버전별 매니페스트 |

## Salesforce

OAuth scope `api` ✏️ 하나로 모든 호출이 나간다. 실제로 읽히는 범위는 로그인 계정의 프로필·권한 집합(`API Enabled`, `View Setup and Configuration`, `View All Users`, `View Roles and Role Hierarchy`, `View All Profiles`, `View All Data`)이 정한다. 카탈로그는 객체 목록 `/sobjects` 와 객체마다 `/query` 로 부르는 SOQL 조회다.

**호출과 API**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| `SF-01` | `/query` | 조직과 SAML SSO 설정 |
| `SF-02` | `/query` | 사용자, SAML 로그인 이름, MFA 방식 |
| `SF-03` | `/query` | 프로필 |
| `SF-04` | `/query` | 권한 집합과 배정 |
| `SF-05` | `/query` | 역할 계층 |
| `SF-06` | `/query` | 공개 그룹, 큐와 회원 |
| `SF-07` | `/query` | Connected App 과 사용자 OAuth 승인 |
| `SF-08` | `/query` | Auth Provider 외부 인증 설정 |
| `SF-09` | `/query`<br>`/tooling/query`<br>`/tooling/sobjects/Flow/{id}`<br>`/tooling/sobjects/WorkflowOutboundMessage/{id}` | Flow 정의와 활성 버전 참조 |
| `SF-10` | `/tooling/query` | Named Credential 외부 목적지 |
| `SF-11` | `/query` | 앱별 탭 구성 |
| `SF-12` | `/query` | Flow 버전 |
| `SF-90` | `/query` | 설정 감사 기록 |
| `SFS-01` | `/tooling/query` | Health Check 점수와 항목별 위험 등급 |

## Atlassian

조직 감사 기록(`AT-90`)은 Atlassian Guard(Standard·Premium) 구독이나 Enterprise 플랜이 있는 조직에서만 쌓인다. 없으면 오류 없이 0건이다.

사이트 API 토큰은 scope 가 없고 발급 계정 권한을 그대로 쓴다. 아래 권한 열은 Atlassian 명세가 그 주소에 요구하는 계정 권한 또는 조직 API 키 범위다. OAuth(3LO) scope 는 `saas-adapter-scopes.md` 에 있다.

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `사이트 API 토큰` | 카탈로그 | `/admin-key`<br>`/rest/agile/1.0/board`<br>`/rest/agile/1.0/board/{boardId}/configuration`<br>`/rest/agile/1.0/board/{boardId}/quickfilter`<br>`/rest/api/3/applicationrole`<br>`/rest/api/3/classification-levels`<br>`/rest/api/3/configuration/timetracking/list`<br>`/rest/api/3/dashboard`<br>`/rest/api/3/fieldconfigurationscheme`<br>`/rest/api/3/issuesecurityschemes/level`<br>`/rest/api/3/issuesecurityschemes/level/member`<br>`/rest/api/3/issuetypescreenscheme`<br>`/rest/api/3/issuetypescreenscheme/{issueTypeScreenSchemeId}/project`<br>`/rest/api/3/notificationscheme`<br>`/rest/api/3/permissions`<br>`/rest/api/3/plans/plan`<br>`/rest/api/3/plans/plan/{planId}/team`<br>`/rest/api/3/priorityscheme`<br>`/rest/api/3/project/{projectIdOrKey}/components`<br>`/rest/api/3/project/{projectIdOrKey}/features`<br>`/rest/api/3/project/{projectIdOrKey}/statuses`<br>`/rest/api/3/project/{projectIdOrKey}/versions`<br>`/rest/api/3/project/{projectKeyOrId}/issuesecuritylevelscheme`<br>`/rest/api/3/projectCategory`<br>`/rest/api/3/screens`<br>`/rest/api/3/screens/{screenId}/tabs`<br>`/rest/api/3/uiModifications`<br>`/rest/api/3/webhook`<br>`/rest/api/3/workflows/defaultEditor`<br>`/rest/api/3/workflowscheme`<br>`/rest/api/3/workflowscheme/{id}/default`<br>`/rest/servicedeskapi/info`<br>`/space-roles`<br>`/wiki/rest/api/settings/systemInfo`<br>`/wiki/rest/api/template/blueprint`<br>`/wiki/rest/api/user/{userId}/property`<br>`/wiki/rest/api/user/current` | AdminKeyResponse, board, filter, quickfilter, ApplicationRole, DataClassificationTagBean, TimeTrackingProvider, Dashboard, fieldconfigurationscheme, SecurityLevel, SecurityLevelMember, issuetypescreenscheme, ProjectDetails, NotificationScheme, Permissions, GetPlanResponse, GetTeamResponseForPage, priorityscheme, ProjectComponent, features, IssueTypeWithStatus, Version, SecurityScheme, ProjectCategory, screens, tabs, uiModifications, Webhook, DefaultWorkflowEditorResponse, WorkflowScheme, DefaultWorkflow, SoftwareInfoDTO, space-roles, SystemInfoEntity, ContentTemplate, property, space, version |
| `스페이스 보기 권한` | `CF-02` | `/wiki/api/v2/spaces/{s_id}/permissions` | Confluence 스페이스 권한 |
| `조직 API 키` | 카탈로그 | `/orgs/{orgId}/oauth-clients`<br>`/orgs/{orgId}/service-accounts`<br>`/v1/orgs`<br>`/v1/orgs/{orgId}/domains`<br>`/v1/orgs/{orgId}/policies` | OAuthClient, service-accounts, Org, Domain, Policy |
| `조직 API 키 · read:directories:admin` | `AT-02`, `AT-03` | `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories`<br>`https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users`<br>`https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/users/{accountId}/role-assignments` | 조직 디렉터리와 조직 사용자, 조직 사용자 역할 배정 |
| `조직 API 키 · read:events:admin` | `AT-90` | `https://api.atlassian.com/admin/v1/orgs/{orgId}/events` | Atlassian 조직 감사 기록(Guard) |
| `조직 API 키 · read:groups:admin` | `AT-04` | `https://api.atlassian.com/admin/v2/orgs/{orgId}/directories/{directory}/groups` | 조직 그룹 |
| `Administer Jira (전역)` | `JI-11`, `JI-90` | `/rest/api/3/workflow/search`<br>`/rest/api/3/auditing/record` | 워크플로와 워크플로별 편집 규칙, Jira 감사 기록 |
| `Administer Jira (전역) 또는 Administer Projects (프로젝트)` | `JI-06` | `/rest/api/3/project/{p_id}/permissionscheme` | 권한 스킴과 프로젝트별 스킴 |
| `Administer Jira (전체 워크플로) 또는 Administer Projects (프로젝트 범위 워크플로)` | `JI-11` | `/rest/api/3/workflows/capabilities` | 워크플로와 워크플로별 편집 규칙 |
| `Administer Projects (프로젝트) 또는 Administer Jira (전역)` | `JI-05` | `/rest/api/3/project/{p_id}/role`<br>`/rest/api/3/project/{p_id}/role/{roleId}` | 프로젝트 역할과 구성원 |
| `Browse Projects·Administer Projects (프로젝트) 또는 Administer Jira (전역) 이 있는 프로젝트만 반환` | `JI-04` | `/rest/api/3/project/search` | 프로젝트 |
| `Browse users and groups (전역)` | `JI-02`, `JI-03` | `/rest/api/3/users/search`<br>`/rest/api/3/group/bulk` | Jira 사용자, 그룹과 회원 |
| `Browse users and groups (전역) 또는 Administer Jira (전역)` | `JI-03` | `/rest/api/3/group/member` | 그룹과 회원 |
| `Confluence 사이트 접근 (Can use)` | `CF-03` | `/wiki/rest/api/user/memberof` | Confluence 사용자별 소속 그룹 |
| `Confluence 사이트 접근 (Can use), 볼 수 있는 스페이스만 반환` | `CF-01` | `/wiki/api/v2/spaces` | Confluence 스페이스 |
| `Confluence Administrator (전역)` | `CF-90` | `/wiki/rest/api/audit` | Confluence 감사 기록 |
| `Jira 접근 권한` | `JI-06` | `/rest/api/3/permissionscheme` | 권한 스킴과 프로젝트별 스킴 |

**문서에 개별 권한이 없는 호출**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| `AT-01` | `/rest/api/3/serverInfo` | Jira 사이트 정보 |
| `CF-10` | `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>`https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}`<br>`{site}/_edge/tenant_info (cloudId 조회)` | Confluence Automation 규칙 목록·정의 참조 |
| `JI-07` | `/rest/api/3/filter/search` | 필터와 공유 |
| `JI-10` | `https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/summary`<br>`https://api.atlassian.com/automation/public/{product}/{cloudId}/rest/v1/rule/{id}`<br>`{site}/_edge/tenant_info (cloudId 조회)` | Jira Automation 규칙 목록·정의 참조 |

## Gemini Enterprise

인증 방법은 두 가지다. 기본 방법은 서비스 계정 JSON 키(`GCP_COLLECTOR_SA_KEY`)를 쓰는 것이고, 키 생성이 조직 정책(`iam.disableServiceAccountKeyCreation` 등)으로 막힌 조직만 대안으로 OAuth 2.0 갱신 토큰(`cloud-platform` scope, `GCP_COLLECTOR_REFRESH_TOKEN`)을 쓴다. `cloud-platform` 범위 자체는 쓰기를 포함하며, 두 방법 모두 실제로 읽히는 범위는 서비스 계정 또는 동의 계정의 읽기 전용 IAM 역할이 정한다(수집기는 GET 과 허용된 읽기용 POST 인 `GCP-07` 만 보낸다).

**수집 전에 할 일**

- 서비스 계정을 만든 프로젝트에서 API 를 켠다: `cloudresourcemanager.googleapis.com`, `cloudasset.googleapis.com`, `iam.googleapis.com`, `discoveryengine.googleapis.com`, `aiplatform.googleapis.com`, `logging.googleapis.com`. 꺼져 있으면 해당 호출이 403 `SERVICE_DISABLED` 로 실패한다.
- `GCP-07` 은 Discovery Engine API 의 데이터 접근 감사 로그(`DATA_READ`·`DATA_WRITE`)를 읽는다. 이 로그는 기본값이 꺼짐이라 IAM 및 관리자 → 감사 로그에서 켜야 하고, 켜지 않으면 오류 없이 0건으로 끝난다. 켠 뒤의 기록만 쌓인다. 사용자 활동 로그(`gemini_enterprise_user_activity`)는 Gemini Enterprise 앱의 관측 가능성(Observability) 설정에서 로그 기록을 켜야 쌓인다.
- `GCP_PROJECTS` 를 비우면 `GCP-01` 이 `projects:search` 로 프로젝트를 찾는다. 서비스 계정(또는 동의 계정)이 볼 수 있는 프로젝트만 나오므로, 조직 전체를 보려면 조직에 `roles/browser` 를 주거나 `GCP_PROJECTS` 에 프로젝트 ID 를 적는다.

**역할 표 (모두 읽기 전용)**

| 호출 | 역할 | 주는 곳 |
| :--- | :--- | :--- |
| `GCP-01` 프로젝트·조직 목록 | `roles/browser` | 프로젝트(조직 자동 탐색은 조직) |
| `GCP-08` 프로젝트·조직 IAM 명단 | `roles/cloudasset.viewer` | 프로젝트(조직 범위 유효 IAM 은 조직) |
| `GCP-02` IAM 역할·서비스 계정·키·풀·OAuth 클라이언트 | `roles/iam.securityReviewer` | 프로젝트(workforce pool 은 조직) |
| `GCP-03` Gemini Enterprise | `roles/discoveryengine.viewer` | 프로젝트 |
| `GCP-04` Agent Registry, `GCP-05` Agent Identity ✏️ | 각 서비스의 Viewer 역할 | 프로젝트 |
| `GCP-06` reasoningEngines | `roles/aiplatform.viewer` | 프로젝트 |
| `GCP-07` 감사 로그(Data Access 포함) | `roles/logging.privateLogViewer` | 프로젝트 |

역할은 실측으로 확인 중. 확인 전 항목은 ✏️ 로 표시.

**호출과 API**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| `GCP-01` | `https://cloudresourcemanager.googleapis.com/v3/folders/{id}`<br>`https://cloudresourcemanager.googleapis.com/v3/projects/{id}`<br>`https://cloudresourcemanager.googleapis.com/v3/projects:search` | 프로젝트·조직 목록 |
| `GCP-02` | `https://iam.googleapis.com/v1/{name} (roles)`<br>`https://iam.googleapis.com/v1/{parent}/credentials`<br>`https://iam.googleapis.com/v1/{parent}/keys`<br>`https://iam.googleapis.com/v1/{parent}/oauthClients`<br>`https://iam.googleapis.com/v1/{parent}/providers`<br>`https://iam.googleapis.com/v1/{parent}/roles`<br>`https://iam.googleapis.com/v1/{parent}/scimTenants`<br>`https://iam.googleapis.com/v1/{parent}/serviceAccounts`<br>`https://iam.googleapis.com/v1/{parent}/tokens`<br>`https://iam.googleapis.com/v1/{parent}/workforcePools`<br>`https://iam.googleapis.com/v1/{parent}/workloadIdentityPools` | IAM: 역할, 서비스 계정, 풀, OAuth 클라이언트 |
| `GCP-03` | `https://discoveryengine.googleapis.com/v1alpha/{name} (billing_account_license_configs)`<br>`https://discoveryengine.googleapis.com/v1alpha/{name} (notebook_sources)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/aclConfig (acl_config)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/agents`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolveExperiments`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/alphaEvolvePrograms`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/assistants`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/authorizations`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/branches`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/cannedQueries`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/cmekConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/collections`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/controls`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/conversations`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/customModels`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/dataConnector (data_connector)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/dataStores`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/documents`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/engines`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/files`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/identityMappingStores`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/licenseConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/notebooks:listRecentlyViewed`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQueries`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sampleQuerySets`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/schemas`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/servingConfigs`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/sessions`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/siteSearchEngine/targetSites`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/userLicenses`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/userStores/default_user_store (user_store)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}/widgetConfigs/default_search_widget_config (widget_config)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy (agent_iam)`<br>`https://discoveryengine.googleapis.com/v1alpha/{parent}:getIamPolicy (engine_iam)` | Gemini Enterprise |
| `GCP-04` | `https://agentregistry.googleapis.com/v1/{parent}/agents`<br>`https://agentregistry.googleapis.com/v1/{parent}/aiApplications`<br>`https://agentregistry.googleapis.com/v1/{parent}/bindings`<br>`https://agentregistry.googleapis.com/v1/{parent}/endpoints`<br>`https://agentregistry.googleapis.com/v1/{parent}/locations`<br>`https://agentregistry.googleapis.com/v1/{parent}/mcpServers`<br>`https://agentregistry.googleapis.com/v1/{parent}/services` | Agent Registry |
| `GCP-05` | `https://agentidentity.googleapis.com/v1/{parent}/authProviders`<br>`https://agentidentity.googleapis.com/v1/{parent}/authorizations`<br>`https://agentidentity.googleapis.com/v1/{parent}/locations` | Agent Identity |
| `GCP-06` | `https://{region}-aiplatform.googleapis.com/v1/{parent}/memories`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/reasoningEngines`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/revisions`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentSnapshots`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironmentTemplates`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sandboxEnvironments`<br>`https://{region}-aiplatform.googleapis.com/v1/{parent}/sessions` | Agent Platform reasoningEngines |
| `GCP-07` | `POST https://logging.googleapis.com/v2/entries:list` | Gemini Enterprise 감사 로그 |
| `GCP-08` | `https://cloudasset.googleapis.com/v1/{scope}/effectiveIamPolicies:batchGet`<br>`https://iam.googleapis.com/v1/{name} (roles)` | 프로젝트·조직 IAM 명단(필요 시 추가 발견 역할 정의 보완) |

## 1Password

`OP-01`, `OP-02` 는 서비스 계정 토큰(금고마다 `Read Items`), `OP-03` 은 Events Reporting 토큰으로 부른다. Events API 는 1Password Business 이상에서만 되고, 토큰은 Owner 또는 Administrator 가 발급한다.

**호출과 API**

| 호출 | API | 설명 |
| :--- | :--- | :--- |
| `OP-01` | `op group list`<br>`op group user list {group}`<br>`op user list`<br>`op whoami` | 계정, 사용자, 그룹, 그룹 멤버십 |
| `OP-02` | `op item list --vault {vault} --include-archive`<br>`op vault list`<br>`vaults.get({vault}, accessors)` | 금고, 금고 권한, 항목 메타 |
| `OP-03` | `https://events.1password.com/api/v3/auditevents` | 감사 이벤트 |

## Microsoft 365

`M365-16`(로그인 기록)은 Microsoft Entra ID P1 또는 P2 라이선스가 있는 테넌트에서만 된다. Entra ID Free 테넌트는 권한이 있어도 403 으로 거절된다.

Microsoft Graph 29종과 Office 365 Management APIs 1종(`ActivityFeed.Read`)을 부여한다. 한 API 를 여러 권한으로 읽을 수 있으면 그 권한들에 모두 나온다. `M365-34`(Domain DNS mail authentication)는 검증된 도메인의 공개 DNS(TXT, CNAME, MX)만 조회하므로 별도 API 권한이 필요 없다.

| 권한 | 호출 | API | 설명 |
| :--- | :--- | :--- | :--- |
| `AdministrativeUnit.Read.All` | `M365-09` | `/directory/administrativeUnits`<br>`/directory/administrativeUnits/{au_id}/members` | AdministrativeUnits |
| `Application.Read.All` | `M365-05`, `M365-06`, `M365-24` | `/applications`<br>`/applications/{aid}/owners`<br>`/applications/{aid}/federatedIdentityCredentials`<br>`/servicePrincipals`<br>`/servicePrincipals/{spid}/appRoleAssignedTo`<br>`/servicePrincipals/{spid}/appRoleAssignments`<br>`/policies/tokenLifetimePolicies/{id}/appliesTo`<br>`/policies/tokenIssuancePolicies/{id}/appliesTo`<br>`/policies/claimsMappingPolicies/{id}/appliesTo`<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` | Applications, ServicePrincipals, Application token and sign-in policies |
| `AuditLog.Read.All` | `M365-16`, `M365-17`, `M365-32` | `/auditLogs/signIns`<br>`/auditLogs/directoryAudits`<br>`/reports/authenticationMethods/userRegistrationDetails` | SignIn logs, Directory audit logs, Authentication method registration details |
| `BitlockerKey.ReadBasic.All` | `M365-31` | `/informationProtection/bitlocker/recoveryKeys` | BitLocker and LAPS metadata |
| `Channel.ReadBasic.All` | `M365-14` | `/teams/{tid}/channels` | Teams |
| `DelegatedAdminRelationship.Read.All` | `M365-20` | `/tenantRelationships/delegatedAdminRelationships` | Delegated admin relationships |
| `Device.Read.All` | `M365-12` | `/devices` | Devices |
| `DeviceLocalCredential.ReadBasic.All` | `M365-31` | `/directory/deviceLocalCredentials` | BitLocker and LAPS metadata |
| `Directory.Read.All` | `M365-01`, `M365-02`, `M365-03`, `M365-04`, `M365-05`, `M365-06`, `M365-07`, `M365-08`, `M365-09`, `M365-10`, `M365-12`, `M365-14`, `M365-17`, `M365-23`, `M365-24`, `M365-26`, `M365-30` | `/organization`<br>`/users`<br>`/users/{uid}/licenseDetails`<br>`/users/{uid}/manager`<br>`/groups`<br>`/groups/{gid}/members`<br>`/groups/{gid}/owners`<br>`/applications`<br>`/applications/{aid}/owners`<br>`/servicePrincipals`<br>`/servicePrincipals/{spid}/appRoleAssignedTo`<br>`/servicePrincipals/{spid}/appRoleAssignments`<br>`/oauth2PermissionGrants`<br>`/directoryRoles`<br>`/roleManagement/directory/roleAssignments`<br>`/roleManagement/directory/roleDefinitions`<br>`/directory/administrativeUnits`<br>`/directory/administrativeUnits/{au_id}/members`<br>`/domains`<br>`/subscribedSkus`<br>`/devices`<br>`/groups (Team 인 그룹만 걸러 팀 목록으로 씀)`<br>`/teams/{tid}`<br>`/teams/{tid}/channels`<br>`/auditLogs/directoryAudits`<br>`/policies/adminConsentRequestPolicy`<br>`/policies/permissionGrantPolicies/{pid}/excludes`<br>`/policies/permissionGrantPolicies/{pid}/includes`<br>`/policies/tokenLifetimePolicies/{id}/appliesTo`<br>`/policies/tokenIssuancePolicies/{id}/appliesTo`<br>`/policies/claimsMappingPolicies/{id}/appliesTo`<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo`<br>`/teams/{tid}/installedApps`<br>`/groupSettings` | Organization, Users, User details, Groups, Applications, ServicePrincipals, OAuth2PermissionGrants, Directory Roles and Assignments, AdministrativeUnits, Licenses and Domains, Devices, Teams, Directory audit logs, Tenant authorization and authentication policies, Application token and sign-in policies, Teams apps and resource-specific consent, Directory group settings |
| `Domain.Read.All` | `M365-10` | `/domains` | Licenses and Domains |
| `Domain-InternalFederation.Read.All` | `M365-25` | `/domains/{d_id}/federationConfiguration` | Domain federation and certificate-based auth |
| `ExternalConnection.Read.All` | `M365-27` | `/external/connections` | Graph connectors |
| `Files.Read.All` | `M365-13`, `M365-15` | `/sites/{s_id}/drives`<br>`/drives/{driveId}/items/{item_id}/children`<br>`/drives/{driveId}/root/children`<br>`/drives/{driveId}/items/{item_id}/permissions`<br>`/users/{u_id}/drive` | SharePoint sites and drives, Drive items and sharing permissions |
| `Group.Read.All` | `M365-04`, `M365-14`, `M365-26`, `M365-30` | `/groups`<br>`/groups/{gid}/members`<br>`/groups/{gid}/owners`<br>`/groups (Team 인 그룹만 걸러 팀 목록으로 씀)`<br>`/teams/{tid}`<br>`/teams/{tid}/channels`<br>`/teams/{tid}/installedApps`<br>`/groupSettings` | Groups, Teams, Teams apps and resource-specific consent, Directory group settings |
| `MailboxSettings.Read` | `M365-29` | `/users/{uid}/mailFolders/inbox/messageRules`<br>`/users/{uid}/mailboxSettings` | Mailbox rules and settings |
| `OnPremDirectorySynchronization.Read.All` | `M365-21` | `/directory/onPremisesSynchronization` | Directory synchronization |
| `Organization.Read.All` | `M365-01`, `M365-10`, `M365-25` | `/organization`<br>`/subscribedSkus`<br>`/organization/{tenantId}/certificateBasedAuthConfiguration` | Organization, Licenses and Domains, Domain federation and certificate-based auth |
| `Policy.Read.All` | `M365-11`, `M365-19`, `M365-23`, `M365-24` | `/identity/conditionalAccess/namedLocations`<br>`/identity/conditionalAccess/policies`<br>`/policies/crossTenantAccessPolicy`<br>`/policies/crossTenantAccessPolicy/default`<br>`/policies/crossTenantAccessPolicy/partners`<br>`/policies/crossTenantAccessPolicy/partners/{tenantId}/identitySynchronization`<br>`/policies/adminConsentRequestPolicy`<br>`/policies/authenticationMethodsPolicy`<br>`/policies/authorizationPolicy`<br>`/policies/identitySecurityDefaultsEnforcementPolicy`<br>`/policies/tokenLifetimePolicies`<br>`/policies/tokenIssuancePolicies`<br>`/policies/claimsMappingPolicies`<br>`/policies/homeRealmDiscoveryPolicies`<br>`/policies/activityBasedTimeoutPolicies`<br>`/policies/tokenLifetimePolicies/{id}/appliesTo`<br>`/policies/tokenIssuancePolicies/{id}/appliesTo`<br>`/policies/claimsMappingPolicies/{id}/appliesTo`<br>`/policies/homeRealmDiscoveryPolicies/{id}/appliesTo` | ConditionalAccess, Cross-tenant access policy, Tenant authorization and authentication policies, Application token and sign-in policies |
| `Policy.Read.PermissionGrant` | `M365-23` | `/policies/permissionGrantPolicies`<br>`/policies/permissionGrantPolicies/{pid}/excludes`<br>`/policies/permissionGrantPolicies/{pid}/includes` | Tenant authorization and authentication policies |
| `RoleManagement.Read.All` | `M365-08`, `M365-22` | `/roleManagement/directory/roleDefinitions`<br>`/roleManagement/directory/roleEligibilitySchedules`<br>`/policies/roleManagementPolicies`<br>`/policies/roleManagementPolicyAssignments` | Directory Roles and Assignments, Role management policies |
| `SecurityAlert.Read.All` | `M365-18` | `/security/alerts_v2` | Security alerts and incidents |
| `SecurityIncident.Read.All` | `M365-18` | `/security/incidents` | Security alerts and incidents |
| `SharePointTenantSettings.Read.All` | `M365-28` | `/admin/sharepoint/settings` | SharePoint tenant settings |
| `Sites.Read.All` | `M365-13`, `M365-15` | `/sites/getAllSites`<br>`/sites/{s_id}/drives`<br>`/drives/{driveId}/items/{item_id}/children`<br>`/drives/{driveId}/root/children`<br>`/drives/{driveId}/items/{item_id}/permissions`<br>`/users/{u_id}/drive` | SharePoint sites and drives, Drive items and sharing permissions |
| `Team.ReadBasic.All` | `M365-14` | `/teams/{tid}` | Teams |
| `TeamMember.Read.All` | `M365-14` | `/teams/{tid}/members` | Teams |
| `TeamsAppInstallation.Read.All` | `M365-26` | `/teams/{tid}/installedApps`<br>`/teams/{tid}/permissionGrants` | Teams apps and resource-specific consent |
| `User.Read.All` | `M365-01`, `M365-02`, `M365-03` | `/organization`<br>`/users`<br>`/users/{uid}/licenseDetails`<br>`/users/{uid}/manager` | Organization, Users, User details |
| `UserAuthenticationMethod.Read.All` | `M365-03` | `/users/{uid}/authentication/methods` | User details |
| `ActivityFeed.Read` | `M365-33` | `https://manage.office.com/api/v1.0/{tenantId}/activity/feed/subscriptions/content`<br>`응답의 contentUri (https://manage.office.com/...)` | Unified audit log |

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

---

## Vercel

| 권한 | 수집 API | 읽는 항목 |
| --- | --- | --- |
| 대상 팀 범위 Access Token의 계정 권한 | [Vercel 호출별 API 목록](saas-adapter-scopes.md#11-vercel) | 팀·프로젝트·배포, 보호·권한·연동 설정. 계정 역할과 플랜에 따라 조회할 수 있는 항목이 달라집니다. |
