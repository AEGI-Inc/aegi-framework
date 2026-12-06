# 새 SaaS 추가 플레이북

지원 SaaS 외에 **Workday나 기업 내부 SaaS**도 같은 방법론과 규격으로 추가한다. 아래 9단계를 따르면 엔진 코어를 고치지 않고 새 SaaS 를 Cross-SaaS 그래프와 위협 판정에 넣는다.

이 문서는 단계마다 무엇을 하고 무엇이 나와야 하는지를 정리한 개요다. 고칠 파일, 명령, 예시 코드, 알려진 함정은 저장소 루트의 [AGENTS.md](../../AGENTS.md)에, 정규화 규칙 문법은 [overlay 규칙 참고서](overlay-rules-reference.md)에 있다. AI 코딩 에이전트와 함께 작업하면 AGENTS.md 를 먼저 읽히세요. 두 문서는 2026-12-06 가상 SaaS 하나를 이 절차대로 끝까지 넣어 보며 맞췄다.

## 전체 확장 흐름

```mermaid
flowchart LR
  A["1. 벤더 명세 확보"] --> B["2. Information Map"]
  B --> C["3. 객체 타입,<br/>Interface, Relation"]
  C --> D["4. 읽기 전용 수집기"]
  D --> E["5. 정규화 선언<br/>(overlay)"]
  E --> F["6. Cross-SaaS 연결"]
  F --> G["7. 서버, 화면 등록"]
  G --> H["8. 위협, 컴플라이언스"]
  H --> I["9. 감사 로그(선택)"]
```

## 시작 전에 정할 것

