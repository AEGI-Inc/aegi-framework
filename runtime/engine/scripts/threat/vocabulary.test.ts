// 위협 판정 V2 간선 어휘 시험 (docs/spec/AEGI_THREAT_JUDGMENT_V2.md 3절)
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Edge } from '../../src/detection/v2/engine/types'
import type { GraphStoreV2 } from '../../src/model/graph'
import { ADMIN, READ, WRITE, buildVocabulary, edgeLevelBits, levelBits, type VocabSource } from '../../src/detection/threat/vocabulary'

function edge(p: Partial<Edge> & Pick<Edge, 'kind' | 'from' | 'to'>): Edge {
  return { id: `${p.kind}:${p.from}>${p.to}`, uncertain: [], revocable: false, observed: false, refs: [], label: '', ...p }
}

function source(edges: Edge[], ifaces: Record<string, string[]>, relations: { key: string; type: string; source: string; target: string }[]): VocabSource {
  const relationsByKey = new Map()
  const relationsByType = new Map<string, unknown[]>()
  for (const r of relations) {
    const rel = { relationKey: r.key, relationType: r.type, sourceKey: r.source, targetKey: r.target }
    relationsByKey.set(r.key, rel)
    relationsByType.set(r.type, [...(relationsByType.get(r.type) ?? []), rel])
  }
  return {
    edges: new Map(edges.map(e => [e.id, e])),
    graph: { relationsByKey, relationsByType } as unknown as GraphStoreV2,
    has: (key, iface) => (ifaces[key] ?? []).includes(iface),
  }
}

test('수준 세 값', () => {
  assert.equal(levelBits(undefined), 0)
  assert.equal(levelBits(1), READ)
  assert.equal(levelBits(3), READ | WRITE)
  assert.equal(levelBits(5), READ | WRITE | ADMIN)
})

test('직접 간선 3종과 파생 간선 이름', () => {
  const v = buildVocabulary(source([
    edge({ kind: 'M', from: 'u', to: 'g' }), edge({ kind: 'U', from: 'f', to: 'd' }), edge({ kind: 'G', from: 'g', to: 'd', rank: 3 }),
    edge({ kind: 'T', from: 'ch', to: 'bot', mode: 'invoke' }), edge({ kind: 'A', from: 'bot', to: 'svc' }),
    edge({ kind: 'F', from: 'sheet', to: 'ch' }), edge({ kind: 'E', from: 'bot', to: 'x' }),
  ], {}, []))
  const by = Object.fromEntries(v.map(e => [e.name, e]))
  assert.deepEqual(v.filter(e => !e.derived).map(e => e.name).sort(), ['권한', '범위', '소속'].sort())
  assert.equal(by['권한'].level, READ | WRITE)
  assert.equal(by['실행 신원'].level, WRITE)
  assert.equal(by['효과'].level, WRITE)
  assert.equal(by['데이터 흐름'].level, READ)
  assert.equal(by['호출'].level, 0)
})

test('능력이 권한 주기(grant)뿐인 권한 간선은 어휘에 넣지 않는다 — 앱에 scope 주기는 앱 고치기가 아니다', () => {
  const v = buildVocabulary(source([
    edge({ kind: 'G', from: 'ws', to: 'app', rank: 5, caps: ['grant'] }),
    edge({ kind: 'G', from: 'u', to: 'g', rank: 5, caps: ['read', 'grant'] }),
    edge({ kind: 'G', from: 'u', to: 'd', rank: 5 }),
  ], {}, []))
  assert.deepEqual(v.map(e => `${e.from}>${e.to}`).sort(), ['u>d', 'u>g'])
  // 권한 주기는 수준이 아니다(capabilities.yaml capability_levels). 직접 권한 규칙과 같이 읽기만
  assert.equal(v.find(e => e.to === 'g')!.level, READ)
  assert.equal(v.find(e => e.to === 'd')!.level, READ | WRITE | ADMIN)
})

test('권한 간선 수준은 직접 권한 규칙과 같다: 로그인만 있으면 수준 없음, 능력 목록이 없으면 세기', () => {
  assert.equal(edgeLevelBits({ caps: ['authenticate'] }), 0)
  assert.equal(edgeLevelBits({ caps: ['authenticate', 'read'] }), READ)
  assert.equal(edgeLevelBits({ rank: 3 }), READ | WRITE)
  assert.equal(edgeLevelBits({}), 0)
  const v = buildVocabulary(source([edge({ kind: 'G', from: 'u', to: 'app', rank: 1, caps: ['authenticate'] })], {}, []))
  assert.equal(v[0].level, 0)
})

test('게시 전용: 웹훅 게시와 폼 제출은 쓰기만', () => {
  const v = buildVocabulary(source([
    edge({ kind: 'G', from: 'hook', to: 'ch', rank: 3, refs: [{ type: 'relation', id: 'r1' }] }),
    edge({ kind: 'G', from: '@everyone', to: 'form', rank: 3, uncertain: ['form_responders_unknown'] }),
    edge({ kind: 'G', from: 'member', to: 'ch', rank: 3, refs: [{ type: 'relation', id: 'r2' }] }),
  ], { hook: ['Endpoint', 'Credential'] }, [
    { key: 'r1', type: 'receives_into', source: 'hook', target: 'ch' },
    { key: 'r2', type: 'member_of', source: 'member', target: 'ch' },
  ]))
  const [hook, form, member] = v
  assert.equal(hook.postOnly, true)
  assert.equal(hook.level, WRITE)
  assert.equal(form.postOnly, true)
  assert.equal(form.level, WRITE)
  assert.equal(member.postOnly, false)
  assert.equal(member.level, READ | WRITE)
})

test('게시 전용 효과: 실행이 만든 객체를 담은 곳에 붙은 효과는 쓰기 중 게시만', () => {
  const [made, changed] = buildVocabulary(source([
    edge({ kind: 'E', from: 'auto', to: 'ch', postOnly: true }),
    edge({ kind: 'E', from: 'auto', to: 'issue' }),
  ], {}, []))
  assert.equal(made.postOnly, true)
  assert.equal(made.level, WRITE)
  assert.equal(changed.postOnly, false)
  assert.equal(changed.level, WRITE)
})

test('허용 호출자와 동작 범위', () => {
  const v = buildVocabulary(source([
    edge({ kind: 'T', from: 'ws', to: 'cmd', mode: 'invoke', uncertain: ['invoker_gate_not_stored'] }),
    edge({ kind: 'T', from: 'helpdesk', to: 'cmd2', mode: 'invoke' }),
    edge({ kind: 'A', from: 'bot', to: 'svc', uncertain: ['automation_behavior_unknown'] }),
    edge({ kind: 'A', from: 'bot2', to: 'svc' }),
  ], {}, []))
  assert.deepEqual(v.map(e => e.allowedCallers ?? e.actionScope), ['unknown', 'known', 'unknown', 'known'])
  assert.equal(v[2].certain, false)
})

test('판정 쪽에서 간선 종류를 새로 만들지 않는다: 정책 조건 관계와 자원 안 자격증명 관계만으로는 간선이 없다', () => {
  const v = buildVocabulary(source([], { secret: ['Credential'], repo: ['Resource'], tenant: ['Tenant'], tok: ['Credential'] }, [
    { key: 'e1', type: 'evaluates', source: 'rule', target: 'title' },
    { key: 'a1', type: 'applies_to', source: 'rule', target: 'grp' },
    { key: 'c1', type: 'contained_in', source: 'secret', target: 'repo' },
    { key: 'c2', type: 'owned_by', source: 'tok', target: 'tenant' },
  ]))
  assert.equal(v.length, 0)
})
