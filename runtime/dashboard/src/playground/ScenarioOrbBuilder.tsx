import OrbGraph, { type OrbItem } from '../scenario-builder/OrbGraph'
import { METHOD_SHORT, SaasIcon } from '../scenario-builder/SaasLinksView'
import { METHOD_LABEL, type LinkMethod } from '../scenario-builder/saasLinks'
import { providerName } from '../findings/providers'
import type { Result } from './playgroundSearch'
import { ANY, ASSET_LABEL, RESULT_LABEL, START_LABEL, type AssetKind, type ScenarioDef, type StartKind } from './scenarioDef'

/**
 * 시나리오 작성용 원 그래프 (Explorer SaaS 연결과 같은 OrbGraph).
 * 단계: 출발 종류 → 출발 SaaS → (경유 방식 → 경유 SaaS)×0~3 → 목표 자산 → 목표 SaaS → 결과. 셋 다 종류 먼저, SaaS 나중.
 * 고른 단계 줄(chain)이 시나리오 정의가 된다. 위의 한 줄 요약(누가 → 무엇을 거쳐 → 어디에 → 무엇을)을 누르면 그 질문부터 다시 고른다.
 */

export type Level =
  | { k: 'saas'; saas: string }
  | { k: 'start'; kind: StartKind }
  | { k: 'via'; method: LinkMethod | typeof ANY }
  | { k: 'viaSaas'; saas: string }
  | { k: 'pickTarget' }
  | { k: 'target'; asset: AssetKind }
  | { k: 'targetSaas'; saas: string }
  | { k: 'result'; result: Result }

const VIA_LIMIT = 3
const START_SHORT: Record<StartKind, string> = { person: '사람', bot: '봇', group: '그룹', everyone: '누구나', token: '토큰', account: '계정' }
const ASSET_SHORT: Record<AssetKind, string> = { any: '전체', repo: '코드', message: '메시지', file: '파일', secret: '비밀', record: '레코드', account: '계정', automation: '자동화', outside: '외부' }
const RESULT_SHORT: Record<Result, string> = { any: '전체', write: '변경', read: '열람' }
const VIA_METHODS: Array<LinkMethod | typeof ANY> = ['automation', 'oauth_app', 'credential', 'sso', ANY]

/** 시나리오 정의 → 단계 줄 */
export function defToChain(d: ScenarioDef): Level[] {
  const out: Level[] = [{ k: 'start', kind: d.start.kind }, { k: 'saas', saas: d.start.saas }]
  for (const v of d.via) out.push({ k: 'via', method: v.method }, { k: 'viaSaas', saas: v.saas })
  out.push({ k: 'pickTarget' }, { k: 'target', asset: d.target.asset })
  if (d.target.asset !== 'outside') out.push({ k: 'targetSaas', saas: d.target.saas })
  out.push({ k: 'result', result: d.result })
  return out
}

/** 단계 줄 → 시나리오 정의(제목, 메모, id 는 그대로). 끝까지 안 골랐으면 complete=false */
export function chainToDef(chain: Level[], base: ScenarioDef): { def: ScenarioDef; complete: boolean } {
  const def: ScenarioDef = { ...base, start: { kind: 'person', saas: ANY }, via: [], target: { asset: 'any', saas: ANY }, result: 'any' }
  for (const l of chain) {
    if (l.k === 'saas') def.start.saas = l.saas
    if (l.k === 'start') def.start.kind = l.kind
    if (l.k === 'via') def.via.push({ method: l.method, saas: ANY })
    if (l.k === 'viaSaas') def.via[def.via.length - 1].saas = l.saas
    if (l.k === 'target') def.target.asset = l.asset
    if (l.k === 'targetSaas') def.target.saas = l.saas
    if (l.k === 'result') def.result = l.result
  }
  return { def, complete: chain[chain.length - 1]?.k === 'result' }
}

