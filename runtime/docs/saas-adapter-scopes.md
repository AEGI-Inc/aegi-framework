# 10개 SaaS 어댑터 우선순위별 필수 권한 스코프(Scope) 정리

수집 엔진과 카탈로그 수집기가 요구하는 **SaaS별 · 연결 우선순위별 권한 스코프** 전체 목록입니다.

---

## 1. GitHub

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **자체 GitHub App (Manifest 생성)**<br>(`CRED-GH-01`, 총 **40개 권한**) | **Manifest `default_permissions` (40개)**<br>*(읽기 중심 + API 요구 3종 `write` 포함. ✏️ = 쓰기 가능, 수집기는 읽기 호출만)* | `metadata: read`, `contents: read`, `pull_requests: read`, `administration: read`, `actions: read`, `actions_variables: read`, `repository_hooks: read`, `members: read`, `organization_administration: write` ✏️(조직 설정 `PATCH /orgs/{org}`, Actions 권한 변경 가능), `organization_custom_roles: read`, `organization_personal_access_tokens: read`, `organization_personal_access_token_requests: read`, `organization_hooks: read`, `organization_events: read`, `organization_self_hosted_runners: read`, `organization_custom_org_roles: read`, `organization_custom_properties: read`, `organization_actions_variables: read`, `environments: read`, `packages: read`, `deployments: read`, `secrets: read`, `dependabot_secrets: read`, `organization_secrets: read`, `organization_dependabot_secrets: read`, `organization_campaigns: read`, `code_quality: read`, `organization_code_scanning_dismissal_requests: read`, `organization_dependabot_dismissal_requests: read`, `organization_copilot_spaces: read`, `organization_copilot_seat_management: read`, `issue_fields: read`, `issue_types: read`, `organization_projects: read`, `organization_private_registries: read`, `organization_codespaces_secrets: read`, `codespaces_secrets: write` ✏️(Codespaces 시크릿 만들기·지우기 가능), `repository_advisories: write` ✏️(보안 권고 만들기·고치기 가능), `vulnerability_alerts: read`, `security_events: read` | `GH-01~15`, `GH-17`, `GH-21`, `GH-24~35`, `GH-90`, `GHS-01~05` + 카탈로그 저장소·조직 API |
| | | **엔터프라이즈 감사 로그는 앱으로 안 됨** | Manifest 에는 엔터프라이즈 권한이 없다. 엔터프라이즈 감사 로그 API 는 GitHub 문서상 **classic PAT 만** 받는다(`read:audit_log`, 엔터프라이즈 관리자). 2순위 소유자 토큰(`GITHUB_OWNER_TOKEN`)을 함께 넣는다 | `GH-19` (Enterprise 감사 로그) |
| **2순위** | **Personal Access Token (Classic PAT)**<br>또는 **자체 OAuth App** (`CRED-GH-01` / `CRED-GH-02`) | **OAuth Scopes (10개)** | `repo`, `read:org`, `admin:org`, `admin:org_hook`, `read:user`, `user:email`, `read:packages`, `read:audit_log`, `read:enterprise`, `manage_runners:enterprise` | `GH-01~15`, `GH-17`, `GH-19~35`, `GH-90`, `GHS-01~05`, 엔터프라이즈 러너 |
| **3순위** | **Fine-grained PAT** | **Repository / Org Permissions** | 1순위 GitHub App 40개 권한과 동일 (단, GraphQL SAML `externalIdentities` 및 Enterprise API는 Classic PAT 필요) | 조직·저장소 REST 수집 (`GH-01~15`, `GH-17`, `GH-24~35`, `GHS-01~05`) |

---

