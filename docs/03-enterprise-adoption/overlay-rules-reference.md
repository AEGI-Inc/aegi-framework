# overlay 규칙 참고서

새 SaaS 의 수집 원본을 그래프 객체와 관계로 바꾸는 선언 파일(`runtime/engine/scripts/collect/profile-binding/overlays/<p>/new-<type>.yaml`)의 문법이다. 실행기는 `runner/profile-runtime.mjs`, 식과 조건은 `shared/expr.ts` 가 해석한다. 아래 내용은 두 파일의 코드에서 뽑았고, 마지막의 acme 견본 세 개는 2026-12-06 실제로 돌려 객체 4개, 관계 4개를 만든 파일이다.

전체 절차는 [AGENTS.md](../../AGENTS.md) 5단계, 규격의 배경은 [Profile_Schema_v4.2.md](../../framework/schema/specs/Profile_Schema_v4.2.md)에 있다. 기존 SaaS 의 overlay(`overlays/aws/`, `overlays/microsoft/` 등)가 가장 좋은 예제다. 쓰고 싶은 키가 있으면 `grep -rn "<키>:" overlays/` 로 쓰임새를 먼저 본다.

## 파일 하나의 모양

```yaml
format: im-pilot-profile/1          # 고정
scope: additive_runtime_projection  # 고정
provider: acme                      # provider id
service: core                       # SaaS 안 서비스 이름(하나면 core)
object_type: User                   # 3단계 표의 타입 이름
interfaces: [Principal]             # Interface 9종 중
identity:
  primary:
    - {name: id, expr: id, stability: stable}
  scope: tenant                     # 이 키가 테넌트 안에서만 유일하면 tenant
fields: {}
runtime_key: ACME-USER-{id}         # 그래프 키 틀. {칸} 은 객체 식별자
runtime_identifiers:
  primary: [id]
  id: {stability: stable}
runtime_rules: [...]                # 아래
```

`runtime_rules` 의 규칙은 `runtime-config.json` 의 `providers.<p>.order` 에 `<object_type>.<rule id>` 로 적은 순서대로 돈다. `order` 가 있으면 거기 없는 규칙은 돌지 않는다. `order` 가 없으면 파일 순서대로 모든 규칙이 돌지만, 객체를 만드는 규칙이 가리키는 규칙보다 앞선다는 보장이 없으니 늘 `order` 를 적는다.

정규화 결과 객체에는 `runtime_key` 외에 `fixture_key`(`im:<provider>:<object_type>:<id>`)도 함께 만들어진다. 8단계 컴플라이언스 스크립트(`aegi_common.in_graph`)는 `runtime_key` 가 아니라 이 `fixture_key` 로 그래프 존재 여부를 확인한다.

## 규칙 종류

| `kind` | 하는 일 | 꼭 있는 키 |
| --- | --- | --- |
| `object` | 원본 행마다 객체 하나를 만든다 | `id`, `sources`, `id_expr` |
| `enrich` | 이미 있는 객체(`target`)에 속성과 관계를 더한다 | `id`, `sources`, `target` |
| `relation` | 객체를 만들지 않고 관계만 만든다. 모든 객체 규칙이 끝난 뒤 해석된다 | `id`, `sources`, `relations` |

## 원본 고르기: `sources`

```yaml
sources:
  - call: ACME-03              # 4단계 호출 ID
    request: {kind: members}   # 원본 봉투 request_params 로 거르기
    items: members             # 응답에서 행 목록이 있는 경로
    each: roles                # (선택) 행 안의 배열을 다시 펼친다. 바깥 행은 $parent
    where: {path: status, eq: active}   # (선택) 행 거르기(조건 문법)
    endpoint: "/groups/"       # (선택) 원본 URL 정규식으로 거르기. not_endpoint 는 반대
    provider: okta             # (선택) 다른 provider 원본을 읽을 때만
```

