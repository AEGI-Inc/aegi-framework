# AGENTS.md: AI 에이전트가 새 SaaS 를 추가할 때 따르는 안내

이 파일은 기업 담당자가 AI 코딩 에이전트(Claude Code, Codex, Gemini 등)와 함께 이 저장소에 **지원 목록에 없는 SaaS 를 추가**할 때, 에이전트가 처음 읽고 그대로 따르는 작업 안내다. 사람이 읽는 개요는 [새 SaaS 추가 플레이북](docs/03-enterprise-adoption/adding-new-saas.md)에 있고, 이 파일은 그 절차를 **고칠 파일, 명령, 완료 조건** 수준으로 풀어 쓴 것이다. 정규화 규칙(overlay) 문법은 [overlay 규칙 참고서](docs/03-enterprise-adoption/overlay-rules-reference.md)에 따로 있다.

Claude Code 를 쓰면 저장소 루트에 `CLAUDE.md` 를 만들고 `@AGENTS.md` 한 줄을 넣으면 이 파일을 읽는다.

## 요약

- 새 SaaS 는 **엔진 코어를 고치지 않고** 다음 층에 파일과 줄을 더해서 붙인다: 명세와 정보 지도(`framework/schema/`), 수집 호출(`providers/<p>.ts`), 정규화 선언(`overlays/<p>/new-*.yaml`), SaaS 를 넘는 연결(`crosswalk.yaml` 의 `fields`), 서버와 화면의 등록 목록, 위협 표.
- 순서는 **명세 확보 → Information Map → 객체 모델 → 수집기 → 정규화 → 연결 → 서버·화면 등록 → 위협·컴플라이언스 → 검증**이다. 앞 단계 산출물이 다음 단계의 근거다.
- 이 안내는 2026-12-06 가상 SaaS `acme`(조직 1, 사용자 2, 그룹 1, 그룹 구성원)를 처음부터 끝까지 넣어 보며 초안을 맞췄고, 이어서 컨텍스트가 없는 새 에이전트로 실제 OpenAPI 명세 기반 블라인드 온보딩 실험(1~8단계 전체)을 돌려 발견한 함정을 보완했다. 아래 예시 코드는 실제로 돈 것이다. 2·4·5·7단계는 수집부터 화면 표시까지 실측했고, 6단계는 규칙 줄이 읽히는 것까지만 확인했다(상대 SaaS 원본이 없어서).
- 실제 완성 사례는 **AWS**(2026-12, [PR #30](https://github.com/AEGI-Inc/aegi-framework/pull/30))다. 일반 REST+OAuth SaaS 는 **Microsoft 365**(`providers/microsoft.ts`), REST API 가 없어 CLI·SDK 로 읽는 SaaS 는 **1Password**(`providers/onepassword.ts`)를 본뜬다.
- 끝났다고 말하려면 아래 [완료 조건](#완료-조건)을 모두 실측으로 확인해야 한다.

## 에이전트가 지킬 원칙

1. **읽기 전용.** 수집기는 조회 API(GET, 조회용 POST 등)만 부른다. 생성·수정·삭제 API, 비밀값을 꺼내는 API(시크릿 값, 비밀번호, 토큰 원문)는 정의하지 않는다. 쓰기 권한이 있어야만 읽히는 정보는 수집하지 않고 그 이유를 보고서에 적는다.
2. **비밀값을 보지도 옮기지도 않는다.** `.env`, 키 파일, 토큰을 열거나 출력하지 않는다. 자격증명은 담당자가 `.env` 나 화면(Adapters)에 직접 넣는다. 시험에는 합성 값만 쓴다.
3. **벤더 공식 명세가 근거다.** 객체, ID 필드, 관계를 추측으로 만들지 않는다. 공식 문서에 없는 판단은 근거와 함께 `lexicons/<p>.yaml` 이나 보고서에 적고 담당자 확인을 받는다.
4. **없는 데이터를 합성 데이터로 채우지 않는다.** 연결이나 객체가 안 나오면 원인(권한, 수집 범위, 규칙, 실제로 연동이 없음)을 확정하고 보고한다. 합성 데이터는 가짜 서버로 절차를 시험할 때만 쓰고 저장소에 남기지 않는다.
5. **닫힌 어휘를 늘리지 않는다.** Interface 9종(`framework/schema/ontology/interfaces.yaml`), Relation 17종(`relation_types.yaml`), 위협 유형 4종(`threat_types.yaml`), crosswalk 의 키 종류(`kinds`), IM 모델 V3.2 고정본(`framework/schema/im-model/model/v3.2/`)은 고치지 않는다. 맞는 것이 없으면 멈추고 담당자에게 보고한다.
6. **새 패키지를 넣지 않는다.** HTTP, 인증, 페이지 넘김, 재시도는 `runtime/engine/scripts/collect/lib/`(`runner.ts`, `http.ts`, `auth.ts`)에 있는 것을 쓴다. 새 함수를 만들기 전에 같은 일을 하는 함수가 있는지 저장소에서 찾는다.
7. **외부로 보내는 것은 담당자 승인 뒤에.** IM 도구 중 LLM 채점(`--send` 가 붙는 명령)은 공개 명세의 이름, 경로, 필드 이름을 외부 LLM 에 보낸다. 담당자가 허락할 때만 쓴다. 테넌트 실측 값은 어떤 외부 서비스에도 보내지 않는다.
8. **기존 SaaS 의 동작을 바꾸지 않는다.** 공용 파일(`crosswalk.yaml`, `runtime-config.json`, `catalog.yaml`, `lib/*.ts`)에는 줄을 **더하기만** 한다. 도구가 다른 SaaS 줄까지 다시 쓰면(아래 「알려진 함정」) 그 변경은 되돌린다. 공용 코드를 고쳐야 하면 다른 SaaS 출력이 바뀌지 않는다는 근거(시험)를 함께 남긴다.
9. **실명, 이메일, 테넌트 ID, 비밀값을 저장소에 남기지 않는다.** 커밋 전에 저장소 루트에서 `npm run check:safety` 를 돌린다.

## 시작 전에 담당자에게 물을 것

작업을 시작하기 전에 아래를 확정한다. 모르면 추측하지 말고 묻는다.

| 항목 | 예 | 쓰이는 곳 |
| --- | --- | --- |
| SaaS 와 범위 | Workday: 작업자, 보안 그룹, 통합 시스템 사용자, 감사 로그 | 1~3단계 범위 |
| provider id | `workday` (소문자, 영숫자) | 모든 폴더·타입 이름 |
| 호출 ID 접두사, 자격증명 ID | `WD-01`…, `CRED-WD-01` | 수집기, `config.ts` |
| `.env` 이름 | `WORKDAY_BASE_URL`, `WORKDAY_CLIENT_ID` … | 수집기, 서버, 화면 |
| 위협 표 약어 | `WD` | `threat-mapping/README.md` 약어 표 |
| 인증 방식 | OAuth client credentials, API 토큰, 서비스 계정 키, CLI | `lib/auth.ts` 에서 고를 방식 |
| 시험 테넌트 | 운영 말고 샌드박스가 있는가 | 4·7단계 실측 |
| 연동 상대 | 이 SaaS 가 Okta SAML·SCIM, Slack 앱 등과 이어져 있는가 | 6단계 연결 |
| 감사 로그 포함 여부 | 포함 / 제외 (제외하면 1단계 감사 로그 목록과 9단계 생략) | 1·9단계 범위 |
| 큰 명세 커밋 여부 | 원문 전체 / 범위 발췌본 / `manifest.jsonl`·해시만 커밋 | 1단계 스냅샷 |
| 외부 LLM 채점 허용 여부 | 허용 / 불허 | 2·3단계 선택 도구 |
| 커밋과 보고서 위치 | 작업 브랜치 이름, `<p>-onboarding-report.md` 저장 경로 | 최종 산출물 |

## 저장소에서 볼 곳

```text
framework/schema/<p>_api_list/        벤더 명세 원문 스냅샷(snapshot_<날짜>/ + manifest.jsonl)
framework/schema/ontology/            개념 사전 정본(Interface, Relation, crosswalk, 위협 유형)
framework/schema/specs/               Object, Relation, Link, Profile 규격
framework/schema/im-model/extraction/ IM 도출 도구(ir2/, lexicons/)
framework/connection-rules/           SaaS 쌍별 연결 확인 규칙(문서 규격)
framework/threat-mapping/<p>/         SaaS 객체별 위협 표
runtime/engine/scripts/collect/       수집기(providers/), 공용 실행기(lib/), 정규화(profile-binding/)
runtime/engine/ontology/              런타임이 실제로 읽는 개념 사전 사본
runtime/engine/scripts/ontology/      사본에서 generated.ts 를 만드는 생성기
runtime/src/                          로컬 서버(.env 허용 목록, 수집 설정, 연결 확인, 상태)
runtime/dashboard/src/                화면 소스(빌드 결과는 runtime/web/)
```

방법론의 배경은 [docs/02-methodology/](docs/02-methodology/01-metadata-collection.md) 6편에 있다. 단계마다 해당 편을 먼저 읽는다.

준비: `cd runtime && npm ci` 로 런타임과 개발 패키지를 함께 설치한다(저장소 루트의 `npm run runtime:install` 은 `--omit=dev` 라 시험·타입 검사·화면 빌드가 안 된다). IM 도구는 Python 3.11 이상과 PyYAML 이 필요하다.

## 단계별 작업

아래에서 `<p>` 는 provider id, `<P>` 는 호출 ID 접두사다. 예시는 `acme`(`ACME-01`…, `CRED-ACME-01`)다.

### 1단계. 벤더 공식 명세 확보

읽을 것: [01. 정보 수집](docs/02-methodology/01-metadata-collection.md)

- 기계가 읽는 API 명세를 가장 먼저 찾는다: OpenAPI(YAML/JSON), GraphQL SDL, Google Discovery, AWS Smithy·botocore, OData CSDL 등.
- 권한 문서(OAuth scope, RBAC 역할과 API 별 필요 권한), 감사 로그 이벤트 목록과 스키마를 함께 받는다.
- 받은 원문은 `framework/schema/<p>_api_list/snapshot_<YYYY-MM-DD>/` 에 두고, 같은 폴더의 `manifest.jsonl` 에 파일마다 한 줄씩 출처를 적는다. 이 저장소에는 아직 `<p>_api_list/` 견본 폴더가 없으니 아래 예시 형식을 따른다.
- 원문은 `curl` 등으로 바이트 그대로 받는다. 웹 요약 도구(WebFetch 등)는 본문을 줄이거나 잘라 SHA-256 을 맞출 수 없다.

  ```json
  {"file":"openapi.json","url":"https://<벤더 문서 주소>/openapi.json","retrieved_at":"2026-12-06T00:00:00Z","status":200}
  ```

- 포함·제외 범위와 이유는 같은 폴더의 `SCOPE.md` 에 적는다. 명세 라이선스가 재배포를 막거나, 벤더 공식 OpenAPI·문서 원문 안에 예시 개인 메일 주소 등이 들어 있어 `npm run check:safety` 에 걸리면 원문은 저장소 밖 임시 폴더에 두고 저장소에는 `manifest.jsonl`(출처 주소와 SHA-256 해시)과 `SCOPE.md` 만 남긴다. 45 MB 이상 큰 명세는 포함 범위의 경로·타입만 발췌해 쓰고 `manifest.jsonl` 에는 원문 주소와 원문 SHA-256 해시를 남긴다. 2단계 도구는 `framework/schema/` 아래 경로의 원문만 읽으므로, 원문을 저장소 밖에 두기로 했으면 2단계를 돌리는 동안만 스냅샷 폴더에 복사하고 커밋 전에 지운다.
- 명세가 없으면(HTML 문서뿐) 그 사실과 대신 쓸 자료를 보고서에 적고 담당자와 범위를 다시 정한다.

완료: 명세 파일(또는 발췌본·`manifest.jsonl` 해시)과 권한 표가 스냅샷 폴더에 있고, 감사 로그가 범위에 포함되면 감사 로그 목록도 확보했다(제외 시 `SCOPE.md` 에 제외 사유 기록). `SCOPE.md` 가 담당자 확인을 받았다.

AWS 사례: botocore 서비스 모델 17개와 Service Authorization Reference 16개(서비스별 action, ARN 패턴)를 받아 ARN 을 전역 ID 공간 정의로 썼다.

### 2단계. 명세 구조화와 Information Map

읽을 것: [02. Information Map 도출](docs/02-methodology/02-ir-and-information-map.md), [ir2/README.md](framework/schema/im-model/extraction/ir2/README.md)

작업 폴더: `framework/schema/im-model/extraction/`

| 고칠 파일 | 할 일 |
| --- | --- |
| `ir2/collect/catalog.yaml` | 1단계 파일을 출처로 등록한다. **`sources:` 목록 안**, 파일 끝 쪽 `rules:` 줄 바로 앞에 넣는다. 맨 끝에 붙이면 `rules:` 아래로 들어가 YAML 이 깨진다 |
| `lexicons/<p>.yaml` (새 파일) | 파서가 읽을 출처와 이름 규칙. 견본 `lexicons/okta.yaml` |
| `ir2/norm_<p>.py` (새 파일) | 명세를 IR 로 바꾼다. 형식이 같은 기존 파서를 본뜬다 |
| `ir2/validate.py` | `PROVIDERS` 튜플에 `"<p>"` |

`catalog.yaml` 줄 예:

```yaml
  # ------------------------------------------------------------------ Acme
  - {id: acme_openapi, provider: acme, kind: api_schema, rank: 1, naming: rest_json,
     file: acme_api_list/snapshot_2026-12-06/openapi.json}

rules:
```

`lexicons/acme.yaml` 예(`ir2` 공용 도구는 `sources` 를 읽는다. 견본 `okta.yaml` 에 있는 `param_suffixes`, `param_space` 는 옛 도구(`extract.py`, `info_map.py`)용이라 `ir2` 가 읽지 않으니 넣지 않는다):

```yaml
sources:
  openapi:
    - {id: acme_openapi, path: acme_api_list/snapshot_2026-12-06/openapi.json, strip_prefixes: [/api]}
```

명세 형식별 파서 견본:

- OpenAPI: 아래 `norm_acme.py` 처럼 공용 `openapi2.OpenAPIConv` 를 쓴다. 큰 사례는 `norm_github.py`, `norm_okta.py`
- Discovery JSON: `norm_gws.py`
- OData CSDL + OpenAPI: `norm_m365.py`

```python
# ir2/norm_acme.py: OpenAPI 하나뿐인 SaaS 의 최소 파서
import json, sys
import core, openapi2

P = "acme"

def main():
    ir = core.IR(P)
    for src in core.lexicon(P)["sources"]["openapi"]:
        openapi2.OpenAPIConv(ir, src["id"], strip_prefixes=src.get("strip_prefixes", [])).run()
    print(json.dumps(ir.write(), ensure_ascii=False))

if __name__ == "__main__":
    sys.exit(main())
```

돌리는 순서:

```bash
cd framework/schema/im-model/extraction/ir2
python collect/build_registry.py   # catalog.yaml -> registry.json(파일 해시)
python norm_<p>.py                 # IR 을 만든다(두 번 돌려 out2/<p>/ 아래 파일의 SHA-256 이 같은지 본다)
python validate.py <p>             # IR 규격 검사
python map3.py <p>                 # 정보 지도와 ID 공간
python dup_audit.py <p>            # 같은 실체 후보(--send 없이: 규칙과 사람 결정만)
```

`python -I` 로 돌리면 `map3.py` 등이 같은 폴더 모듈(`core`)을 못 찾는다. 그냥 `python` 으로 ir2 폴더에서 돌린다.

`build_registry.py` 는 `registry.json` 을 **모든 SaaS 에 대해** 다시 쓰며, 이 저장소에 원문이 없는 다른 SaaS 를 `missing` 으로 바꿀 뿐 아니라 스냅샷 참조 항목(85개)도 지운다. `<p>` 항목만 꺼내 둔 뒤 아래처럼 원래 `registry.json` 을 되돌리고 `<p>` 항목만 합쳐 커밋한다(`git diff` 로 확인).

```bash
# <p> 항목만 따로 뺀 뒤 원본을 복원하고 합친다(ir2/ 기준, 원본 서식: indent=1, sort_keys=True, LF, id 순)
python -c "import json; d=json.load(open('collect/registry.json',encoding='utf-8')); open('collect/_tmp_p.json','w',encoding='utf-8').write(json.dumps([x for x in d['sources'] if x.get('provider')=='<p>'],ensure_ascii=False,indent=1,sort_keys=True))"
git checkout -- collect/registry.json
python -c "import io,json; r=json.load(open('collect/registry.json',encoding='utf-8')); add=json.load(open('collect/_tmp_p.json',encoding='utf-8')); r['sources']=sorted([x for x in r['sources'] if x.get('provider')!='<p>']+add,key=lambda e:e['id']); io.open('collect/registry.json','w',encoding='utf-8',newline='\n').write(json.dumps(r,ensure_ascii=False,indent=1,sort_keys=True)+'\n')"
rm collect/_tmp_p.json   # 중간 파일은 커밋하지 않는다
```

출력 해석:
- `validate.py <p>`: `pass=True` 가 기준이다. `키없음` 은 응답 스키마에 명시 ID 칸이 없는 동작 수(상태 조회·빈 응답 등)이므로 핵심 객체 조회 동작에 빠진 키가 없는지만 확인한다.
- `dup_audit.py <p>`: `--send` 없이 돌리면 규칙으로 확정하지 못한 후보 쌍이 `pending` 으로 남는 것이 정상이다. 핵심 객체끼리 중복 후보가 있는지 보고 `lexicons/<p>.yaml` 이나 3단계 표에 판단 이유를 적는다.

완료: `validate.py <p>` 통과, 두 번 돌린 IR 이 바이트 동일, 정보 지도에서 사람·그룹·앱·자격증명·자원의 ID 공간이 보인다. ID 가 경로 파라미터로만 나와(예: `/users/{accountId}`) 공간으로 안 잡힌 것과 구조만으로 모호한 판단은 `lexicons/<p>.yaml` 에 이유와 함께 남겼다.

### 3단계. 객체 타입, Interface, Relation 정하기

읽을 것: [03. IM 모델과 오브젝트 도출](docs/02-methodology/03-im-object-modeling.md), [Object_Schema_v4.1.md](framework/schema/specs/Object_Schema_v4.1.md), [Relation_Schema_v3.md](framework/schema/specs/Relation_Schema_v3.md), [Link_Schema_v3.md](framework/schema/specs/Link_Schema_v3.md)

1. 정보 지도의 공간마다 객체인지 판정하고 Interface 9종 중 하나 이상을 붙인다: `Tenant`, `Principal`, `Credential`, `Resource`, `Policy`, `Assignment`, `Integration`, `Endpoint`, `Automation`.
2. 객체 사이 사실 관계를 Relation 17종(`relation_types.yaml`)으로만 적는다. 소속 `member_of`, 권한 `has_role_on`, 포함 `contained_in`, 실행 신원 `runs_as` 등.
3. 판정이 기존 SaaS 의 선례와 갈리면 선례를 따르고 결정 번호(`<P>-I1` …)와 이유를 남긴다.
4. 결과를 객체 타입 표(`framework/schema/<p>_api_list/<p>_object_types_v0.md`, 1단계 `snapshot_<날짜>/` 와 같은 레벨)로 정리한다: 타입 이름, Interface, 기본 키, 대표 조회 API, 관계, 수집 우선순위.

acme 의 표:

| 타입 | Interface | 키 | 조회 API | 관계 |
| --- | --- | --- | --- | --- |
| Organization | Tenant | `id` | `GET /api/org` | (뿌리) |
| User | Principal | `id` | `GET /api/users` | User → Organization `has_role_on`(역할 `role`) |
| Group | Principal | `id` | `GET /api/groups` | User → Group `member_of` |

선택(담당자가 외부 LLM 채점을 허락한 경우만):

```bash
python iface_judge.py jev <p> --send   # 공개 명세의 이름·경로·필드 이름을 외부 LLM 에 보낸다
python iface_judge.py judge <p>
python model_v1.py build <p>
```

완료: 수집할 모든 타입에 Interface 와 키가 있고, 사람(Principal)·자격증명(Credential)·연동(Integration)·자동화(Automation) 타입이 빠짐없이 정해졌다. 어휘 밖이 필요한 항목은 보고서에 남겼다.

### 4단계. 읽기 전용 수집기

읽을 것: [수집 자격증명 명세](specs/COLLECTOR_V3_CREDENTIAL_REQUIREMENTS.md), [전수 수집 명세](specs/TOTAL_COLLECTOR.md), `runtime/engine/scripts/collect/lib/runner.ts` 의 `CallDef`, `CallApi`, `GetOptions`, `ListOptions`

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/engine/scripts/collect/providers/<p>.ts` (새 파일) | `export function <p>Calls(ctx: ProviderContext): CallDef[]` |
| `runtime/engine/scripts/collect/calls.ts` | import 하고 `PROVIDERS` 에 `<p>: <p>Calls` |
| `runtime/engine/scripts/collect/lib/store.ts` | `Provider` 타입에 `'<p>'` |
| `runtime/engine/scripts/collect/config.ts` | `CollectorConfig` 에 `<p>?: {...}`(테넌트 식별값), `CREDENTIAL_KEYS` 에 `'CRED-<P>-01': [...]`, 없어도 되는 키는 `CREDENTIAL_OPTIONAL_KEYS` |
| `runtime/engine/scripts/collect/collector.config.example.json` | `<p>` 설정 견본 |
| `runtime/engine/scripts/collect/tenant.ts` | (선택) 여러 호출에 걸친 테넌트 확인이 필요하면 `guardTenants` 에 더한다. 호출 하나의 `verify` 로 충분하면 고치지 않는다 |
| `runtime/engine/scripts/collect/lib/auth.ts` | 기존 방식(`bearerAuth`, OAuth client credentials, JWT, SigV4)으로 안 되는 인증일 때만 더한다 |
| `runtime/engine/scripts/collect/lib/runner.ts` | 기존 `paginate.kind` 로 안 되는 페이지 방식일 때만 더한다 |

acme 수집기 전체(그대로 돈 코드):

```ts
import type { CallApi, CallDef } from '../lib/runner'
import { bearerAuth } from '../lib/auth'
import { missingCredential } from '../config'
import type { ProviderContext } from './common'

export function acmeCalls(ctx: ProviderContext): CallDef[] {
  const { config, creds } = ctx
  const base = () => (creds.get('ACME_BASE_URL') ?? '').replace(/\/+$/, '')
  const auth = () => bearerAuth('CRED-ACME-01', creds.get('ACME_API_TOKEN') ?? '')
  const unavailable = () =>
    missingCredential(creds, 'CRED-ACME-01') ?? (!config.acme?.orgId ? 'config_missing:acme.orgId' : null)
  const call = (id: string, title: string, run: (api: CallApi) => Promise<void>): CallDef => ({
    id, provider: 'acme', title, credential: 'CRED-ACME-01', unavailable, run,
  })

  return [
    call('ACME-01', 'Organization', async api => {
      await api.get({
        url: `${base()}/api/org`,
        auth: auth(),
        // 설정한 테넌트와 응답 테넌트가 다르면 이 호출을 실패로 남긴다
        verify: (body: any) => (body?.id && body.id !== config.acme?.orgId ? `acme org ${body.id} != 설정 ${config.acme?.orgId}` : null),
      })
    }),
    call('ACME-02', 'Users', async api => {
      await api.list({ url: `${base()}/api/users`, auth: auth(), paginate: { kind: 'none' }, items: b => b?.users ?? [] })
    }),
    call('ACME-03', 'Groups and members', async api => {
      const groups = await api.list({ url: `${base()}/api/groups`, auth: auth(), params: { kind: 'groups' }, paginate: { kind: 'none' }, items: b => b?.groups ?? [] })
      for (const g of groups) {
        await api.get({ url: `${base()}/api/groups/${encodeURIComponent(g.id)}/members`, auth: auth(), params: { kind: 'members', group_id: g.id } })
      }
    }),
  ]
}
```

알아 둘 것:

- `CallApi`: `get`(한 번), `list`(페이지 넘김, `paginate.kind` 는 `none`, `link` 등 `runner.ts` 참고), `stream`(감사 로그처럼 큰 것), `optional`(없어도 되는 부가 조회), `partial(사유)`(일부 실패), `record`(CLI·SDK 결과), `note`, `cursor`, `collected(provider, callId)`.
- `api.collected('<p>', 부모 호출 ID)` 를 쓰려면 자식 `CallDef` 에 `fanoutFrom: '<부모 호출 ID>'` 를 꼭 적는다. `Runner.runAll` 은 메모리 절약을 위해 `fanoutFrom` 으로 지정된 부모 호출의 페이지만 메모리에 남긴다. 여러 부모 호출의 ID 가 필요하면 `<p>Calls` 안의 클로저 배열로 넘겨도 된다.
- `get`/`list` 의 `params` 는 **요청에 붙지 않는다.** 원본 봉투의 `request_params` 에만 적히는 꼬리표다. 실제 질의 문자열은 `url` 에 직접 넣는다. 한 호출 ID 가 여러 종류의 응답을 남길 때(위 `ACME-03` 의 그룹 목록과 그룹별 구성원) `params` 로 갈라 두면 5단계 overlay 가 `request:` 로 골라 읽는다. 부모 ID(`group_id`)도 여기에 적어야 overlay 가 `$req.group_id` 로 쓴다.
- 원본은 `<out>/raw/<run id>/<p>/<호출 ID>-0001.json`, 호출별 결과는 `<out>/runs/<run id>.json` 에 남는다. 5단계의 `--run` 에 줄 run id 는 이 파일 이름이다.
- `paginate.kind: 'offset'` 은 응답 본문이 배열이면(`isLast`·`total` 이 없으면) 「받은 수가 `pageSize` 이상이면 다음 쪽」으로 넘긴다. 서버가 요청보다 작은 쪽 크기를 돌려주면 조용히 멈춘다. 쪽 크기는 명세의 기본값이나 최댓값 이하로 둔다.

지켜야 할 것:

- 첫 호출(`<P>-01`)은 테넌트 정보 조회로 하고 `verify` 로 설정한 테넌트와 응답이 같은지 확인한다. 다른 테넌트 자격증명으로 수집하는 사고를 막는다. 명세의 응답에 테넌트 ID 칸이 없으면 무엇으로 대조했는지(예: 응답의 주소 호스트)를 보고서에 적는다.
- 응답에 비밀값 칸이 올 수 있으면 저장 전에 버린다(`onepassword.ts` 의 `ONEPASSWORD_DROP_KEYS` 방식).
- 403·권한 부족은 실패로 숨기지 말고 `partial` 사유로 남긴다. coverage 에 「미확인」으로 나가야 「권한 없음」이나 「통과」로 잘못 판정되지 않는다.
- 호출마다 필요한 최소 권한(scope, 역할, action)을 표로 만든다. 문서 갱신은 7단계에서 한다.

시험 테넌트가 없을 때의 절차 시험: 명세대로 합성 응답을 돌려주는 가짜 서버(`node:http` 로 경로마다 명세 예시 모양의 JSON 을 돌려주는 정도면 된다)를 저장소 밖(또는 `.gitignore` 된 곳)에 띄우고 수집기만 돌린다. 런타임 서버 없이 수집기만 돌리는 명령(엔진 폴더 기준 경로):

```bash
cd runtime/engine
node --import tsx scripts/collect/run.ts --only <p> \
  --config <설정 JSON> --env <자격증명 .env> --out <출력 폴더>
```

설정 JSON 은 `{"since": "2026-11-01T00:00:00Z", "<p>": {...}}` 모양이다. 자격증명 `.env` 에는 합성 값만 넣는다. API 호스트가 고정인 SaaS(예: `graph.microsoft.com` 처럼 다음 쪽 링크가 벤더 호스트만 따라가는 경우)는 로컬 가짜 서버로 다음 쪽을 가로채지 못해 일부만 받고도 `full` 로 끝날 수 있다. 이럴 때는 가짜 `transport` 단위 시험(`ProviderContext.transport`)으로 페이지 넘김까지 검증하거나, 시험용으로만 base URL 을 설정에서 받게 둔다.

가짜 transport 로 `Runner` 를 직접 시험하는 최소 뼈대(`runtime/test/<p>.test.ts`):

```ts
import { Runner } from '../engine/scripts/collect/lib/runner'
import { HttpLayer, type Transport } from '../engine/scripts/collect/lib/http'
import { CollectStore } from '../engine/scripts/collect/lib/store'
import type { CollectorConfig, Credentials } from '../engine/scripts/collect/config'
import { acmeCalls } from '../engine/scripts/collect/providers/acme'

// 응답 body 는 JSON 을 푼 값이다(fetchTransport 와 같은 모양)
const transport: Transport = async req => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: req.url.endsWith('/api/org') ? { id: 'org-1' } : { users: [{ id: 'u-1' }, { id: 'u-2' }] },
})
const config = { since: '2026-11-01T00:00:00Z', acme: { orgId: 'org-1' } } as CollectorConfig
const creds: Credentials = new Map([['ACME_BASE_URL', 'https://acme.example.test'], ['ACME_API_TOKEN', 'synthetic-token']])
const runner = new Runner({
  store: new CollectStore(null, 'test-run'),
  http: new HttpLayer({ transport, retryDelayMs: 0 }),
  period: { since: config.since, until: '2026-12-06T00:00:00Z' },
})
const run = await runner.runAll(acmeCalls({ config, creds, transport }), {})
// run.calls[i] 의 호출 ID 는 call_id 칸이다. completeness 가 'full' 인지, record_count 가 합성 응답 수와 같은지 본다
```

`creds` 의 키 이름은 `config.ts` 의 `CREDENTIAL_KEYS['CRED-<P>-01']` 에 더한 이름이어야 한다. 없으면 `missingCredential` 이 예외를 던진다.

완료: `runtime/test/<p>.test.ts` 에서 합성 응답을 주는 가짜 transport(`ProviderContext.transport`)로 `<p>Calls` 를 돌리는 시험과 연결 테스트(`runtime/test/aws.test.ts` 본뜸)가 통과하고, 시험 테넌트(없으면 가짜 서버)에서 수집이 끝나 `runs/<run id>.json` 에 호출별 결과가 남는다.

### 5단계. 정규화 선언(Profile overlay)

읽을 것: [overlay 규칙 참고서](docs/03-enterprise-adoption/overlay-rules-reference.md)(문법 전체와 acme 견본 세 개), [04. IM Profile 정규화](docs/02-methodology/04-profile-and-normalization.md), [Profile_Schema_v4.2.md](framework/schema/specs/Profile_Schema_v4.2.md), [profile-binding/README.md](runtime/engine/scripts/collect/profile-binding/README.md)

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/engine/scripts/collect/profile-binding/overlays/<p>/new-<type>.yaml` (타입마다 하나) | 객체 하나의 정체성, 키, 그 객체를 만드는 규칙(`kind: object`), 꾸미는 규칙(`kind: enrich`), 관계만 만드는 규칙(`kind: relation`) |
| `runtime/engine/scripts/collect/profile-binding/runtime-config.json` | `providers.<p>` 에 `root`(테넌트 타입)와 `order`(`<Type>.<rule id>` 실행 순서), `additive_runtime_projection.providers` 에 `"<p>"` |
| `runtime/engine/scripts/collect/profile-binding/runner/provider-map.mjs` | 연구 이름과 화면 이름이 다를 때만 `DASH_PROVIDER` 에 더한다(예: jira → atlassian) |

`runtime-config.json` 에 더하는 부분(acme):

```json
    "acme": {
      "root": { "type": "Organization", "required": false },
      "order": ["Organization.list", "User.list", "Group.list", "Group.members"]
    }
```

- `root.type` 객체가 그 SaaS 의 테넌트가 된다. overlay 에서 `$tenant` 로 가리킨다.
- `order` 는 객체를 만드는 규칙이 그 객체를 가리키거나 꾸미는 규칙보다 앞에 오게 적는다.
- **이 파일은 손으로 고친다.** JSON 을 읽어 다시 쓰는 스크립트를 쓰면 다른 SaaS 줄의 줄바꿈과 배열 모양까지 바뀐다.
- 같은 파일의 `aliases`, `profile_files` 는 기존 SaaS 용이라 새 SaaS 는 고치지 않는다.
- `new-*.yaml` 은 실행기가 폴더를 훑어 자동으로 읽는다. 같은 SaaS 안의 관계만 여기서 만든다. 다른 SaaS 로 가는 관계는 6단계에서 만든다.

정규화만 따로 돌리기(SaaS API 를 부르지 않는다, `runtime/` 기준):

```bash
cd runtime
# 1) dry-run 무결성 검사(파일을 쓰지 않는다)
node engine/scripts/collect/profile-binding/runner/normalize.mjs \
  --raw <수집 출력 폴더> --run <run id> --out <정규화 출력 폴더> \
  --model ../framework/schema/im-model/model/v3.2 --check
# 2) 데이터셋 실제 출력(--check 제거) 후 verify-output 검사
node engine/scripts/collect/profile-binding/runner/normalize.mjs \
  --raw <수집 출력 폴더> --run <run id> --out <정규화 출력 폴더> \
  --model ../framework/schema/im-model/model/v3.2
node engine/scripts/collect/profile-binding/runner/verify-output.mjs --dataset <정규화 출력 폴더>
```

`--model` 을 빼면 기본값이 이 저장소에 없는 경로라 실패한다. `--out` 은 아직 없는 폴더 이름을 준다(빈 폴더가 아니면 거부된다. Google Drive 같은 동기화 폴더는 `desktop.ini` 가 생겨 비어 있지 않게 된다). `--check` 직후에는 출력 파일(`manifest.json`)이 없으므로 `verify-output.mjs` 는 `--check` 없이 한 번 돌린 뒤 실행한다. 출력 폴더는 저장소 밖이나 `.gitignore` 된 곳에 둔다. acme 는 객체 4개(조직 1, 사용자 2, 그룹 1), 관계 4개(`has_role_on` 2, `member_of` 2)가 나오고 `verify-output` 21/21 이 통과했다.

완료: `--check` 와 `verify-output` 이 통과하고, 3단계 표의 타입이 모두 객체로 나오며, 식별자 실패가 0건이다. 객체 수와 관계 수를 보고서에 적는다.

### 6단계. SaaS 를 넘는 연결

읽을 것: [연결 규칙 읽는 법](framework/connection-rules/docs/how-to-read.md), `runtime/engine/ontology/crosswalk.yaml` 머리 주석과 `hubs`, `email_match` 주석

연결은 두 층에 적는다.

1. **문서 규격**: `framework/connection-rules/rules/<p>-<상대>.yaml` 에 연동 확인 방법을 적는다(`identify`, `points_to` 의 `tier`, `activity`, `sources`). 상대가 사내 서버나 웹훅이면 `<p>-external.yaml`. 필드 정의는 `rules/legend.yaml`.
2. **실행 규칙**: `runtime/engine/ontology/crosswalk.yaml` 의 `fields:` 목록에 「`<p>` 의 어느 타입, 어느 칸이 어느 키 종류(kind)인가」를 한 줄씩 더한다. 키 종류 하나는 두 끝(`side: a`, `side: b`)으로 되어 있고, `to:` 는 a 쪽이 찾을 b 쪽 타입이다.

같은 사람 연결(IdP 계정 ↔ 이 SaaS 계정)은 이메일 칸 두 줄이면 된다. acme 예(Okta 사용자 로그인 = acme 사용자 이메일):

```yaml
- {kind: natural_key, side: a, provider: okta, object_type: User, path: properties.login, transform: [email_address], to: {provider: acme, object_type: User}}
- {kind: natural_key, side: b, provider: acme, object_type: User, path: properties.email, transform: [email_address]}
```

- `path` 는 정규화 결과 객체 기준이다. overlay 의 `properties` 칸은 `properties.<이름>`, `mutable_ids` 로 선언한 칸은 `identifiers.<이름>` 이다. 기존 줄은 둘 다 쓴다(slack 은 `properties.email`, atlassian·salesforce 는 `identifiers.email`). 감사 로그의 행위자 이메일과도 이어지게 하려면 `mutable_ids` 로 선언하고 `identifiers` 를 쓴다(9단계).
- 줄은 `fields:` 목록 안, `open:` 줄 바로 앞에 넣는다. 파일 끝에 붙이면 `decided:` 아래로 들어간다.
- `transform: [email_address]` 를 거친 칸끼리 같으면 `email_match` 에 따라 같은 사람으로 묶인다. 공용 주소(admin@, support@ 등)는 묶되 표시만 남는다.
- `hubs` 는 직접 고치지 않는다. 이 SaaS 가 IdP 나 메일 디렉터리처럼 계정을 내주는 허브 역할이라면 보고서에 적어 AEGI 와 함께 정한다.
- SAML entityID, OAuth client id, 웹훅 호스트, 외래 키 같은 다른 연결은 `kinds` 의 이름과 `meaning` 을 읽고 고른다. 견본은 같은 키 종류를 쓰는 기존 줄이다(예: `grep -n "kind: workload_federation" crosswalk.yaml`).
- **`kinds`, `hubs`, `email_match` 는 고치지 않는다.** 맞는 키 종류가 없으면 멈추고 담당자에게 보고한다(어휘 확장은 AEGI 와 함께 정한다).
- 같은 줄을 정본 `framework/schema/ontology/crosswalk.yaml` 에도 더한다.
- `framework/connection-rules/rules/<p>-*.yaml` 을 더하면 쌍 수와 규칙 수가 바뀌어 `npm run check:docs` 가 여러 문서의 수치 불일치를 보고한다. 출력에 뜬 문서의 수치를 직접 고치거나 `node scripts/check-docs-sync.mjs --fix` 로 맞춘다(정해진 수치 표기만 로컬에서 바꾼다). `--fix` 뒤에도 남는 줄은 손으로 고친다. `framework/connection-rules/docs/methods.md` 의 방법 표와 `connection-map.html` 은 검사도 갱신도 안 되므로 새 규칙을 따로 반영한다. `--ai` 는 쓰지 않는다(문서 내용을 외부 LLM 으로 보낸다).
- 연동을 확인할 근거가 이 SaaS 명세에 없으면(예: SAML·SCIM 이 조직 관리 콘솔 설정이라 플랫폼 API 명세에 없음) 확인 방법을 지어 쓰지 않고 멈춰 담당자에게 보고한다(원칙 3).

줄이 읽히는지 확인(`runtime/` 기준):

```bash
node --import tsx -e "import('./engine/scripts/collect/shared/crosswalk.ts').then(m => console.log(m.loadCrosswalk().fields.filter(f => f.provider === '<p>' || f.to?.provider === '<p>')))"
```

완료: 시험 테넌트에 실제로 있는 연동마다 그래프에 연결이 1건 이상 나온다. 안 나오면 원인(상대 SaaS 쪽 칸이 수집 안 됨, 권한, 실제로 연동이 없음)을 보고서에 적는다. 연결을 만들려고 합성 데이터를 넣지 않는다. 상대 SaaS 원본이 없는 PC 에서는 연결이 0건인 것이 정상이며, 그때는 위 확인 명령 결과만 적는다.

### 7단계. 서버, 화면, 문서 등록

서버(`runtime/src/`):

| 고칠 파일 | 할 일 |
| --- | --- |
| `env.ts` | `ALLOWED_ENV_KEYS` 에 이 SaaS 의 `.env` 이름. 화면에 값을 보여도 되는 식별값(주소, 테넌트·조직 ID)만 `NON_SECRET_HINT_KEYS` 에 넣는다. 비밀값은 넣지 않는다 |
| `../.env.example` | 같은 이름을 주석과 함께 |
| `collectorConfig.ts` | `.env` 값으로 `config.<p>` 를 만든다. 예: `if (env.ACME_ORG_ID?.trim()) config.acme = { orgId: env.ACME_ORG_ID.trim() }` |
| `oauth.ts` | `testCredentialConnection` 에 `credentialId === 'CRED-<P>-01'` 분기를 더해 가벼운 조회 하나로 「연결 테스트」를 만든다. 없으면 「연결 테스트」가 「지원하지 않는 자격증명 ID」로 실패한다 |
| `status.ts` | 상태 계산에서 이 SaaS 를 빼는 조건이 없는지 확인한다 |

화면(`runtime/dashboard/src/`):

| 고칠 파일 | 할 일 |
| --- | --- |
| `model/object.ts` | `Provider` 타입에 `'<p>'` |
| `model/collectionCredential.ts` | `CredentialProvider` 타입과 `PROVIDER_LABELS` |
| `findings/providers.ts` | `NAMES` 에 표시 이름, `SUPPORTED_PROVIDERS` 에 `'<p>'`(Adapters 카드 목록) |
| `providerOverviewData.ts` | `ProviderId` 타입 |
| `ProviderLogo.tsx` | 로고가 없으면 `labels` 에 글자 약칭 |
| `credentials/SaasConnect.tsx` | `GROUPS` 에 자격증명 입력 칸. 아래 예 |
| `credentials/credentialGuides.ts` | (선택) 발급 안내 |
| `assistant/plan.ts`, `assistant/chatProtocol.ts`, `event-board/EventBoardPage.tsx` | (선택) AI 조사와 이벤트 보드에서 이 SaaS 를 고를 수 있게 provider 목록에 더한다. 감사 로그(9단계)가 있을 때만 의미가 있다 |

```ts
  acme: [
    {
      id: 'CRED-ACME-01',
      label: 'API 토큰',
      fields: [
        { env: 'ACME_BASE_URL', label: 'API 주소', placeholder: 'https://acme.example.com' },
        { env: 'ACME_ORG_ID', label: '조직 ID', placeholder: 'org-1' },
        { env: 'ACME_API_TOKEN', label: 'API Token (읽기 전용)', placeholder: '...', secret: true },
      ],
    },
  ],
```

엔진과 문서:

| 고칠 파일 | 할 일 |
| --- | --- |
| `runtime/engine/src/model/object.ts` | 엔진 `Provider` 타입 |
| `runtime/engine/ontology/providers.yaml` 의 `coverage_calls`, `capabilities.yaml` 의 `role_rank` | (선택) 호출 ID 별 coverage 대상, 이 SaaS 역할의 권한 순위. 고친 뒤 `cd runtime/engine && npm run ontology:gen` 으로 `src/ontology/generated.ts` 를 다시 만든다 |
| `runtime/docs/saas-collection-guide.md`, `saas-adapter-scopes.md`, `saas-adapter-guide.html` | 발급 절차, 호출별 API 와 최소 권한 표, 한계 |
| `README.md`, `runtime/README.md` | 지원 SaaS 목록과 개수 |

화면 소스를 고쳤으면 빌드 결과를 다시 만들고 같은 변경에 넣는다. 빌드는 해시 이름 파일을 모두 새로 만들어 `runtime/web/` 에서 파일 수십 개가 지워지고 새로 생긴 것으로 보이는데, 정상이다.

```bash
cd runtime
npm ci            # 화면 빌드는 개발 패키지가 필요하다(설치판 실행은 --omit=dev)
npm run web:build # runtime/web/ 을 다시 만든다
```

런타임 전체로 시험하기(실제 `.env` 와 데이터 폴더를 건드리지 않게 따로 둔다):

```bash
cd runtime
AEGI_DATA_DIR=<시험 데이터 폴더> AEGI_ENV_FILE=<합성 값 .env> node --import tsx bin/aegi.ts collect --only <p>
AEGI_DATA_DIR=<시험 데이터 폴더> AEGI_ENV_FILE=<합성 값 .env> node --import tsx bin/aegi.ts start --port 5299 --no-open
```

Windows PowerShell 에서는 `$env:AEGI_DATA_DIR = '...'` 로 먼저 정한다. 실행 정책 때문에 `npm`(`npm.ps1`)이 차단되면 `npm.cmd` 를 쓴다. 고정 호스트 SaaS 를 로컬 가짜 서버로 런타임 전체 시험할 때 시험 전용 주소 환경변수를 둔다면, 운영 트래픽이 임의 호스트로 빠지지 않도록 루프백(`127.0.0.1`, `localhost`)만 허용한다.

완료: Adapters 에 카드가 보이고, 자격증명을 넣으면 「연결 테스트」가 테넌트 이름을 보여 주며, 「이 SaaS 수집 실행」 뒤 Overview 의 SaaS별 수집 상태와 Cross-SaaS Graph 에 나온다.

### 8단계. 위협 매핑과 컴플라이언스

읽을 것: [05. 위협 판정, 연결 규칙, 컴플라이언스](docs/02-methodology/05-threat-and-compliance.md), [위협 매핑 작성 규격](framework/threat-mapping/README.md)

1. `framework/threat-mapping/<p>/` 에 `README.md`, `threats.csv`, `objects.csv` 를 규격의 열대로 만든다. 위협마다 `source` 에 확인한 출처를 적는다. 출처가 없는 위협은 지어 넣지 않고 후보로 보고서에 남겨 담당자 판단을 받는다(원칙 3). `aegi_object` 칸은 5단계 overlay 의 `object_type`, `collection_path` 는 4단계 호출 ID 다. 위협 0건인 객체도 `objects.csv` 에 남긴다. 약어는 `threat-mapping/README.md` 표에 더한다.
2. 다른 SaaS 를 거쳐 이 SaaS 에서 끝나는 경로는 `scenarios.csv` 에 적는다.
3. SaaS 설정 점검을 컴플라이언스에 붙이려면 `runtime/engine/scripts/standards/aegi_<p>.py` 를 `aegi_okta.py` 처럼 만들고(공용 함수는 `aegi_common.py`), `run_all.py` 의 `PROVIDERS` 에 `"aegi_<p>": "<p>"` 를 더한다. 수집 원본이 없는 SaaS 는 실패가 아니라 「해당 없음」으로 남는다. 점검 기준 항목은 `framework/compliance/scope/` 를 따른다.
   - `aegi_common.Standard` 를 쓰려면 점검 ID 를 `runtime/engine/scripts/standards/defs/` 의 `standards_items_all.json`(기준 항목)과 `findings_unique_all.json`(항목과 점검 결과 ID 연결)에 등록해야 한다(`standards_items_all.json` 에 `source == std` 항목이 없으면 즉시 `SystemExit` 로 종료된다). 조치 추천까지 붙이려면 `remediations_all.json` 에도 더하고, 개수를 고정한 `remediations_test.py` 의 기대값을 함께 고친다. 공식 기준 정의를 `defs/` 에 넣기 전이라면 `Standard.finish()` 와 같은 JSON 모양을 직접 출력하게 작성한다.
   - `aegi_common.in_graph(key)` 는 `runtime_key` 가 아니라 정규화가 만든 `fixture_key`(`im:<p>:<object_type>:<id>`)로 대조한다.
   - `build_standard_results.py` 는 항목 제목의 가운뎃점(`·`) 등 금지 문자를 검사하므로 제목은 간결한 명사형으로 쓴다.
   - Compliance 화면의 기준 항목 연결(`framework/compliance/scope/catalog-mapping/checks/item-findings.jsonl`, `runtime/dashboard/src/compliance/checkLinks.snapshot.json`)은 기존 줄을 고쳐야 하고 스냅샷 생성기가 없으므로 임의로 고치지 말고 보고서에 남겨 AEGI 와 함께 정한다.

완료: 위협 표가 규격의 열, 값 목록, ID 형식을 지키고, Threat 화면과 `run_all.py` 판정 결과에 이 SaaS 객체가 대상으로 잡힌다(Compliance 화면 연결 여부는 보고서에 기록).

### 9단계. 감사 로그(선택)

Splunk 로 이 SaaS 감사 로그를 읽으려면 `runtime/engine/scripts/stream/splunk/`(`eventClasses.ts`, `mapper.ts`, `query/events.ts`, `stream/splunk/types.ts`)와 `runtime/splunk.sources.example.json` 에 출처를 더한다.

- 화면에 보이는 이벤트 이름(한국어 표시 이름)은 `runtime/engine/ontology/splunk-event-labels-v1.json` 에 `<provider>|<event_type>` 키로 넣는다(`mapper.ts` 와 `eventLabelCoverage.ts` 가 이 파일을 읽는다).
- 사건의 행위·효과·원본 칸 위치는 사건 사전 `activity_types.yaml` 에 호출(`calls`) 줄과 종류(`types`) 줄로 더하고 `npm run ontology:gen` 을 돌린다. 정본 `framework/schema/ontology/` 와 사본 `runtime/engine/ontology/` 두 곳에 같이 넣는다(함정 1). 정규화(`normalize.mjs`)가 수집한 감사 로그로 사건 기록(Activity)을 만들 때 이 사전을 읽고, 사전에 없는 종류는 건수만 세고 기록을 만들지 않는다.
- 감사 로그의 행위자·대상 이메일, 로그인, 앱 ID 등이 그래프 객체에 이어지려면 5단계 overlay 의 `mutable_ids` 에 해당 식별자 칸을 함께 선언해야 한다([overlay 규칙 참고서](docs/03-enterprise-adoption/overlay-rules-reference.md) 참고).

## 완료 조건

모두 실측으로 확인하고 결과를 보고서에 적는다.

```bash
npm run verify                          # 저장소 루트: 안전성, 링크, 문서 정합성, V3.2 고정본
cd runtime && npm test                  # 서버·수집 시험(새 SaaS 시험 포함)
node --import tsx bin/aegi.ts doctor    # 자격증명 준비 상태
node --import tsx bin/aegi.ts collect --only <p>
```

- [ ] 2단계 `validate.py <p>` 통과, IR 두 번 바이트 동일, `registry.json` 에 다른 SaaS 변경이 섞이지 않았다
- [ ] 가짜 transport 시험과 `npm test` 통과
- [ ] 시험 테넌트 수집이 끝나고 실패·partial 호출마다 사유가 있다
- [ ] 정규화 `--check`, `verify-output` 통과, 식별자 실패 0
- [ ] 연동마다 Cross-SaaS 연결이 1건 이상, 또는 안 나오는 원인이 확정됐다
- [ ] Adapters, Overview, Cross-SaaS Graph, Threat, Compliance 에 이 SaaS 가 보인다
- [ ] `npm run verify` 통과, 실명·이메일·테넌트 ID·비밀값이 diff 에 없다

## 알려진 함정

1. **개념 사전이 두 벌이다.** 정본 `framework/schema/ontology/` 와 런타임 사본 `runtime/engine/ontology/` 의 `crosswalk.yaml`, `providers.yaml` 은 이미 내용이 다르다. 새 줄은 두 곳에 같이 더하고 기존 차이는 건드리지 않는다. `npm run ontology:sync` 는 AEGI 내부 저장소에서 사본을 통째로 가져오는 명령이라 쓰지 않는다. 생성은 `npm run ontology:gen` 만 쓴다.
2. **화면 쪽 `generated.ts` 는 따로 있다.** `runtime/dashboard/src/ontology/generated.ts` 는 엔진 것보다 오래된 사본이고 생성기가 만들지 않는다. 손으로 고치지 않는다. 화면 타입(`Provider` 등)은 7단계 표의 파일에서 고친다.
3. **정규화 기본 모델 경로.** `normalize.mjs` 를 직접 부를 때 `--model ../framework/schema/im-model/model/v3.2` 를 꼭 준다. 런타임 수집(`aegi collect`)은 알아서 넣는다.
4. **`build_registry.py` 가 다른 SaaS 줄을 바꾸고 지운다.** 이 저장소에 원문이 없는 SaaS 는 `missing` 으로 바뀌고 스냅샷 참조 항목(85개)도 삭제된다. 2단계 복원 명령으로 원본을 되돌린 뒤 `<p>` 항목만 합친다.
5. **`catalog.yaml` 끝에 붙이지 않는다.** `rules:` 아래로 들어가 깨진다. `sources:` 안에 넣는다.
6. **`params` 는 요청에 안 붙는다.** 질의 문자열은 URL 에 넣고, `params` 는 overlay 가 응답을 가르는 꼬리표로 쓴다.
7. **`runtime-config.json` 은 손으로.** 스크립트로 다시 쓰면 다른 SaaS 줄 모양까지 바뀐다.
8. **상태 화면의 제외 조건.** `runtime/src/status.ts` 에 시험 전용 자격증명을 화면에서 빼는 조건이 있다. 새 SaaS 가 거기 걸리지 않는지 본다(AWS 가 한동안 여기 걸려 상태 화면에 안 보였다).
9. **`.env.example` 누락.** `env.ts` 허용 목록에만 넣고 `.env.example` 을 빼먹기 쉽다. 새로 넣은 이름은 `.env.example` 에도 넣는다(강제하는 시험은 없고, 기존 이름 중에도 빠진 것이 있다).
10. **화면 빌드.** `runtime/dashboard/src` 만 고치고 `npm run web:build` 를 안 하면 설치판 화면은 바뀌지 않는다. `npm ci --omit=dev` 로 설치한 곳에서는 빌드가 안 된다.
11. **타입 검사의 기존 오류.** `runtime/dashboard` 에서 `tsc` 를 돌리면 이 작업과 무관한 기존 오류가 나온다. 새 SaaS 이름이 든 오류만 본다.
12. **SaaS 하나만 게시하지 않는다.** `--only <p>` 수집은 다른 SaaS 의 최근 원본을 붙여 게시한다. 다른 SaaS 원본이 없는 PC 에서 처음 시험하면 그래프에 이 SaaS 만 보이는 것이 정상이다.
13. **수집 원본은 쌓인다.** `data/collected/` 는 자동으로 지워지지 않고 Git 에 넣지 않는다.
14. **`check-public-safety.mjs` 는 벤더 원문도 스캔한다.** 1단계 벤더 OpenAPI 원문(예시 개인 메일 포함)이 저장소 안에 남아 있으면 `npm run check:safety` 가 실패한다. 원문은 저장소 밖에 두고 `manifest.jsonl`(URL·해시)만 남긴다. 2단계가 만드는 `framework/schema/im-model/extraction/ir2/out2/` 는 `.gitignore` 된 산출물이라 검사에서 뺀다.
15. **`check:docs` 수치 불일치.** 6단계(`framework/connection-rules/rules/<p>-*.yaml`)나 8단계(`framework/threat-mapping/<p>/`) 파일을 더하면 저장소 내 연결 쌍·규칙·위협 매핑 SaaS 개수가 바뀌어 `npm run verify` 의 `check:docs` 가 실패한다. `npm run check:docs` 출력에 나온 문서(6단계의 8개 문서 중 불일치 항목)의 수치를 직접 고치거나 `node scripts/check-docs-sync.mjs --fix` 로 맞춰도 된다(정해진 수치 표기만 로컬에서 바꾼다). `--ai` 는 쓰지 않는다(문서 내용을 외부 LLM 으로 보낸다).
16. **`--check` 직후 `verify-output.mjs` 실행.** `normalize.mjs --check` 는 dry-run 이라 출력 폴더에 파일을 쓰지 않는다. `verify-output.mjs` 를 돌리기 전에 `--check` 없이 `normalize.mjs` 를 한 번 실행한다.
17. **`api.collected()` 와 `fanoutFrom`.** 자식 `CallDef` 에 `fanoutFrom` 이 없으면 `Runner.runAll` 이 부모 호출 페이지를 메모리에 보관하지 않아 `api.collected()` 가 빈 배열을 돌려준다.

## 사례: AWS 를 넣은 순서

AWS 는 이 절차를 실제 SaaS 로 거친 첫 사례다. 막히면 같은 단계의 AWS 산출물을 본다.

| 단계 | AWS 에서 한 것 | 어디에 |
| --- | --- | --- |
| 1 | botocore 17개 서비스 모델, Service Authorization Reference 16개 | AEGI 내부 작업 공간 |
| 2 | `norm_aws.py`(Smithy JSON → IR: 동작 2,009, 모양 10,848), 두 번 돌려 바이트 동일 | AEGI 내부 작업 공간. 이 저장소에는 아직 옮기지 않았다 |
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
7. 어휘 밖이라 멈춘 것, AEGI 도움이 필요한 것
