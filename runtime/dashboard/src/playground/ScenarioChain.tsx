import { useState } from 'react'
import { providerName } from '../findings/providers'
import OrbGraph, { type OrbItem } from '../scenario-builder/OrbGraph'
import { SaasIcon } from '../scenario-builder/SaasLinksView'
import { ANY } from './scenarioDef'
import { ACTION_LABEL, ASSET_LABEL2, DEST_LABEL, MEANS_LABEL, WHO_LABEL, type Action, type Asset, type Dest, type Means, type Slots, type Who } from './slots'

/**
 * 시나리오 작성 원 그래프. Explorer 경로 따라가기를 종류로 추상화한 것:
 * 주체 → 주체 SaaS → 수단 → 경유 SaaS(생략 가능) → 대상 → 대상 SaaS → 행위 → 목적지(반출일 때).
 * 원에는 숫자를 달지 않는다(12/1): 작성은 문서 쓰기, 이 회사에 그 길이 있는지는 검사 결과가 답한다.
 */

export type Step = 'who' | 'whoSaas' | 'means' | 'via' | 'asset' | 'assetSaas' | 'action' | 'dest'
const ORDER: Step[] = ['who', 'whoSaas', 'means', 'via', 'asset', 'assetSaas', 'action', 'dest']

const filled = (s: Slots, st: Step): boolean => {
  switch (st) {
    case 'who': return !!s.who
    case 'whoSaas': return s.whoSaas !== undefined
    case 'means': return !!s.means
    case 'via': return s.viaSaas !== undefined
    case 'asset': return !!s.asset
    case 'assetSaas': return s.assetSaas !== undefined
    case 'action': return !!s.action
    case 'dest': return s.action !== 'exfil' || !!s.dest
  }
}
/** 다음에 고를 단계. 다 골랐으면 null */
export const nextStep = (s: Slots): Step | null => ORDER.find(st => !filled(s, st)) ?? null
export const chainComplete = (s: Slots) => nextStep(s) === null

const glyph = (t: string) => <span className="scb-orb-glyph">{t}</span>
const SHORT: Record<string, string> = { '회사 밖': '밖', '개인 공간': '개인', '회사 안': '안' }
const short = (label: string) => SHORT[label] ?? label.split(/[ ,]/)[0].slice(0, 3)
const saasLabel = (s: string) => (s === ANY ? '전체 SaaS' : providerName(s))

interface Props {
  slots: Slots
  /** 「처음으로」를 눌렀을 때 돌아갈 값(카드에서 시작했으면 카드 값). 없으면 빈 칸 */
  base?: Slots
  setSlots: (s: Slots) => void
  saasList: string[]
}