## 2. Okta

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **SSWS API Token**<br>(`OKTA_API_TOKEN`, `CRED-OK-01`) | **관리자 역할 상속**<br>(별도 Scope 체크 불필요) | 토큰 발급 계정에 **`Read-only Administrator`** (또는 `Super Administrator`) 역할 부여 | `OK-01~23`, `OK-90` + 카탈로그 Management API 전체 (Scope 누락 스킵 없음) |
| **2순위** | **OAuth 2.0 PKCE (OIDC 앱)**<br>(`OKTA_COLLECTOR_REFRESH_TOKEN`) | **전체 요청 Scope (59개)**<br>(`Okta API Scopes` 탭 Grant: `okta.*.read` 58개 + `ssf.read`) | `okta.orgs.read`, `okta.users.read`, `okta.groups.read`, `okta.roles.read`, `okta.apps.read`, `okta.clients.read`, `okta.policies.read`, `okta.logs.read`, `okta.schemas.read`, `okta.oauthIntegrations.read`, `okta.apiTokens.read`, `okta.eventHooks.read`, `okta.inlineHooks.read`, `okta.logStreams.read`, `okta.idps.read`, `okta.profileMappings.read`, `okta.authenticators.read`, `okta.trustedOrigins.read`, `okta.deviceAssurance.read`, `okta.networkZones.read`, `okta.agentPools.read`, `okta.securityEventsProviders.read`, `ssf.read`, `okta.emailServers.read`, `okta.accessRequests.request.read`, `okta.aiAgents.read`, `okta.appGrants.read`, `okta.authorizationServers.read`, `okta.behaviors.read`, `okta.brands.read`, `okta.captchas.read`, `okta.customTelephonyProvider.read`, `okta.deviceIntegrations.read`, `okta.devicePostureChecks.read`, `okta.devices.read`, `okta.domains.read`, `okta.emailDomains.read`, `okta.governance.accessCertifications.read`, `okta.governance.accessRequests.read`, `okta.governance.admin.read`, `okta.governance.labels.read`, `okta.governance.riskRule.read`, `okta.linkedObjects.read`, `okta.principalRateLimits.read`, `okta.pushProviders.read`, `okta.rateLimits.read`, `okta.realmAssignments.read`, `okta.realms.read`, `okta.resourceServers.apiServers.read`, `okta.resourceServers.clientAuthSettings.read`, `okta.resourceServers.mcpServers.read`, `okta.resourceServers.read`, `okta.resourceServers.virtualMcpServers.read`, `okta.serviceAccounts.okta.read`, `okta.serviceAccounts.read`, `okta.templates.read`, `okta.threatInsights.read`, `okta.uischemas.read`, `okta.userTypes.read` | `OK-01~23`, `OK-90` + `okta_management_openapi` 카탈로그 전체 |
| **3순위** | **API Services 앱 (`private_key_jwt` + DPoP)** | **Okta API Scopes + Admin Role** | 2순위와 동일한 **59개 Scope** Grant + 앱의 `Admin Roles` 탭에 `Read-only Administrator` 배정 | `OK-01~23`, `OK-90` + 카탈로그 전체 |

---

## 3. Slack

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes · 기본 OAuth 총 **23개**) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **자체 앱 OAuth** 또는 **App Manifest 토큰 발급**<br>(`CRED-SL-01` User + `CRED-SL-02` Bot) | **Bot Token Scopes (`xoxb-`, 기본 7개 + 선택 1개)** | `users:read`, `channels:read`, `groups:read`, `channels:history`, `groups:history`, `team:read`, `usergroups:read`<br>*(선택·기본 해제: `conversations.connect:manage` — Slack Connect `team.externalTeams.list` 조회용. ✏️ 쓰기 가능: Slack Connect 초대 승인·거절, `team.externalTeams.disconnect` 도 된다. 수집기는 목록 조회만)* | `SL-00`, `SL-02~07`, `SL-15`, `SL-90`, Slack Connect |
| | | **User Token Scopes (`xoxp-`, 기본 6개)** | `users:read`, `users.profile:read`, `channels:read`, `groups:read`, `usergroups:read`, `team:read` | 일반 워크스페이스 사용자·프로필·채널·팀 검증 |
| | | **User Token Scopes (Enterprise Grid 10개)** | `admin` ✏️(쓰기 가능: 「워크스페이스 관리」 범위로 `admin.audit.anomaly.allow.updateItem`, SCIM API 를 포함. 수집기는 읽기 호출만), `admin.users:read`, `admin.conversations:read`, `admin.teams:read`, `admin.usergroups:read`, `admin.apps:read`, `admin.roles:read`, `admin.workflows:read`, `admin.barriers:read`, `auditlogs:read` | `SL-00`(조직 팀 목록), `SL-01`, `SL-03`(비공개 채널 검색), `SL-08`, `SL-09`, `SL-11`(Audit Logs: **Enterprise 플랜**, 앱을 **조직 Owner 가 조직 단위로** 설치해야 함), `SL-13`, `SL-16~20` |
| **보조 (선택)** | **App Configuration Token**<br>(`CRED-SL-03`, `xoxe.xoxp-...` / `xoxe-1-...`) | **Configuration Token (`app_configurations:read`)** | OAuth scope가 아닌 Configuration 전용 토큰 — `api.slack.com/apps` 하단 `Your App Configuration Tokens`에서 발급 | `SL-10` (`apps.manifest.export`), `functions.distributions.permissions.list` |

