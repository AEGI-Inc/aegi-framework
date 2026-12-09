/**
 * 개념 사전 사본(ontology/*.yaml)에서 src/ontology/generated.ts 를 만든다.
 *
 *   npm run ontology:gen   사본에서 다시 만든다. 새 SaaS 의 권한 순위, coverage 호출 대응, 활동 유형을 넣은 뒤 돌린다
 *
 * ontology:sync(--from)는 AEGI 내부 정본 저장소에서 사본을 통째로 가져오는 명령이라 이 저장소에서는 쓰지 않는다.
 * 런타임 사본 ontology/ 와 정본 framework/schema/ontology/ 가 이미 다르기 때문에 덮어쓰면 런타임 동작이 바뀐다.
 *
 * 표마다 TypeScript 타입은 앱 코드가 원래 쓰던 것을 그대로 적는다. 값만 사전에서 온다.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { parse } from 'yaml'
import { cutActionVerbs } from '../cutActions/table'

const ROOT = path.resolve(import.meta.dirname, '../..')
export const SNAPSHOT_DIR = path.join(ROOT, 'ontology')
export const GENERATED = path.join(ROOT, 'src/ontology/generated.ts')

export interface Snapshot {
  source: { repo: string; commit: string; path: string }
  files: Record<string, Record<string, any>>
}

export function loadSnapshot(dir = SNAPSHOT_DIR): Snapshot {
  const source = JSON.parse(readFileSync(path.join(dir, 'source.json'), 'utf8'))
  const files: Snapshot['files'] = {}
  for (const name of readdirSync(dir).filter(f => f.endsWith('.yaml')).sort()) {
    files[name.replace(/\.yaml$/, '')] = parse(readFileSync(path.join(dir, name), 'utf8'))
  }
  return { source, files }
}

// ---- TypeScript 글자로 쓰기 (이 저장소 모양: 작은따옴표, 세미콜론 없음)

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const str = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const key = (k: string) => (IDENT.test(k) ? k : str(k))

/** 한 줄 값 */
function lit(v: unknown): string {
  if (v === null) return 'null'
  if (typeof v === 'string') return str(v)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return `[${v.map(lit).join(', ')}]`
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
    return entries.length ? `{ ${entries.map(([k, x]) => `${key(k)}: ${lit(x)}`).join(', ')} }` : '{}'
  }
  throw new Error(`쓸 수 없는 값: ${String(v)}`)
}

/** 원소 하나에 한 줄 */
const lines = (items: string[]) => items.map(x => `  ${x},`).join('\n')
const objLines = (o: Record<string, unknown>, each: (v: unknown) => string = lit) => `{\n${lines(Object.entries(o).map(([k, v]) => `${key(k)}: ${each(v)}`))}\n}`
const arrLines = (a: unknown[], each: (v: unknown) => string = lit) => `[\n${lines(a.map(each))}\n]`

function union(name: string, values: string[], docs?: Record<string, string>): string {
  const body = values.map(v => (docs?.[v] ? `  /** ${docs[v]} */\n  | ${str(v)}` : `  | ${str(v)}`)).join('\n')
  return `export type ${name} =\n${body}`
}

function list(name: string, values: string[], type?: string): string {
  return type ? `export const ${name}: ${type} = ${lit(values)}` : `export const ${name} = ${lit(values)} as const`
}

// ---- 대시보드가 행(judged)에서 판정하는 계약 필드
// 허용값은 사전(interfaces.yaml)에서 온다. 어느 필드를 행에서 판정할지는 이 저장소가 정한다.
// direction, credential_kind 는 규격상 Profile 값이지만 이 저장소에는 Profile 이 없어 행에 둔다.
// rotation, grant_target 은 Profile 값이고 행에서 판정하지 않는다.
// account_kind, activation, origin, assignment_count 는 판단표 G4(2026-10-21). origin, assignment_count 는 모든 interface 공통(common_contract)
const JUDGED_FIELDS = ['principal_kind', 'operational_state', 'material_location', 'endpoint_owner', 'blocking', 'run_as_resolution', 'direction', 'credential_kind', 'expires_at', 'account_kind', 'activation', 'origin', 'assignment_count']

function judgedValues(interfaces: any[], common: any[] = []): Record<string, string[] | null> {
  const byField = new Map<string, unknown>()
  for (const i of interfaces) for (const c of i.contract) byField.set(c.field, c.values)
  for (const c of common) byField.set(c.field, c.values)
  const out: Record<string, string[] | null> = {}
  for (const f of JUDGED_FIELDS) {
    if (!byField.has(f)) throw new Error(`계약 필드 ${f} 가 사전에 없다`)
    const v = byField.get(f)
    out[f] = Array.isArray(v) ? (v as string[]) : null // 글로 적힌 값(ISO 8601 시각 또는 null)은 형식만 본다
  }
  return out
}

