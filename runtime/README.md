# AEGI 로컬 런타임 (`runtime/`)

회사 PC 한 대에 AEGI를 설치해 쓰는 판이다. 클라우드나 DB 서버 없이 그 PC 안에서 모두 돈다.
- 11개 SaaS 수집: Okta, Google Workspace, GitHub, Slack, Salesforce, Atlassian(Jira, Confluence), Gemini Enterprise, Microsoft 365, 1Password, AWS, Vercel
- 정규화와 위협 판정
- 대시보드
- AI 질문

화면과 판정은 `runtime/dashboard/`, `runtime/engine/`에서 직접 관리한다.

수집한 데이터와 자격증명은 그 PC의 `data/`와 `.env`에만 남는다. 자격증명(토큰, Client Secret, 개인키)은 `.env`에 암호화하지 않은 평문으로 저장된다. 디스크 암호화(Windows BitLocker, macOS FileVault 등)를 켜고, `.env`와 `data/`는 실행 계정만 읽을 수 있게 둔다. 수집 대상 SaaS API 외에 밖으로 나가는 요청은 없으며, 예외는 사용자가 직접 켠 기능(Splunk 연결, AI 비서)뿐이다.
- **수집 대상 SaaS API**: 조회 호출(GET과 허용된 읽기용 POST)만 보낸다.
- **Splunk 연결**(설정한 경우): 사용자가 지정한 `SPLUNK_URL`의 검색 REST(`/services/search/jobs`)로만 조회한다.
- **AI 비서**(`AEGI_ASSISTANT_API_KEY`를 넣고 비서를 쓸 때만):
  - 전송 대상: 선택한 제공자 호스트 — Anthropic(`https://api.anthropic.com`), Gemini(`https://generativelanguage.googleapis.com/v1beta/openai`), OpenAI(`https://api.openai.com/v1`), 또는 `AEGI_ASSISTANT_BASE_URL`로 지정한 HTTPS 주소.
  - 전송 데이터: 질문(첨부 이미지 포함), 대화 맥락(대화 이력, 화면 초점, 작업 공간 정보), 그리고 AI가 답하려고 조회한 그래프·위협·감사 로그 결과(객체 키, 이름, 이메일, 권한, 로그 이벤트 등). SaaS 자격증명은 가지 않는다. Adapters의 연결 시험은 합성 문장만 보내고 그래프 데이터는 보내지 않는다.
  - 끄는 방법: Adapters의 「AI 연결」 카드나 `.env`에서 `AEGI_ASSISTANT_API_KEY`를 비우면 요청 전에 차단되어 꺼진다.

## 필요한 것

- **Node.js 22.13 이상**
- **Python 3**(표준 라이브러리만): 컴플라이언스의 「관리자 인증 보호」 검사와 기준별 설정 판정(Config Findings)에 쓴다. 없으면 관리자 인증 검사는 실패로 기록되고, 설정 판정은 건너뛴다.
- 1Password 를 수집할 때만 **1Password CLI(`op`)**: 수집기가 사용자·그룹 목록을 `op` 로 읽는다. 없으면 Adapters 카드에 「op CLI 미설치」가 뜬다. 설치: https://developer.1password.com/docs/cli/get-started/
- 저장소를 clone해 쓰는 경우에만 **Git**과 처음 한 번 패키지를 받을 **인터넷**이 필요하다. 배포 zip은 바로 실행된다.

## 설치와 실행

### 1. 받기

```bash
git clone https://github.com/AEGI-Inc/aegi-framework.git
cd aegi-framework/runtime
```

아래 명령과 경로는 모두 이 `runtime/` 폴더 기준이다. 배포 zip(`aegi-solution-<버전>.zip`)을 받았으면 풀기만 하세요.

### 2. 실행

- Windows: `start.cmd`
- macOS, Linux: `./start.sh`

- clone한 폴더는 처음 한 번 실행용 패키지를 설치한다(`npm install --omit=dev`).
- `.env`가 없으면 `.env.example`을 복사해 만든다.
- 브라우저에 `http://127.0.0.1:5199`가 열린다. 처음에는 데이터가 없어 빈 화면이다.

### 3. 자격증명 넣기

두 방법 중 하나를 고르세요.
- **화면에서**: Adapters 메뉴에서 SaaS를 고르고 연결하세요. OAuth 탭에서 자체 OAuth 앱을 연결하거나, 직접 입력 탭에서 API 키나 토큰(GitHub은 「새 GitHub App 생성 (Manifest)」 포함)을 저장하세요.
- **파일로**: `.env`에 SaaS별 값을 채우세요. 항목은 `.env.example`에 있다. 비어 있는 SaaS는 수집하지 않는다.

