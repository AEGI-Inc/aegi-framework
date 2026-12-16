/**
 * 유효 권한(EA) 색인과 행 내용 저장소의 React 훅.
 * React 비의존 타입·색인·저장소는 effectiveAccessCore.ts 에 둔다(서버/CLI 경로가 react 를 불러오지 않도록).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { EffectiveAccessRow } from '../detection/v2/effectiveAccess/types'
import {
  currentEaIndex,
  getEaStoreSnapshot,
  getVersion,
  loadEaIndex,
  loadEaRows,
  peekEaRows,
  subscribe,
  type EaIndex,
} from './effectiveAccessCore'

export * from './effectiveAccessCore'

export interface EaIndexState {
  /** 색인. 나눠 받는 데이터는 다 받기 전에 null (건수 0 으로 보이지 않게 부르는 쪽이 「불러오는 중」을 적는다) */
  index: EaIndex | null
  loading: boolean
  progress: { loaded: number; total: number }
  error: boolean
  /** 서버 표의 전체 행 수(나눠 받는 데이터) 또는 색인의 행 수 */
  total: number
}

/** 색인을 쓴다. active 일 때 나눠 받는 데이터의 색인을 받기 시작한다 */
export function useEaIndex(active: boolean): EaIndexState {
  useSyncExternalStore(subscribe, getVersion, getVersion)
  const index = currentEaIndex()
  const snap = getEaStoreSnapshot()
  const gen = snap.generation
  useEffect(() => {
    if (active && getEaStoreSnapshot().kind === 'remote' && !currentEaIndex()) loadEaIndex().catch(() => undefined)
  }, [active, gen])
  const remote = snap.kind === 'remote'
  return {
    index,
    loading: active && remote && !index && !snap.indexFailed,
    progress: snap.progress,
    error: remote && !index && snap.indexFailed,
    total: remote ? snap.total : index?.count ?? 0,
  }
}

export interface EaRowsState {
  rows: EffectiveAccessRow[]
  loading: boolean
  error: boolean
}

const NO_ROWS: EaRowsState = { rows: [], loading: false, error: false }
const LOADING_ROWS: EaRowsState = { rows: [], loading: true, error: false }

/**
 * 행 번호의 행 내용을 쓴다(같은 순서). positions 는 바뀔 때만 새로 만들어 넘긴다.
 * 이미 있는 행(행 전체가 있는 데이터, 캐시)은 첫 그리기부터 돌려주고, positions 가 바뀌면 늦게 온 옛 응답은 버린다
 */
export function useEaRows(positions: ArrayLike<number> | null | undefined): EaRowsState {
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)
  const gen = getEaStoreSnapshot().generation
  const ready = useMemo(() => positions && positions.length ? peekEaRows(positions) : [], [positions, gen, version])
  const [state, setState] = useState<{ positions: ArrayLike<number>; gen: number; rows: EffectiveAccessRow[]; error: boolean } | null>(null)
  useEffect(() => {
    if (ready || !positions?.length) return
    let alive = true
    loadEaRows(positions).then(
      rows => { if (alive) setState({ positions, gen, rows, error: false }) },
      () => { if (alive) setState({ positions, gen, rows: [], error: true }) },
    )
    return () => { alive = false }
  }, [positions, ready, gen])
  if (!positions || !positions.length) return NO_ROWS
  if (ready) return { rows: ready, loading: false, error: false }
  if (state && state.positions === positions && state.gen === gen) return { rows: state.rows, loading: false, error: state.error }
  return LOADING_ROWS
}