// ---- 관계 의미 층 (semantic_mapping.yaml, capabilities.yaml 의 의미 층 능력 목록). 명세 Relation_Semantic_Layer_v1
// 엔진 src/detection/v2/engine/semantic/ 이 AEGI_REL_MODEL=semantic 일 때 읽는다. 능력 목록은 여기서 세기 표로 계산한다(표를 두 벌로 두지 않는다)

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function semanticSection(need: (file: string, k: string) => any): string[] {
  const caps = (k: string) => need('capabilities', k)
  const sm = (k: string) => need('semantic_mapping', k)
  const bundles: Record<string, string[]> = caps('capability_bundles')
  const vocab: Record<string, { rank: number }> = caps('capability_vocabulary')
  const rankBundle: Record<string, string> = caps('rank_capabilities')
  const expand = (c: string | string[]): string[] => {
    const out = Array.isArray(c) ? c.flatMap(x => bundles[x] ?? [x]) : bundles[c] ?? [c]
    for (const x of out) if (!vocab[x]) throw new Error(`능력 목록 밖: ${x}`)
    return [...new Set(out)]
  }
  const ofRank = (r: number) => {
    const b = rankBundle[String(r)]
    if (!b || !bundles[b]) throw new Error(`capabilities.yaml rank_capabilities 에 세기 ${r} 의 묶음이 없다`)
    return [...bundles[b]]
  }
  const nested = (v: unknown) => arrLines(v as unknown[]).replace(/\n/g, '\n  ')

  // 이름 단계 표: capability_name_steps 차례로 provider 마다(provider 칸이 없는 이름 표는 '*') 줄을 잇는다. 이름 하나짜리 열쇠는 대소문자 무시 전체 맞춤
  type NameRow = { match: string; ignore_case?: boolean; caps: string[]; applies_to?: string[]; below?: string[] }
  const names: Record<string, NameRow[]> = {}
  const push = (p: string, row: NameRow) => (names[p] ??= []).push(row)
  const exact = (n: string) => `^${reEscape(n)}$`
  for (const step of caps('capability_name_steps') as Array<{ table: string; provider?: string }>) {
    if (step.table === 'permission_summary') continue
    for (const [k, v] of Object.entries(caps(step.table) as Record<string, any>)) {
      if (typeof v === 'number') push(step.provider ?? '*', { match: exact(k), ignore_case: true, caps: ofRank(v) })
      else if (Array.isArray(v) && v.every(r => typeof r?.match === 'string')) for (const r of v) push(step.provider ?? k, { match: r.match, caps: ofRank(r.rank) })
      else if (v && typeof v === 'object' && typeof v.rank === 'number') push(step.provider ?? '*', { match: exact(k), ignore_case: true, caps: ofRank(v.rank), ...(v.applies_to ? { applies_to: v.applies_to } : {}) })
      // 능력 목록, 또는 {caps, below}: below 는 아래 객체로 내려갈 때 남는 능력(caps 안)
      else if (v && typeof v === 'object') for (const [n, c] of Object.entries(v)) push(step.provider ?? k, c && typeof c === 'object' && !Array.isArray(c)
        ? { match: exact(n), ignore_case: true, caps: expand((c as any).caps), below: expand((c as any).below) }
        : { match: exact(n), ignore_case: true, caps: expand(c as string | string[]) })
      else throw new Error(`capability_name_steps ${step.table} 의 모르는 줄 모양: ${k}`)
    }
  }
  const summary = caps('permission_summary')
  const rowsByProvider = (t: Record<string, Array<{ match: string; rank: number }>>) => Object.fromEntries(Object.entries(t).map(([p, rows]) => [p, rows.map(r => ({ match: r.match, caps: ofRank(r.rank) }))]))
  const prefixes = Object.fromEntries(Object.entries(caps('permission_prefixes') as Record<string, any>).map(([p, x]) => [p, {
    from: x.from, read_suffix: x.read_suffix, read_caps: expand(x.read_caps), other_caps: expand(x.other_caps),
    prefixes: (caps(x.types) as Array<{ prefix: string; object_types: string[] }>).map(r => ({ prefix: r.prefix, applies_to: r.object_types })),
  }]))
  const membership = caps('membership_capabilities')

  // 관계 갈래: routes_first + aliases − drop_routes 를 효과 표 꼴(effects · conditions)로. 'all' 은 그 관계 default 갈래 칸 전부
  const drop = new Set<string>(sm('drop_routes'))
  const first: Record<string, any[]> = sm('routes_first')
  const aliases: Record<string, any[]> = sm('aliases')
  const effects: Record<string, { effects: unknown[]; conditions: unknown[] }> = {}
  for (const rt of [...new Set([...Object.keys(aliases), ...Object.keys(first)])]) {
    const routes = [...(first[rt] ?? []), ...(aliases[rt] ?? []).filter(r => !drop.has(`${rt}.${r.name}`))]
    const def = routes.find(r => r.name === 'default')
    const all: string[] = def ? def.cases.flatMap((c: any) => c.pairs) : []
    const pairsOf = (c: any): string[] => (c.pairs === 'all' ? all : c.pairs)
    effects[rt] = {
      effects: def ? def.cases.map((c: any) => ({ pairs: pairsOf(c), emits: c.emit })) : [],
      conditions: routes.filter(r => r.name !== 'default').map(r => ({
        name: `${rt}.${r.name}`, ...(r.match ? { match: r.match } : {}), ...(r.override ? { override: r.override } : {}),
        cases: r.cases.flatMap((c: any) => pairsOf(c).map((pair: string) => ({ pair, emits: c.emit }))),
      })),
    }
  }
  const facts = sm('facts') as Record<string, { edge: string; edge_direction?: string }>
  const factNames = Object.keys(facts)
  const assignments = (sm('assignments') as any[]).map(a => ({
    provider: a.provider, object_type: a.object_type, ...(a.catalog ? { catalog: a.catalog } : {}),
    ...(a.relation ? { relation: a.relation, slot: a.slot } : {}), ...(a.emit ? { emit: a.emit } : {}),
    ...(a.skip ? { skip: a.skip } : {}), ...(a.unverified ? { unverified: a.unverified } : {}),
  }))
  return [
    '// ---- 관계 의미 층 (semantic_mapping.yaml, capabilities.yaml 능력 목록). 명세 Relation_Semantic_Layer_v1. 엔진 engine/semantic/ 이 AEGI_REL_MODEL=semantic 일 때 읽는다',
    '',
    list('SEMANTIC_FACT_TYPES', factNames),
    union('SemanticFactType', factNames),
    `/** 사실 → 간선. reverse 는 끝을 뒤집어 낸다(holds: 보유자 → 자격증명 사실이 자격증명 → 보유자 A 간선) */`,
    `export const SEMANTIC_FACT_EDGES: Record<SemanticFactType, { edge: EdgeKind | 'none'; reverse?: boolean }> = ${objLines(Object.fromEntries(factNames.map(n => [n, { edge: facts[n].edge, ...(facts[n].edge_direction === 'reverse' ? { reverse: true } : {}) }])))}`,
    `export const SEMANTIC_BASIS = ${lit(Object.keys(sm('basis')))} as const`,
    `export interface SemanticEmit { p: SemanticFactType; from: string; to: string; caps?: string | readonly string[]; basis?: string; mode?: string; polarity?: 'include' | 'exclude' | 'requires'; uncertain?: readonly string[]; impersonate?: boolean; identity?: 'own' | 'caller'; tenant_grant?: string }`,
    `export interface SemanticEffects { effects: ReadonlyArray<{ pairs: readonly string[]; emits: readonly SemanticEmit[] }>; conditions: ReadonlyArray<{ name: string; match?: Record<string, unknown>; override?: string; cases: ReadonlyArray<{ pair: string; emits: readonly SemanticEmit[] }> }> }`,
    `/** 관계 종류마다 갈래(routes_first + aliases − drop_routes). 읽는 법은 효과 표(RELATION_EFFECTS)와 같다 */`,
    `export const SEMANTIC_EFFECTS: Record<string, SemanticEffects> = ${objLines(effects)}`,
    `export const SEMANTIC_FILTERS: ReadonlyArray<{ name: string; p: readonly SemanticFactType[]; principal_end: Record<string, unknown> }> = ${arrLines(sm('filters'))}`,
    `export const SEMANTIC_PROVENANCE_ONLY: readonly string[] = ${lit(sm('provenance_only'))}`,
    `export const SEMANTIC_RECORDS: ReadonlyArray<{ name: string; select: Record<string, unknown>; name_regex?: Record<string, string>; emit: readonly SemanticEmit[] }> = ${arrLines((sm('records') as any[]).map(r => ({ name: r.name, select: r.select, ...(r.name_regex ? { name_regex: r.name_regex } : {}), emit: r.emit })))}`,
    `/** 배정 자리 선언 표. emit 줄은 레코드 규칙이 된다: 보유자 → 대상 grants(caps), ceiling 이 있으면 conditions(requires, 간선 아님) */`,
    `export interface SemanticAssignment { provider: string; object_type: string; catalog?: string; relation?: string; slot?: string; emit?: { holder: string; target: string; caps: string | readonly string[]; ceiling?: string; when?: Record<string, unknown>; basis?: string }; skip?: string; unverified?: string }`,
    `export const SEMANTIC_ASSIGNMENTS: readonly SemanticAssignment[] = ${arrLines(assignments)}`,
    `/** 자동화 범위 표(칸 ceiling 의 범위 갈래). 범위가 수집된 자동화는 실행 신원 권한을 그 범위 안에서만 쓴다 — 엔진 accessModel.ts 가 읽는다 */`,
    `export interface AutomationScope { name: string; select: { provider: string; object_type: string }; scope: { property: string; object_type: string; ids: readonly string[] }; below: string; own_product?: boolean; other_product_interface?: string; actions?: { from: string; non_action?: { match?: string; types?: readonly string[] }; outbound?: readonly string[]; record_only?: readonly string[]; product: Record<string, string> } }`,
    `export const AUTOMATION_SCOPES: readonly AutomationScope[] = ${arrLines((sm('automation_scopes') as any[]).map(s => ({ name: s.name, select: s.select, scope: s.scope, below: s.below, ...(s.own_product !== undefined ? { own_product: s.own_product } : {}), ...(s.other_product_interface ? { other_product_interface: s.other_product_interface } : {}), ...(s.actions ? { actions: s.actions } : {}) })))}`,
    `/** 커넥터 동작 표. 고른 자동화의 편집자는 다른 SaaS 실행 신원으로 sure 종류 객체만 확정, 나머지는 능력 범위 모름 — 위협 판정 fromIndex.ts addConnectorScopes 가 읽는다 */`,
    `export const CONNECTOR_ACTIONS: ReadonlyArray<{ name: string; select: { provider: string; object_type: string }; sure: 'content' }> = ${arrLines(((sm('connector_actions') ?? []) as any[]).map(s => ({ name: s.name, select: s.select, sure: s.sure })))}`,
    `/** 설정 조건 표(칸 conditions_on). 설정 하나가 허용하면 grants(holder → target, caps), 막으면 conditions(exclude) — 엔진 semantic/settings.ts */`,
    `export interface SemanticSetting { name: string; select: Record<string, unknown>; level?: string; property?: string; values?: Record<string, 'allow' | 'deny'>; default: 'allow' | 'deny'; holder: string; except?: Record<string, unknown>; exempt?: Record<string, unknown>; target: string; caps: readonly string[]; label: string }`,
    `export const SEMANTIC_SETTINGS: readonly SemanticSetting[] = ${arrLines((sm('settings') as any[]).map(s => ({ name: s.name, select: s.select, ...(s.level ? { level: s.level } : {}), ...(s.property ? { property: s.property, values: s.values } : {}), default: s.default, holder: s.holder, ...(s.except ? { except: s.except } : {}), ...(s.exempt ? { exempt: s.exempt } : {}), target: s.target, caps: s.caps, label: s.label })))}`,
    '',
    `export const CAPABILITY_VOCABULARY: Record<string, { rank: number }> = ${objLines(Object.fromEntries(Object.entries(vocab).map(([k, v]) => [k, { rank: v.rank }])))}`,
    `export const CAPABILITY_BUNDLES: Record<string, readonly string[]> = ${objLines(bundles)}`,
    `/** 세기 → 능력 목록 (rank_capabilities 를 편 것) */`,
    `export const CAPABILITY_OF_RANK: Record<number, readonly string[]> = ${objLines(Object.fromEntries(Object.keys(rankBundle).map(r => [r, ofRank(Number(r))])))}`,
    list('CAPABILITY_ORDER', caps('capability_order')),
    `/** 이름 단계 표: provider 마다, 다음 '*'. 위에서부터 처음 맞는 줄 (capability_name_steps 를 편 것) */`,
    `export const CAPABILITY_NAMES: Record<string, ReadonlyArray<{ match: string; ignore_case?: boolean; caps: readonly string[]; applies_to?: readonly string[]; below?: readonly string[] }>> = ${objLines(names, nested)}`,
    `export const CAPABILITY_SUMMARY: { split: string; kv: string; levels: Record<string, readonly string[]> } = ${lit({ split: summary.split, kv: summary.kv, levels: Object.fromEntries(Object.entries(summary.levels as Record<string, string>).map(([k, b]) => [k, expand(b)])) })}`,
    `export const CAPABILITY_SCOPES: { from: string; tables: Record<string, ReadonlyArray<{ match: string; caps: readonly string[] }>> } = ${lit({ from: caps('role_scopes_from').take, tables: rowsByProvider(caps('scope_rank')) })}`,
    `export const CAPABILITY_PRIVILEGES: { from: string; tables: Record<string, ReadonlyArray<{ match: string; caps: readonly string[] }>> } = ${lit({ from: caps('role_privileges_from').take, tables: rowsByProvider(caps('privilege_rank')) })}`,
    `export const CAPABILITY_FLAGS: Record<string, ReadonlyArray<{ field: string; caps: readonly string[] }>> = ${lit(Object.fromEntries(Object.entries(caps('role_flag_rank') as Record<string, any[]>).map(([p, rows]) => [p, rows.map(r => ({ field: r.field, caps: ofRank(r.rank) }))])))}`,
    `export const CAPABILITY_OBJECT_TYPES: Record<string, Record<string, readonly string[]>> = ${lit(Object.fromEntries(Object.entries(caps('role_type_rank') as Record<string, Record<string, number>>).map(([p, t]) => [p, Object.fromEntries(Object.entries(t).map(([k, r]) => [k, ofRank(r)]))])))}`,
    `export const CAPABILITY_FROM_GRANTS: Record<string, readonly string[]> = ${lit(caps('role_rank_from_grants'))}`,
    `export const CAPABILITY_PREFIXES: Record<string, { from: string; read_suffix: string; read_caps: readonly string[]; other_caps: readonly string[]; prefixes: ReadonlyArray<{ prefix: string; applies_to: readonly string[] }> }> = ${lit(prefixes)}`,
    `/** 기반 역할(properties.base_role) — 이름은 '*' 이름 표로 센다 (capabilities.yaml role_rank_order 의 base_role) */`,
    `export const CAPABILITY_BASE_ROLE = { from: 'properties.base_role', names: '*' } as const`,
    `export const MEMBERSHIP_CAPABILITIES: { default: readonly string[]; rows: ReadonlyArray<{ provider: string; target_type: string; caps: readonly string[] }> } = ${lit({ default: expand(membership.default), rows: (membership.rows as any[]).map(r => ({ provider: r.provider, target_type: r.target_type, caps: expand(r.caps) })) })}`,
    '',
  ]
}