- `request` 값: 같은 값이면 통과, 목록이면 그 안에 있으면 통과, `present`/`absent` 는 칸이 있는지 없는지. 4단계 수집기가 `params` 로 남긴 꼬리표를 고른다.
- `items` 특수 값: `(root)` 응답 전체가 한 행, `(root_or_list)` 응답이 배열이면 그대로 아니면 한 행, `(items)` 응답이 배열일 때 그 배열, `(items:<칸>)`, `(array_or:<칸1>|<칸2>)`. 그 밖의 값은 점(`.`)으로 잇는 경로다.
- HTTP 400 이상 원본은 자동으로 빠진다.

## `object` 규칙의 키

| 키 | 뜻 |
| --- | --- |
| `id_expr` | 객체 식별값을 만드는 식 |
| `mutable_ids` | `{식별자 이름: 식}`(선택). `canonical.identifiers` 에 `stability: mutable` 로 기록된다. 9단계 Splunk 감사 로그의 이메일·로그인·앱 ID 가 그래프 객체에 이어지려면 여기에 선언한다 |
| `properties` | `{속성 이름: 식}`. 그래프와 판정이 읽는 칸이다 |
| `judged` | `{계약 칸: 식}`(선택). 판정 엔진이 직접 읽는 `canonical.judged` 로 복사된다(`enrich` 에서도 사용) |
| `display` | 화면 이름. 문자열이면 틀(`"{name\|email}"`: 앞에서부터 값이 있는 것) |
| `relations` | 이 객체에서 나가거나 들어오는 관계 목록(아래) |
| `where` | 규칙 단위 행 거르기(조건) |
| `require` | 조건. 거짓이면 이 행은 건너뛴다 |
| `vars` | `{이름: 식}`. 이 규칙 안에서 `$vars.<이름>` 으로 쓴다 |
| `group_by`, `obs` | 여러 행을 키 하나로 묶어 객체 하나로 만든다. `obs: last` 면 마지막 행 기준. 묶인 행은 `$group` |
| `tenant` | 기본은 `providers.<p>.root` 객체. `none` 이면 테넌트 없음, 참조 모양이면 그 객체 |
| `parent` | `{ref: <참조>}`. 포함 관계의 부모 |
| `refs` | `{이름: [{value: 식, each, when}]}`. 다른 객체를 가리키는 참조 칸 |

`principal_kind`, `account_kind`, `account_state`(Principal)나 `credential_kind`, `material_location`, `rotation`(Credential) 같은 공용 속성 이름과 값은 같은 Interface 를 가진 기존 overlay 를 보고 맞춘다(예: 사람 계정은 `principal_kind: human`, 상태 계약 칸은 `account_state`: `active`/`suspended`/`unknown`, API 토큰은 `credential_kind: bearer_token`). 비-Principal 객체의 운영 상태는 기존 overlay 관례(`operational_state` 등)를 따른다.

## `enrich` 규칙의 키

| 키 | 뜻 |
| --- | --- |
| `target` | 꾸밀 객체 참조(아래 참조 문법). 못 찾으면 그 행은 `unresolved` 로 세고 넘어간다 |
| `set` | 속성을 덮어쓴다 |
| `set_if_missing` | 비어 있을 때만 쓴다 |
| `merge` | 객체 모양 속성에 칸을 더한다 |
| `append` | 목록 속성에 중복 없이 더한다 |
| `set_display` | 화면 이름을 바꾼다 |
| `relations`, `require`, `vars`, `where` | `object` 와 같다. `$self` 는 `target` 객체다 |

## 관계: `relations`

```yaml
relations:
  - type: member_of                         # Relation 17종 중
    source: {type: User, id: user_id}       # 참조
    target: {type: Group, id: $req.group_id}
    basis: stated                           # 벤더 응답에 적힌 사실이면 stated
    role: {name: role}                      # (has_role_on 등) 역할 이름 식
    properties: {role: role}                # 관계 속성
    each: roles                             # (선택) 목록마다 관계 하나. 항목은 $item
    when: {path: active, eq: true}          # (선택) 조건
    props_when: {...}                       # (선택) properties 를 붙일 조건
    require: [source, target]               # 이 끝을 못 찾으면 관계를 만들지 않는다
    stub: false                             # (선택) 못 찾은 끝을 자리표시 객체로 만들지 않는다
```