const glyph = (t: string) => <span className="scb-orb-glyph">{t}</span>
const saasName = (s: string) => (s === ANY ? '전체 SaaS' : providerName(s))
const methodName = (m: LinkMethod | typeof ANY) => (m === ANY ? '경유: 전체 방식' : `경유: ${METHOD_LABEL[m]}`)

function orbOf(l: Level, i: number): OrbItem {
  const id = `${i}:${JSON.stringify(l)}`
  switch (l.k) {
    case 'saas': case 'viaSaas': case 'targetSaas':
      return { id, icon: l.saas === ANY ? glyph('전체') : <SaasIcon p={l.saas} />, name: saasName(l.saas), title: saasName(l.saas) }
    case 'start': return { id, icon: glyph(START_SHORT[l.kind]), name: START_LABEL[l.kind], title: START_LABEL[l.kind] }
    case 'via': return { id, icon: glyph(l.method === ANY ? '전체' : METHOD_SHORT[l.method]), name: methodName(l.method), title: methodName(l.method) }
    case 'pickTarget': return { id, icon: glyph('목표'), name: '목표 선택', title: '목표 자산 선택' }
    case 'target': return { id, icon: glyph(ASSET_SHORT[l.asset]), name: `목표: ${ASSET_LABEL[l.asset]}`, title: ASSET_LABEL[l.asset] }
    case 'result': return { id, icon: glyph(RESULT_SHORT[l.result]), name: `결과: ${RESULT_LABEL[l.result]}`, title: RESULT_LABEL[l.result] }
  }
}

const kidOrb = (l: Level): OrbItem => ({ ...orbOf(l, 0), id: `k:${JSON.stringify(l)}` })

/** 마지막 단계 다음에 고를 수 있는 것 */
function nextLevels(chain: Level[], saasList: string[]): Level[] {
  const last = chain[chain.length - 1]
  const saasKids = (k: 'saas' | 'viaSaas' | 'targetSaas'): Level[] => [ANY, ...saasList].map(saas => ({ k, saas }))
  const vias = chain.filter(l => l.k === 'via').length
  const branch: Level[] = [...(vias < VIA_LIMIT ? VIA_METHODS.map(method => ({ k: 'via' as const, method })) : []), { k: 'pickTarget' }]
  if (!last) return []
  switch (last.k) {
    case 'start': return saasKids('saas')
    case 'saas': case 'viaSaas': return branch
    case 'via': return saasKids('viaSaas')
    case 'pickTarget': return (Object.keys(ASSET_LABEL) as AssetKind[]).map(asset => ({ k: 'target', asset }))
    case 'target': return last.asset === 'outside' ? (Object.keys(RESULT_LABEL) as Result[]).map(result => ({ k: 'result', result })) : saasKids('targetSaas')
    case 'targetSaas': return (Object.keys(RESULT_LABEL) as Result[]).map(result => ({ k: 'result', result }))
    case 'result': return []
  }
}

/** 누가 하는지(명사) */
const WHO: Record<StartKind, string> = { person: '사람 계정', bot: '봇, 자동화 신원', group: '그룹 구성원', everyone: '누구나', token: '유출된 토큰', account: '탈취된 계정' }
const where = (saas: string) => (saas === ANY ? '모든 SaaS' : providerName(saas))
const VIA_WORD: Record<string, string> = { automation: '자동화', oauth_app: 'OAuth 앱', credential: '토큰, 키', sso: 'SSO, 계정 연결', other: '기타 연결', [ANY]: '아무 연결' }

export interface Slot { q: string; value: string | null; from: number; current: boolean }

