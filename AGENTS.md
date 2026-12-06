# AGENTS.md: AI 에이전트가 새 SaaS 를 추가할 때 따르는 안내

이 파일은 기업 담당자가 AI 코딩 에이전트(Claude Code, Codex, Gemini 등)와 함께 이 저장소에 **지원 목록에 없는 SaaS 를 추가**할 때, 에이전트가 처음 읽고 그대로 따르는 작업 안내다. 사람이 읽는 개요는 [새 SaaS 추가 플레이북](docs/03-enterprise-adoption/adding-new-saas.md)에 있고, 이 파일은 그 절차를 **실제로 고칠 파일, 명령, 완료 조건** 수준으로 풀어 쓴 것이다.

Claude Code 를 쓰면 저장소 루트에 `CLAUDE.md` 를 만들고 `@AGENTS.md` 한 줄을 넣으면 이 파일을 읽는다.

## 요약

- 새 SaaS 는 **엔진 코어를 고치지 않고** 다음 네 층에 파일을 더해서 붙인다: 수집 호출(`providers/<p>.ts`), 정규화 선언(`overlays/<p>/new-*.yaml`), SaaS 를 넘는 연결(`crosswalk.yaml` 의 `fields`), 화면과 서버의 등록 목록.
- 순서는 **명세 확보 → Information Map → 객체 모델 → 수집기 → 정규화 → 연결 → 위협·컴플라이언스 → 검증**이다. 앞 단계 산출물이 다음 단계의 근거다.
- 가장 최근의 완성 사례는 **AWS**(2026-12, [PR #30](https://github.com/AEGI-Inc/aegi-framework/pull/30))다. 일반 REST+OAuth SaaS 는 **Microsoft 365**(`providers/microsoft.ts`), REST API 가 없어 CLI·SDK 로 읽는 SaaS 는 **1Password**(`providers/onepassword.ts`)를 본뜬다.
- 끝났다고 말하려면 아래 [완료 조건](#완료-조건)을 모두 실측으로 확인해야 한다.

## 에이전트가 지킬 원칙

1. **읽기 전용.** 수집기는 조회 API(GET, 조회용 POST 등)만 부른다. 생성·수정·삭제 API, 비밀값을 꺼내는 API(시크릿 값, 비밀번호, 토큰 원문)는 정의하지 않는다. 쓰기 권한이 있어야만 읽히는 정보는 수집하지 않고 그 이유를 보고서에 적는다.
2. **비밀값을 보지도 옮기지도 않는다.** `.env`, 키 파일, 토큰을 열거나 출력하지 않는다. 자격증명은 담당자가 `.env` 나 화면(Adapters)에 직접 넣는다. 시험에는 합성 값만 쓴다.
3. **벤더 공식 명세가 근거다.** 객체, ID 필드, 관계를 추측으로 만들지 않는다. 공식 문서에 없는 판단은 근거와 함께 `lexicons/<p>.yaml` 이나 보고서에 적고 담당자 확인을 받는다.
4. **없는 데이터를 합성 데이터로 채우지 않는다.** 연결이나 객체가 안 나오면 원인(권한, 수집 범위, 규칙, 실제로 연동이 없음)을 확정하고 보고한다.
5. **닫힌 어휘를 늘리지 않는다.** Interface 9종(`framework/schema/ontology/interfaces.yaml`), Relation 17종(`relation_types.yaml`), 위협 유형 4종(`threat_types.yaml`)과 IM 모델 V3.2 고정본(`framework/schema/im-model/model/v3.2/`)은 고치지 않는다. 맞는 것이 없으면 멈추고 담당자에게 보고한다.
6. **새 패키지를 넣지 않는다.** HTTP, 인증, 페이지 넘김, 재시도는 `runtime/engine/scripts/collect/lib/`(`runner.ts`, `http.ts`, `auth.ts`)에 있는 것을 쓴다. 새 함수를 만들기 전에 같은 일을 하는 함수가 있는지 저장소에서 찾는다.
7. **외부로 보내는 것은 담당자 승인 뒤에.** IM 도구 중 LLM 채점(`--send` 가 붙는 명령)은 공개 명세의 이름, 경로, 필드 이름을 외부 LLM 에 보낸다. 담당자가 허락할 때만 쓴다. 테넌트 실측 값은 어떤 외부 서비스에도 보내지 않는다.
8. **기존 SaaS 의 동작을 바꾸지 않는다.** 공용 파일(`crosswalk.yaml`, `runtime-config.json`, `lib/*.ts`)에는 줄을 **더하기만** 한다. 공용 코드를 고쳐야 하면 다른 SaaS 출력이 바뀌지 않는다는 근거(시험)를 함께 남긴다.
9. **실명, 이메일, 테넌트 ID, 비밀값을 저장소에 남기지 않는다.** 커밋 전에 `npm run check:safety` 를 돌린다.

## 시작 전에 담당자에게 물을 것

작업을 시작하기 전에 아래를 확정한다. 모르면 추측하지 말고 묻는다.

| 항목 | 예 | 쓰이는 곳 |
| --- | --- | --- |
| SaaS 와 범위 | Workday: 작업자, 보안 그룹, 통합 시스템 사용자, 감사 로그 | 1~3단계 범위 |
| provider id | `workday` (소문자, 영숫자) | 모든 폴더·타입 이름 |
| 호출 ID 접두사, 자격증명 ID | `WD-01`…, `CRED-WD-01` | 수집기, `config.ts` |
| 위협 표 약어 | `WD` | `threat-mapping/README.md` 약어 표 |
| 인증 방식 | OAuth client credentials, API 토큰, 서비스 계정 키, CLI | `lib/auth.ts` 에서 고를 방식 |
| 시험 테넌트 | 운영 말고 샌드박스가 있는가 | 6단계 실측 |
| 연동 상대 | 이 SaaS 가 Okta SAML·SCIM, Slack 앱 등과 이어져 있는가 | 5단계 연결 |
| 외부 LLM 채점 허용 여부 | 허용 / 불허 | 2단계 선택 도구 |

## 저장소에서 볼 곳

```text
framework/schema/ontology/            개념 사전 정본(Interface, Relation, crosswalk, 위협 유형)
framework/schema/specs/               Object, Relation, Link, Profile 규격
framework/schema/im-model/extraction/ IM 도출 도구(ir2/: norm_<p>.py, map3.py, iface_judge.py, model_v1.py)
framework/connection-rules/           SaaS 쌍별 연결 확인 규칙(문서 규격)
framework/threat-mapping/<p>/         SaaS 객체별 위협 표
runtime/engine/scripts/collect/       수집기(providers/), 공용 실행기(lib/), 정규화(profile-binding/)
runtime/engine/ontology/              런타임이 실제로 읽는 개념 사전 사본
runtime/src/                          로컬 서버(.env 허용 목록, 수집 설정, 연결 확인, 상태)
runtime/dashboard/src/                화면 소스(빌드 결과는 runtime/web/)
```

방법론의 배경은 [docs/02-methodology/](docs/02-methodology/01-metadata-collection.md) 6편에 있다. 단계마다 해당 편을 먼저 읽는다.

## 단계별 작업

아래에서 `<p>` 는 provider id, `<P>` 는 호출 ID 접두사다.

### 1단계. 벤더 공식 명세 확보

읽을 것: [01. 정보 수집](docs/02-methodology/01-metadata-collection.md)

- 기계가 읽는 API 명세를 가장 먼저 찾는다: OpenAPI(YAML/JSON), GraphQL SDL, Google Discovery, AWS Smithy·botocore, OData CSDL 등.
- 권한 문서(OAuth scope, RBAC 역할과 API 별 필요 권한), 감사 로그 이벤트 목록과 스키마를 함께 받는다.
- 받은 원문은 저장소 밖 폴더(`<p>-docs/snapshot_<날짜>/`)에 두고, 출처 URL, 받은 날짜, 해시를 `manifest.jsonl` 에 적는다. 포함·제외 범위와 이유는 `SCOPE.md` 에 적는다.
- 명세가 없으면(HTML 문서뿐) 그 사실과 대신 쓸 자료를 보고서에 적고 담당자와 범위를 다시 정한다.

완료: 명세 파일, 권한 표, 감사 로그 목록이 스냅샷 폴더에 있고 `SCOPE.md` 가 담당자 확인을 받았다.

AWS 사례: botocore 서비스 모델 17개와 Service Authorization Reference 16개(서비스별 action, ARN 패턴)를 받아 ARN 을 전역 ID 공간 정의로 썼다.

### 2단계. 명세 구조화와 Information Map

읽을 것: [02. Information Map 도출](docs/02-methodology/02-ir-and-information-map.md), [ir2/README.md](framework/schema/im-model/extraction/ir2/README.md)

작업 폴더: `framework/schema/im-model/extraction/ir2/`

1. `collect/catalog.yaml` 에 1단계 출처를 `<p>_*` 이름으로 등록한다.
2. `lexicons/<p>.yaml` 에 범위(포함 서비스, 뺄 operation)를 적는다. 견본은 `lexicons/m365.yaml`.
3. `norm_<p>.py` 를 만든다. 명세 형식이 같은 기존 파서를 본뜬다.
   - OpenAPI: `norm_github.py`, `norm_okta.py`
   - Discovery JSON: `norm_gws.py`
   - OData CSDL + OpenAPI: `norm_m365.py`
   - 공용 모듈 `core.py`, `ir_schema.py`, `validate.py` 를 그대로 쓴다. `validate.py` 의 provider 목록에 `<p>` 를 더한다.
4. `run_<p>.py --twice` 를 `run_m365.py` 처럼 만들어 결정성을 확인한다.
5. 정보 지도와 같은 실체 후보를 만든다.

```bash
cd framework/schema/im-model/extraction/ir2
python run_<p>.py --twice       # 등록부 -> norm_<p> -> validate <p>, 두 번 돌려 바이트 동일 확인
python map3.py <p>              # 정보 지도와 ID 공간
python dup_audit.py <p>         # 같은 실체 후보(--send 없이: 규칙과 사람 결정만)
```

완료: `validate.py <p>` 통과, `--twice` 결과 바이트 동일, 정보 지도에서 사람·그룹·앱·자격증명·자원의 ID 공간이 보인다. 구조만으로 모호한 판단은 `lexicons/<p>.yaml` 에 이유와 함께 남겼다.

### 3단계. 객체 타입, Interface, Relation 정하기

읽을 것: [03. IM 모델과 오브젝트 도출](docs/02-methodology/03-im-object-modeling.md), [Object_Schema_v4.1.md](framework/schema/specs/Object_Schema_v4.1.md), [Relation_Schema_v3.md](framework/schema/specs/Relation_Schema_v3.md), [Link_Schema_v3.md](framework/schema/specs/Link_Schema_v3.md)

1. 정보 지도의 공간마다 객체인지 판정하고 Interface 9종 중 하나를 붙인다: `Tenant`, `Principal`, `Credential`, `Resource`, `Policy`, `Assignment`, `Integration`, `Endpoint`, `Automation`.
2. 객체 사이 사실 관계를 Relation 17종(`relation_types.yaml`)으로만 적는다. 소속 `member_of`, 권한 `has_role_on`, 포함 `contained_in`, 실행 신원 `runs_as` 등.
3. 판정이 기존 SaaS 의 선례와 갈리면 선례를 따르고 결정 번호(`<P>-I1` …)와 이유를 남긴다.
4. 결과를 객체 타입 표(`<p>_object_types_v0.md`)로 정리한다: 타입 이름, Interface, 기본 키, 대표 조회 API, 관계, 수집 우선순위.

선택(담당자가 외부 LLM 채점을 허락한 경우만):

```bash
python iface_judge.py jev <p> --send   # 공개 명세의 이름·경로·필드 이름을 외부 LLM 에 보낸다
python iface_judge.py judge <p>
python model_v1.py build <p>
```

완료: 수집할 모든 타입에 Interface 와 키가 있고, 사람(Principal)·자격증명(Credential)·연동(Integration)·자동화(Automation) 타입이 빠짐없이 정해졌다. 어휘 밖이 필요한 항목은 보고서에 남겼다.

### 4단계. 읽기 전용 수집기

읽을 것: [수집 자격증명 명세](specs/COLLECTOR_V3_CREDENTIAL_REQUIREMENTS.md), [전수 수집 명세](specs/TOTAL_COLLECTOR.md), `runtime/engine/scripts/collect/lib/runner.ts` 의 `CallDef`, `CallApi`

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/engine/scripts/collect/providers/<p>.ts` (새 파일) | `export function <p>Calls(ctx: ProviderContext): CallDef[]`. 호출마다 `id`(`<P>-01`…), `provider`, `title`, `credential`, `unavailable`, `run`. 페이지 넘김은 `api.list`, 감사 로그처럼 큰 것은 `api.stream`, 부가 조회는 `api.optional`, 일부 실패는 `api.partial(사유)`, CLI·SDK 결과는 `api.record` |
| `runtime/engine/scripts/collect/calls.ts` | import 하고 `PROVIDERS` 에 `<p>: <p>Calls` 를 더한다 |
| `runtime/engine/scripts/collect/lib/store.ts` | `Provider` 타입에 `'<p>'` |
| `runtime/engine/scripts/collect/config.ts` | `CollectorConfig` 에 `<p>?: {...}`(테넌트 식별값), `CREDENTIAL_KEYS` 에 `'CRED-<P>-01': [...]`, 선택 키는 `CREDENTIAL_OPTIONAL_KEYS` |
| `runtime/engine/scripts/collect/collector.config.example.json` | `<p>` 설정 견본 |
| `runtime/engine/scripts/collect/lib/auth.ts` | 기존 방식(bearer, OAuth client credentials, JWT, SigV4)으로 안 되는 인증일 때만 더한다 |
| `runtime/engine/scripts/collect/lib/runner.ts` | 기존 `paginate.kind` 로 안 되는 페이지 방식일 때만 더한다 |

지켜야 할 것:
- 첫 호출(`<P>-01`)은 테넌트 정보 조회로 하고 `verify` 로 설정한 테넌트와 응답이 같은지 확인한다. 다른 테넌트 자격증명으로 수집하는 사고를 막는다.
- 응답에 비밀값 칸이 올 수 있으면 저장 전에 버린다(`onepassword.ts` 의 `ONEPASSWORD_DROP_KEYS` 방식).
- 403·권한 부족은 실패로 숨기지 말고 `partial` 사유로 남긴다. coverage 에 「미확인」으로 나가야 「권한 없음」이나 「통과」로 잘못 판정되지 않는다.
- 호출마다 필요한 최소 권한(scope, 역할, action)을 표로 만든다. 문서 갱신은 7단계에서 한다.

완료: `runtime/test/<p>.test.ts` 에서 합성 응답을 주는 가짜 transport(`ProviderContext.transport`)로 `<p>Calls` 를 돌리는 시험이 통과하고(가짜 transport 를 끼우는 방법은 `runtime/test/aws.test.ts` 의 연결 확인 시험을 본뜬다), 시험 테넌트에서 `aegi collect --only <p>` 가 끝나 `data/collected/runs/<run id>.json` 에 호출별 결과가 남는다.

### 5단계. 정규화 선언(Profile overlay)

읽을 것: [04. IM Profile 정규화](docs/02-methodology/04-profile-and-normalization.md), [Profile_Schema_v4.2.md](framework/schema/specs/Profile_Schema_v4.2.md), [profile-binding/README.md](runtime/engine/scripts/collect/profile-binding/README.md)

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/engine/scripts/collect/profile-binding/overlays/<p>/new-<type>.yaml` (타입마다 하나) | `format: im-pilot-profile/1`, `scope: additive_runtime_projection`, `provider`, `object_type`, `interfaces`, `identity`, `runtime_key`, `runtime_rules`(`kind: object` 는 `sources[].call` 의 응답에서 객체를 만들고, `kind: enrich` 는 기존 객체에 칸과 관계를 더한다). 견본 `overlays/aws/new-iam-group.yaml` |
| `runtime/engine/scripts/collect/profile-binding/runtime-config.json` | `providers.<p>`: `root`(테넌트 타입)와 `order`(`<Type>.<rule id>` 실행 순서. 객체를 만드는 규칙이 그 객체를 꾸미는 규칙보다 앞), `additive_runtime_projection.providers` 에 `"<p>"` |
| `runtime/engine/scripts/collect/profile-binding/runner/provider-map.mjs` | 연구 이름과 화면 이름이 다를 때만 `DASH_PROVIDER` 에 더한다(예: jira → atlassian) |

`new-*.yaml` 은 실행기가 폴더를 훑어 자동으로 읽는다. 관계의 `basis` 는 벤더 응답에 적힌 사실이면 `stated` 다. 같은 SaaS 안의 관계만 여기서 만든다. 다른 SaaS 로 가는 관계는 6단계에서 만든다.

정규화만 따로 돌리기(SaaS API 를 부르지 않는다):

```bash
cd runtime
node engine/scripts/collect/profile-binding/runner/normalize.mjs \
  --raw data/collected --run <run id> --out ../out/<p>-check \
  --model ../framework/schema/im-model/model/v3.2 --check
node engine/scripts/collect/profile-binding/runner/verify-output.mjs --dataset ../out/<p>-check
```

`--model` 을 빼면 기본값이 이 저장소에 없는 경로라 실패한다. 반드시 넣는다. 출력 폴더는 저장소 밖이나 `.gitignore` 된 곳에 둔다.

완료: `--check` 와 `verify-output` 이 통과하고, 3단계 표의 타입이 모두 객체로 나오며, 식별자 실패가 0건이다. 객체 수와 관계 수를 보고서에 적는다.

### 6단계. SaaS 를 넘는 연결

읽을 것: [연결 규칙 읽는 법](framework/connection-rules/docs/how-to-read.md), `runtime/engine/ontology/crosswalk.yaml` 머리 주석

연결은 두 층에 적는다.

1. **문서 규격**: `framework/connection-rules/rules/<p>-<상대>.yaml` 에 연동 확인 방법을 적는다(`identify`, `points_to` 의 `tier`, `activity`, `sources`). 상대가 사내 서버나 웹훅이면 `<p>-external.yaml`. 필드 정의는 `rules/legend.yaml`.
2. **실행 규칙**: `runtime/engine/ontology/crosswalk.yaml` 의 `fields` 에 「`<p>` 의 어느 타입, 어느 칸이 어느 키 종류(kind)인가」를 한 줄씩 더한다. **`kinds` 는 고치지 않는다.** 이메일(같은 사람), SAML entityID, OAuth client id, 웹훅 호스트 같은 키 종류가 이미 있다. 견본은 AWS 줄(예: `kind: workload_federation, provider: aws, object_type: IAMRole, path: "properties.trusted_oidc_subjects[].sub"`).
3. 같은 줄을 정본 `framework/schema/ontology/crosswalk.yaml` 에도 더한다. 두 사본이 다르면 다음 동기화 때 한쪽이 사라진다.

맞는 키 종류가 `kinds` 에 없으면 멈추고 담당자에게 보고한다(어휘 확장은 AEGI 와 함께 정한다).

완료: 시험 테넌트에 실제로 있는 연동마다 그래프에 연결이 1건 이상 나온다. 안 나오면 원인(상대 SaaS 쪽 칸이 수집 안 됨, 권한, 실제로 연동이 없음)을 보고서에 적는다. 연결을 만들려고 합성 데이터를 넣지 않는다.

### 7단계. 서버, 화면, 문서 등록

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/src/env.ts` | `ALLOWED_ENV_KEYS` 에 이 SaaS 의 `.env` 이름. 화면에 값을 보여도 되는 식별값(테넌트 URL, 계정 ID 등)만 `NON_SECRET_HINT_KEYS` 에 넣는다. 비밀값은 넣지 않는다 |
| `runtime/.env.example` | 같은 이름을 주석과 함께 |
| `runtime/src/collectorConfig.ts` | `.env` 값으로 `config.<p>` 를 만든다. 자격증명이 없으면 만들지 않는다 |
| `runtime/src/oauth.ts` | 연결 확인(「연결 테스트」)이 쓰는 가벼운 조회 하나 |
| `runtime/src/status.ts` | 제외 목록에 이 SaaS 가 없는지 확인한다 |
| `runtime/dashboard/src/model/object.ts`, `model/collectionCredential.ts` | `Provider`, `CredentialProvider` 타입과 표시 이름 |
| `runtime/dashboard/src/findings/providers.ts`, `providerOverviewData.ts`, `ProviderLogo.tsx` | 표시 이름, 개요 카드, 로고 |
| `runtime/dashboard/src/credentials/SaasConnect.tsx`, `credentialGuides.ts` | Adapters 연결 카드와 발급 안내 |
| `runtime/engine/src/model/object.ts` | 엔진 `Provider` 타입 |
| `runtime/docs/saas-collection-guide.md`, `saas-adapter-scopes.md`, `saas-adapter-guide.html` | 발급 절차, 호출별 API 와 최소 권한 표, 한계 |
| `README.md`, `runtime/README.md` | 지원 SaaS 목록과 개수 |

화면 소스를 고쳤으면 빌드 결과를 다시 만들고 같은 변경에 넣는다.

```bash
cd runtime
npm ci            # 화면 빌드는 개발 패키지가 필요하다(설치판 실행은 --omit=dev)
npm run web:build # runtime/web/ 을 다시 만든다
```

완료: Adapters 에 카드가 보이고, 자격증명을 넣으면 「연결 테스트」가 테넌트 이름을 보여 주며, 「이 SaaS 수집 실행」 뒤 Overview 의 SaaS별 수집 상태에 나온다.

### 8단계. 위협 매핑과 컴플라이언스

읽을 것: [05. 위협 판정, 연결 규칙, 컴플라이언스](docs/02-methodology/05-threat-and-compliance.md), [위협 매핑 작성 규격](framework/threat-mapping/README.md)

1. `framework/threat-mapping/<p>/` 에 `README.md`, `threats.csv`, `objects.csv` 를 규격의 열대로 만든다. `aegi_object` 칸은 5단계 overlay 의 `object_type`, `collection_path` 는 4단계 호출 ID 다. 위협 0건인 객체도 `objects.csv` 에 남긴다. 약어는 `threat-mapping/README.md` 표에 더한다.
2. 다른 SaaS 를 거쳐 이 SaaS 에서 끝나는 경로는 `scenarios.csv` 에 적는다.
3. SaaS 설정 점검을 컴플라이언스에 붙이려면 `runtime/engine/scripts/standards/aegi_<p>.py` 를 `aegi_okta.py` 처럼 만들고(공용 함수는 `aegi_common.py`), `run_all.py` 의 `PROVIDERS` 에 `"aegi_<p>": "<p>"` 를 더한다. 수집 원본이 없는 SaaS 는 실패가 아니라 「해당 없음」으로 남는다. 점검 기준 항목은 `framework/compliance/scope/` 를 따른다.

완료: 위협 표가 규격의 열, 값 목록, ID 형식을 지키고, Threat 과 Compliance 화면에서 이 SaaS 객체가 대상으로 잡힌다.

### 9단계. 감사 로그(선택)

Splunk 로 이 SaaS 감사 로그를 읽으려면 `runtime/engine/scripts/stream/splunk/`(`eventClasses.ts`, `mapper.ts`, `query/events.ts`, `types.ts`)와 `runtime/splunk.sources.example.json` 에 출처를 더하고, 활동 이름은 `runtime/engine/ontology/activity_types.yaml` 에 더한다. 활동 유형의 판정 반영은 아래 「알려진 함정」 1번의 제약을 받는다.

## 완료 조건

모두 실측으로 확인하고 결과를 보고서에 적는다.

```bash
npm run verify                          # 저장소 루트: 안전성, 링크, 문서 정합성, V3.2 고정본
cd runtime && npm test                  # 서버·수집 시험(새 SaaS 시험 포함)
node --import tsx bin/aegi.ts doctor    # 자격증명 준비 상태
node --import tsx bin/aegi.ts collect --only <p>
```

- [ ] 2단계 `validate.py <p>` 통과, `--twice` 바이트 동일
- [ ] 가짜 transport 시험과 `npm test` 통과
- [ ] 시험 테넌트 수집이 끝나고 실패·partial 호출마다 사유가 있다
- [ ] 정규화 `--check`, `verify-output` 통과, 식별자 실패 0
- [ ] 연동마다 Cross-SaaS 연결이 1건 이상, 또는 안 나오는 원인이 확정됐다
- [ ] Adapters, Overview, Cross-SaaS Graph, Threat, Compliance 에 이 SaaS 가 보인다
- [ ] `npm run verify` 통과, 실명·이메일·테넌트 ID·비밀값이 diff 에 없다

## 알려진 함정

1. **`generated.ts` 생성기가 이 저장소에 없다.** 권한 순위(`ROLE_RANK`, `CAPABILITY_*`), coverage 호출 대응(`COVERAGE_CALLS`), 활동 유형(`ACTIVITY_TYPES`)은 `runtime/engine/src/ontology/generated.ts` 와 `runtime/dashboard/src/ontology/generated.ts` 에 굳어 있다. 이 파일은 손으로 고치지 않는다. crosswalk 연결과 overlay 는 YAML 을 바로 읽어 생성기 없이 반영된다. 권한 순위나 coverage 판정까지 새 SaaS 에 맞추려면 AEGI 에 생성기 실행을 요청하고, 그 전까지는 보고서에 「권한 순위 미반영」으로 적는다.
2. **개념 사전이 두 벌이다.** 정본 `framework/schema/ontology/` 와 런타임 사본 `runtime/engine/ontology/` 의 `crosswalk.yaml`, `providers.yaml` 은 이미 내용이 다르다. 새 줄은 두 곳에 같이 더하고, 기존 차이는 건드리지 않는다.
3. **정규화 기본 모델 경로.** `normalize.mjs` 를 직접 부를 때 `--model ../framework/schema/im-model/model/v3.2` 를 꼭 준다. 런타임 수집(`aegi collect`)은 알아서 넣는다.
4. **상태 화면의 제외 목록.** `runtime/src/status.ts` 는 시험 전용 자격증명을 화면에서 뺀다. 새 SaaS 가 그 목록에 걸리지 않는지 본다. 2026-12-06 기준 AWS 가 이 목록에 남아 있어 AWS 호출과 자격증명이 상태 화면에 안 보인다.
5. **`.env.example` 누락.** `env.ts` 허용 목록에만 넣고 `.env.example` 을 빼먹기 쉽다. 2026-12-06 기준 AWS 칸이 `.env.example` 에 없다.
6. **화면 빌드.** `runtime/dashboard/src` 만 고치고 `npm run web:build` 를 안 하면 설치판 화면은 바뀌지 않는다.
7. **SaaS 하나만 게시하지 않는다.** `--only <p>` 수집은 다른 SaaS 의 최근 원본을 붙여 게시한다. 다른 SaaS 원본이 없는 PC 에서 처음 시험하면 그래프에 이 SaaS 만 보이는 것이 정상이다.
8. **수집 원본은 쌓인다.** `data/collected/` 는 자동으로 지워지지 않고 Git 에 넣지 않는다.

## 사례: AWS 를 넣은 순서

AWS 는 이 절차를 모두 거친 첫 사례다. 막히면 같은 단계의 AWS 산출물을 본다.

| 단계 | AWS 에서 한 것 | 어디에 |
| --- | --- | --- |
| 1 | botocore 17개 서비스 모델, Service Authorization Reference 16개 | 저장소 밖 문서 스냅샷 |
| 2 | `norm_aws.py`(Smithy JSON → IR: 동작 2,009, 모양 10,848), `run_aws.py --twice` 바이트 동일 | AEGI 내부 작업 공간. 이 저장소에는 아직 옮기지 않았다 |
| 3 | 객체 타입 v0(IAM 사용자·역할·그룹, SAML·OIDC 공급자, Identity Center, KMS, Secrets, Chatbot, AppFlow, EventBridge 등) | AEGI 내부 작업 공간 |
| 4 | AWS-01~16, 수집 묶음과 묶음별 IAM action(`providers/awsScope.ts`), SigV4, 역할 위임(External ID), 여러 리전 | `runtime/engine/scripts/collect/providers/aws.ts`, `lib/auth.ts`, `lib/runner.ts` |
| 5 | overlay 30개, `runtime-config.json` 의 `providers.aws.order` | `profile-binding/overlays/aws/` |
| 6 | Okta·Entra·GWS SAML, GitHub OIDC, Slack Chatbot, Salesforce AppFlow·EventBridge 연결 줄 | `runtime/engine/ontology/crosswalk.yaml` |
| 7 | `.env` 키, 최소 권한 정책 복사 끝점, 연결 카드, 권한 문서 | `runtime/src/`, `runtime/dashboard/src/credentials/`, `runtime/docs/` |
| 8 | 아직 없음(`threat-mapping/aws/`, `aegi_aws.py`) | 남은 일 |

AWS 는 「최소 권한 정책을 화면에서 복사」하는 기능까지 붙였다. 권한 정책을 기계가 만들 수 있는 SaaS(AWS IAM 처럼)라면 `shared/awsPolicies.ts` 와 서버 `/__aegi/aws/policy` 끝점을 본뜬다. 엔진 시험이 「실제로 보내는 요청의 action = 정책의 action」을 맞춘다.

## 담당자에게 남길 보고서

작업을 끝내면 저장소 밖(또는 `.gitignore` 된 곳)에 `<p>-onboarding-report.md` 를 쓴다.

1. 범위: 포함·제외한 서비스와 객체, 담당자 결정과 날짜
2. 바꾼 파일 목록(새 파일, 고친 파일)
3. 호출별 API, 필요한 최소 권한, 시험 테넌트 결과(성공, partial 사유)
4. 객체·관계·연결 수(정규화 보고서 기준), 안 나온 연결과 원인
5. 위협 표 건수, 컴플라이언스 반영 여부
6. 완료 조건 체크 결과와 명령 출력 요약
7. 어휘 밖이라 멈춘 것, 「알려진 함정」 1번처럼 AEGI 도움이 필요한 것