SaaS 와 수집 범위, provider id(소문자 영숫자, 예 `workday`), 호출 ID 접두사와 자격증명 ID(예 `WD-01`, `CRED-WD-01`), `.env` 이름, 인증 방식, 시험 테넌트, 연동 상대(Okta SAML, Slack 앱 등), 감사 로그 포함 여부, 큰 명세 커밋 여부, 외부 LLM 채점 허용 여부, 커밋·보고서 위치. 목록과 쓰이는 곳은 [AGENTS.md 「시작 전에 담당자에게 물을 것」](../../AGENTS.md#시작-전에-담당자에게-물을-것)에 있다.

## 1단계 벤더 공식 명세 확보

- OpenAPI(YAML/JSON), GraphQL SDL, Discovery 문서, Smithy 같은 기계가 읽는 API 명세
- 권한 문서(OAuth scope, RBAC 역할과 API 별 필요 권한)
- 감사 로그 이벤트 유형 목록

받은 원문은 `framework/schema/<p>_api_list/snapshot_<날짜>/` 에 두고 `manifest.jsonl` 에 출처 주소와 받은 시각, 해시를 적는다. 범위와 감사 로그 제외 사유는 `SCOPE.md` 에 적는다. 공식 명세 원문에 예시 개인 메일 주소가 들어 있어 `npm run check:safety` 에 걸리면 원문은 저장소 밖 임시 폴더에 두고 저장소에는 `manifest.jsonl` 과 `SCOPE.md` 만 남긴다. 수십 MB 이상 큰 명세는 포함 범위만 발췌해 쓰고 `manifest.jsonl` 에 원문 주소와 원문 SHA-256 해시를 남긴다.

상세: [01. 정보 수집](../02-methodology/01-metadata-collection.md)

## 2단계 명세 구조화와 Information Map

`framework/schema/im-model/extraction/` 에서 출처를 `ir2/collect/catalog.yaml` 과 `lexicons/<p>.yaml` 에 등록하고, `ir2/norm_<p>.py` 로 명세를 공통 형식(IR)으로 바꾼 뒤 `validate.py`, `map3.py` 로 검사와 정보 지도를 만든다. OpenAPI 하나뿐인 SaaS 의 파서는 10줄 남짓이다(AGENTS.md 예시).

나와야 할 것: `validate.py <p>` 통과, 두 번 돌린 IR 이 바이트 동일, 정보 지도에 사람·그룹·앱·자격증명·자원의 ID 공간.

상세: [02. Information Map 도출](../02-methodology/02-ir-and-information-map.md), [ir2/README.md](../../framework/schema/im-model/extraction/ir2/README.md)

## 3단계 객체 타입, Interface, Relation 정하기

정보 지도의 공간마다 객체인지 정하고 AEGI 의 닫힌 어휘에 맞춘다.

1. **Interface 9종** (`framework/schema/ontology/interfaces.yaml`): `Tenant`, `Principal`, `Credential`, `Resource`, `Policy`, `Assignment`, `Integration`, `Endpoint`, `Automation`
2. **Relation 17종** (`framework/schema/ontology/relation_types.yaml`): 소속(`member_of`), 권한 부여(`has_role_on`), 실행 신원(`runs_as`) 등

결과는 타입, Interface, 키, 조회 API, 관계를 적은 표 하나다. 어휘에 맞는 것이 없으면 어휘를 늘리지 말고 AEGI 와 상의한다.

참고 규격: [Object_Schema_v4.1.md](../../framework/schema/specs/Object_Schema_v4.1.md), [Relation_Schema_v3.md](../../framework/schema/specs/Relation_Schema_v3.md), [Link_Schema_v3.md](../../framework/schema/specs/Link_Schema_v3.md)

## 4단계 읽기 전용 수집기

`runtime/engine/scripts/collect/providers/<p>.ts` 에 호출을 정의하고 `calls.ts`, `lib/store.ts`, `config.ts` 에 등록한다. HTTP, 인증, 페이지 넘김은 `lib/` 의 공용 함수를 쓴다. 첫 호출은 테넌트 조회로 하고 설정한 테넌트와 같은지 확인한다. 권한 부족은 실패로 숨기지 않고 `partial` 사유로 남긴다.

나와야 할 것: 가짜 transport 시험 통과, 시험 테넌트(없으면 명세대로 응답하는 가짜 서버) 수집 결과에 호출별 성공과 사유.

상세: [수집 자격증명 명세](../../specs/COLLECTOR_V3_CREDENTIAL_REQUIREMENTS.md), [전수 수집 명세](../../specs/TOTAL_COLLECTOR.md)

## 5단계 정규화 선언(overlay)

타입마다 `runtime/engine/scripts/collect/profile-binding/overlays/<p>/new-<type>.yaml` 을 쓰고, `runtime-config.json` 에 실행 순서를 더한다. 정규화만 따로 돌려 검사한다(`runtime/` 기준).

```bash
# 1) dry-run 검사(파일 미생성)
node engine/scripts/collect/profile-binding/runner/normalize.mjs \
  --raw <수집 출력 폴더> --run <run id> --out <정규화 출력 폴더> \
  --model ../framework/schema/im-model/model/v3.2 --check
# 2) 데이터셋 출력(--check 제거) 후 verify-output 실행
node engine/scripts/collect/profile-binding/runner/normalize.mjs \
  --raw <수집 출력 폴더> --run <run id> --out <정규화 출력 폴더> \
  --model ../framework/schema/im-model/model/v3.2
node engine/scripts/collect/profile-binding/runner/verify-output.mjs --dataset <정규화 출력 폴더>
```

나와야 할 것: 검사 통과, 3단계 표의 타입이 모두 객체로 나옴, 식별자 실패 0.

상세: [overlay 규칙 참고서](overlay-rules-reference.md), [04. IM Profile 정규화](../02-methodology/04-profile-and-normalization.md), [Profile_Schema_v4.2.md](../../framework/schema/specs/Profile_Schema_v4.2.md)

## 6단계 Cross-SaaS 연결

1. **연결 확인 규칙(문서)**: `framework/connection-rules/rules/<p>-<상대>.yaml` 에 연동 확인 방법(`identify`, `points_to`, `tier`, `activity`, `sources`)을 적는다. 형식은 [규칙 형식 안내](../../framework/connection-rules/docs/how-to-read.md)에 있다.
2. **실행 규칙**: `crosswalk.yaml` 의 `fields` 에 「이 SaaS 의 어느 칸이 어느 키 종류인가」를 한 줄씩 더한다. 같은 사람 연결은 IdP 사용자 이메일 줄과 이 SaaS 사용자 이메일 줄 두 개면 된다. 키 종류(`kinds`)는 고치지 않는다.

나와야 할 것: 시험 테넌트에 실제로 있는 연동마다 그래프에 연결 1건 이상. 안 나오면 원인을 확정한다. 연결을 만들려고 합성 데이터를 넣지 않는다.

## 7단계 서버와 화면 등록

`.env` 허용 목록과 견본, 수집 설정, 연결 테스트, 화면의 provider 목록과 자격증명 입력 칸, 지원 SaaS 문서를 고친 뒤 `npm run web:build` 로 화면을 다시 빌드한다. 파일 목록은 [AGENTS.md 7단계](../../AGENTS.md#7단계-서버-화면-문서-등록)에 있다.

나와야 할 것: Adapters 카드, 「연결 테스트」 성공, 수집 뒤 Overview 와 Cross-SaaS Graph 에 이 SaaS 표시.

## 8단계 위협 매핑과 컴플라이언스

1. **위협 매핑**: `framework/threat-mapping/<p>/` 에 `README.md`, `threats.csv`, `objects.csv` 를 표준 열 규격에 맞춰 작성한다. 열 규격은 [작성 규격](../../framework/threat-mapping/README.md)에 있다.
2. **컴플라이언스**: 설정 점검 스크립트 `runtime/engine/scripts/standards/aegi_<p>.py` 를 만들고 `run_all.py` 에 등록한다.

상세: [05. 위협 판정, 연결 규칙, 컴플라이언스](../02-methodology/05-threat-and-compliance.md)

## 9단계 감사 로그(선택)

Splunk 로 감사 로그를 읽으려면 `runtime/engine/scripts/stream/splunk/` 에 출처와 이벤트 분류를 더하고, 화면 표시 이름은 `runtime/engine/ontology/splunk-event-labels-v1.json` 에, 사건의 행위·효과는 사건 사전 `activity_types.yaml`(정본과 런타임 사본 두 곳)에 넣고 `npm run ontology:gen` 을 돌린다. 감사 로그의 이메일·앱 ID 가 그래프 객체에 이어지도록 5단계 overlay 의 `mutable_ids` 도 함께 선언한다.

## 통합 검증

1. 저장소 루트에서 `npm run verify` 로 안전성 검사, 문서 링크 검사, 문서 정합성 검사, IM 모델 무결성을 확인한다. 6·8단계에서 연결 규칙이나 위협 매핑 폴더를 더했으면 `npm run check:docs` 출력에 뜬 문서의 개수 표기를 맞춘다(`node scripts/check-docs-sync.mjs --fix` 로 맞춰도 된다. `--ai` 는 쓰지 않는다).
2. `runtime/` 에서 `npm test` 를 돌린다(Windows PowerShell 에서 `npm.ps1` 이 차단되면 `npm.cmd` 사용).
3. 새 SaaS 의 읽기 전용 자격증명으로 수집, 정규화, 판정을 차례로 실행하고 대시보드 **Cross-SaaS Graph**, **Threat**, **Compliance** 에서 객체, 연결, 위협이 보이는지 확인한다.

체크리스트와 보고서 양식은 [AGENTS.md 「완료 조건」](../../AGENTS.md#완료-조건)과 「담당자에게 남길 보고서」에 있다.
