/** 엔진 루트 경로. 로컬 실행기가 기준 경로로 쓴다. */
import path from 'path'
import { fileURLToPath } from 'url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
