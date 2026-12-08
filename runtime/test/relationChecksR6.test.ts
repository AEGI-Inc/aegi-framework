import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceStore, buildGraphStoreV2 } from '../engine/src/data/datasetStore.ts'
import { EdgeIndex } from '../engine/src/detection/v2/engine/edges.ts'
import type { GraphStoreV2 } from '../engine/src/model/graph.ts'
import type { FixtureObject } from '../engine/src/model/object.ts'
import type { FixtureRelation } from '../engine/src/model/relation.ts'
import type { IdentityLink } from '../engine/src/model/link.ts'
import type { DatasetFiles } from '../engine/scripts/loader/engine.ts'
import {
  computeItemStatus,
  deduplicateTargets,
  evaluateR6,
  extractAccountEmails,
  getProp,
  targetName,
  type CheckItem,
  type CheckTarget,
} from '../engine/scripts/standards/relation_checks.ts'

/** 고치기 전 R6 판정 참조 구현 (비교 기준) */
function evaluateR6Reference(
  graph: GraphStoreV2,
  ix: EdgeIndex,
  files: Pick<DatasetFiles, 'links'>,
  rules: any,
  provider: string,
  datasetName: string
): CheckItem {
  const r6Conf = rules.patterns?.R6 ?? {}
  const ruleSource = `정규화 그래프 ${datasetName} + 범용 접근 엔진 간선`
  const ruleField = '다중 인증 수단, 속성, 정책'
  const ruleCondition = r6Conf.threshold ?? '활성 사람 계정 전원 다중 인증'
  const ruleCombine = r6Conf.question ?? '각 활성 사람 계정이 강한 인증 수단을 가졌거나 다중 인증 정책 아래 있나'

  const r6RawTargets: CheckTarget[] = []
  const noMfaData = (rules.tables?.no_mfa_data ?? ['slack', 'atlassian', 'github']) as string[]
  const inactiveStates = new Set<string>((rules.common?.inactive_states ?? ['suspended', 'deprovisioned', 'deleted']).map((s: string) => s.toLowerCase()))

  for (const obj of graph.objectsByKey.values()) {
    if (obj.canonical?.provider === provider && ix.isPerson(obj.fixture_key)) {
      const selfState = String(obj.canonical?.properties?.account_state ?? '').toLowerCase()
      if (inactiveStates.has(selfState)) continue

      let factorFoundKey: string | undefined
      for (const rel of graph.outgoingRelationsByObject.get(obj.fixture_key) ?? []) {
        if (rel.relationType === 'authenticates_with') {
          const tgt = graph.objectsByKey.get(rel.targetKey)
          if (tgt) {
            for (const mf of rules.tables?.mfa_factors ?? []) {
              if (tgt.canonical?.provider === mf.provider && tgt.canonical?.object_type === mf.object_type) {
                const st = String(getProp(tgt, mf.status_path) ?? '')
                if (Array.isArray(mf.status_ok) && mf.status_ok.includes(st)) {
                  factorFoundKey = tgt.fixture_key
                  break
                }
              }
            }
          }
        }
        if (factorFoundKey) break
      }

      let propertyFound = false
      for (const mp of rules.tables?.mfa_properties ?? []) {
        if (obj.canonical?.provider === mp.provider && obj.canonical?.object_type === mp.object_type) {
          const val = getProp(obj, mp.path)
          if (Array.isArray(mp.values) && mp.values.includes(val)) {
            propertyFound = true
            break
          }
        }
      }

      if (factorFoundKey || propertyFound) {
        r6RawTargets.push({
          key: obj.fixture_key,
          in_graph: true,
          name: targetName(obj, obj.fixture_key),
          value: '다중 인증 수단 등록됨',
          status: 'pass',
        })
        if (factorFoundKey) {
          const fObj = graph.objectsByKey.get(factorFoundKey)
          r6RawTargets.push({
            key: factorFoundKey,
            in_graph: true,
            name: targetName(fObj, factorFoundKey),
            value: '다중 인증 수단',
            status: 'pass',
          })
        }
        continue
      }

      let policyFoundKey: string | undefined
      for (const pol of graph.objectsByKey.values()) {
        for (const mpol of rules.tables?.mfa_policies ?? []) {
          if (pol.canonical?.provider === mpol.provider && pol.canonical?.object_type === mpol.object_type) {
            const val = String(getProp(pol, mpol.path) ?? '')
            if (Array.isArray(mpol.values) && mpol.values.includes(val)) {
              for (const rel of graph.outgoingRelationsByObject.get(pol.fixture_key) ?? []) {
                if (rel.relationType === 'applies_to') {
                  if (rel.targetKey === obj.fixture_key || ix.isTenant(rel.targetKey)) {
                    policyFoundKey = pol.fixture_key
                    break
                  }
                  for (const mRel of graph.outgoingRelationsByObject.get(obj.fixture_key) ?? []) {
                    if (mRel.relationType === 'member_of' && mRel.targetKey === rel.targetKey) {
                      policyFoundKey = pol.fixture_key
                      break
                    }
                  }
                }
                if (policyFoundKey) break
              }
            }
          }
          if (policyFoundKey) break
        }
        if (policyFoundKey) break
      }

      if (policyFoundKey) {
        r6RawTargets.push({
          key: obj.fixture_key,
          in_graph: true,
          name: targetName(obj, obj.fixture_key),
          value: '정책은 요구하나 등록 수단을 확인 못 함',
          status: 'unknown',
        })
        const pObj = graph.objectsByKey.get(policyFoundKey)
        r6RawTargets.push({
          key: policyFoundKey,
          in_graph: true,
          name: targetName(pObj, policyFoundKey),
          value: '다중 인증 요구 정책',
          status: 'unknown',
        })
        continue
      }

      let ssoPass = false
      for (const sso of rules.tables?.sso_delegation ?? []) {
        if (sso.provider === provider) {
          const hasSsoObject = [...graph.objectsByKey.values()].some(
            o => o.canonical?.provider === provider && o.canonical?.object_type === sso.sso_object
          )
          if (hasSsoObject) {
            const emails = new Set(extractAccountEmails(obj))
            for (const idpObj of graph.objectsByKey.values()) {
              if (idpObj.canonical?.provider === sso.idp && ix.isPerson(idpObj.fixture_key)) {
                const idpEmails = extractAccountEmails(idpObj)
                const emailMatch = idpEmails.some(m => emails.has(m))
                let linkMatch = false
                for (const link of files.links ?? []) {
                  if (link.set?.some((m: any) => m.object_key === obj.fixture_key) &&
                      link.set?.some((m: any) => m.object_key === idpObj.fixture_key)) {
                    linkMatch = true
                    break
                  }
                }
                if (emailMatch || linkMatch) {
                  for (const rel of graph.outgoingRelationsByObject.get(idpObj.fixture_key) ?? []) {
                    if (rel.relationType === 'authenticates_with') {
                      const tgt = graph.objectsByKey.get(rel.targetKey)
                      if (tgt) {
                        for (const mf of rules.tables?.mfa_factors ?? []) {
                          if (tgt.canonical?.provider === mf.provider && tgt.canonical?.object_type === mf.object_type) {
                            const st = String(getProp(tgt, mf.status_path) ?? '')
                            if (Array.isArray(mf.status_ok) && mf.status_ok.includes(st)) {
                              ssoPass = true
                              break
                            }
                          }
                        }
                      }
                    }
                    if (ssoPass) break
                  }
                }
              }
              if (ssoPass) break
            }
          }
        }
        if (ssoPass) break
      }

      if (ssoPass) {
        r6RawTargets.push({
          key: obj.fixture_key,
          in_graph: true,
          name: targetName(obj, obj.fixture_key),
          value: 'SSO 로 연동된 IdP 다중 인증 적용',
          status: 'pass',
        })
      } else if (noMfaData.includes(provider)) {
        r6RawTargets.push({
          key: obj.fixture_key,
          in_graph: true,
          name: targetName(obj, obj.fixture_key),
          value: '그 SaaS 수집본에 다중 인증 값이 없음',
          status: 'not_collected',
        })
      } else {
        r6RawTargets.push({
          key: obj.fixture_key,
          in_graph: true,
          name: targetName(obj, obj.fixture_key),
          value: '다중 인증 수단과 정책이 모두 없음',
          status: 'fail',
        })
      }
    }
  }

  const targets = deduplicateTargets(r6RawTargets)
  const { status, note } = computeItemStatus(targets)
  return {
    item_id: 'AEGI-REL-R6',
    title: r6Conf.finding ?? '활성 사람 계정에 등록된 다중 인증 수단도, 다중 인증을 요구하는 정책도 없음',
    finding_id: `${provider}-956`,
    status,
    threshold: ruleCondition,
    rule: {
      source: ruleSource,
      field: ruleField,
      condition: ruleCondition,
      combine: ruleCombine,
    },
    targets,
    note,
  }
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const mkObj = (
  fixture_key: string,
  provider: string,
  object_type: string,
  interfaces: string[],
  properties: Record<string, unknown> = {},
): FixtureObject => ({
  fixture_key,
  canonical: {
    provider,
    object_type,
    interfaces,
    properties,
    identifiers: { primary: ['id'], id: { value: fixture_key } },
    source: { observations: ['obs-1'] },
  },
} as unknown as FixtureObject)

const mkRel = (
  relation_type: string,
  source: string,
  target: string,
): FixtureRelation => ({
  fixture_key: `R|${relation_type}|${source}|${target}`,
  canonical: {
    provider: source.split(':')[0],
    relation_type,
    references: {
      source: { value: source },
      target: { value: target },
    },
    properties: { basis: 'stated' },
  },
} as unknown as FixtureRelation)

const TEST_RULES = {
  common: {
    inactive_states: ['suspended', 'deprovisioned', 'deleted'],
  },
  patterns: {
    R6: {
      threshold: '활성 사람 계정 전원 다중 인증',
      question: '각 활성 사람 계정이 강한 인증 수단을 가졌거나 다중 인증 정책 아래 있나',
      finding: '활성 사람 계정에 등록된 다중 인증 수단도, 다중 인증을 요구하는 정책도 없음',
    },
  },
  tables: {
    no_mfa_data: ['slack', 'atlassian', 'github'],
    mfa_factors: [
      { provider: 'okta', object_type: 'UserFactor', status_path: 'status', status_ok: ['ACTIVE'] },
      { provider: 'microsoft', object_type: 'AuthenticationMethod', status_path: 'state', status_ok: ['enabled'] },
    ],
    mfa_properties: [
      { provider: 'gws', object_type: 'User', path: 'isEnrolledIn2Sv', values: [true] },
      { provider: 'salesforce', object_type: 'User', path: 'mfa_enabled', values: [true] },
    ],
    mfa_policies: [
      { provider: 'okta', object_type: 'Policy', path: 'status', values: ['ACTIVE'] },
      { provider: 'microsoft', object_type: 'ConditionalAccessPolicy', path: 'state', values: ['enabled'] },
    ],
    sso_delegation: [
      { provider: 'salesforce', sso_object: 'SamlSsoConfig', idp: 'okta' },
      { provider: 'slack', sso_object: 'SsoConfig', idp: 'okta' },
      { provider: 'atlassian', sso_object: 'SsoPolicy', idp: 'microsoft' },
    ],
  },
}

const PROVIDERS = ['okta', 'microsoft', 'salesforce', 'slack', 'atlassian', 'gws']

function generateSyntheticGraph(seed: number) {
  const rand = mulberry32(seed)
  const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)]
  const chance = (p: number) => rand() < p

  const objects: FixtureObject[] = []
  const relations: FixtureRelation[] = []
  const links: IdentityLink[] = []

  // Tenants and Groups
  for (const prov of PROVIDERS) {
    objects.push(mkObj(`${prov}:Tenant:t1`, prov, 'Tenant', ['Tenant'], { name: `${prov}-tenant` }))
    for (let g = 0; g < 3; g++) {
      objects.push(mkObj(`${prov}:Group:g${g}`, prov, 'Group', ['Principal'], { name: `${prov}-group-${g}` }))
    }
  }

  // SSO objects (randomly present)
  if (chance(0.8)) objects.push(mkObj('salesforce:SamlSsoConfig:sso1', 'salesforce', 'SamlSsoConfig', ['Integration'], { name: 'Okta SSO' }))
  if (chance(0.7)) objects.push(mkObj('slack:SsoConfig:sso1', 'slack', 'SsoConfig', ['Integration'], { name: 'Okta SSO' }))
  if (chance(0.7)) objects.push(mkObj('atlassian:SsoPolicy:sso1', 'atlassian', 'SsoPolicy', ['Policy'], { name: 'Entra SSO' }))

  // Policies
  for (let p = 0; p < 3; p++) {
    const oktaPolKey = `okta:Policy:pol${p}`
    objects.push(mkObj(oktaPolKey, 'okta', 'Policy', ['Policy'], { name: `Okta MFA Pol ${p}`, status: chance(0.7) ? 'ACTIVE' : 'INACTIVE' }))
    if (chance(0.25)) relations.push(mkRel('applies_to', oktaPolKey, 'okta:Tenant:t1'))
    if (chance(0.5)) relations.push(mkRel('applies_to', oktaPolKey, `okta:Group:g${Math.floor(rand() * 3)}`))

    const msPolKey = `microsoft:ConditionalAccessPolicy:pol${p}`
    objects.push(mkObj(msPolKey, 'microsoft', 'ConditionalAccessPolicy', ['Policy'], { name: `MS CA Pol ${p}`, state: chance(0.7) ? 'enabled' : 'disabled' }))
    if (chance(0.25)) relations.push(mkRel('applies_to', msPolKey, 'microsoft:Tenant:t1'))
    if (chance(0.5)) relations.push(mkRel('applies_to', msPolKey, `microsoft:Group:g${Math.floor(rand() * 3)}`))
  }

  // Persons & Factors
  const idpPersons: Record<string, string[]> = { okta: [], microsoft: [] }
  const nonIdpPersons: Array<{ key: string; prov: string }> = []

  for (const prov of PROVIDERS) {
    const count = 8 + Math.floor(rand() * 6)
    for (let i = 0; i < count; i++) {
      const uKey = `${prov}:User:u${i}`
      const state = chance(0.15) ? pick(['suspended', 'deprovisioned', 'deleted']) : 'active'
      const email = chance(0.8) ? `person${i}@example.test` : `unique_${prov}_${i}@example.test`
      const props: Record<string, unknown> = {
        name: `${prov} User ${i}`,
        email,
        account_state: state,
      }
      if (prov === 'gws' && chance(0.5)) props.isEnrolledIn2Sv = true
      if (prov === 'salesforce' && chance(0.3)) props.mfa_enabled = true

      objects.push(mkObj(uKey, prov, 'User', ['Principal'], props))

      if (prov === 'okta' || prov === 'microsoft') {
        idpPersons[prov].push(uKey)
        if (chance(0.5)) {
          const fType = prov === 'okta' ? 'UserFactor' : 'AuthenticationMethod'
          const fKey = `${prov}:${fType}:f_${i}`
          const fProps = prov === 'okta'
            ? { status: chance(0.75) ? 'ACTIVE' : 'PENDING' }
            : { state: chance(0.75) ? 'enabled' : 'disabled' }
          objects.push(mkObj(fKey, prov, fType, ['Credential'], fProps))
          relations.push(mkRel('authenticates_with', uKey, fKey))
        }
        if (chance(0.4)) {
          relations.push(mkRel('member_of', uKey, `${prov}:Group:g${Math.floor(rand() * 3)}`))
        }
        if (chance(0.15)) {
          const polKey = prov === 'okta' ? `okta:Policy:pol${Math.floor(rand() * 3)}` : `microsoft:ConditionalAccessPolicy:pol${Math.floor(rand() * 3)}`
          relations.push(mkRel('applies_to', polKey, uKey))
        }
      } else {
        nonIdpPersons.push({ key: uKey, prov })
      }
    }
  }

  // Identity links between non-IdP and IdP users
  for (let i = 0; i < nonIdpPersons.length; i++) {
    if (chance(0.35)) {
      const targetIdp = pick(['okta', 'microsoft'])
      const candidates = idpPersons[targetIdp]
      if (candidates.length > 0) {
        const idpKey = pick(candidates)
        links.push({
          link_id: `link-${i}`,
          kind: 'same_person',
          level: 'resolved',
          source: { method: 'deterministic_rule', confidence: 0.99 },
          set: [
            { object_key: nonIdpPersons[i].key, provider: nonIdpPersons[i].prov },
            { object_key: idpKey, provider: targetIdp },
          ],
        } as unknown as IdentityLink)
      }
    }
  }

  return { objects, relations, links }
}