export default function ScenarioChain({ slots, base, setSlots, saasList }: Props) {
  /** 원에는 종류 이름만. 이 회사에 있는지, 몇 개인지는 작성 화면에서 보이지 않음: 시나리오는 문서고, 회사에 그 길이 있는지는 검사가 답함 */
  const orbFor = (s: Slots, st: Step, id: string): OrbItem => {
    const base = { id }
    switch (st) {
      case 'who': return { ...base, icon: glyph(short(WHO_LABEL[s.who!])), name: WHO_LABEL[s.who!], title: `주체: ${WHO_LABEL[s.who!]}` }
      case 'whoSaas': return { ...base, icon: s.whoSaas === ANY ? glyph('전체') : <SaasIcon p={s.whoSaas!} />, name: saasLabel(s.whoSaas!), title: `주체: ${saasLabel(s.whoSaas!)}` }
      case 'means': return { ...base, icon: glyph(short(MEANS_LABEL[s.means!])), name: MEANS_NOUN[s.means!], title: `수단: ${MEANS_LABEL[s.means!]}` }
      case 'via': return { ...base, icon: s.viaSaas === ANY ? glyph('생략') : <SaasIcon p={s.viaSaas!} />, name: s.viaSaas === ANY ? '경유 SaaS 지정 없음' : `${providerName(s.viaSaas!)} 경유`, title: '경유' }
      case 'asset': return { ...base, icon: glyph(short(ASSET_LABEL2[s.asset!])), name: ASSET_LABEL2[s.asset!], title: `대상: ${ASSET_LABEL2[s.asset!]}` }
      case 'assetSaas': return { ...base, icon: s.assetSaas === ANY ? glyph('전체') : <SaasIcon p={s.assetSaas!} />, name: saasLabel(s.assetSaas!), title: `대상: ${saasLabel(s.assetSaas!)}` }
      case 'action': return { ...base, icon: glyph(ACTION_LABEL[s.action!]), name: ACTION_LABEL[s.action!], title: `행위: ${ACTION_LABEL[s.action!]}` }
      case 'dest': return { ...base, icon: glyph(short(DEST_LABEL[s.dest!])), name: DEST_LABEL[s.dest!], title: `목적지: ${DEST_LABEL[s.dest!]}` }
    }
  }

  /** 다음 단계 후보(그 후보를 고른 칸) */
  const candidates = (st: Step): Slots[] => {
    const saas = [ANY, ...saasList]
    switch (st) {
      case 'who': return (Object.keys(WHO_LABEL) as Who[]).map(who => ({ ...slots, who }))
      case 'whoSaas': return saas.map(whoSaas => ({ ...slots, whoSaas }))
      // 자기 권한은 고르지 않음(판의 행 = 연동 지점 넷, 엔진도 그 넷만 판정). 토큰, 계정 연결은 반출을 못 하므로 반출을 골라 둔 상태면 행위를 비움
      case 'means': return (Object.keys(MEANS_LABEL) as Means[]).filter(m => m !== 'own').map(means => ({ ...slots, means, ...((means === 'token' || means === 'link') && slots.action === 'exfil' ? { action: undefined, dest: undefined } : {}) }))
      case 'via': return saas.map(viaSaas => ({ ...slots, viaSaas }))
      case 'asset': return (Object.keys(ASSET_LABEL2) as Asset[]).map(asset => ({ ...slots, asset }))
      case 'assetSaas': return saas.map(assetSaas => ({ ...slots, assetSaas }))
      // 반출은 자료를 옮기는 연동 지점(자동화, 연동 앱)만: 엔진 데이터 반출 규칙과 같음
      case 'action': return (Object.keys(ACTION_LABEL) as Action[]).filter(a => a !== 'exfil' || !(slots.means === 'token' || slots.means === 'link')).map(action => ({ ...slots, action }))
      case 'dest': return (['outside', 'personal'] as Dest[]).map(dest => ({ ...slots, dest }))
    }
  }

  /** 앞에서부터 이어서 고른 단계. 칸에서 시작해 미리 놓인 뒤쪽 값은 차례가 오면 건너뛴다 */
  const step = nextStep(slots)
  /** 자리 판에서 눌러 다시 고르는 자리. 그 자리 값만 바뀌고 나머지는 그대로 */
  const [editStep, setEditStep] = useState<Step | null>(null)
  /** 지금 고르는 자리: 다시 고르는 자리가 먼저, 없으면 다음 빈 자리. 둘 다 없으면 완성 */
  const active = editStep ?? step
  const chosen = ORDER.slice(0, active ? ORDER.indexOf(active) : ORDER.length).filter(st => filled(slots, st) && !(st === 'dest' && slots.action !== 'exfil'))
  const preset = step ? ORDER.slice(ORDER.indexOf(step) + 1).filter(st => (st !== 'dest' || slots.action === 'exfil') && filled(slots, st) && (st !== 'whoSaas' && st !== 'via' && st !== 'assetSaas')) : []
  const orbs = chosen.map((st, i) => orbFor(slots, st, `c${i}:${st}`))
  const kids = active && active !== 'who' ? candidates(active) : []
  const ringSlots = candidates('who')

  /** 그래프에서 지나온 원을 누르면 그 자리만 다시 고름. 뒤쪽 값은 지우지 않음(지우는 것은 「처음으로」뿐) */
  const goBack = (i: number) => setEditStep(chosen[i])
  /** 「한 단계 뒤로」: 바로 앞에 고른 자리를 다시 고름 */
  const backOne = () => { if (chosen.length) setEditStep(chosen[chosen.length - 1]) }
  const kidOrbs = active ? kids.map((s, i) => orbFor(s, active, `k${i}:${active}`)) : []
  /** 앞 자리가 비어 가운데 원이 없을 때: 지금 고르는 자리의 후보를 둘레에 띄움(주체가 아니어도) */
  const noFocus = orbs.length === 0
  const pickKid = (id: string) => { const i = Number(id.slice(1, id.indexOf(':'))); setEditStep(null); setSlots(kids[i]) }

  /** 자리 판에 값이 보이는 단계: 앞에서부터 고른 것 + 카드에서 미리 정해진 것 */
  const shown = (st: Step) => filled(slots, st) && (st !== 'dest' || slots.action === 'exfil')
  return (
    <div className="pg-cs-wrap">
      <ol className="pg-cs" aria-label="시나리오 경로 자리">
        {GROUPS.map((g, gi) => {
          const steps = g.steps.filter(st => st !== 'dest' || slots.action === 'exfil')
          return (
            <li key={g.head} className={`pg-cs-group${active && steps.includes(active) ? ' is-now' : ''}`}>
              <div className="pg-cs-head"><span className="pg-cs-num" aria-hidden="true">{gi + 1}</span><span>{g.head}</span></div>
              <div className="pg-cs-slots">
                {steps.map(st => {
                  const has = shown(st)
                  const now = st === active
                  const o = has ? orbFor(slots, st, st) : null
                  return (
                    <button type="button" key={st} className={`pg-cs-slot${now ? ' is-now' : ''}${has ? ' is-set' : ''}`} disabled={!has}
                      onClick={() => setEditStep(now && editStep ? null : st)} title={has ? '이 자리 재선택' : undefined}>
                      <span className="scb-orb-dot pg-cs-dot">{o?.icon}</span>
                      <small>{SLOT_NAME[st]}</small>
                      <b>{o ? o.name : now ? '선택 차례' : ''}</b>
                      {preset.includes(st) && <i>미리 놓인 값</i>}
                    </button>
                  )
                })}
              </div>
            </li>
          )
        })}
      </ol>
      <div className="pg-cs-ask">
        <h3>{active ? QUESTION[active] : '경로 완성'}{editStep && <button type="button" className="ex-btn" onClick={() => setEditStep(null)}>재선택 취소</button>}</h3>
        <p>{active ? HELP[active] : '자리 선택 시 그 자리만 재선택. 아래 설명, 조건 입력 후 저장'}</p>
      </div>
      {active && <OrbGraph
        label="시나리오 경로"
        ring={active === 'who' ? ringSlots.map((s, i) => orbFor(s, 'who', `r${i}:${s.who}`)) : noFocus ? kidOrbs : []}
        past={orbs.slice(0, -1)}
        focus={orbs[orbs.length - 1] ?? null}
        kids={kidOrbs}
        onRing={id => { if (id.startsWith('k')) { pickKid(id); return } const i = Number(id.slice(1, id.indexOf(':'))); setEditStep(null); setSlots({ ...slots, who: ringSlots[i].who }) }}
        onPast={goBack}
        onBack={backOne}
        onKid={pickKid}
        onReset={editStep ? undefined : () => setSlots({ ...(base ?? {}), condition: slots.condition })}
      />}
    </div>
  )
}