---

## 4. Google Workspace

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (`https://www.googleapis.com/auth/...`) 및 활성화 API | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위 (전체 수집)** | **서비스 계정 JSON 키 + 도메인 전체 위임 (DWD)**<br>(`CRED-GW-01`, 위임 scope **39개** · 활성화 API **13개**) | **GCP 프로젝트 활성화 API (13개)** | `admin.googleapis.com`, `drive.googleapis.com`, `cloudidentity.googleapis.com`, `groupssettings.googleapis.com`, `gmail.googleapis.com`, `calendar-json.googleapis.com`, `script.googleapis.com`, `forms.googleapis.com`, `alertcenter.googleapis.com`, `chromemanagement.googleapis.com`, `vault.googleapis.com`, `licensing.googleapis.com`, `drivelabels.googleapis.com` | 전수 수집 및 `SERVICE_DISABLED` 방지 |
| | | **도메인 전체 위임(DWD) Scope (39개)** | • **관리자 OAuth 15개**: `admin.directory.customer.readonly`, `admin.directory.domain.readonly`, `admin.directory.user.readonly`, `admin.directory.group.readonly`, `admin.directory.group.member.readonly`, `admin.directory.user.security` ✏️, `admin.directory.rolemanagement.readonly`, `admin.reports.audit.readonly`, `cloud-identity.inboundsso.readonly`, `drive.readonly`, `drive.metadata.readonly`, `admin.directory.orgunit.readonly`, `apps.groups.settings` ✏️, `cloud-identity.allowlisteddomains.readonly`, `cloud-identity.policies.readonly`<br>• **DWD 확장·사용자 가장 24개**: `forms.body.readonly`, `script.projects.readonly`, `script.processes`, `script.deployments.readonly`, `gmail.settings.basic` ✏️, `gmail.labels` ✏️, `calendar.acls.readonly`, `calendar.readonly`, `admin.datatransfer.readonly`, `admin.directory.device.chromebrowsers.readonly`, `admin.directory.device.chromeos.readonly`, `admin.directory.device.mobile.readonly`, `admin.directory.resource.calendar.readonly`, `admin.chrome.printers.readonly`, `apps.alerts` ✏️, `apps.licensing` ✏️, `chrome.management.appdetails.readonly`, `chrome.management.connectors.readonly`, `chrome.management.profiles.readonly`, `chrome.management.telemetry.readonly`, `cloud-identity.devices.readonly`, `drive.apps.readonly`, `drive.labels.readonly`, `ediscovery.readonly` *(중복 제외 총 39개, 대시보드 `[DWD Scope 목록 일괄 복사]` 기준)*<br>• ✏️ = **쓰기 가능**(수집기는 읽기 호출만). 읽기 전용 범위가 따로 없어 이것을 쓴다. Google 설명: `gmail.settings.basic` 메일 설정·필터 바꾸기, `gmail.labels` 라벨 고치기, `apps.groups.settings` 그룹 설정 관리, `admin.directory.user.security` 사용자 데이터 접근 권한 관리, `apps.alerts` 알림 지우기·피드백, `apps.licensing` 라이선스 관리. `script.processes` 는 보기 전용이다. `drive.readonly` 는 읽기지만 파일 본문까지 내려받을 수 있다 | `GW-01~25`, `GW-90` + 카탈로그 확장 API |
| **2순위 (관리자 OAuth)** | **자체 GCP Desktop OAuth 2.0**<br>(`GWS_COLLECTOR_REFRESH_TOKEN`) | **관리자 동의 Scope (15개)** | 위 **관리자 OAuth 15개** (DWD 전용 사용자 가장 호출은 자동 건너뜀) | 관리자 호출 15개 즉시 수집 |

