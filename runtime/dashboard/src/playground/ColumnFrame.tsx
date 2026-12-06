/**
 * 열 머리 그림 틀. 위협 유형마다 모양이 다름: 그림만 보고 유형이 구분되게.
 *   비인가 접근 = 직접 길은 막힘(✕), 빈 자리를 거친 길만 열림
 *   권한 상승 = 같은 대상 상자 하나: 아래 칸 원래(읽기), 위 칸 추가(쓰기, 관리). 원래 권한 위에 더 얹힘
 *   데이터 반출 = 회사 울타리 안에서 밖으로 나가는 화살표
 *   추적성 상실 = 여러 사람이 빈 자리 하나로 모이고 로그에는 이름 하나
 * 빈 자리(알약) = 기법(연동 지점). slot 에 지금 보이는 카드 이름이 들어감
 */
const WHO: Record<string, string> = { auto: '봇 이름 하나', app: '앱 이름 하나', cred: '토큰 주인', link: '서비스 계정', share: '공유한 사람' }

export default function ColumnFrame({ col, slot, slotId }: { col: string; slot: string; slotId: string }) {
  const m = `pg-fr-a-${col}`
  const Slot = ({ y }: { y: number }) => (
    <>
      <rect className="pg-fr-slot" x={96} y={y} width={116} height={32} rx={16} />
      <text className="pg-fr-slot-t" x={154} y={y + 16} textAnchor="middle" dominantBaseline="central">{slot}</text>
    </>
  )
  const defs = (
    <defs>
      <marker id={m} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </marker>
    </defs>
  )
  const end = `url(#${m})`
  /** 사람 원: 원 안에 머리와 어깨 */
  const Person = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => (
    <>
      <circle className="pg-fr-n" cx={cx} cy={cy} r={r} />
      <circle className="pg-fr-p" cx={cx} cy={cy - r * 0.22} r={r * 0.26} />
      <path className="pg-fr-p" d={`M${cx - r * 0.5} ${cy + r * 0.55} Q${cx} ${cy - r * 0.1} ${cx + r * 0.5} ${cy + r * 0.55}`} />
    </>
  )
  if (col === 'privilege_escalation') return (
    <svg className="pg-fr" viewBox="0 0 320 132" role="img" aria-label={`권한 상승: 같은 대상에 원래 권한은 읽기, ${slot} 경유로 쓰기와 관리 추가`}>
      {defs}
      <text x={272} y={15} textAnchor="middle">같은 대상</text>
      <rect className="pg-fr-n" x={232} y={24} width={80} height={86} />
      <rect className="pg-fr-hi" x={232} y={24} width={80} height={43} />
      <text className="pg-fr-b" x={272} y={39} textAnchor="middle" dominantBaseline="central">+ 쓰기, 관리</text>
      <text x={272} y={56} textAnchor="middle" dominantBaseline="central">추가</text>
      <text className="pg-fr-b" x={272} y={82} textAnchor="middle" dominantBaseline="central">읽기</text>
      <text x={272} y={99} textAnchor="middle" dominantBaseline="central">원래</text>
      <Person cx={36} cy={90} r={16} />
      <text x={36} y={122} textAnchor="middle">사람</text>
      <line className="pg-fr-ln" x1={54} y1={90} x2={230} y2={90} markerEnd={end} />
      <text x={142} y={107} textAnchor="middle">원래 권한</text>
      <path className="pg-fr-ln" d="M36 72 L36 45 L94 45" markerEnd={end} />
      <Slot y={29} />
      <line className="pg-fr-bad" x1={214} y1={45} x2={230} y2={45} markerEnd={end} />
    </svg>
  )
  if (col === 'data_exfiltration') return (
    <svg className="pg-fr" viewBox="0 0 320 132" role="img" aria-label={`데이터 반출: 회사 자료가 ${slot}을 거쳐 회사 밖으로`}>
      {defs}
      <rect className="pg-fr-fence" x={8} y={20} width={216} height={100} />
      <text x={18} y={38}>회사</text>
      <rect className="pg-fr-n" x={16} y={56} width={70} height={32} />
      <text x={51} y={72} textAnchor="middle" dominantBaseline="central">회사 자료</text>
      <line className="pg-fr-ln" x1={88} y1={72} x2={94} y2={72} />
      <Slot y={56} />
      <line className="pg-fr-bad" x1={214} y1={72} x2={242} y2={72} markerEnd={end} />
      <rect className="pg-fr-n" x={244} y={56} width={68} height={32} />
      <text x={278} y={72} textAnchor="middle" dominantBaseline="central">회사 밖</text>
      <text className="pg-fr-bad-t" x={278} y={46} textAnchor="middle">경계 밖 전송</text>
    </svg>
  )
  if (col === 'accountability_loss') return (
    <svg className="pg-fr" viewBox="0 0 320 132" role="img" aria-label={`추적성 상실: 여러 사람이 ${slot} 하나를 같이 쓰고 로그에는 ${WHO[slotId] ?? '이름 하나'}`}>
      {defs}
      <text x={8} y={15}>여러 사람</text>
      <Person cx={26} cy={40} r={12} />
      <Person cx={26} cy={75} r={12} />
      <Person cx={26} cy={110} r={12} />
      <line className="pg-fr-ln" x1={40} y1={43} x2={94} y2={66} markerEnd={end} />
      <line className="pg-fr-ln" x1={40} y1={75} x2={94} y2={74} markerEnd={end} />
      <line className="pg-fr-ln" x1={40} y1={107} x2={94} y2={82} markerEnd={end} />
      <Slot y={58} />
      <line className="pg-fr-bad" x1={214} y1={74} x2={226} y2={74} markerEnd={end} />
      <rect className="pg-fr-n" x={228} y={36} width={88} height={76} />
      <text x={272} y={54} textAnchor="middle" dominantBaseline="central">감사 로그</text>
      <text x={272} y={72} textAnchor="middle" dominantBaseline="central">실행자</text>
      <text className="pg-fr-bad-t" x={272} y={94} textAnchor="middle" dominantBaseline="central">{WHO[slotId] ?? '이름 하나'}</text>
    </svg>
  )
  return (
    <svg className="pg-fr" viewBox="0 0 320 132" role="img" aria-label={`비인가 접근: 직접 권한 없음, ${slot} 경유로 권한 밖 자료 접근`}>
      {defs}
      <path className="pg-fr-blocked" d="M36 62 L36 26 L272 26 L272 60" />
      <text className="pg-fr-bad-t" x={154} y={17} textAnchor="middle">✕ 직접 권한 없음</text>
      <Person cx={36} cy={80} r={16} />
      <text x={36} y={114} textAnchor="middle">사람</text>
      <line className="pg-fr-ln" x1={54} y1={80} x2={94} y2={80} markerEnd={end} />
      <Slot y={64} />
      <line className="pg-fr-bad" x1={214} y1={80} x2={230} y2={80} markerEnd={end} />
      <rect className="pg-fr-n" x={232} y={62} width={80} height={36} />
      <text x={272} y={80} textAnchor="middle" dominantBaseline="central">권한 밖 자료</text>
    </svg>
  )
}