/** 고른 단계 줄 → 한 줄 요약 칸 4개. from = 그 질문을 다시 고를 때 남길 단계 수 */
export function slotsOf(chain: Level[]): Slot[] {
  const at = (k: Level['k']) => chain.findIndex(l => l.k === k)
  const start = chain.find(l => l.k === 'start') as Extract<Level, { k: 'start' }> | undefined
  const saas = chain.find(l => l.k === 'saas') as Extract<Level, { k: 'saas' }> | undefined
  const vias: string[] = []
  chain.forEach((l, i) => {
    if (l.k !== 'via') return
    const next = chain[i + 1]
    vias.push(`${next?.k === 'viaSaas' ? `${where(next.saas)} ` : ''}${VIA_WORD[l.method] ?? l.method}`)
  })
  const target = chain.find(l => l.k === 'target') as Extract<Level, { k: 'target' }> | undefined
  const tSaas = chain.find(l => l.k === 'targetSaas') as Extract<Level, { k: 'targetSaas' }> | undefined
  const result = chain.find(l => l.k === 'result') as Extract<Level, { k: 'result' }> | undefined
  const firstVia = [at('via'), at('pickTarget')].filter(i => i >= 0)
  const viaFrom = firstVia.length ? firstVia.reduce((m, v) => Math.min(m, v), Infinity) : chain.length
  const picking = !start || !saas ? 0 : at('pickTarget') < 0 ? 1 : !target || (target.asset !== 'outside' && !tSaas) ? 2 : !result ? 3 : -1
  return [
    { q: '누가', value: start ? `${saas ? `${where(saas.saas)} ` : ''}${WHO[start.kind]}` : null, from: 0, current: picking === 0 },
    { q: '무엇을 거쳐', value: vias.length ? vias.join(', ') : at('pickTarget') >= 0 ? '경유 조건 없음' : null, from: saas ? viaFrom : chain.length, current: picking === 1 },
    { q: '어디에', value: target ? (target.asset === 'outside' ? ASSET_LABEL.outside : `${tSaas ? `${where(tSaas.saas)} ` : ''}${ASSET_LABEL[target.asset]}`) : null, from: at('pickTarget') >= 0 ? at('pickTarget') + 1 : chain.length, current: picking === 2 },
    { q: '무엇을', value: result ? (result.result === 'any' ? '열람 또는 변경' : RESULT_LABEL[result.result]) : null, from: result ? at('result') : chain.length, current: picking === 3 },
  ]
}

export default function ScenarioOrbBuilder({ chain, setChain, saasList, locked }: { chain: Level[]; setChain: (c: Level[]) => void; saasList: string[]; locked: boolean }) {
  const kids = locked ? [] : nextLevels(chain, saasList)
  const ring: Level[] = (Object.keys(START_LABEL) as StartKind[]).map(kind => ({ k: 'start', kind }))
  const slots = slotsOf(chain)
  return (
    <div className="pg-builder">
      <ol className="pg-sentence" aria-label="시나리오 한 줄 요약">
        {slots.map(s => (
          <li key={s.q} className={s.current ? 'is-current' : ''}>
            <button type="button" disabled={locked || s.value == null} onClick={() => setChain(chain.slice(0, s.from))}>
              <span className="pg-sentence-q">{s.q}</span>
              <span className={`pg-sentence-v${s.value ? '' : ' is-empty'}`}>{s.value ?? (s.q === '무엇을 거쳐' ? '선택 전 (생략 가능)' : '선택 전')}</span>
            </button>
          </li>
        ))}
      </ol>
      <OrbGraph
        label="시나리오 단계"
        ring={ring.map(orbOf)}
        past={chain.slice(0, -1).map(orbOf)}
        focus={chain.length ? orbOf(chain[chain.length - 1], chain.length - 1) : null}
        kids={kids.map(kidOrb)}
        onRing={id => { const l = ring.find((x, i) => orbOf(x, i).id === id); if (l && !locked) setChain([l]) }}
        onPast={i => { if (!locked) setChain(chain.slice(0, i + 1)) }}
        onReset={locked ? undefined : () => setChain([])}
        onKid={id => { const l = kids.find(x => kidOrb(x).id === id); if (l) setChain([...chain, l]) }}
      />
    </div>
  )
}