---

## 5. Salesforce

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (OAuth Scopes & System Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **OAuth 2.0 (PKCE)**<br>(`SALESFORCE_COLLECTOR_REFRESH_TOKEN`) | **내장 PKCE 패키지 설치 또는 자체 Connected App OAuth Scopes (2개)** | 내장 앱 사용 시 먼저 패키지 설치(`https://login.salesforce.com/packaging/installPackage.apexp?p0=04taj000000rlATAAY`, Sandbox는 `test.salesforce.com`) 후 OAuth 동의: `api` (`Manage user data via APIs`), `refresh_token` (`Perform requests at any time / offline_access`) | `SF-01~12`, `SFS-01`, `SF-90` + 카탈로그 `sObjects` 전체 |
| | | **로그인 계정 프로필/권한셋 권한** | `API Enabled`, `View Setup and Configuration`, `View All Users`, `View Roles and Role Hierarchy`, `View All Profiles`, `View All Data` (또는 `Minimum Access - API Only` + 읽기 권한셋) | `Organization`, `User`, `Profile`, `PermissionSet`, `SamlSsoConfig`, `AuthProvider`, `Flow`, `ApexClass`, `NamedCredential` SOQL/Tooling 조회 |
| **2순위** | **Client Credentials (Connected App / ECA)**<br>(`CRED-SF-01`) | **Connected App / ECA 설정** | OAuth Scope `api` + Policies → `Enable Client Credentials Flow` 체크 및 `Run As (Username)`에 위 읽기 권한 통합 사용자 지정 | 1순위와 동일 (`SF-01~12`, `SF-90` 전체) |

---

## 6. Atlassian

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **사이트 API Token (권장)**<br>(`CRED-AT-01`, Basic Auth) | **토큰 종류 및 계정 역할** | 일반 API 토큰(`Create API token`, Unscoped) + **Jira Administrators** + **Confluence Administrators** + **Site / Org Admin** | `AT-01`, `JI-02~07`, `JI-10~11`, `CF-01~03`, `CF-10`, `JI-90`, `CF-90` + 카탈로그 전체 |
| **보조 (조직 감사)** | **Organization Admin API Key**<br>(`CRED-AT-ORG-01/02`) | **조직 API Key Scope (7개)** | `read:orgs:admin`, `read:directories:admin`, `read:groups:admin`, `read:events:admin`, `read:domains:admin`, `read:policies:admin`, `read:service-accounts-tokens:admin` | `AT-02~04`, `AT-90` (조직 정보·디렉터리·그룹·역할·도메인·정책·OAuth 클라이언트·조직 감사 이벤트) |
| **2순위** | **자체 OAuth 2.0 (3LO) 앱 연동**<br>(`ATLASSIAN_COLLECTOR_REFRESH_TOKEN`) | **3LO 핵심 OAuth Scopes (6개 + `offline_access`)** | `read:jira-user`, `read:jira-work`, `manage:jira-configuration` ✏️(쓰기 가능: 프로젝트·사용자 지정 필드 만들기 같은 Jira 관리 작업. 수집기는 읽기 호출만), `read:space:confluence`, `read:space-details:confluence`, `read:audit-log:confluence`, `offline_access` | `AT-01`, `JI-02~07`, `CF-01~02`, `CF-90` |

---

## 7. Google Cloud Platform (GCP & Gemini Enterprise)

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Scopes & IAM Roles) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **데스크톱 OAuth 2.0 (사람 동의형)**<br>(`CRED-GCP-01`, `GCP_COLLECTOR_REFRESH_TOKEN`) | **OAuth Scope (1개)** | `https://www.googleapis.com/auth/cloud-platform` *(범위 자체는 쓰기를 포함하며, 실제 API 권한은 동의 계정의 IAM 역할로 제한)* | `GCP-01~07` |
| | | **동의 계정 IAM 역할** | IAM 역할 7종 + `listUserLicenses` 맞춤 역할 + API 7개 활성화 *(연결 화면 안내 기준)*<br>*(선택·Antigravity 사용 기록: `roles/logging.privateLogViewer`(감사 로그), `roles/logging.viewer`(추론 응답))* | 프로젝트 IAM·서비스 계정·Cloud Asset·Cloud Logging·Gemini Enterprise(Discovery Engine) 에이전트 |

