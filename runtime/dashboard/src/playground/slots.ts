import { providerName } from '../findings/providers'
import { techByKey, type Technique } from './board'
import type { TacticId } from './insiderMatrix'
import { ANY, type AssetKind, type ScenarioDef, type StartKind, type ViaStep } from './scenarioDef'
import type { Result } from './playgroundSearch'

/**
 * 시나리오 일곱 칸. 담당자가 자기 말로 채우고, 매트릭스 칸(위협 유형 × 연동 지점)은 칸 값에서 따라 붙는다(시나리오 하나에 칸 한두 개).
 * 필수: 누가, 무엇으로, 무엇을, 어떻게. 거쳐서, 어디로, 조건은 있을 때만. 칸 순서는 자유.
 * 실행은 기존 경로 찾기(scenarioRun)를 쓰므로 칸 → 출발, 경유, 목표, 결과로 바꿔 넘긴다.
 */

export type Who = 'person' | 'bot' | 'group' | 'everyone' | 'guest' | 'outsider'
export type Means = 'own' | 'automation' | 'token' | 'app' | 'link' | 'share'
export type Action = 'read' | 'write' | 'exfil' | 'delete'
export type Dest = 'inside' | 'outside' | 'personal'
export type Asset = Exclude<AssetKind, 'outside'>

export interface Slots {
  who?: Who
  whoSaas?: string
  means?: Means
  viaSaas?: string
  asset?: Asset
  assetSaas?: string
  action?: Action
  dest?: Dest
  condition: string
}

export const EMPTY_SLOTS: Slots = { condition: '' }

export type SlotId = 'who' | 'means' | 'via' | 'asset' | 'action' | 'dest' | 'condition'
export const SLOT_ORDER: Array<{ id: SlotId; q: string; required: boolean }> = [
  { id: 'who', q: '누가', required: true },
  { id: 'means', q: '무엇으로', required: true },
  { id: 'via', q: '거쳐서', required: false },
  { id: 'asset', q: '무엇을', required: true },
  { id: 'action', q: '어떻게', required: true },
  { id: 'dest', q: '어디로', required: false },
  { id: 'condition', q: '조건', required: false },
]

export const WHO_LABEL: Record<Who, string> = { person: '직원', bot: '봇, 자동화', group: '그룹 구성원', everyone: '누구나', guest: '게스트, 외부 협력자', outsider: '외부인' }
export const MEANS_LABEL: Record<Means, string> = { own: '자기 권한', automation: '자동화, 봇', token: '토큰, 키', app: '연동 앱', link: '계정 연결', share: '공유, 링크' }
export const ASSET_LABEL2: Record<Asset, string> = { any: '아무 자산', repo: '코드 저장소', message: '메시지, 채널', file: '파일, 문서', secret: '비밀값, 자격증명', record: '고객, 업무 레코드', account: '사람 계정', automation: '자동화' }
export const ACTION_LABEL: Record<Action, string> = { read: '열람', write: '변경', exfil: '반출', delete: '삭제' }
export const DEST_LABEL: Record<Dest, string> = { inside: '회사 안', outside: '회사 밖', personal: '개인 공간' }

export const isComplete = (s: Slots) => !!(s.who && s.means && s.asset && s.action)

/** 칸 → 실행용 시나리오 정의 */
export function slotsToDef(s: Slots, base: ScenarioDef): ScenarioDef {
  const outsider = s.who === 'outsider'
  const leak = s.means === 'token' && outsider
  const kind: StartKind = leak ? 'token' : (s.who === 'outsider' ? 'account' : s.who === 'guest' || !s.who ? 'person' : s.who)
  const via: ViaStep[] = []
  const viaSaas = s.viaSaas ?? ANY
  if (!leak) {
    if (s.means === 'automation') via.push({ method: 'automation', saas: viaSaas })
    else if (s.means === 'app') via.push({ method: 'oauth_app', saas: viaSaas })
    else if (s.means === 'token') via.push({ method: 'credential', saas: viaSaas })
    else if (s.means === 'link') via.push({ method: 'sso', saas: viaSaas })
    else if (s.viaSaas && s.viaSaas !== ANY) via.push({ method: ANY, saas: s.viaSaas })
  }
  const away = s.dest === 'outside' || s.dest === 'personal'
  const result: Result = s.action === 'write' || s.action === 'delete' ? 'write' : 'read'
  return {
    ...base,
    slots: s,
    start: { kind, saas: leak && (!s.whoSaas || s.whoSaas === ANY) ? viaSaas : (s.whoSaas ?? ANY) },
    via,
    target: away ? { asset: 'outside', saas: ANY } : { asset: s.asset ?? 'any', saas: s.assetSaas ?? ANY },
    result,
    memo: s.condition,
  }
}