`require` 에 없는 끝을 못 찾으면, 그 타입 overlay 에 `runtime_stub` 이 있을 때 자리표시(stub) 객체를 만든다. 없으면 관계가 빠진다. 끝을 꼭 찾아야 하면 `require` 에 넣는다.

`verify-output.mjs` 에서 `relation_pairs_declared` 경고가 나오면, 해당 관계의 출발·도착 `interfaces` 쌍이 `relation_types.yaml` 선언(`branches`) 밖이라는 뜻이다. 선언 밖 쌍은 엔진 효과 표에 칸이 없어 간선이 0건이 될 수 있으니 관계 종류나 객체 Interface 가 맞는지 다시 확인한다.

### 참조 문법(`source`, `target`, `parent.ref`, enrich `target`)

| 모양 | 뜻 |
| --- | --- |
| `$self` | 지금 만든 객체(enrich 면 대상 객체) |
| `$tenant` | 이 SaaS 의 뿌리 객체 |
| `{type: T, id: 식}` | 같은 SaaS 의 T 타입 중 식별값이 같은 객체 |
| `{type: T, lookup: [칸...], value: 식, ci: true}` | T 타입 중 식별자나 속성 칸 값이 같은 객체가 **하나뿐**일 때 그 객체. `ci` 는 대소문자 무시 |
| `{key: 식}` | 그래프 키로 바로 |
| `{switch: 식, cases: {값: 참조}, default: 참조}` | 값에 따라 참조를 고른다 |
| `create: {rule: <rule id>}` | 못 찾으면 그 규칙으로 만든다(`always: true` 면 늘) |

다른 SaaS 의 객체는 여기서 가리키지 않는다. SaaS 를 넘는 연결은 `crosswalk.yaml` 의 `fields` 줄로 만든다([AGENTS.md](../../AGENTS.md) 6단계).

## 식(expr)

| 모양 | 뜻 |
| --- | --- |
| `"email"` | 지금 행의 경로 값. 점으로 잇는다(`profile.email`) |
| `"$req.group_id"` | 문맥 값. `$req`(원본 request_params), `$parent`(each 의 바깥 행), `$item`, `$self`, `$tenant`, `$ctx`, `$group`, `$vars`, `$env.endpoint` |
| `{const: 값}` | 고정 값 |
| `{any: [식...]}` | 앞에서부터 값이 있는 첫 식 |
| `{template: "ACME-{id}"}` | 문자열 틀. `{a\|b}` 는 a 가 없으면 b, `{'글자'}` 는 그대로 |
| `{if: 조건, then: 식, else: 식}` | 조건 분기 |
| `{object: {k: 식}}`, `{list: [식...]}` | 객체, 목록 만들기 |
| `{ref: 참조, prop: 속성}` | 다른 객체의 속성 값 |
| `{op: <연산>, of: 식, ...}` | 아래 연산 |

연산(`op`):

- 문자열: `lower`, `upper`, `str`, `strip_prefix`(prefix), `replace`(pattern, with, flags), `regex`(pattern, group), `split`(sep, trim), `split_last`(sep), `slice`(start, end), `join`(sep)
- 값 확인: `nonempty`, `null_if_missing`, `bool`, `not`, `exists`, `eq`(value), `in`(values)
- 시간: `epoch_iso`(초 → ISO), `sqlite_iso`
- URL: `url_host`, `url_path`, `url_origin`, `url_param`(name)
- 목록: `count`, `first`, `last`, `flatten`, `concat`(of 가 식 목록), `uniq`, `uniq_sorted`, `pluck`(field), `map_each`(value, as), `filter`(where), `find`(where), `some`(where), `sort_by`(by), `sum`, `max`, `min`, `glob_any`(patterns)
- 객체: `keys`, `omit_keys`(keys), `entries_map`(value), `true_keys`(prefix), `prefix_fields`(from, to)
- 표 바꾸기: `map`(table, default)
- 그래프 조회: `index`(name, key), `objects`(type, where_eq, where_falsy), `page_count`(source), `has`(ref)
- SaaS 전용(새 SaaS 에 쓰지 않는다): `aws_role_arns`, `github_permission_name`, `okta_group_of_link` 등