---

## 8. 1Password

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **Service Account Token**<br>(`CRED-OP-01`, `ONEPASSWORD_SERVICE_ACCOUNT_TOKEN`) | **서비스 계정 금고 권한** | Developer > Directory > Service Accounts 발급 토큰 + 수집 대상 금고(Vault)마다 **`Read Items`** 부여 | `OP-01` (계정·사용자·그룹·그룹 구성원), `OP-02` (금고·금고 권한·항목 메타데이터) |
| **보조 (감사 이벤트)** | **Events Reporting Token**<br>(`CRED-OP-02`, `ONEPASSWORD_EVENTS_TOKEN`) | **Events API 토큰** | Integrations > Events Reporting 발급 토큰 | `OP-03` (Sign-in attempts · Audit events · Item usages) |

---

## 9. Microsoft 365

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 스코프 (Application Permissions) | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **Microsoft Entra 앱 등록 (Client Credentials)**<br>(`CRED-M365-01`, `M365_TENANT_ID` · `M365_CLIENT_ID` · `M365_CLIENT_SECRET`) | **Microsoft Graph 애플리케이션 권한 27종 + Office 365 Management API 권한 3종 (관리자 동의)** | Entra 앱 등록 > API permissions > Microsoft Graph Application permissions 27종과 Office 365 Management APIs 권한 3종 부여 후 Admin consent 승인 | `M365-01~34` |

---

## 10. AWS (Amazon Web Services)

| 우선순위 | 연결 방식 | 구분 | 필수 권한 / 설정 | 대응 수집 항목 |
| :---: | :--- | :--- | :--- | :--- |
| **1순위** | **전용 읽기 전용 IAM 역할 + `ExternalId` 위임 (`AssumeRole`)**<br>(`AWS_ROLE_ARN`, `AWS_EXTERNAL_ID`, `CRED-AWS-01`) | **역할: 신뢰 정책 + 최소 권한 정책 / IAM 사용자: `sts:AssumeRole` 정책만** | 대시보드 **[SaaS 연결 → AWS]** 의 **[최소 권한 정책 복사]**(역할)·**[신뢰 정책 복사]**(역할 신뢰 관계)를 전용 IAM 역할(`arn:aws:iam::111122223333:role/...`)에 붙이고, 액세스 키를 가진 호출자 IAM 사용자에는 읽기 정책이 아니라 **[호출 주체 정책 복사]**(`sts:AssumeRole`)만 붙임 | `AWS-01~16` (선택한 묶음 전체) |
| **2순위** | **전용 IAM 사용자 액세스 키**<br>(`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `CRED-AWS-01`) | **최소 권한 정책** | 역할 위임이 어려운 경우에만 위 최소 권한 정책을 붙인 **수집 전용 IAM 사용자**의 액세스 키 발급 (**루트 계정 키·`AdministratorAccess` 관리자 키 절대 금지**) | `AWS-01~16` (선택한 묶음 전체) |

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