export function render(snap: Snapshot): string {
  const f = snap.files
  const need = (file: string, k: string) => {
    const v = f[file]?.[k]
    if (v === undefined) throw new Error(`사전에 ${file}.yaml 의 ${k} 가 없다`)
    return v
  }
  const names = (rows: Array<{ name: string }>) => rows.map(r => r.name)

  const interfaces = need('interfaces', 'interfaces')
  const relationTypes = need('relation_types', 'relation_types')
  const levelGrades: Record<string, string | null> = need('identity', 'engine_level_grades')
  const permissionTypes: Array<{ prefix: string; object_types: string[] }> = need('capabilities', 'okta_permission_types')

  const out: string[] = [
    '/**',
    ' * 자동 생성 파일이다. 손으로 고치지 않는다.',
    ` * 원본: ${snap.source.repo} ${snap.source.path} @ ${snap.source.commit.slice(0, 7)} (사본은 이 저장소 ontology/)`,
    ' * 다시 만들기: npm run ontology:gen    사전 새로 가져오기: npm run ontology:sync -- <aegi-knowledge 경로>',
    ' */',
    "import type { CoverageFamily } from '../detection/v2/engine/accessModel'",
    '',
    `export const ONTOLOGY_SOURCE = ${lit(snap.source)} as const`,
    '',
    '// ---- 개념 타입, 관계 타입 (interfaces.yaml, relation_types.yaml)',
    '',
    list('INTERFACE_TYPES', names(interfaces)),
    union('InterfaceType', names(interfaces)),
    '',
    `/** 행(judged)에서 판정하는 계약 필드와 허용값. null 은 값 형식만 본다(ISO 시각) */`,
    `export const INTERFACE_CONTRACT_VALUES: Record<string, readonly string[] | null> = ${objLines(judgedValues(interfaces, f.interfaces?.common_contract ?? []))}`,
    '',
    list('RELATION_TYPES', names(relationTypes)),
    union('RelationType', names(relationTypes)),
    '',
    '// ---- 간선 종류 (effects.yaml)',
    '',
    list('EDGE_KINDS', need('effects', 'edge_kinds')),
    union('EdgeKind', need('effects', 'edge_kinds')),
    list('NATIVE_EDGE_KINDS', need('effects', 'native_kinds'), 'readonly EdgeKind[]'),
    '',
    '// ---- 능력 (capabilities.yaml)',
    '',
    `export const RANK = ${lit(need('capabilities', 'rank'))} as const`,
    `export const ROLE_RANK: Record<string, number> = ${objLines(need('capabilities', 'role_rank'))}`,
    `export const OKTA_STANDARD_ROLES: Record<string, { rank: number; applies_to?: string[] }> = ${objLines(need('capabilities', 'okta_standard_roles'))}`,
    `export const OKTA_PERMISSION_TYPES: Array<[string, string[]]> = ${arrLines(permissionTypes, p => lit([(p as any).prefix, (p as any).object_types]))}`,
    `/** 이름 없는 역할 객체의 scope → 세기. 맞는 줄 가운데 가장 센 rank, 하나도 안 맞으면 0 */`,
    `export const SCOPE_RANK: Record<string, Array<{ match: string; rank: number }>> = ${objLines(need('capabilities', 'scope_rank'), v => arrLines(v as unknown[]).replace(/\n/g, '\n  '))}`,
    `/** 토큰 객체에서 scope 목록을 읽는 칸. 위에서부터 처음 값이 있는 칸 */`,
    `export const TOKEN_SCOPE_FROM: readonly string[] = ${lit(need('capabilities', 'token_scope_from'))}`,
    `/** 토큰 scope → 무엇에(자원 마디 → 객체 종류) 무엇을(능력 마디 → 세기). grammar 의 첫 묶음이 자원 마디, 둘째 묶음이 능력 마디. through 는 scope 를 쓰는 G 간선을 낸 관계의 도착 interface */`,
    `export const TOKEN_SCOPES: Record<string, { grammar: string; identity?: string; abilities: Record<string, number>; through?: string[]; resources: Record<string, { object_types: string[]; ranks?: Record<string, number> }> }> = ${lit(need('capabilities', 'token_scopes'))}`,
    `/** 역할 객체의 권한 이름(serviceId:privilegeName) → 세기. 이름마다 위에서부터 처음 맞는 줄, 그 가운데 가장 센 값. 맞는 이름이 없으면 모름 */`,
    `export const PRIVILEGE_RANK: Record<string, Array<{ match: string; rank: number }>> = ${objLines(need('capabilities', 'privilege_rank'), v => arrLines(v as unknown[]).replace(/\n/g, '\n  '))}`,
    `/** 역할 세기를 정하는 방법의 순서. 앞 방법이 못 정하면 다음 방법 */`,
    `export const ROLE_RANK_ORDER = ${lit(need('capabilities', 'role_rank_order'))} as const`,
    `/** provider 별 역할 이름 → 세기. 이름 전체에 맞추고 위에서부터 처음 맞는 줄. 안 맞으면 모름 */`,
    `export const ROLE_NAME_RANK: Record<string, Array<{ match: string; rank: number }>> = ${objLines(need('capabilities', 'role_name_rank'), v => arrLines(v as unknown[]).replace(/\n/g, '\n  '))}`,
    `/** 역할 객체의 권한 칸(참, 거짓) → 세기. 참인 칸 가운데 가장 센 값, 칸은 있는데 참이 없으면 0 */`,
    `export const ROLE_FLAG_RANK: Record<string, Array<{ field: string; rank: number }>> = ${objLines(need('capabilities', 'role_flag_rank'), v => arrLines(v as unknown[]).replace(/\n/g, '\n  '))}`,
    `/** 권한 칸마다 테넌트 아래 닿는 객체 종류와 수준 (providers.yaml tenant_scope 의 flag 예외) */`,
    `export const ROLE_FLAG_REACH: Record<string, Array<{ field: string; content?: DirectLevel; config?: DirectLevel; account?: DirectLevel }>> = ${objLines(need('capabilities', 'role_flag_reach'), v => arrLines(v as unknown[]).replace(/\n/g, '\n  '))}`,
    `/** 능력 → 직접 권한 수준. none 은 수준에 넣지 않는다 */`,
    `export const CAPABILITY_LEVELS: Record<string, DirectLevel | 'none'> = ${lit(need('capabilities', 'capability_levels'))}`,
    `/** 역할 객체 종류 → 세기 */`,
    `export const ROLE_TYPE_RANK: Record<string, Record<string, number>> = ${objLines(need('capabilities', 'role_type_rank'))}`,
    `/** 같은 대상에 받은 권한 줄로 세기를 정하는 역할 객체 종류 */`,
    `export const ROLE_RANK_FROM_GRANTS: Record<string, string[]> = ${objLines(need('capabilities', 'role_rank_from_grants'))}`,
    '',
    '// ---- provider 권한 모델 (providers.yaml)',
    '',
    `export const MODEL_VERSION = ${lit(need('providers', 'model_version'))}`,
    `export const TENANT_GRANTS_INHERIT: Record<string, boolean | 'members'> = ${lit(need('providers', 'tenant_grants_inherit'))}`,
    `export const INHERIT_CAPS: Array<{ provider: string; parent: string; child: string; cap: number }> = ${arrLines(need('providers', 'inherit_caps'))}`,
    `export type DirectLevel = 'read' | 'write' | 'admin'`,
    `export type ObjectClass = 'content' | 'config' | 'account'`,
    `export type TenantReach = Partial<Record<ObjectClass, 'level' | 'none' | DirectLevel>>`,
    `export interface TenantScope { classes: ReadonlyArray<{ class: ObjectClass; interfaces: readonly string[]; group?: boolean; providers?: readonly string[] }>; kinds: ReadonlyArray<{ kind: string; from: { relation?: readonly string[]; record?: string } }>; reach: Record<string, TenantReach>; exceptions: ReadonlyArray<{ provider: string; kind: string; when: { caps?: readonly string[]; flag?: string; policy?: string }; reach?: TenantReach }> }`,
    `/** 테넌트 권한이 테넌트 아래로 내려가는 범위 (직접 권한, engine/directAccess.ts 가 읽는다) */`,
    `export const TENANT_SCOPE: TenantScope = ${lit(need('providers', 'tenant_scope'))}`,
    `export const ENTRY_POINTS: Array<{ provider: string; objectType: string; invokers: 'tenant_members'; reason: string }> = ${arrLines(need('providers', 'entry_points'))}`,
    `export const CONTAINER_BOUND_AUTOMATIONS: Array<{ provider: string; objectType: string }> = ${arrLines(need('providers', 'container_bound_automations'))}`,
    `export const OPEN_RESPONDENT_RESOURCES: Array<{ provider: string; objectType: string; reason: string }> = ${arrLines(need('providers', 'open_respondent_resources'))}`,
    `export const VISIBILITY_SCOPED: Array<{ provider: string; objectType: string; property: string }> = ${arrLines(need('providers', 'visibility_scoped'))}`,
    `/** 리소스 세트가 덮는 대상. 효과 표의 간선 끝 resource_set 을 relationEffects.ts resourceSetCovers 가 이 표로 펴고, org_wide 로 판정 때 범위(resource_set_scope)를 정한다 */`,
    `export const RESOURCE_SET_COVERAGE: Array<{ provider: string; orn: string; covers: 'members' | 'object' | 'kind' | 'service'; object_types: string[]; member_types?: string[]; org_wide?: boolean }> = ${arrLines(need('providers', 'resource_set_coverage'))}`,
    `export const COVERAGE_CALLS: Record<string, Array<{ family: CoverageFamily; provider: string; objectTypes: string[]; ignoreParts?: string[] }>> = ${objLines(need('providers', 'coverage_calls'), v => {
      const calls = v as unknown[]
      return calls.length === 1 ? lit(calls) : `[\n${calls.map(c => `    ${lit(c)},`).join('\n')}\n  ]`
    })}`,
    '',
    '// ---- 불확실, 열림 사유 (uncertainty.yaml 의 engine_reasons)',
    '',
    `export const REASON_LABELS: Record<string, { label: string; resolve: string }> = ${objLines(need('uncertainty', 'engine_reasons'))}`,
    '',
    '// ---- 활동 (activities.yaml)',
    '',
    list('OBSERVATION_KINDS', need('activities', 'observation_kinds')),
    union('ObservationKind', need('activities', 'observation_kinds')),
    list('EVIDENCE_LINK_TYPES', need('activities', 'evidence_link_types')),
    union('EvidenceLinkType', need('activities', 'evidence_link_types')),
    '',
    '// ---- 위협 제목 검사 (policies.yaml)',
    '',
    '/** 위협 목록에 오르는 모든 제목의 코드 검사 (src/detection/titleCheck.ts). 엔진 위협 제목과 Config Findings 판정 문장이 같이 쓴다 */',
    `export const THREAT_TITLE_CHECK = ${JSON.stringify(need('policies', 'title_check'))} as const`,
    '',
    '// ---- 조치 동사 (cut_actions.yaml). 끊는 곳에 붙이는 동사, SaaS 빈칸의 짝짓는 칸과 화면 경로, EA 회수 지점 설명 문장틀 (src/detection/cutActions.ts)',
    '',
    `export const CUT_ACTIONS: ReadonlyArray<CutActionVerb> = ${arrLines(cutActionVerbs(need('cut_actions', 'verbs') as any[]))}`,
    '/** EA 회수 지점 설명 문장틀(phrases.ea_cut) */',
    `export const CUT_PHRASES = ${objLines(need('cut_actions', 'phrases'))} as const`,
    "export interface CutActionVerb { id: string; name: string; status: 'open' | 'adopted'; saas: ReadonlyArray<CutActionRow> }",
    'export interface CutActionRow { provider: string; relation?: string; pair?: string; role?: string; rule?: string; object?: string; setting?: string; type?: string; property?: string; ui?: string; checked: string; follow_with?: readonly string[] }',
    '',
    '// ---- 판정 어휘 (judgments.yaml)',
    '',
    union('Verdict', need('judgments', 'answers')),
    '',
    '// ---- Cross-SaaS 연결 규칙 (crosswalk.yaml — tenant_pointer · request_host · credential_endpoint · request_resource · workload_federation)',
    '',
    `export type CrosswalkTransform = string | { strip_suffix: string } | { require_suffix: string } | { map: Record<string, string> } | { const: string } | { path_segment_after: string }`,
    `export interface CrosswalkCrossSaasField { kind: 'tenant_pointer' | 'request_host' | 'credential_endpoint' | 'request_resource' | 'workload_federation'; provider: string; object_type: string; path: string; transform?: readonly CrosswalkTransform[]; where?: { self?: { property?: Record<string, unknown> } }; to: { provider: string; object_type: string | readonly string[] } }`,
    `export const CROSSWALK_CROSS_SAAS_FIELDS: readonly CrosswalkCrossSaasField[] = ${arrLines(
      ((need('crosswalk', 'fields') as any[]) ?? [])
        .filter((f: any) => f.side === 'a' && f.to && f.provider && f.object_type && f.path && ['tenant_pointer', 'request_host', 'credential_endpoint', 'request_resource', 'workload_federation'].includes(f.kind))
        .map((f: any) => ({
          kind: f.kind,
          provider: f.provider,
          object_type: f.object_type,
          path: f.path,
          ...(f.transform ? { transform: f.transform } : {}),
          ...(f.where?.self?.property ? { where: { self: { property: f.where.self.property } } } : {}),
          to: f.to,
        })),
    )}`,
    union('TriggerMode', need('judgments', 'trigger_modes')),
    union('GrantSource', need('judgments', 'grant_sources')),
    union('WitnessLevel', names(need('judgments', 'ea_levels'))),
    union('PersonSide', need('judgments', 'person_sides')),
    '',
    '// ---- 신원 연결 (identity.yaml 의 engine_level_grades)',
    '',
    list('LINK_LEVELS', Object.keys(levelGrades)),
    union('LinkLevel', Object.keys(levelGrades)),
    list('STRONG_LINK_LEVELS', Object.keys(levelGrades).filter(l => levelGrades[l] === 'strong'), 'readonly string[]'),
    '',
    '// ---- 이름 바꾸기 검사의 어휘 (vocabulary.yaml)',
    '',
    `export const SCRAMBLE_NAME_FIELDS: readonly string[] = ${arrLines(need('vocabulary', 'name_fields'))}`,
    `export const SCRAMBLE_STRUCTURAL: readonly string[] = ${arrLines(need('vocabulary', 'structural'))}`,
    '',
    '// ---- 관계의 뜻 (relation_semantics.yaml relations)',
    '',
    `export const RELATION_SEMANTICS: Record<RelationType, { forward: string; reverse: string; description: string; inverse: string; characteristics: readonly string[]; roleInGraph: string }> = ${objLines(
      Object.fromEntries(Object.entries(need('relation_semantics', 'relations') as Record<string, any>).map(([k, r]) => [k, {
        forward: r.names?.forward, reverse: r.names?.reverse, description: r.description, inverse: r.inverse, characteristics: r.characteristics ?? [], roleInGraph: r.role_in_graph,
      }])))}`,
    '',
    '// ---- 관계 행이 만드는 간선 (relation_semantics.yaml relations 의 effects, conditions). 위협 판정 간선(edges.ts)이 이 표로 관계 행을 읽는다',
    '//      읽는 법은 src/detection/v2/engine/relationEffects.ts 머리말. when, decided 같은 사람이 읽는 칸은 옮기지 않는다',
    '',
    `export interface EffectEmit { kind: EdgeKind; from: EffectEnd; to: EffectEnd; rank?: number | 'role' | 'membership'; mode?: string; uncertain?: readonly string[] }`,
    `/** 간선 끝: 관계 양 끝, 누구나, via_grant 의 자격증명, 출발의 테넌트(RELATION_RESOLVERS.tenant_of), 리소스 세트가 덮는 객체 전부(RESOURCE_SET_COVERAGE), 펴지 못한 대상이 있으면 관계 도착 */`,
    `export type EffectEnd = 'source' | 'target' | 'everyone' | 'grant' | 'tenant' | 'resource_set' | 'resource_set_unexpanded'`,
    `export interface RelationEffects { effects: ReadonlyArray<{ pairs: readonly string[]; emits: readonly EffectEmit[] }>; conditions: ReadonlyArray<{ name: string; match?: Record<string, unknown>; override?: string; cases: ReadonlyArray<{ pair: string; emits: readonly EffectEmit[] }> }> }`,
    `export const RELATION_EFFECTS: Record<string, RelationEffects> = ${objLines(
      Object.fromEntries(Object.entries(need('relation_semantics', 'relations') as Record<string, any>).map(([k, r]) => [k, {
        effects: (r.effects ?? []).map((b: any) => ({ pairs: b.pairs, emits: b.emits })),
        conditions: (r.conditions ?? []).map((c: any) => ({ name: c.name, ...(c.match ? { match: c.match } : {}), ...(c.override ? { override: c.override } : {}), cases: c.cases.map((x: any) => ({ pair: x.pair, emits: x.emits })) })),
      }])))}`,
    '',
    '// ---- 끝 찾기 (relation_semantics.yaml resolvers). 효과 표의 간선 끝 tenant 는 tenant_of 로 찾는다',
    '',
    `export const RELATION_RESOLVERS: Record<string, Record<string, unknown>> = ${objLines(need('relation_semantics', 'resolvers') as Record<string, unknown>)}`,
    '',
    ...semanticSection(need),
    '// ---- SaaS 를 넘는 연결 규칙 (crosswalk.yaml). 정규화는 scripts/collect/shared/crosswalk.ts 가 사본 ontology/crosswalk.yaml 을 읽어 잇는다',
    '',
    `export const CROSSWALK_KINDS: Record<string, { method: string | null; a: readonly string[]; b: readonly string[]; same: string; evidence: string; makes: string; nowIn: readonly string[] }> = ${objLines(
      Object.fromEntries(Object.entries(need('crosswalk', 'kinds') as Record<string, any>).map(([k, v]) => [k, {
        method: v.method ?? null, a: v.a, b: v.b, same: v.same, evidence: v.evidence,
        makes: v.makes?.relation ? `relation:${v.makes.relation}` : 'link', nowIn: v.now_in ?? [],
      }])))}`,
    `export const CROSSWALK_FIELDS: ReadonlyArray<{ kind: string; side: string; provider?: string; objectType?: string; path?: string }> = ${arrLines(
      (need('crosswalk', 'fields') as any[]).map(f => ({ kind: f.kind, side: f.side, ...(f.provider ? { provider: f.provider, objectType: f.object_type, path: f.path } : {}) })))}`,
    '',
    ...activityTables(need('activity_types', 'vocabulary'), need('activity_types', 'calls'), need('activity_types', 'types')),
    ...threatTypeTables(need('threat_types', 'types'), need('threat_types', 'order')),
  ]
  return out.join('\n')
}