/** 칸이 없는 옛 정의 → 칸 (대략) */
export function defToSlots(d: ScenarioDef): Slots {
  if (d.slots) return d.slots
  const v = d.via[0]
  const means: Means = d.start.kind === 'token' ? 'token' : !v ? 'own' : v.method === 'automation' ? 'automation' : v.method === 'oauth_app' ? 'app' : v.method === 'credential' ? 'token' : v.method === 'sso' ? 'link' : 'own'
  const who: Who = d.start.kind === 'token' || d.start.kind === 'account' ? 'outsider' : d.start.kind
  return {
    // 옛 형식은 경유 자리가 없어 「경로 미완성」이 되던 것: 없으면 「지정 없음」
    who, whoSaas: d.start.saas, means, viaSaas: v?.saas ?? ANY,
    asset: d.target.asset === 'outside' ? 'any' : d.target.asset, assetSaas: d.target.saas,
    action: d.result === 'write' ? 'write' : d.target.asset === 'outside' ? 'exfil' : 'read',
    dest: d.target.asset === 'outside' ? 'outside' : undefined,
    condition: d.memo,
  }
}

/**
 * 저장할 때 제안하는 칸(작성자가 고름). 수단 = 연동 지점 종류라 칸 종류가 수단에서 바로 나옴
 * - 회사 밖 반출: 데이터 반출(자동화, 연동 앱만. 자료를 옮기는 연동 지점)
 * - 변경, 삭제: 권한 상승. 열람: 비인가 접근(원래 접근 유무는 실행 결과가 가름)
 * - 같은 수단의 추적성 상실도 함께(고정 실행 신원)
 */
export function slotTechniques(s: Slots): Array<{ tech: Technique; because: string }> {
  if (!s.action) return []
  const means: Means = s.means ?? 'own'
  const out: Array<{ tech: Technique; because: string }> = []
  const add = (col: TacticId, id: string, because: string) => { const t = techByKey(`${col}:${id}`); if (t && !out.some(x => x.tech === t)) out.push({ tech: t, because }) }
  const away = s.action === 'exfil' && (s.dest === 'outside' || s.dest === 'personal')
  const change = s.action === 'write' || s.action === 'delete'
  // 자기 권한만 쓰는 길 = SaaS 하나 안의 설정 → 판 칸 없음(작성 화면에서는 고를 수 없음, 옛 저장분만). 외부인의 토큰 = 보관된 토큰 칸
  if (means === 'own') return out
  const id = means === 'automation' ? 'auto' : means === 'app' ? 'app' : means === 'token' ? 'cred' : means === 'share' ? 'share' : 'link'
  const label = MEANS_LABEL[means]
  if (away) { if (id === 'auto' || id === 'app' || id === 'share') add('data_exfiltration', id, `${label} + 회사 밖`) }
  // 공유, 링크: 실행 신원을 거치지 않아 권한 상승, 추적성 상실 칸 없음
  else if (id === 'share') { add('unauthorized_access', id, label); return out }
  else add(change ? 'privilege_escalation' : 'unauthorized_access', id, label)
  // 추적성 상실: 고정 실행 신원을 거치는 길은 읽기도 포함(명세 6절 조건 3)
  add('accountability_loss', id, `${label} 실행 기록`)
  return out
}

/** 매트릭스 카드에서 시작할 때 미리 놓이는 값 */
export function slotsFromCell(k: string): Slots {
  return { condition: '', ...(techByKey(k)?.preset ?? {}) }
}

/** SaaS 표시 이름. 공용 이름표에 없는 Gemini 는 여기서 채움 */
export const saasName = (v: string) => (v === 'gemini' ? 'Gemini' : providerName(v))
const saasPart = (x?: string) => (!x || x === ANY ? '' : saasName(x))
/** 시나리오 제목 문장(자동 제목). 「직원의 봇, 자동화 경유 자료 열람」 식 명사형 */
export function slotTitle(s: Slots): string {
  if (!s.who || !s.means || !s.action) return ''
  const who = [saasPart(s.whoSaas), WHO_LABEL[s.who]].filter(Boolean).join(' ')
  const via = s.means === 'own' ? '' : `${[saasPart(s.viaSaas), MEANS_LABEL[s.means]].filter(Boolean).join(' ')} 경유 `
  const asset = !s.asset || s.asset === 'any' ? '자료' : ASSET_LABEL2[s.asset]
  const where = [saasPart(s.assetSaas), asset].filter(Boolean).join(' ')
  const act = s.action === 'exfil' ? `${s.dest === 'personal' ? '개인 공간' : '외부'} 반출` : ACTION_LABEL[s.action]
  return `${who}의 ${via}${where} ${act}`
}
/** 칸 요약 한 줄 */
export function slotSummary(s: Slots): string {
  return [
    s.who && [saasPart(s.whoSaas), WHO_LABEL[s.who]].filter(Boolean).join(' '),
    s.means && MEANS_LABEL[s.means],
    saasPart(s.viaSaas) && `${saasPart(s.viaSaas)} 경유`,
    s.asset && [saasPart(s.assetSaas), ASSET_LABEL2[s.asset]].filter(Boolean).join(' '),
    s.action && ACTION_LABEL[s.action],
    s.action === 'exfil' && s.dest && DEST_LABEL[s.dest],
  ].filter(Boolean).join(' → ')
}