SaaS별로 필요한 권한과 발급 방법은 다음 문서에 있다.
- [docs/saas-collection-guide.md](docs/saas-collection-guide.md)
- [docs/saas-adapter-scopes.md](docs/saas-adapter-scopes.md)
- [docs/saas-permission-api-list.md](docs/saas-permission-api-list.md)
- [docs/saas-adapter-guide.html](docs/saas-adapter-guide.html): 브라우저로 여세요.

Vercel은 Adapters의 Vercel 카드에서 Team ID와 그 팀의 모든 프로젝트로 범위를 제한한 Access Token을 등록합니다. 토큰을 만들 때 만료일을 지정하세요. 팀 범위 토큰에는 해당 팀에 대한 쓰기 권한이 있을 수 있으며, AEGI 수집기는 조회 요청(GET)만 보냅니다. 조회 가능한 항목은 Vercel 플랜과 계정 역할에 따라 달라집니다. 환경변수 이름은 VERCEL_TEAM_ID와 VERCEL_ACCESS_TOKEN입니다. 프로젝트, 배포, 도메인, 권한과 연동 설정을 읽고 배포 생성 URL의 공개 가능성을 표시합니다. Vercel 감사 로그와 전용 위협 판정은 지원 범위 밖입니다. [Vercel Access Token 안내](https://vercel.com/docs/accounts/access-tokens)

### 4. 수집

- **화면에서**: Adapters의 「이 SaaS 수집 실행」을 누르세요.
- **터미널에서**: `collect.cmd`(macOS, Linux는 `./collect.sh`)를 실행하세요.

수집, 정규화, 판정, 게시가 이어서 돌고 그래프, Threat, Compliance가 채워진다. 수집은 읽기 요청만 보낸다(받는 권한 범위에 쓰기가 포함된 것은 [saas-adapter-scopes.md](docs/saas-adapter-scopes.md)의 ✏️ 표시).

먼저 화면을 둘러보려면 빈 그래프의 「샘플로 둘러보기」를 누르세요. 합성 샘플 회사(메일 도메인 `example.com`)가 올라온다.

### 5. 다시 수집하기

수집은 자동으로 반복되지 않는다. SaaS 설정이 바뀐 것을 화면에 반영하려면 수집을 다시 실행하세요. 방법은 처음 수집과 같다(화면의 「이 SaaS 수집 실행」, `collect.cmd`, `aegi collect`).

- 지난 수집 이후 바뀐 것만 읽는 증분 수집은 없다. 다만 시간 상한이나 중지로 끊긴 수집은 다음 수집에서 이어 받는다(아래). 이어 받지 않고 모두 새로 받으려면 화면의 「처음부터 다시 받기」를 켜거나 `aegi collect --no-resume` 으로 실행하세요.
- 감사 로그처럼 기간이 있는 호출은 `AEGI_COLLECT_DAYS`(기본 30)일 전부터 읽는다. 시작 시각을 고정하려면 `AEGI_COLLECT_SINCE`(예: `2026-11-01T00:00:00Z`)를 두세요.
- 수집 시간은 사용자·그룹 수에 비례한다(Okta 사용자 4,700·그룹 6,500 규모에서 약 3시간). SaaS 하나의 단계(1단계 설정, 2단계 로그 각각)마다 기본 120분 시간 상한이 걸린다. 우선순위는 `AEGI_COLLECT_TIME_LIMIT_MINUTES_<PROVIDER>`(예: `AEGI_COLLECT_TIME_LIMIT_MINUTES_OKTA`) → `AEGI_COLLECT_TIME_LIMIT_MINUTES` → 기본 120분이며, `0` 또는 `off` 로 상한을 끈다. 상한에 걸린 SaaS는 받은 데까지 게시하고 다음 SaaS로 넘어가며, `AEGI_COLLECT_RESUME_HOURS`(기본 72시간, 0이면 끔) 동안 요청이 동일한 페이지는 다음 수집에서 이어 받는다. 수집 기간이 달라진 감사 로그 요청은 새로 실행한다.
- 사용자, 파일, 채널, 프로젝트마다 도는 큰 호출(예: Google Workspace `GW-07` Drive 파일과 권한, GCP `GCP-08` 프로젝트·조직 IAM 명단, Slack `SL-04` 채널 멤버, Microsoft 365 `M365-15` Drive 항목과 공유 권한)은 한 번에 15분씩만 돌고, 그동안 시작하지 않은 다른 호출에 차례를 넘긴 뒤 이어 간다. 그래서 큰 호출 하나가 상한을 다 써도 그 호출에 기대지 않는 뒤 호출은 시작된다. GCP 는 프로젝트·조직 목록(`GCP-01`)과 IAM 명단(`GCP-08`)이 나뉘어 있어 `GCP-01` 이 끝나면 `GCP-02`~`GCP-06` 은 `GCP-08` 을 기다리지 않고 바로 돈다. 한 번에 쓰는 시간은 `AEGI_COLLECT_CALL_SLICE_MINUTES`(기본 15분)로 바꾸고, `0` 또는 `off` 면 예전처럼 앞 호출이 끝나야 다음 호출이 시작된다. 상한에 걸린 큰 호출은 partial 로 남고 다음 수집에서 이어 받는다.
- 큰 호출을 끝까지 받으려면 그 SaaS 만 상한을 늘리거나 끈다(예: `AEGI_COLLECT_TIME_LIMIT_MINUTES_GWS=off`). 직원 약 4,700명 테넌트에서 `GW-07` 은 두 번의 120분 동안 약 180만 건을 받고도 끝나지 않았고, `SL-04` 는 약 73만 건에 120분 대부분을 썼다. 파일과 채널 수에 비례하므로, 상한을 끄면 이런 규모에서는 SaaS 하나에 몇 시간이 걸릴 수 있다.
- 이어 받기는 원래 수집 시각이 허용 시간 안이고 현재 요청과 인증 정보가 같은 페이지에 적용된다. 인증 정보가 바뀌거나 원본이 만료되면 새로 받는다. 테넌트 확인 호출도 항상 새로 받는다.
- 큰 테넌트에서 양을 제한하려면 `AEGI_COLLECT_FANOUT_LIMIT`(fanout 부모 수 상한), `AEGI_COLLECT_MAX_PAGES`(호출당 최대 쪽 수 상한)를 둔다(비거나 0이면 상한 없음). GitHub 수집 API 목록 호출(Actions 아티팩트 목록 등)은 따로 기본 100쪽(1만 건)에서 멈추고 partial 로 남으며 `AEGI_COLLECT_GITHUB_MAX_PAGES` 로 바꾼다. Actions 아티팩트 목록은 최신순이라 한 쪽이 모두 수집 기간보다 앞서면 거기서 멈춘다(멈춘 저장소는 호출 기록에 `period_stop` 으로 남는다). 호출 한도나 서버 오류로 10초 넘게 기다리면 수집 로그에 `[대기]` 줄이 남는다.
- 수집은 두 단계다. 1단계에서 고른 SaaS 의 설정을 차례로 받고, 모두 끝나면 한 번 게시한다. 2단계에서 감사 로그를 받고, 끝나면 1단계 결과와 합쳐 다시 게시한다. 1단계 설정 게시가 실패한 SaaS 는 감사 로그를 받기만 하고 게시하지 않는다. 수집은 매번 `AEGI_COLLECT_DAYS` 기간 전체를 다시 받으므로, 다음 수집에서 설정 게시가 되면 그 기간의 감사 로그도 함께 게시된다. 받아 둔 원본을 바로 쓰려면 원인을 고친 뒤 `aegi import --raw` 로 게시한다. SaaS 하나가 끝날 때마다 게시하지는 않는다. 열려 있는 화면은 새로 고치면 새 스냅샷을 읽는다.
- 수집 중지(화면의 「수집 중지」)는 누른 때에 따라 다르다.
  - 수집 중: 받던 SaaS 는 끝난 호출까지, 앞서 끝난 SaaS 는 전부 게시하고 멈춘다. 다음 수집은 받은 데부터 이어 받는다.
  - 정규화 중: 이번 단계는 게시하지 않고 멈춘다. 앞서 게시한 결과(예: 1단계)는 그대로 남는다.
  - 게시 중: 중지할 수 없다.
- 시간 상한이나 중지로 덜 받은 SaaS 는 수집 완료 화면에 「시간 상한으로 덜 받은 SaaS」로 따로 보인다. 끝까지 받지 못한 호출에 기대는 점검은 「없음」이나 「실패」로 단정하지 않는다. 예를 들어 다중 인증 점검(R6)은 인증 수단을 받는 호출(Okta `OK-04` 등)이 끝나지 않았으면, 수단이 안 보이는 사람을 실패 대신 「수집 미완료」로 낸다.
- 접근 표(Explorer 의 사람별 접근, AI 권한 분석)는 게시할 때 만든다. 저장 방식이 바뀐 판으로 올리면 이전에 게시한 스냅샷에는 새 접근 표가 없어 「접근 표가 없다」고 나온다. 한 번 다시 수집하거나 `aegi import --raw <수집 폴더>` 로 다시 게시하면 생긴다.
- 스냅샷은 최근 3개만 남긴다. 위협과 컴플라이언스 예외와 조치 진행 상태는 스냅샷과 따로 저장돼 다시 수집해도 남는다.
- Splunk 로그 조회 캐시는 비운다. 객체 키가 바뀔 수 있기 때문이다.
- SaaS 하나만 다시 수집하면(화면의 SaaS별 버튼, `--only`), 나머지 SaaS는 가장 최근에 받은 원본을 붙여 함께 게시한다. 그래프에서 다른 SaaS가 빠지지 않는다.
- 호출 일부가 실패해도 받은 것으로 게시하고, 못 읽은 영역은 coverage에 「미확인」으로 남긴다. 받은 호출이 하나도 없으면 게시하지 않고 이전 스냅샷을 그대로 둔다.
- 수집 원본(`data/collected/runs/`, `data/collected/raw/`)은 실행마다 쌓이고 자동으로 지우지 않는다. 공간이 모자라면 오래된 실행의 `runs/<run id>.json`과 `raw/<run id>/`를 지우거나, `reset --yes` 뒤 다시 수집하세요.
- 같은 쪽을 되풀이해 받은 원본(예: 쪽 넘김이 고쳐지기 전 판의 Jira `getPlans` 가 같은 첫 50건을 수만 쪽 받은 경우)은 자동으로 지우지 않는다. 지금 판은 같은 응답이 다시 오면 `page_body_repeated` 로 멈춘다.
  - 그 SaaS 를 다시 수집하면 지우지 않아도 된다. 게시는 호출마다 가장 최근 실행만 합치므로, 새 실행이 그 호출을 받으면 옛 실행의 되풀이 쪽은 읽지 않는다.
  - 다시 수집하지 않고 옛 실행을 `import --raw` 로 게시하면 되풀이 쪽을 모두 읽는다. 객체 수는 같지만 객체마다 관찰 기록이 쪽 수만큼 붙어 메모리와 시간이 크게 는다(88,072쪽에서 힙 약 8GB, 5분 넘음). 이때는 먼저 그 SaaS 를 다시 수집하거나, 옛 실행의 `runs/<run id>.json`과 `raw/<run id>/`를 지운 뒤 다시 수집하세요.

**정기 실행**

런타임에는 스케줄러가 없다. OS 예약 작업으로 `collect`를 부르세요.
- `--serve` 없이 부르세요. `collect.cmd`와 `collect.sh`는 `--serve`를 붙여 수집 뒤 서버를 띄우므로, 서버가 이미 떠 있으면 포트가 겹친다.
- 서버가 떠 있어도 된다. 수집은 같은 `data/aegi.sqlite`에 게시하고, 화면은 새로 고치면 새 스냅샷을 읽는다.
- 터미널 수집과 예약 수집은 화면의 「수집 실행 중」 상태를 보지 않는다. 화면에서 수집을 돌리는 시간과 겹치지 않게 잡으세요.
- 실패하면 종료 코드 1로 끝난다. 로그의 `[오류]` 줄에서 원인을 확인하세요.
- 토큰을 회전하는 SaaS는 수집이 새 토큰을 `.env`에 다시 쓴다. 예약 작업을 돌리는 계정이 `.env`에 쓸 수 있어야 한다.
- 주기는 테넌트 크기와 SaaS API 호출 한도에 맞추세요. 한 번 수집에 걸리는 시간은 실행 로그와 Adapters의 호출 현황에서 확인하세요.

Windows 작업 스케줄러(매일 03:00). 폴더 경로는 설치 위치로 바꾸세요.

```powershell
schtasks /Create /TN "AEGI collect" /SC DAILY /ST 03:00 /TR "cmd /c cd /d C:\aegi\runtime && node --import tsx bin\aegi.ts collect >> data\collect.log 2>&1"
```

macOS, Linux cron(매일 03:00). cron은 `PATH`가 짧으므로 `node`를 전체 경로로 적으세요.

```bash
0 3 * * * cd /opt/aegi/runtime && /usr/local/bin/node --import tsx bin/aegi.ts collect >> data/collect.log 2>&1
```

배포 zip이면 `node --import tsx bin/aegi.ts collect` 대신 `node dist/aegi.mjs collect`를 쓰세요.

### 6. 감사 로그와 AI (선택)

- **Splunk**: 감사 로그를 쓰는 Timeline, Event Board, AI 로그 검색이 켜진다. Adapters의 「Splunk 연결」 카드나 아래 「Splunk 연결」을 따르세요. AWS를 제외한 수집 SaaS 9개와 Snowflake까지 10개의 감사 로그를 해석한다.
- **AI 키**: Anthropic, Gemini, OpenAI 중 하나를 넣으면 「AEGI AI에게 질문」이 켜진다. Adapters의 「AI 연결」 카드나 `.env`에 넣으세요.

### 문제 해결

```bash
node --import tsx bin/aegi.ts doctor      # clone한 폴더
node dist/aegi.mjs doctor                 # 배포 zip
```

doctor는 Node, Python, `.env`, AI 키, SaaS별 자격증명 준비 상태, 현재 데이터, Splunk 연결을 점검한다.

## 화면

| 메뉴 | 내용 |
| --- | --- |
| Overview | 위협 수, 마지막 수집, SaaS별 수집 상태, 우선 위협 |
| Cross-SaaS Graph | SaaS를 잇는 사람, 그룹, 앱, 자격증명 관계 그래프 |
| Explorer | SaaS 간 연결 경로와 자산 검색 |
| 시나리오 매트릭스 | 위협 유형·연동 지점 매트릭스 기반 시나리오 작성 및 엔진 위협 기준 검사 |
| Threat | 위협 목록과 상세. 조치 지점, Access Gap, 예외, 「이 위협 다시 확인」 |
| Event Board | 감사 로그 조사(Splunk 필요) |
| Compliance | ISMS-P, PIPA, ISO 27001 항목 판정과 근거, 예외 |
| Adapters | SaaS 연결, 수집 실행, 호출 현황, Splunk, AI 연결 |
| Manual | 메뉴 안내 |

## 명령

clone한 폴더는 `node --import tsx bin/aegi.ts <명령>`(또는 `npm run aegi -- <명령>`)으로 실행하세요. 배포 zip은 `node dist/aegi.mjs <명령>`으로 실행하세요.

| 명령 | 하는 일 |
| --- | --- |
| `start [--port 5199] [--no-open]` | 대시보드를 연다. 게시된 데이터가 없으면 빈 데이터셋을 올린다 |
| `collect [--only github,okta] [--serve]` | `.env`의 SaaS를 읽기 전용으로 수집한 뒤 정규화, 판정, 게시 |
| `import --raw <수집 폴더> [--run <id>]` | 다른 PC에서 수집한 원본(`runs/`, `raw/`)을 가져와 같은 과정을 거친다. `--run` 이 없으면 폴더 안 완료 실행들을 호출별 최신으로 합쳐 가져온다 |
| `doctor [--estimate]` | 설치와 연결 상태 점검 (`--estimate`: Okta 사용자 수만 임시로 읽어 수집 시간·분석 메모리 예측) |
| `splunk` | Splunk 인증, 인증서, 출처별 최근 7일 이벤트 수만 점검 |
| `sample` | 합성 샘플을 올린다 |
| `reset --yes` | `data/`를 지운다(`.env`는 남긴다) |

Windows PowerShell 에서는 `npm run aegi -- collect --only okta` 처럼 `--` 뒤에 옵션을 주면 PowerShell 의 npm 이 `--` 를 먹어 옵션이 사라진다(이 예에서는 `.env` 의 SaaS 전부를 수집한다). 옵션이 있는 명령은 `node --import tsx bin/aegi.ts collect --only okta` 나 `collect.cmd --only okta` 로 실행한다.

**파일 위치**
- `.env`는 설치 폴더 최상위에 있다. 다른 파일은 `AEGI_ENV_FILE`로 지정한다.
- 데이터는 설치 폴더의 `data/`에 있다. 다른 폴더는 `AEGI_DATA_DIR`로 지정한다.
  - `aegi.sqlite`: 그래프 스냅샷, 판정, 예외, 조치, 로그 캐시
  - `collected/`: 수집 원본
  - `datasets/`: 정규화 결과
- 분석(정규화·판정) 자식 프로세스의 최대 힙(MB)은 `AEGI_MAX_HEAP_MB`로 지정한다. 비우면 Node.js가 확인한 메모리 한도의 60%(최소 2048MB, 고정 상한 없음)를 쓴다. 컨테이너 한도를 Node.js가 확인하지 못하면 `AEGI_MAX_HEAP_MB`를 직접 지정한다.
- 한 SaaS의 게시가 실패했을 때 대응은 `AEGI_PUBLISH_ON_FAIL`로 고른다. `keep-previous`(기본)는 지난 게시 결과로 대신하고 그 게시도 실패하면 해당 SaaS를 빼고 다시 게시한다. `exclude`는 이번·이전 결과를 바로 빼고 나머지만 게시한다. `stop`은 더 게시하지 않고 직전 스냅샷을 유지한 채 오류로 끝낸다. 그 전에 이번 실행에서 게시한 SaaS(또는 1단계 설정)는 되돌리지 않고 반영된 채로 남으며, 오류 문구가 무엇이 남았는지 알린다. 감사 로그(2단계)만 실패하면 `exclude`여도 이미 게시한 그 SaaS의 설정은 남기고 로그만 뺀다.
- 실패 대응 우선순위는 `aegi collect --on-fail <값>` → `AEGI_PUBLISH_ON_FAIL_<PROVIDER>` → `AEGI_PUBLISH_ON_FAIL` → `keep-previous` 순이다.
- `aegi import --raw <수집 폴더> [--run <id>] --exclude <provider,...>`로 특정 SaaS를 이번·이전 실행 모두에서 빼고 게시할 수 있다.
- Slack Web API가 사내 게이트웨이를 거쳐야 하면 `.env`에 `AEGI_SLACK_API_BASE`(예: `https://<사내 게이트웨이>/api`, 기본 `https://slack.com/api`)를 지정한다(셸 환경변수에 설정한 값이 있으면 `.env`보다 먼저 쓰인다). 수집, 연결 확인, OAuth, `doctor` 점검의 토큰 확인이 모두 이 주소를 쓴다.

**접속과 보안**
- 서버는 기본으로 `127.0.0.1:5199`에서만 열리고 로그인이 없다.
- 다른 PC에서 열려면 `.env`에 `AEGI_HOST=0.0.0.0`과 `AEGI_PASSWORD`를 두세요. 비밀번호가 없으면 열지 않는다. 예전 이름 `AEGI_DEMO_PASSWORD`도 읽는다.
- 비밀번호로 열면 한 주소에서 15분 안에 10번 틀린 뒤로는 남은 시간 동안 로그인을 막는다(429, `Retry-After`). 서버를 다시 켜면 초기화된다.
- 배포본에는 외부 앱의 비밀키(Client Secret, GitHub App 개인키)를 포함하지 않는다.
- 각 SaaS는 **OAuth 연결**과 **API Key, 토큰 직접 입력**을 모두 지원한다. OAuth 연결은 자체 등록 OAuth 앱의 Client ID와 Secret을 넣고, Salesforce는 PKCE 무비밀 패키지를 지원한다. GitHub 직접 입력에는 사내 전용 App Manifest 1-클릭 생성이 들어 있다.
- 직접 등록한 OAuth 앱의 Redirect URI에는 `http://127.0.0.1:5199/__aegi/oauth/callback`을 등록하세요. Salesforce는 `http://localhost:5199/__aegi/oauth/callback`, Slack은 `https://127.0.0.1:5199/__aegi/oauth/callback`이다.

## Splunk 연결

Splunk 를 어떻게 설치했는지, 로그를 어느 index 로 받는지는 회사마다 다르다. 설치판은 그 부분을 만들지 않고 연결만 한다. 필요한 것은 둘이다.

**1. 연결 정보** (`.env`)

| 키 | 값 |
| --- | --- |
| `SPLUNK_URL` | 검색 REST 주소. 관리 포트(보통 `https://<host>:8089`) |
| `SPLUNK_TOKEN` | Splunk 인증 토큰(Settings의 Tokens 메뉴). 감사 로그 index 를 읽는 검색 전용 계정으로 만든다 |
| `SPLUNK_CA_FILE` 또는 `SPLUNK_TLS_SHA256` | 인증서 확인. 공인 인증서면 둘 다 비운다. 사내 CA 면 CA 파일, 자체 서명이면 서버 인증서 SHA-256 지문 |
| `SPLUNK_SOURCES_FILE` | 출처 설정 파일(기본 `.env` 옆 `splunk.sources.json`) |

**2. 출처 설정** (`splunk.sources.json`): 어느 index, sourcetype 이 어느 SaaS 감사 로그인지 적는다. 형식은 운영 Connector 설정(엔진 `scripts/stream/splunk/query/config.example.json`)의 `sources` 와 같고, 그 파일을 그대로 줘도 읽는다.

| 칸 | 뜻 |
| --- | --- |
| `ref` | 출처 이름(AI 가 고르는 이름) |
| `provider` | `okta`, `github`, `slack`, `gws`, `salesforce`, `atlassian`, `microsoft`, `onepassword`, `snowflake`, `gcp` 중 하나 |
| `index`, `sourcetype` | 회사 Splunk 의 값. `sourcetype` 은 아래 표의 이름(대소문자 무관)이나 공식 애드온 이름이어야 Timeline, Event Board 가 해석한다 |
| `isolation` | 이 index 가 이 tenant 전용이면 `{"dedicated": true}`. 여러 tenant 가 섞여 있으면 `{"field": "<JSON 경로>", "value": "<tenant id>"}` |
| `fields` | AI 가 쓰는 필드 이름과 원문 JSON 경로의 대응 |

Timeline 과 Event Board 는 `sourcetype` 이름으로 해석기를 고른다. 이름은 대소문자를 가리지 않는다. 표에 없는 sourcetype 은 AI 로그 검색에서만 쓰인다.

| SaaS | `sourcetype` | 함께 받는 공식 애드온 이름 | 원문(`_raw`) |
| --- | --- | --- | --- |
| Okta | `okta:im2:log` | `OktaIM2:log` | System Log API 이벤트 |
| Google Workspace | `gws:reports:activity` | `gws:reports:<앱>`(admin, login, drive, token, saml 등) | Reports API activity |
| GitHub | `github:cloud:audit` | 같은 이름 | 감사 로그 API 이벤트 |
| Slack | `slack:audit` | | Audit Logs API 이벤트 |
| Salesforce | `sfdc:setupaudittrail` | `sfdc:SetupAuditTrail` | SetupAuditTrail 행 |
| Atlassian | `jira:audit`, `confluence:audit`, `atlassian:guard:audit` | `jira:cloud:audit:log`, `jira:audit:log`, `jira:datacenter:audit:log` | Jira·Confluence 감사 기록, 조직 감사 이벤트 |
| Microsoft 365 | `azure:aad:signin`, `azure:aad:audit`, `o365:management:activity` | `azure:monitor:aad`(Event Hub) | Graph 로그인·디렉터리 감사, Management Activity API. Event Hub 진단 기록(`records[]`, `category`+`properties`)도 푼다 |
| 1Password | `onepassword:audit` | | Events API 감사 이벤트 |
| Snowflake | `snowflake:login`, `snowflake:query`, `snowflake:grant` | | ACCOUNT_USAGE 의 로그인·쿼리·권한 부여 기록 행(JSON) |
| Gemini Enterprise | `gcp:gemini:log` | `google:gcp:pubsub:message`(Pub/Sub) | Cloud Logging 감사 로그 항목. Pub/Sub 의 `{"data": <LogEntry>}` 도 푼다 |

- 원문에서 시각·행위자·대상을 하나도 읽지 못하면 이벤트로 쌓지 않고 출처 상태에 `mapping_errors` 로 표시한다. 조회는 `partial` 로 끝나고 다른 출처는 그대로 보인다. 이 표시가 나오면 그 출처의 원문 모양과 sourcetype 을 확인한다.
- 원문을 감싼 모양은 위 표에 적은 두 가지(Pub/Sub `data`, Event Hub 진단 기록)만 푼다. Event Hub 진단 기록 중 로그인·감사 이외의 category(예: 위험 사용자)는 버린다.
- AI 로그 검색은 출처 설정의 `fields` 경로로 검색한다. 감싼 원문이면 `data.protoPayload.methodName` 처럼 감싼 경로로 적는다.
- 1Password, Slack 의 공식 애드온 sourcetype 이름은 확인하지 못했다. 위 표의 이름과 다르면 Timeline 에 나오지 않는다(AI 로그 검색은 된다).
- 시각은 ISO 8601 문자열이어야 한다. 시간대가 없으면 UTC 로 읽는다(Snowflake `TIMESTAMP_LTZ` 를 시간대 없이 내보내면 시각이 밀린다). 숫자(epoch)면 이벤트 시각 대신 Splunk `_time` 을 쓴다.
- 출처는 16개까지다. 넘으면 Splunk 연결 전체를 거절하므로 쓰지 않는 SaaS 의 출처는 지운다. 예시 파일은 16개를 다 쓴다.
- 이 런타임은 Snowflake 를 수집하지 않아 그래프에 Snowflake 객체가 없다. Snowflake 로그는 보이지만 그래프 객체와 이어지지 않는다.
- 설치판은 Splunk 에 검색만 한다. 엔진 `SearchTransport` 가 허용하는 경로는 `/services/search/jobs` 와 그 상태, 결과, 취소뿐이고, 설치판은 HEC 전송을 쓰지 않는다.
- 조회 결과는 `data/aegi.sqlite` 의 로그 캐시에 `AEGI_LOG_CACHE_HOURS`(기본 24) 시간 둔다. 그래프를 새로 게시하면 비운다.
- `aegi splunk` 는 검색 하나(`| tstats count … by index sourcetype`, 최근 7일)로 인증, 인증서, 출처별 건수와 마지막 시각을 보여 준다. tenant 필드로 거르는 출처는 index 전체 수다.
- Splunk 연결과 AI 키는 Adapters 의 「Splunk 연결」, 「AI 연결」 카드에서도 저장한다. 값은 `.env` 에 쓰고 화면에는 저장 여부만 보인다. Splunk 값은 서버 재시작 없이 반영된다.
- `SPLUNK_URL` 이 없으면 Timeline 과 AI 로그 검색만 꺼지고(`splunk_not_configured`) 나머지 화면은 그대로 돈다.

## 운영 구조와의 대응

| 운영 | 설치판 | 방법 |
| --- | --- | --- |
| Cloudflare KV Vault (자격증명) | `.env` 하나 | 엔진 수집기가 원래 `.env` 형식을 읽는다. tenant 식별값도 `.env` 에서 수집 설정으로 만든다 (`src/collectorConfig.ts`) |
| Cloudflare D1 (스냅샷, 예외, 조치, 로그 캐시) | `data/aegi.sqlite` (`node:sqlite`) | D1Like, SqlExecutor 어댑터 (`src/db.ts`). 마이그레이션은 운영과 같은 네 묶음 |
| `npm run publish` (D1 REST) | `src/publish.ts` | 엔진 `computeSnapshot`, `loadSnapshot`, 번들 대조, `setHead` 를 같은 순서로 |
| Pages + Function, 지역 AI Worker | Node HTTP 서버 하나 (`src/server.ts`) | 대시보드 `handleMeasured` 를 그대로 부르고 바인딩만 로컬로 |
| KV 로그인 기록 | 메모리 | 비밀번호가 없으면 서버가 서명한 세션을 붙인다. 운영의 공개 접속은 로그 검색을 막기 때문이다 |
| Splunk Connector (EC2) | 같은 프로세스의 로그 서비스 (`src/logs.ts`, `src/splunk.ts`) | 운영 Connector 와 같은 서비스를 같은 프로세스에서 조립한다. 엔진 `QueryService`, `EventService` 가 `SearchTransport` 를 거쳐 회사 Splunk 검색 REST 를 부른다 |

Timeline, AI `search_logs`/`read_logs` 는 운영과 같은 코드가 같은 Splunk REST 요청을 보낸다.

Compliance: 「관리자 인증 보호」 검사는 수집 데이터로 로컬에서 돌고 Python 3 이 필요하다. 다른 Python 은 `AEGI_PYTHON` 으로 지정한다. Python 이 없으면 검사가 실패로 기록된다. 기준별 설정 판정도 같은 Python 을 쓰며, 없으면 그 단계만 건너뛴다.

## 지금 판에 없는 것

- **수집 SaaS**: 이 판은 11개를 수집한다. Snowflake 수집은 넣지 않았다.
- **연결 문서**: Gemini Enterprise, Microsoft 365, 1Password 연결 방법은 `docs/` 문서에 아직 없다. Adapters의 연결 창 안내를 따른다.
- **감사 로그 샘플**: 합성 샘플에는 감사 로그가 없다. 로그 화면은 Splunk를 연결해야 채워진다.
- **규모**: 화면이 그래프 전체를 브라우저로 받는다. 수천 명 규모 tenant는 무거울 수 있다.

## 개발자용

```bash
npm install
npm start                                       # bin/aegi.ts start (tsx)
npm test
npm run web:build                               # dashboard/ 소스로 web/ 를 다시 빌드 (화면을 고쳤으면 같은 커밋에 넣는다)
npm run release                                 # release/aegi-solution-<버전>/ 와 .zip
```

**폴더 구성**
- `src/`, `bin/`: 로컬 실행 서버, OAuth, CLI, SQLite 어댑터
- `engine/`: SaaS 수집기, IM Profile 정규화기, 위협·컴플라이언스 판정 엔진
- `dashboard/`: 대시보드 서버 핸들러 및 프론트엔드 소스
- `web/`: 미리 빌드한 대시보드 정적 화면. `dashboard/src` 를 고치면 `npm run web:build` 로 다시 만든다. 같은 소스면 같은 파일이 나온다
- IM 모델 정본은 저장소 루트의 `../framework/schema/im-model/model/v3.2`를 직접 참조한다.

**release**
- esbuild로 두 파일을 만든다.
  - `dist/aegi.mjs`: 서버, 정규화, 판정
  - `dist/collect.mjs`: 엔진 수집 CLI
- 같은 경로로 싣는 것은 셋이다.
  - 실행 중에 읽는 데이터 파일 (`engine/` 데이터, `im-model/v3.2`, `dashboard/server/migrations`, `web/`)
  - 판정 코드 지문(`engineSha256`)이 읽는 원본
  - 고객용 연동 안내 문서(`docs/`)
- 만든 뒤 두 가지를 확인한다.
  - 실은 원본의 코드 지문이 `engine/` 전체와 같은지
  - `doctor`로 묶음이 뜨는지