const MEANS_NOUN: Record<Means, string> = { own: '자기 권한 사용', automation: '자동화, 봇 경유', token: '토큰, 키 사용', app: '연동 앱 경유', link: '계정 연결 경유', share: '공유, 링크로 전달' }

/** 자리 판: 읽기 그림(ScenarioOrbRow)과 같은 세 묶음. 작성 중에는 빈 자리도 보임 */
const GROUPS: Array<{ head: string; steps: Step[] }> = [
  { head: '누가', steps: ['who', 'whoSaas'] },
  { head: '무엇을 통해', steps: ['means', 'via'] },
  { head: '어디에', steps: ['asset', 'assetSaas', 'action', 'dest'] },
]
const SLOT_NAME: Record<Step, string> = { who: '주체', whoSaas: '주체 SaaS', means: '수단', via: '경유 SaaS', asset: '대상', assetSaas: '대상 SaaS', action: '행위', dest: '목적지' }
const QUESTION: Record<Step, string> = {
  who: '1 누가: 주체 선택', whoSaas: '1 누가: 주체의 SaaS 선택', means: '2 무엇을 통해: 수단 선택', via: '2 무엇을 통해: 수단이 있는 SaaS 선택',
  asset: '3 어디에: 대상 선택', assetSaas: '3 어디에: 대상의 SaaS 선택', action: '3 어디에: 행위 선택', dest: '3 어디에: 목적지 선택',
}
const HELP: Record<Step, string> = {
  who: '시나리오를 시작하는 쪽. 아래 원 중 하나 선택',
  whoSaas: '주체가 속한 SaaS. 「전체 SaaS」는 SaaS 구분 없음',
  means: '주체와 대상 사이의 연동 지점',
  via: '수단이 있는 SaaS. 「경유 SaaS 지정 없음」 선택 가능',
  asset: '주체의 접근 대상 종류',
  assetSaas: '대상이 있는 SaaS. 「전체 SaaS」는 SaaS 구분 없음',
  action: '대상에 하는 행위',
  dest: '반출 자료의 도착지',
}