모르는 연산이나 식 모양을 쓰면 정규화가 「모르는 연산」, 「식 모양을 모른다」 오류로 멈춘다.

## 조건(cond)

`where`, `when`, `require`(규칙 단위), `filter`/`find`/`some` 의 `where` 에 쓴다.

```yaml
{path: status, eq: active}
{all: [조건...]}  {any: [조건...]}  {not: 조건}
```

`path` 뒤에 붙는 비교: `eq`, `ne`, `in`, `not_in`, `present`(true/false), `defined`, `truthy`, `matches`(정규식), `is_array`, `eq_expr`(식), `in_expr`(식), `contains`, `type`(`array`, `string` 등). `{has: 참조}` 는 참조가 가리키는 객체가 있는지다.

## acme 견본 세 개

수집기(4단계)의 `ACME-01` 조직, `ACME-02` 사용자 목록, `ACME-03` 그룹 목록(`params.kind: groups`)과 그룹별 구성원(`params.kind: members`, `params.group_id`)을 읽는다.

`overlays/acme/new-organization.yaml`

```yaml
format: im-pilot-profile/1
scope: additive_runtime_projection
provider: acme
service: core
object_type: Organization
interfaces: [Tenant]
identity:
  primary:
    - {name: id, expr: id, stability: stable}
  scope: tenant
fields: {}
runtime_key: ACME-ORG-{id}
runtime_identifiers:
  primary: [id]
  id: {stability: stable}
runtime_rules:
  - id: list
    kind: object
    sources:
      - call: ACME-01
        items: (root)
    id_expr: id
    properties:
      org_id: id
      name: name
      domain: domain
    display: "{name}"
    relations: []
```

`overlays/acme/new-user.yaml`

```yaml
format: im-pilot-profile/1
scope: additive_runtime_projection
provider: acme
service: core
object_type: User
interfaces: [Principal]
identity:
  primary:
    - {name: id, expr: id, stability: stable}
  scope: tenant
fields: {}
runtime_key: ACME-USER-{id}
runtime_identifiers:
  primary: [id]
  id: {stability: stable}
runtime_rules:
  - id: list
    kind: object
    sources:
      - call: ACME-02
        items: users
    id_expr: id
    properties:
      principal_kind: {const: human}
      account_kind: {const: human}
      account_state: {op: map, of: status, table: {active: active, suspended: suspended}, default: {const: unknown}}
      email: email
      name: name
      role: role
    display: "{name|email}"
    relations:
      - type: has_role_on
        source: $self
        target: $tenant
        role: {name: role}
        basis: stated
        properties: {role: role}
        require: [target]
```

`overlays/acme/new-group.yaml`

```yaml
format: im-pilot-profile/1
scope: additive_runtime_projection
provider: acme
service: core
object_type: Group
interfaces: [Principal]
identity:
  primary:
    - {name: id, expr: id, stability: stable}
  scope: tenant
fields: {}
runtime_key: ACME-GROUP-{id}
runtime_identifiers:
  primary: [id]
  id: {stability: stable}
runtime_rules:
  - id: list
    kind: object
    sources:
      - call: ACME-03
        request: {kind: groups}
        items: groups
    id_expr: id
    properties:
      principal_kind: {const: group}
      account_kind: {const: app}
      account_state: {const: active}
      name: name
    display: "{name}"
    relations: []
  - id: members
    kind: relation
    sources:
      - call: ACME-03
        request: {kind: members}
        items: members
    relations:
      - type: member_of
        source: {type: User, id: user_id}
        target: {type: Group, id: $req.group_id}
        basis: stated
        require: [source, target]
```

`runtime-config.json` 의 `providers.acme.order` 는 `["Organization.list", "User.list", "Group.list", "Group.members"]` 다. 결과는 객체 4개(조직 1, 사용자 2, 그룹 1), 관계 4개(사용자 → 조직 `has_role_on` 2, 사용자 → 그룹 `member_of` 2)였다.
