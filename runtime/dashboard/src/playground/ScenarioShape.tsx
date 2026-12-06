import { Bot, Boxes, Code, Database, ExternalLink, FileText, Globe, Key, KeyRound, LogIn, Lock, MessageSquare, Plug, Shuffle, User, UserX, Users, Workflow, Zap, type LucideIcon } from 'lucide-react'
import { defToChain, slotsOf } from './ScenarioOrbBuilder'
import { ANY, type AssetKind, type ScenarioDef, type StartKind } from './scenarioDef'

/**
 * 시나리오 모양 그림: 누가 → 무엇을 거쳐 → 어디에 → 무엇을.
 * 발표 장표 9쪽(개발자 → 배포 워크플로 → 금고)과 같은 꼴: 원 아이콘, 빨간 경로선, 끝의 빨간 결과 칸.
 */

const START_ICON: Record<StartKind, LucideIcon> = { person: User, bot: Bot, group: Users, everyone: Globe, token: KeyRound, account: UserX }
const VIA_ICON: Record<string, LucideIcon> = { automation: Workflow, oauth_app: Plug, credential: Key, sso: LogIn, [ANY]: Shuffle }
const ASSET_ICON: Record<AssetKind, LucideIcon> = { any: Boxes, repo: Code, message: MessageSquare, file: FileText, secret: Lock, record: Database, account: User, automation: Zap, outside: ExternalLink }

export default function ScenarioShape({ def }: { def: ScenarioDef }) {
  const [who, via, where, what] = slotsOf(defToChain(def))
  const ViaIcon = def.via.length ? VIA_ICON[def.via[0].method] ?? Shuffle : null
  const nodes: Array<{ q: string; v: string; Icon: LucideIcon | null; tone: 'start' | 'mid' | 'end' | 'none' }> = [
    { q: who.q, v: who.value ?? '', Icon: START_ICON[def.start.kind], tone: 'start' },
    { q: via.q, v: via.value ?? '', Icon: ViaIcon, tone: ViaIcon ? 'mid' : 'none' },
    { q: where.q, v: where.value ?? '', Icon: ASSET_ICON[def.target.asset], tone: 'end' },
  ]
  return (
    <div className="pg-shape" role="img" aria-label={`${who.value} → ${via.value} → ${where.value} → ${what.value}`}>
      {nodes.map((n, i) => (
        <div key={n.q} className="pg-shape-step">
          {i > 0 && <span className="pg-shape-line" aria-hidden="true" />}
          <div className="pg-shape-node">
            <span className={`pg-shape-orb is-${n.tone}`}>{n.Icon ? <n.Icon size={22} strokeWidth={1.8} /> : null}</span>
            <span className="pg-shape-q">{n.q}</span>
            <span className="pg-shape-v">{n.v}</span>
          </div>
        </div>
      ))}
      <div className="pg-shape-step">
        <span className="pg-shape-line" aria-hidden="true" />
        <div className="pg-shape-result">
          <span className="pg-shape-q">{what.q}</span>
          <span className="pg-shape-v">{what.value}</span>
        </div>
      </div>
    </div>
  )
}