test('R6: 35개 합성 그래프에서 참조 구현과 최적화된 구현의 결과가 바이트 단위로 같다', () => {
  for (let seed = 1001; seed < 1036; seed++) {
    const { objects, relations, links } = generateSyntheticGraph(seed)
    const graph = buildGraphStoreV2(objects, relations, links)
    const ix = new EdgeIndex(graph, buildEvidenceStore([], []))
    const files = { links }

    for (const provider of PROVIDERS) {
      const expected = evaluateR6Reference(graph, ix, files, TEST_RULES, provider, `synth-${seed}`)
      const actual = evaluateR6(graph, ix, files, TEST_RULES, provider, `synth-${seed}`)
      assert.deepStrictEqual(actual, expected, `seed=${seed}, provider=${provider}`)
    }
  }
})

test('R6 규모 시험: 사람 5,000명, IdP 사람 5,000명, 관계 20만 건 합성 그래프에서 30초 안에 끝난다', () => {
  const objects: FixtureObject[] = []
  const relations: FixtureRelation[] = []
  const links: IdentityLink[] = []

  objects.push(mkObj('okta:Tenant:t1', 'okta', 'Tenant', ['Tenant'], { name: 'Okta Tenant' }))
  objects.push(mkObj('salesforce:Tenant:t1', 'salesforce', 'Tenant', ['Tenant'], { name: 'SF Tenant' }))
  objects.push(mkObj('salesforce:SamlSsoConfig:sso1', 'salesforce', 'SamlSsoConfig', ['Integration'], { name: 'Okta SSO' }))

  for (let g = 0; g < 100; g++) {
    objects.push(mkObj(`okta:Group:g${g}`, 'okta', 'Group', ['Principal'], { name: `Group ${g}` }))
  }
  const polKey = 'okta:Policy:pol0'
  objects.push(mkObj(polKey, 'okta', 'Policy', ['Policy'], { name: 'MFA Policy', status: 'ACTIVE' }))
  relations.push(mkRel('applies_to', polKey, 'okta:Group:g0'))

  // 5,000 IdP persons (okta) + 5,000 persons (salesforce)
  for (let i = 0; i < 5000; i++) {
    const okKey = `okta:User:u${i}`
    const sfKey = `salesforce:User:u${i}`
    const email = `user${i}@example.test`
    objects.push(mkObj(okKey, 'okta', 'User', ['Principal'], { name: `Okta User ${i}`, email, account_state: 'active' }))
    objects.push(mkObj(sfKey, 'salesforce', 'User', ['Principal'], { name: `SF User ${i}`, email, account_state: 'active' }))

    if (i % 2 === 0) {
      const fKey = `okta:UserFactor:f${i}`
      objects.push(mkObj(fKey, 'okta', 'UserFactor', ['Credential'], { status: 'ACTIVE' }))
      relations.push(mkRel('authenticates_with', okKey, fKey))
    }
    if (i % 3 === 0) {
      links.push({
        link_id: `link-${i}`,
        kind: 'same_person',
        level: 'resolved',
        source: { method: 'deterministic_rule', confidence: 0.99 },
        set: [
          { object_key: sfKey, provider: 'salesforce' },
          { object_key: okKey, provider: 'okta' },
        ],
      } as unknown as IdentityLink)
    }
  }

  // Fill up to 200,000 relations
  let relCount = relations.length
  for (let i = 0; relCount < 200_000; i++) {
    const uIdx = i % 5000
    const gIdx = Math.floor(i / 5000) % 100
    relations.push(mkRel('member_of', `okta:User:u${uIdx}`, `okta:Group:g${gIdx}`))
    relCount++
  }

  const graph = buildGraphStoreV2(objects, relations, links)
  const ix = new EdgeIndex(graph, buildEvidenceStore([], []))
  const files = { links }

  const t0 = performance.now()
  const sfItem = evaluateR6(graph, ix, files, TEST_RULES, 'salesforce', 'scale-5k')
  const okItem = evaluateR6(graph, ix, files, TEST_RULES, 'okta', 'scale-5k')
  const elapsedMs = performance.now() - t0

  assert.equal(sfItem.item_id, 'AEGI-REL-R6')
  assert.equal(okItem.item_id, 'AEGI-REL-R6')
  assert.ok(elapsedMs < 30_000, `R6 took ${elapsedMs.toFixed(1)}ms, expected < 30000ms`)
})