/**
 * 사건 사전(activity_types.yaml). 칸 이름은 사전 그대로(snake_case) 둔다. 읽는 법은 scripts/collect/shared/activities.ts 머리말.
 * 사람이 읽는 칸(cluster, missing, review)은 옮기지 않는다. review 는 그 줄이 있다는 것만 키 목록(ACTIVITY_REVIEW_TYPES)으로,
 * snapshot_gap 은 까닭 종류(kind)만 ACTIVITY_SNAPSHOT_GAPS 로 옮긴다(note 는 옮기지 않음)
 */
function activityTables(vocabulary: Record<string, string[]>, calls: Record<string, any>, types: Record<string, any>): string[] {
  const ROW_KEYS = ['calls', 'verb', 'effects', 'outcome', 'slots', 'decision', 'deny_kind', 'signal', 'self_possible', 'self_service', 'observation', 'fit']
  for (const [k, row] of Object.entries(types)) {
    for (const c of row.calls ?? []) if (!calls[c]) throw new Error(`activity_types.yaml ${k} 의 호출 ${c} 가 calls 에 없다`)
  }
  return [
    '// ---- 사건 사전 (activity_types.yaml). 사건 기록(Activity)은 scripts/collect/shared/activities.ts 가 이 표로 만든다',
    '//      이 단계는 보관만 한다(간선, EA, 격차에 쓰지 않음). observation 이 있는 줄은 observations.ts 가 관측도 만든다',
    '',
    `export const ACTIVITY_VOCABULARY: Record<string, readonly string[]> = ${objLines(vocabulary)}`,
    `export interface ActivityKindRule { path?: string; map?: Record<string, string>; regex?: string; kind?: string }`,
    `export interface ActivityTargetSpec { each?: string; id?: readonly string[]; join?: { paths: readonly string[]; sep: string }; type?: string; slot?: string; slot_by?: { path: string; map: Record<string, string> }; regex?: string; normalize?: readonly string[]; name_only?: boolean; params?: readonly string[] }`,
    `export interface ActivityCallShape {`,
    `  provider?: string; same_as?: string; records?: string; children?: string; key?: readonly string[]`,
    `  event_type?: string | { join: readonly string[]; sep: string }; occurred_at?: string`,
    `  params?: { list: string; name: string; value: readonly string[] }`,
    `  actor?: { id: readonly string[]; type?: string; kind?: readonly ActivityKindRule[]; directory?: { provider: string; kinds: readonly string[] } }`,
    `  via?: ReadonlyArray<{ id: readonly string[]; join?: { paths: readonly string[]; sep: string }; as: string; when?: string }>`,
    `  targets?: readonly ActivityTargetSpec[]; slots?: Record<string, string>; kinds?: Record<string, readonly string[]>`,
    `  id_alias?: ReadonlyArray<{ match: string; kinds: readonly string[]; from: string; to: string }>`,
    `  outcome?: { path: string; map?: Record<string, string>; default?: string }; outcome_reason?: string`,
    `  session?: { id?: string; root_id?: string; auth_method?: string }; job?: { id?: string; step?: string }`,
    `  change?: ReadonlyArray<{ each?: string; field?: string; before?: string; after?: string; names?: string; sep?: string }>`,
    `  decision?: { result?: { path: string; map: Record<string, string> }; policy?: string; rule?: string }`,
    `}`,
    `export interface ActivityEffectRule { kind: string; relation_type?: string; from?: string; to?: string; role?: string; at?: string; interface?: string }`,
    `export interface ActivityTypeRow { calls: readonly string[]; verb: string; effects: readonly ActivityEffectRule[]; outcome?: string; slots?: Record<string, string>; decision?: boolean; deny_kind?: string; signal?: boolean; self_possible?: boolean; self_service?: 'actor' | 'target'; observation?: string; fit: string }`,
    `export const ACTIVITY_CALLS: Record<string, ActivityCallShape> = ${objLines(calls)}`,
    `export const ACTIVITY_TYPES: Record<string, ActivityTypeRow> = ${objLines(
      Object.fromEntries(Object.entries(types).map(([k, row]) => [k, Object.fromEntries(ROW_KEYS.filter(f => row[f] !== undefined).map(f => [f, row[f]]))])))}`,
    '// 사람 확인(review)이 남은 줄. 기계가 정한 행위·관계 자리라, 사건으로 출처·사용을 셀 때(engine/usage.ts) 그 효과를 믿지 않는다',
    `export const ACTIVITY_REVIEW_TYPES: readonly string[] = ${JSON.stringify(Object.keys(types).filter(k => types[k].review !== undefined).sort())}`,
    '// 부여·회수 관계가 스냅샷에 없는 까닭(snapshot_gap 의 kind, 사전 밖: 수집 안 함 · 뽑지 않음 · 다른 객체로 붙음). 종류 → 관계 → kind. 점수판(gt:logs)만 읽는다',
    `export const ACTIVITY_SNAPSHOT_GAPS: Record<string, Record<string, string>> = ${objLines(
      Object.fromEntries(Object.entries(types).filter(([, row]) => row.snapshot_gap).map(([k, row]) => [k, Object.fromEntries(Object.entries(row.snapshot_gap as Record<string, { kind: string }>).map(([rt, g]) => [rt, g.kind]))])))}`,
    '',
  ]
}

