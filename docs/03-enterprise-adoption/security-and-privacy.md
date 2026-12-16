# 보안 및 데이터 보호 원칙

AEGI Framework는 기업 보안팀이 민감한 SaaS 권한과 계정 정보를 외부로 내보내지 않고 분석하도록 아래 원칙을 강제한다.

## 1. 읽기 전용 수집

- 모든 SaaS 어댑터는 **읽기 요청**만 보낸다(GET과 허용된 읽기용 POST). 테넌트 설정, 계정, 권한, 웹훅을 생성, 수정, 삭제하지 않는다.
- 다만 받는 권한 범위(Scope)에는 쓰기가 포함된 것이 있다. 읽기 전용 범위가 따로 없거나, 필요한 조회 API가 그 범위를 요구하기 때문이다(예: GitHub `organization_administration`·`codespaces_secrets`·`repository_advisories`, Slack `admin`, GWS `gmail.settings.basic`·`gmail.labels`·`apps.groups.settings`·`admin.directory.user.security`·`apps.alerts`·`apps.licensing`, Jira `manage:jira-configuration`, GCP `cloud-platform`, Vercel 팀 범위 Access Token). 수집기는 이 범위로도 조회 호출만 보낸다.
- SaaS별 최소 필요 권한과 쓰기가 포함된 범위(✏️ 표시)는 [saas-adapter-scopes.md](../../runtime/docs/saas-adapter-scopes.md)에 공개되어 있다. 도입 전 보안 심의 자료로 쓴다.
- Splunk도 검색 전용 경로인 `/services/search/jobs`와 그 상태, 결과, 취소 경로만 허용한다. HEC 전송이나 쓰기 요청은 보내지 않는다.

## 2. 데이터 경계와 외부 통신 최소화

`runtime/` 실행 시 수집된 원본 데이터, 정규화 그래프, 판정 결과, 자격증명은 모두 도입 기업의 로컬이나 사내 디렉터리(`runtime/data/`, `runtime/.env`)에만 저장된다. 외부로 나가는 네트워크 요청은 아래 세 가지뿐이다. 별도 텔레메트리는 없다.

1. 도입 기업이 설정한 각 SaaS의 읽기 API. 수집기는 조회 호출만 보낸다.
2. 도입 기업이 연결한 사내 Splunk 검색 REST API(선택)
3. 도입 기업이 API 키를 직접 입력한 AI 제공자 API(선택)
   - 보내는 것: 사용자의 질문과, AI가 답하려고 부른 조회 도구의 결과. 도구는 그래프 객체, 관계, 계정, 동일인 연결, 실질 접근(`access_v2`), 설정 점검, 컴플라이언스 항목을 돌려주고, Splunk를 연결했다면 감사 로그 검색 결과도 돌려준다. 곧 계정 이름, 이메일, 권한, 로그 이벤트 같은 수집 데이터 일부가 그 AI 제공자에게 간다(`runtime/dashboard/server/assistant/provider.ts`, `runtime/dashboard/src/assistant/chatProtocol.ts`).
   - 자격증명(`.env`의 키와 토큰)은 보내지 않는다. AI 키를 넣지 않으면 이 요청은 없다.

## 3. 자격증명과 비밀값 보호

- 배포 저장소에는 어떤 OAuth Client Secret, API 토큰, 개인키(PEM), 테넌트 ID도 포함하지 않는다.
- 수집과 정규화 과정에서 API 응답에 포함된 비밀 성격의 최상위 필드는 식별자나 그래프 출력에서 제거한다.
- 대시보드 서버는 기본으로 `127.0.0.1:5199`에만 바인딩된다. 외부 접속(`AEGI_HOST=0.0.0.0`)을 열려면 반드시 `AEGI_PASSWORD`를 설정해야 한다.

## 4. 배포 전 자동 안전성 검사

이 저장소는 외부 기업에 제공하기 전 내부 환경 정보나 민감 패턴이 섞이지 않도록 `scripts/check-public-safety.mjs`를 제공한다.

```bash
npm run check:safety
```

검사 항목:
- 내부 운영/시험 전용 디렉터리(`registry`, `environments`, `env-automation`, `adapter-auto-setup`, `test-environment`, `golden-datasets`) 미포함 여부
- 개발자 로컬 PC 절대경로(사용자 홈 디렉터리 경로) 미포함 여부
- 실제 토큰·키 패턴(GitHub PAT, Slack Token, AWS Key, Anthropic Key, Google API/OAuth Key, 1Password 토큰, PEM Private Key) 미포함 여부
- 내부 시험 도메인·계정, 팀 운영 주소, 개인 이메일, Google Drive/Docs 공유 링크 미포함 여부

## 5. 도입 종료와 PC 회수

수집 원본은 실행마다 쌓이고 자동으로 지우지 않는다. 같은 원본이 합치기와 게시 단계에서 여러 벌 복사된다. 도입을 끝내거나 PC 를 돌려받을 때는 아래를 지운다.

**데이터 폴더** (`runtime/data/`, `AEGI_DATA_DIR` 로 바꿨다면 그 폴더)

| 경로 | 담긴 것 |
| --- | --- |
| `collected/raw/<run id>/`, `collected/runs/<run id>.json` | 수집 원본과 실행 기록. 실행 기록에는 요청 주소와 오류 본문이 남는다 |
| `merged-session/`, `merged/`, `merged-import/` | 게시하려고 합친 원본 사본 |
| `datasets/<run id>/` | 정규화 결과 |
| `standards/<run id>/` | 기준별 판정 결과 |
| `aegi.sqlite` | 게시한 스냅샷, 판정, 예외와 조치 상태 |
| `setup-output/secrets/` | 화면에서 만든 GitHub App 개인키 |
| `tls/` | 로컬 HTTPS 인증서와 키 |
| `jobs/`, `jobs-check/`, `estimate/`, `collector.config.json`, `collect.lock`, `publish-failures.json` | 작업 상태와 설정 |

`aegi reset --yes` 가 이 폴더를 통째로 지운다. `AEGI_DATA_DIR` 를 썼다면 같은 값을 준 채로 실행한다. 서버와 수집은 먼저 끈다.

**데이터 폴더 밖** (`reset` 이 지우지 않는다)
- `runtime/.env`(`AEGI_ENV_FILE` 로 바꿨다면 그 파일): SaaS 토큰·키, AI 키, Splunk 토큰이 평문으로 들어 있다.
- `.env` 의 `*_KEY_FILE`, `GITHUB_APP_PRIVATE_KEY_FILE` 이 가리키는 키 파일
- `runtime/setup-output/secrets/`: 옛 판이 GitHub App 개인키를 둔 곳. 있으면 지운다.
- `aegi import --raw` 로 가져온 수집 폴더. 다른 PC 에서 옮겨 온 원본이다.
- OS 임시 폴더의 `aegi-activities-*`: 감사 로그를 정규화할 때 쓰고 지운다. 중간에 멈췄으면 남는다.
- 브라우저 저장소: 대시보드가 화면 설정과 수집 자격증명 대장(비밀값 없음)을 localStorage 에 둔다. 브라우저에서 이 사이트 데이터를 지운다.

SaaS 쪽에서 만든 수집용 앱·토큰·서비스 계정은 PC 를 지워도 남는다. 각 SaaS 관리 화면에서 회수한다([saas-adapter-scopes.md](../../runtime/docs/saas-adapter-scopes.md)에 SaaS 별 자격증명이 있다).
