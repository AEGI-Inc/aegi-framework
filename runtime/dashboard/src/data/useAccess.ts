import { useEffect, useMemo, useState, type DependencyList } from 'react'
import { accessVersion, settleAccess } from './accessTableStore'

/**
 * 접근 표 줄을 읽는 계산(accessTableStore 의 accessRows, rowsOfPerson 을 부르는 동기 함수)을 화면에서 쓴다.
 * 먼저 지금 캐시로 계산해 보이고, 서버에서 더 받아야 하면 받은 뒤 다시 계산한다. compute 는 부작용이 없어야 한다
 */
export function useAccess<T>(compute: () => T, deps: DependencyList): T {
  const [revision, setRevision] = useState(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(compute, [...deps, revision])
  useEffect(() => {
    let alive = true
    const before = accessVersion()
    settleAccess(compute).then(() => { if (alive && accessVersion() !== before) setRevision(r => r + 1) }).catch(err => console.warn('접근 표를 받지 못했습니다', err))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return value
}
