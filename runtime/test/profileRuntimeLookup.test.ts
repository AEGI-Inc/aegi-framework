import test from 'node:test'
import assert from 'node:assert/strict'
import { tsImport } from 'tsx/esm/api'
import { runProfileRules } from '../engine/scripts/collect/profile-binding/runner/profile-runtime.mjs'

const list = x => Array.isArray(x) ? x : x == null ? [] : [x]

function scanLookup(objects, provider, type, fields, val, ci, getPath) {
  const needle = ci ? String(val).toLowerCase() : String(val)
  const ofType = [...objects.values()].filter(o => o.canonical.provider === provider && o.canonical.object_type === type)
  for (const field of list(fields)) {
    const hits = ofType.filter(o =>
      [o.canonical.identifiers[field]?.value, ...list(getPath(o.canonical.properties, field))]
        .some(x => x != null && (ci ? String(x).toLowerCase() === needle : String(x) === needle)))
    if (hits.length === 1) return hits[0].fixture_key
    if (hits.length > 1) return undefined
  }
  return undefined
}

test('profile-runtime resolve() lookup index matches full scan for single, ambiguous, ci, arrays, and post-index writes', async () => {
  const { evalExpr, evalCond, getPath, present } = await tsImport('../engine/scripts/collect/shared/expr.ts', import.meta.url)

  const objects = new Map()
  const keysByTypeProvider = new Map()
  const pending = []
  const relations = []
  const report = { relations_unresolved: [] }

  const stable = v => JSON.stringify(v)
  const canonType = p => ({ type: p.prof.object_type, basis: null })
  const objectKey = (p, comps) => `syn:${p.research_provider}:${p.prof.object_type}:${comps.join('|')}`

  const emitRecord = (p, rec, ctx, obs) => {
    const id = rec.id
    if (!present(id)) return null
    const key = objectKey(p, [id])
    const props = {}
    for (const [k, f] of Object.entries(p.prof.fields ?? {})) {
      const v = f.expr !== undefined ? evalExpr(f.expr, ctx.scope) : rec[k]
      if (v !== undefined) props[k] = v
    }
    const existing = objects.get(key)
    if (existing) {
      for (const [k, v] of Object.entries(props)) existing.canonical.properties[k] = v
    } else {
      const obj = {
        fixture_key: key,
        canonical: {
          provider: p.research_provider,
          object_type: p.prof.object_type,
          identifiers: { primary: ['id'], id: { value: id, stability: 'stable' } },
          references: {},
          properties: props,
          judged: {},
          source: { schema_version: 4, observations: [obs] },
        },
        fixture_meta: { display_name: String(id), im_profile: { runtime_id: id, legacy_keys: [] } },
      }
      objects.set(key, obj)
      const tk = `${p.research_provider}|${p.prof.object_type}`
      if (!keysByTypeProvider.has(tk)) keysByTypeProvider.set(tk, [])
      keysByTypeProvider.get(tk).push(key)
    }
    return { key }
  }

  const addRelation = (_p, type, src, dst, _obs, extra) => {
    relations.push({ type, src, dst, rule: extra.rule })
  }

  const targetProfile = {
    file: 'syn/target.yaml',
    research_provider: 'syn',
    prof: {
      object_type: 'SynTarget',
      identity: { primary: [{ name: 'id', expr: 'id' }] },
      runtime_key: 'SYN-T-{id}',
      runtime_rules: [
        {
          id: 'initial',
          kind: 'object',
          sources: [{ call: 'T-INIT' }],
          id_expr: 'id',
          mutable_ids: { alt_id: 'alt_id' },
          properties: {
            code: 'code',
            tags: 'tags',
            fallback: 'fallback',
            nested: 'nested',
          },
        },
        {
          id: 'probe_before_mutation',
          kind: 'enrich',
          sources: [{ call: 'P-1' }],
          target: { type: 'SynTarget', lookup: ['code', 'fallback'], value: 'q', ci: false },
          set: { hit1: 'tag' },
        },
        {
          id: 'probe_ci',
          kind: 'enrich',
          sources: [{ call: 'P-CI' }],
          target: { type: 'SynTarget', lookup: 'code', value: 'q', ci: true },
          set: { hit_ci: 'tag' },
        },
        {
          id: 'probe_array',
          kind: 'enrich',
          sources: [{ call: 'P-ARR' }],
          target: { type: 'SynTarget', lookup: 'tags', value: 'q', ci: false },
          set: { hit_arr: 'tag' },
        },
        {
          id: 'probe_ident_and_nested',
          kind: 'enrich',
          sources: [{ call: 'P-ID' }],
          target: { type: 'SynTarget', lookup: ['alt_id', 'nested.key'], value: 'q', ci: true },
          set: { hit_id: 'tag' },
        },
        {
          // Mutate an indexed property after the lookup index was already built
          id: 'mutate_props',
          kind: 'enrich',
          sources: [{ call: 'M-1' }],
          target: { type: 'SynTarget', lookup: 'code', value: 'old_code', ci: false },
          set: { code: 'new_code', tags: 'new_tags' },
        },
        {
          // Create a new object and merge-update an existing object after the index was built
          id: 'late_objects',
          kind: 'object',
          sources: [{ call: 'T-LATE' }],
          id_expr: 'id',
          mutable_ids: { alt_id: 'alt_id' },
          properties: { code: 'code', tags: 'tags', fallback: 'fallback', nested: 'nested' },
        },
        {
          id: 'probe_after_mutation',
          kind: 'enrich',
          sources: [{ call: 'P-2' }],
          target: { type: 'SynTarget', lookup: ['code', 'tags', 'alt_id'], value: 'q', ci: true },
          set: { hit2: 'tag' },
        },
      ],
    },
  }

  const page = (call_id, payload) => ({
    provider: 'syn',
    call_id,
    endpoint: `https://syn.test/${call_id}`,
    request_params: {},
    collected_at: '2026-01-01T00:00:00Z',
    __file: `syn/${call_id}.json`,
    payload,
  })

  const pages = [
    page('T-INIT', [
      { id: 't1', alt_id: 'ALT-ONE', code: 'Alpha', tags: ['dup', 'dup', 'solo'], fallback: 'fb1', nested: { key: 'NK-1' } },
      { id: 't2', alt_id: 'ALT-TWO', code: 'DupCode', tags: ['shared'], fallback: 'fb2', nested: { key: 'NK-2' } },
      { id: 't3', alt_id: 'ALT-THREE', code: 'DupCode', tags: ['shared'], fallback: 'fb3', nested: { key: 'NK-3' } },
      { id: 't4', alt_id: 'ALT-FOUR', code: 'OnlyCode', tags: ['beta'], fallback: 'fb-unique', nested: { key: 'NK-4' } },
    ]),
    page('P-1', [
      { q: 'Alpha', tag: 'single-exact' },           // single hit on 1st field
      { q: 'alpha', tag: 'case-miss' },              // ci:false misses
      { q: 'DupCode', tag: 'ambiguous-stop' },       // >1 hits on 1st field -> undefined (does not try fallback)
      { q: 'fb-unique', tag: 'second-field-hit' },   // 0 hits on 1st field -> hits 2nd field (t4)
    ]),
    page('P-CI', [
      { q: 'alpha', tag: 'ci-hit' },                 // ci:true hits t1
      { q: 'dupcode', tag: 'ci-ambiguous' },         // ci:true ambiguous on t2,t3 -> undefined
    ]),
    page('P-ARR', [
      { q: 'dup', tag: 'dedup-same-obj' },           // ['dup','dup'] on t1 still counts once -> hits t1
      { q: 'shared', tag: 'arr-ambiguous' },         // t2 & t3 both have 'shared' -> undefined
    ]),
    page('P-ID', [
      { q: 'alt-one', tag: 'ident-ci-hit' },         // matches identifiers.alt_id on t1
      { q: 'nk-4', tag: 'nested-ci-hit' },           // 0 hits on alt_id -> matches properties.nested.key on t4
    ]),
    page('M-1', [
      { old_code: 'OnlyCode', new_code: 'RenamedCode', new_tags: ['after-tag', 'after-tag'] },
    ]),
    page('T-LATE', [
      { id: 't5', alt_id: 'ALT-FIVE', code: 'LateCode', tags: ['late-tag'], fallback: 'fb5', nested: { key: 'NK-5' } },
      { id: 't1', alt_id: 'ALT-ONE-UPDATED', code: 'Alpha', tags: ['dup', 'solo'], fallback: 'fb1', nested: { key: 'NK-1' } },
    ]),
    page('P-2', [
      { q: 'OnlyCode', tag: 'old-code-gone' },          // t4 renamed -> must NOT hit
      { q: 'renamedcode', tag: 'new-code-hit' },        // t4 new code -> hits t4
      { q: 'after-tag', tag: 'new-array-hit' },         // t4 new array -> hits t4 (deduped)
      { q: 'latecode', tag: 'late-obj-hit' },           // t5 created after index build -> hits t5
      { q: 'alt-one-updated', tag: 'merged-id-hit' },   // t1 mutable_id updated -> hits t1
    ]),
  ]

  const config = {
    providers: {
      syn: {
        order: [
          'SynTarget.initial',
          'SynTarget.probe_before_mutation',
          'SynTarget.probe_ci',
          'SynTarget.probe_array',
          'SynTarget.probe_ident_and_nested',
          'SynTarget.mutate_props',
          'SynTarget.late_objects',
          'SynTarget.probe_after_mutation',
        ],
      },
    },
  }

  runProfileRules({
    root: '.',
    pages,
    profiles: [targetProfile],
    config,
    objects,
    pending,
    report,
    evalExpr,
    evalCond,
    present,
    getPath,
    emitRecord,
    objectKey,
    identityOf: () => null,
    canonType,
    resolveTarget: () => ({ status: 'unresolved' }),
    addRelation,
    enforcedOf: () => ({}),
    scrub: v => v,
    sha: s => s,
    stable,
    sfId18: s => s,
    keysByTypeProvider,
  })

  // Verify enrich outcomes
  assert.equal(objects.get('syn:syn:SynTarget:t1').canonical.properties.hit1, 'single-exact')
  assert.equal(objects.get('syn:syn:SynTarget:t1').canonical.properties.hit_ci, 'ci-hit')
  assert.equal(objects.get('syn:syn:SynTarget:t1').canonical.properties.hit_arr, 'dedup-same-obj')
  assert.equal(objects.get('syn:syn:SynTarget:t1').canonical.properties.hit_id, 'ident-ci-hit')
  assert.equal(objects.get('syn:syn:SynTarget:t1').canonical.properties.hit2, 'merged-id-hit')

  assert.equal(objects.get('syn:syn:SynTarget:t2').canonical.properties.hit1, undefined)
  assert.equal(objects.get('syn:syn:SynTarget:t3').canonical.properties.hit1, undefined)
  assert.equal(objects.get('syn:syn:SynTarget:t2').canonical.properties.hit_ci, undefined)
  assert.equal(objects.get('syn:syn:SynTarget:t2').canonical.properties.hit_arr, undefined)

  assert.equal(objects.get('syn:syn:SynTarget:t4').canonical.properties.hit1, 'second-field-hit')
  assert.equal(objects.get('syn:syn:SynTarget:t4').canonical.properties.hit_id, 'nested-ci-hit')
  assert.equal(objects.get('syn:syn:SynTarget:t4').canonical.properties.code, 'RenamedCode')
  // Both 'new-code-hit' and 'new-array-hit' resolved to t4 (last write wins)
  assert.equal(objects.get('syn:syn:SynTarget:t4').canonical.properties.hit2, 'new-array-hit')
  assert.equal(objects.get('syn:syn:SynTarget:t5').canonical.properties.hit2, 'late-obj-hit')

  // Verify unresolved tallies match scan oracle expectations
  assert.equal(report.relation_rules.enrich['syn/target.yaml#probe_before_mutation'].unresolved, 2) // case-miss, ambiguous-stop
  assert.equal(report.relation_rules.enrich['syn/target.yaml#probe_ci'].unresolved, 1)              // ci-ambiguous
  assert.equal(report.relation_rules.enrich['syn/target.yaml#probe_array'].unresolved, 1)           // arr-ambiguous
  assert.equal(report.relation_rules.enrich['syn/target.yaml#probe_after_mutation'].unresolved, 1)  // old-code-gone

  // Cross-check final state against full-scan oracle across all lookup cases
  const checks = [
    [['code', 'fallback'], 'Alpha', false],
    [['code', 'fallback'], 'alpha', false],
    [['code'], 'alpha', true],
    [['code', 'fallback'], 'DupCode', false],
    [['code'], 'dupcode', true],
    [['code', 'fallback'], 'fb-unique', false],
    [['tags'], 'dup', false],
    [['tags'], 'shared', false],
    [['tags'], 'after-tag', false],
    [['code'], 'OnlyCode', false],
    [['code'], 'renamedcode', true],
    [['code'], 'latecode', true],
    [['alt_id', 'nested.key'], 'alt-one-updated', true],
    [['alt_id', 'nested.key'], 'nk-4', true],
  ]
  for (const [fields, val, ci] of checks) {
    const expected = scanLookup(objects, 'syn', 'SynTarget', fields, val, ci, getPath)
    // Run a single-step probe against the same objects map via runProfileRules
    const probeReport = { relations_unresolved: [] }
    const probeProfile = {
      file: 'syn/probe.yaml',
      research_provider: 'syn',
      prof: {
        object_type: 'SynProbe',
        runtime_rules: [{
          id: 'check',
          kind: 'enrich',
          sources: [{ call: 'CHK' }],
          target: { type: 'SynTarget', lookup: fields, value: 'v', ci },
          set: { last_probe: 'mark' },
        }],
      },
    }
    const mark = `m:${fields.join(',')}:${val}:${ci}`
    runProfileRules({
      root: '.',
      pages: [page('CHK', [{ v: val, mark }])],
      profiles: [targetProfile, probeProfile],
      config: { providers: { syn: { order: ['SynProbe.check'] } } },
      objects,
      pending: [],
      report: probeReport,
      evalExpr,
      evalCond,
      present,
      getPath,
      emitRecord,
      objectKey,
      identityOf: () => null,
      canonType,
      resolveTarget: () => ({ status: 'unresolved' }),
      addRelation,
      enforcedOf: () => ({}),
      scrub: v => v,
      sha: s => s,
      stable,
      sfId18: s => s,
      keysByTypeProvider,
    })
    const actual = [...objects.values()].find(o => o.canonical.properties.last_probe === mark)?.fixture_key
    assert.equal(actual, expected, `lookup(${JSON.stringify(fields)}, ${JSON.stringify(val)}, ci=${ci})`)
  }
})
