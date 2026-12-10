import type { AegiObject } from '../model/object'

/** Adapters 카드에서 데모 데이터셋과 현재 연결 상태를 함께 보여 주는 규칙. */
export function adapterCardState(input: {
  demo: boolean
  datasetName: string | undefined
  connected: boolean
  hasPreviousCollection: boolean
}) {
  // 엔진이 sample 로 게시한 데이터셋만 표본으로 다룬다. 이름에 demo 같은 말을
  // 넣었다고 실측 수집 시각을 숨기지 않는다.
  const sample = input.demo && input.datasetName === 'sample'
  return {
    sample,
    showCollection: !sample,
    showPreviousCollectionDisconnected: !sample && input.demo && input.hasPreviousCollection && !input.connected,
  }
}

/** 엔진이 게시한 생성 URL 상태만 집계한다. 배포가 수집되기 전에는 요약을 표시하지 않는다. */
export function vercelDeploymentSummary(
  objects: Iterable<{ canonical: Pick<AegiObject, 'provider' | 'object_type' | 'properties'> }>,
) {
  const counts = { total: 0, exposed: 0, notExposed: 0, unknown: 0 }
  for (const { canonical } of objects) {
    if (canonical.provider !== 'vercel' || canonical.object_type !== 'Deployment') continue
    counts.total++
    const exposure = canonical.properties.generated_url_exposure
    if (exposure === true) counts.exposed++
    else if (exposure === false) counts.notExposed++
    else counts.unknown++
  }
  return counts.total ? counts : null
}
