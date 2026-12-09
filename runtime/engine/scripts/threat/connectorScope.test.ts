// 커넥터 동작만 하는 자동화(사전 connector_actions): 편집자는 다른 SaaS 실행 신원으로 내용 객체만 확정, 설정 · 계정은 능력 범위 모름 (2026-12-09 #148, 명세 규칙 9)
import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, type JudgeGraph } from '../../src/detection/threat/judge'
import { addConnectorScopes } from '../../src/detection/threat/fromIndex'

// 흐름 주인이 흐름을 고치고, 흐름의 연동 단계는 상대 SaaS 관리자 계정으로 돈다. 그 관리자는 내용(rec)과 설정 · 계정 객체에 관리 권한이 있다
const graph = (): JudgeGraph => ({
  nodes: {
    owner: { kind: 'person', org: 'in' },
    flow: { kind: 'auto', org: 'in', provider: 'gws' },
    sfadmin: { kind: 'identity', org: 'in', provider: 'salesforce' },
    sf: { kind: 'tenant', org: 'in', provider: 'salesforce' },
    rec: { kind: 'res', cls: 'content', org: 'in', provider: 'salesforce', type: 'report' },
    ps: { kind: 'res', cls: 'control', org: 'in', provider: 'salesforce', type: 'permissionset' },
    u: { kind: 'res', cls: 'control', org: 'in', provider: 'salesforce', type: 'user' },
  },
  edges: [
    { kind: '권한', level: 'admin', from: 'owner', to: 'flow' },
    { kind: '실행 신원', from: 'flow', to: 'sfadmin' },
    ...['sf', 'rec', 'ps', 'u'].map(t => ({ kind: '권한' as const, level: 'admin' as const, from: 'sfadmin', to: t })),
  ],
})
const obj = (object_type: string) => ({ obj: (k: string) => (k === 'flow' ? { canonical: { provider: 'gws', object_type } } : undefined) }) as never
const byTarget = (g: JudgeGraph) => {
  const out: Record<string, string> = {}
  for (const t of judge(g).threats.filter(t => t.person === 'owner')) out[t.target] = t.certainty
  return out
}

test('표에 없는 자동화의 편집자는 실행 신원 권한 전부를 확정으로 받는다(대조군)', () => {
  const g = graph()
  addConnectorScopes(obj('AppsScriptProject'), g)
  assert.deepEqual(byTarget(g), { rec: '확정', ps: '확정', u: '확정' })
})

test('커넥터 동작 흐름의 편집자는 내용 객체만 확정, 설정 · 계정 객체는 능력 범위 모름', () => {
  const g = graph()
  addConnectorScopes(obj('WorkspaceStudioFlow'), g)
  assert.deepEqual(byTarget(g), { rec: '확정', ps: '미확정', u: '미확정' })
  const unsure = judge(g).threats.filter(t => t.person === 'owner' && t.certainty === '미확정')
  assert.ok(unsure.every(t => t.flags.includes('능력 범위 모름')), JSON.stringify(unsure.map(t => t.flags)))
})