/**
 * 위협 유형(threat_types.yaml). 위협 판정(src/detection/threat)이 유형 이름과 대표 유형 순서를 이 표로 읽는다.
 * 사람이 읽는 칸(meaning, baseline, direction, rules)과 조직 밖 표시(outside)는 옮기지 않는다
 */
function threatTypeTables(types: Array<{ id: string; name: string; meaning: string }>, order: string[]): string[] {
  const ids = types.map(t => t.id)
  if (types.some(t => !t.meaning)) throw new Error('threat_types.yaml 의 유형에 meaning 이 없다')
  if (order.length !== ids.length || new Set(order).size !== order.length || order.some(id => !ids.includes(id))) throw new Error('threat_types.yaml 의 order 가 유형을 한 번씩 담지 않는다')
  return [
    '// ---- 위협 유형 (threat_types.yaml). id 는 대시보드 키, name 은 판정 결과의 유형 이름, meaning 은 화면 설명',
    '',
    `export const THREAT_TYPES = ${arrLines(types.map(t => ({ id: t.id, name: t.name, meaning: t.meaning })))} as const`,
    `export type ThreatTypeId = typeof THREAT_TYPES[number]['id']`,
    `export type ThreatTypeName = typeof THREAT_TYPES[number]['name']`,
    `/** 한 위협에 유형이 여럿이면 이 순서로 대표 유형을 고른다 */`,
    `export const THREAT_TYPE_ORDER = ${lit(order)} as const`,
    '',
  ]
}

