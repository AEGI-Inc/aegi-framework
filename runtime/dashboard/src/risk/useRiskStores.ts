import type { ExceptionDataset } from '../model/exception'
import { applyRiskChange, type ThreatRisk, type ThreatRiskChange } from '../model/threatRisk'
import { applySensitivityChange, type ObjectSensitivity, type ObjectSensitivityChange } from '../model/objectSensitivity'
import { useTeamStore, type TeamBackend, type TeamStore } from '../handling/teamStore'

/**
 * 위협 위험도와 객체 개인정보 표시 저장소. 배포본의 실측 데이터는 팀 공용 D1(server/threatRisk.ts, server/objectSensitivity.ts),
 * 그 밖에는 이 브라우저에 둔다. 저장 방식은 처리 상태와 같은 teamStore.ts 다.
 */
export type ThreatRiskApi = TeamStore<ThreatRisk, ThreatRiskChange>
export type ObjectSensitivityApi = TeamStore<ObjectSensitivity, ObjectSensitivityChange>

const riskKey = (record: ThreatRisk) => record.fingerprint
const riskChangeKey = (change: ThreatRiskChange) => change.fingerprint
const objectKey = (record: ObjectSensitivity) => record.objectKey
const objectChangeKey = (change: ObjectSensitivityChange) => change.objectKey

export function useThreatRisk(dataset: ExceptionDataset, backend: TeamBackend): ThreatRiskApi {
  return useTeamStore<ThreatRisk, ThreatRiskChange>({
    dataset,
    backend,
    endpoint: '/api/measured/threat-risk',
    localKey: 'aegi.threat-risk.v1',
    keyOf: riskKey,
    changeKey: riskChangeKey,
    apply: applyRiskChange,
    fallback: '팀 공용 위험도 저장소가 아직 준비되지 않아, 위험도를 이 브라우저에만 저장합니다.',
    conflict: '다른 사람이 먼저 이 위협의 위험도를 바꿨습니다. 최신 상태를 다시 불러왔습니다.',
  })
}

export function useObjectSensitivity(dataset: ExceptionDataset, backend: TeamBackend): ObjectSensitivityApi {
  return useTeamStore<ObjectSensitivity, ObjectSensitivityChange>({
    dataset,
    backend,
    endpoint: '/api/measured/object-sensitivity',
    localKey: 'aegi.object-sensitivity.v1',
    keyOf: objectKey,
    changeKey: objectChangeKey,
    apply: applySensitivityChange,
    fallback: '팀 공용 개인정보 표시 저장소가 아직 준비되지 않아, 개인정보 표시를 이 브라우저에만 저장합니다.',
    conflict: '다른 사람이 먼저 이 객체의 개인정보 표시를 바꿨습니다. 최신 상태를 다시 불러왔습니다.',
  })
}
