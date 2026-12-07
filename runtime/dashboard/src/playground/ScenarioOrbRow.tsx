import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { SaasIcon } from '../scenario-builder/SaasLinksView'
import { ANY } from './scenarioDef'
import { ACTION_LABEL, ASSET_LABEL2, DEST_LABEL, MEANS_LABEL, WHO_LABEL, saasName, type Slots } from './slots'

/**
 * 시나리오 읽기 그림. 작성 화면(ScenarioChain)의 원 순서를 그대로 세 묶음으로: 1 누가(주체, 주체 SaaS) → 2 무엇을 통해(수단, 경유 SaaS) → 3 어디에(대상, 대상 SaaS, 행위, 목적지).
 * 원 모양과 글자는 작성 화면 원과 같음(scb-orb-dot, scb-orb-glyph). 「작성」을 누르면 이 원들이 그대로 놓인 채 열림.
 * names = 이 시나리오의 실제 객체 이름(묶음 제목), texts = 묶음 설명. 번호는 묶음마다 한 번
 */
const SHORT: Record<string, string> = { '회사 밖': '밖', '개인 공간': '개인', '회사 안': '안' }
const short = (label: string) => SHORT[label] ?? label.split(/[ ,]/)[0].slice(0, 3)
const glyph = (t: string) => <span className="scb-orb-glyph">{t}</span>
const saasOrb = (v: string): Orb => ({ icon: v === ANY ? glyph('전체') : <SaasIcon p={v} />, name: v === ANY ? '전체 SaaS' : saasName(v) })
type Orb = { icon: ReactNode; name: string }

export default function ScenarioOrbRow({ slots, names = [], texts = [] }: { slots: Slots; names?: Array<string | undefined>; texts?: Array<ReactNode> }) {
  const s = slots
  const groups: Array<{ head: string; orbs: Orb[] }> = [
    { head: '누가', orbs: [...(s.who ? [{ icon: glyph(short(WHO_LABEL[s.who])), name: WHO_LABEL[s.who] }] : []), ...(s.whoSaas !== undefined ? [saasOrb(s.whoSaas)] : [])] },
    { head: '무엇을 통해', orbs: [...(s.means ? [{ icon: glyph(short(MEANS_LABEL[s.means])), name: MEANS_LABEL[s.means] }] : []), ...(s.viaSaas !== undefined && s.viaSaas !== ANY ? [saasOrb(s.viaSaas)] : [])] },
    {
      head: '어디에', orbs: [
        ...(s.asset ? [{ icon: glyph(short(ASSET_LABEL2[s.asset])), name: ASSET_LABEL2[s.asset] }] : []),
        ...(s.assetSaas !== undefined ? [saasOrb(s.assetSaas)] : []),
        ...(s.action ? [{ icon: glyph(ACTION_LABEL[s.action]), name: ACTION_LABEL[s.action] }] : []),
        ...(s.action === 'exfil' && s.dest ? [{ icon: glyph(short(DEST_LABEL[s.dest])), name: DEST_LABEL[s.dest] }] : []),
      ],
    },
  ]
  return (
    <ol className="pg-or" aria-label="시나리오 경로">
      {groups.map((g, i) => (
        <li key={g.head} className={`pg-or-group${i === 2 ? ' is-end' : ''}`}>
          <div className="pg-or-head"><span className="pg-or-num" aria-hidden="true">{i + 1}</span><span>{g.head}</span></div>
          <div className="pg-or-orbs">
            {g.orbs.map((o, j) => (
              <span key={j} className="pg-or-orb">
                {j > 0 && <span className="pg-or-link" aria-hidden="true" />}
                <span className="pg-or-cell"><span className="scb-orb-dot pg-or-dot">{o.icon}</span><small>{o.name}</small></span>
              </span>
            ))}
          </div>
          {names[i] && <b className="pg-or-name">{names[i]}</b>}
          {texts[i] && <p className="pg-or-text">{texts[i]}</p>}
          {i < 2 && <ArrowRight className="pg-or-next" size={22} aria-hidden="true" />}
        </li>
      ))}
    </ol>
  )
}