/** aegi-knowledge 의 schema/ontology/*.yaml(또는 aegi-schema 의 ontology/*.yaml)을 사본으로 가져온다. 사본에만 있는 파일은 지운다 */
function sync(schemaRoot: string): void {
  const knowledge = existsSync(path.join(path.resolve(schemaRoot), 'schema', 'ontology'))
  const from = knowledge ? path.join(path.resolve(schemaRoot), 'schema', 'ontology') : path.join(path.resolve(schemaRoot), 'ontology')
  if (!existsSync(from)) throw new Error(`사전이 없다: ${from}`)
  const yamls = readdirSync(from).filter(n => n.endsWith('.yaml'))
  if (!yamls.length) throw new Error(`사전 파일이 없다: ${from}`)
  const git = (args: string) => execSync(`git ${args}`, { cwd: from }).toString().trim()
  const commit = git('rev-parse HEAD')
  if (git('status --porcelain -- .')) console.warn(`경고: ${from} 에 커밋하지 않은 변경이 있다. source.json 의 커밋과 내용이 다를 수 있다`)
  mkdirSync(SNAPSHOT_DIR, { recursive: true })
  for (const old of readdirSync(SNAPSHOT_DIR).filter(n => n.endsWith('.yaml') && !yamls.includes(n))) rmSync(path.join(SNAPSHOT_DIR, old))
  for (const n of yamls) copyFileSync(path.join(from, n), path.join(SNAPSHOT_DIR, n))
  const eventLabels = knowledge ? path.join(path.resolve(schemaRoot), 'schema', 'catalog', 'splunk-event-labels-v1.json') : ''
  if (!eventLabels || !existsSync(eventLabels)) throw new Error(`Splunk 행위 이름 사전이 없다: ${eventLabels}`)
  copyFileSync(eventLabels, path.join(SNAPSHOT_DIR, 'splunk-event-labels-v1.json'))
  writeFileSync(path.join(SNAPSHOT_DIR, 'event-label-source.json'), JSON.stringify({ repo: 'AEGI-Inc/aegi-knowledge', commit, path: 'schema/catalog/splunk-event-labels-v1.json' }, null, 2) + '\n')
  const source = knowledge ? { repo: 'AEGI-Inc/aegi-knowledge', commit, path: 'schema/ontology/' } : { repo: 'AEGI-Inc/aegi-schema', commit, path: 'ontology/' }
  writeFileSync(path.join(SNAPSHOT_DIR, 'source.json'), JSON.stringify(source, null, 2) + '\n')
  console.log(`사전 ${yamls.length}개를 가져왔다 (${commit.slice(0, 7)})`)
}

function main(): void {
  const args = process.argv.slice(2)
  const at = args.indexOf('--from')
  if (at >= 0) {
    if (!args[at + 1]) throw new Error('사용: npm run ontology:sync -- <aegi-knowledge 경로>')
    sync(args[at + 1])
  }
  mkdirSync(path.dirname(GENERATED), { recursive: true })
  writeFileSync(GENERATED, render(loadSnapshot()))
  console.log(`생성: ${path.relative(ROOT, GENERATED)}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
