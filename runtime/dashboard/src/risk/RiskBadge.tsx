import { RISK_LABEL, type RiskLevel } from '../model/threatRisk'

/** 위험도 배지. 목록, 상세, 거르기 칩, 이력이 같은 모양을 쓴다 */
export default function RiskBadge({ level }: { level: RiskLevel }) {
  return <span className={`rk-badge ${level}`}>{RISK_LABEL[level]}</span>
}
