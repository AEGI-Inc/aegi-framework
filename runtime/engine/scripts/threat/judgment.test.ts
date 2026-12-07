// 위협 판정 V2 사례 시험 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 11절)
//
// cases.json 은 2026-11-11 시뮬레이션 사례 45개에서 조건 간선 사례 5개를 뺀 40개(2026-11-15 간선 7종 결정)와
// 파생 접근 교체(#443)의 사례 7개(D01~D07). D 사례의 기대값은 2026-11-17 판정이고, 모름 전파와 빌리기 자리를 바꾸는 단계에서 note 대로 바뀐다.
//
// 사례 그래프 어휘
//   노드 kind   person(사람), identity(실행 신원), auto(자동화), group, tenant, res(대상)
//   노드 속성   org in, out, unknown. cls content(내용 객체), control(제어 객체). multi 사람 수.
//               approved customer, saas, both. public_by_design 공개 의도. guest 게스트.
//               weak 약한 계정 연결. domain_owned_tenant 메일 도메인만으로 본 수신자. credential 자격증명(identity 만)
//   간선 kind   소속, 범위, 권한, 호출, 실행 신원, 데이터 흐름, 효과
//   간선 속성   level read, write, admin, post(게시 전용). cap 실행 신원의 대상별 동작 범위.
//               gate 허용 호출자. need 호출에 필요한 수준. via 데이터 흐름을 옮기는 자동화. mode
//
// 판정 모듈 계약: src/detection/threat/cases.ts 의 judgeCaseGraph(graph)
//   반환 { threats: { person, target, types, certainty, external? }[], trace: { identity, gain }[] }
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

interface Expected { person: string; target: string; types: string[]; certainty: string; external?: boolean }
interface Trace { identity: string; gain: string }
interface Case {
  id: string
  title: string
  note: string
  simulatorMatch: boolean
  graph: { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] }
  expected: Expected[]
  expectedTrace: Trace[]
}
type Judge = (graph: Case['graph']) => { threats: Expected[]; trace: Trace[] }

const here = path.dirname(fileURLToPath(import.meta.url))
const { cases } = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8')) as { cases: Case[] }

const threatKey = (t: Expected) => [t.person, t.target, [...t.types].sort().join('+'), t.certainty, t.external ? '외부' : ''].join('|')
const traceKey = (t: Trace) => `${t.identity}|${t.gain}`
const sorted = <T>(xs: T[], key: (x: T) => string) => xs.map(key).sort()

async function loadJudge(): Promise<Judge | undefined> {
  try {
    const modulePath = '../../src/detection/threat/cases'
    const mod = await import(modulePath)
    return mod.judgeCaseGraph as Judge
  } catch {
    return undefined
  }
}

test('사례 파일 47개', () => {
  assert.equal(cases.length, 47)
  assert.equal(new Set(cases.map(c => c.id)).size, 47)
})

const judgePromise = loadJudge()
for (const c of cases) {
  test(`${c.id} ${c.title}`, async () => {
    const judge = await judgePromise
    assert.ok(judge, '판정 모듈 없음: src/detection/threat/cases.ts')
    const got = judge(c.graph)
    assert.deepEqual(sorted(got.threats, threatKey), sorted(c.expected, threatKey), c.note || undefined)
    assert.deepEqual(sorted(got.trace, traceKey), sorted(c.expectedTrace, traceKey))
  })
}

// 파생 접근은 경로를 어떤 차례로 보든 결과가 같아야 한다(derived.ts 이유 고르기, 빌리기 반복). 노드와 간선을 뒤집어 본다
test('노드와 간선 순서를 뒤집어도 같은 판정', async () => {
  const judge = await judgePromise
  assert.ok(judge, '판정 모듈 없음: src/detection/threat/cases.ts')
  for (const c of cases) {
    const rev = { nodes: [...c.graph.nodes].reverse(), edges: [...c.graph.edges].reverse() }
    assert.deepEqual(sorted(judge(rev).threats, threatKey), sorted(judge(c.graph).threats, threatKey), c.id)
  }
})
