import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { tsImport } from 'tsx/esm/api'
import { runProfileRules } from '../engine/scripts/collect/profile-binding/runner/profile-runtime.mjs'

// GW-10 감사 로그로 객체를 만드는 두 overlay(설치형 트리거, Workspace Studio 흐름)를 작은 원본으로 돌린다
const overlay = name => YAML.parse(readFileSync(fileURLToPath(new URL(`../engine/scripts/collect/profile-binding/overlays/gws/${name}`, import.meta.url)), 'utf8'))

async function run(profileFile, objectType, ruleId, pages) {
  const { evalExpr, evalCond, getPath, present } = await tsImport('../engine/scripts/collect/shared/expr.ts', import.meta.url)
  const objects = new Map()
  const keysByTypeProvider = new Map()
  const relations = []
  const prof = overlay(profileFile)
  const emitRecord = (p, rec, ctx, obs) => {
    const id = evalExpr(p.prof.identity.primary[0].expr, ctx.scope)
    if (!present(id)) return null
    const key = `gws:${p.prof.object_type}:${id}`
    const props = {}
    for (const [k, f] of Object.entries(p.prof.fields ?? {})) {
      const v = evalExpr(f.expr, ctx.scope)
      if (v !== undefined) props[k] = v
    }
    objects.set(key, {
      fixture_key: key,
      canonical: { provider: 'gws', object_type: p.prof.object_type, identifiers: { primary: ['id'], id: { value: id } }, references: {}, properties: props, judged: {}, source: { observations: [obs] } },
      fixture_meta: { display_name: String(id), im_profile: { runtime_id: id, legacy_keys: [] } },
    })
    const tk = `gws|${p.prof.object_type}`
    if (!keysByTypeProvider.has(tk)) keysByTypeProvider.set(tk, [])
    keysByTypeProvider.get(tk).push(key)
    return { key }
  }
  runProfileRules({
    root: '.',
    pages,
    profiles: [{ file: `gws/${profileFile}`, research_provider: 'gws', prof }],
    config: { providers: { gws: { order: [`${objectType}.${ruleId}`] } } },
    objects,
    pending: [],
    report: { relations_unresolved: [] },
    evalExpr,
    evalCond,
    present,
    getPath,
    emitRecord,
    objectKey: (p, comps) => `gws:${p.prof.object_type}:${comps.join('|')}`,
    identityOf: () => null,
    canonType: p => ({ type: p.prof.object_type, basis: null }),
    resolveTarget: () => ({ status: 'unresolved' }),
    addRelation: (_p, type, src, dst) => relations.push({ type, src, dst }),
    enforcedOf: () => ({}),
    scrub: v => v,
    sha: s => s,
    stable: v => JSON.stringify(v),
    sfId18: s => s,
    keysByTypeProvider,
  })
  return [...objects.values()].filter(o => o.canonical.object_type === objectType)
}

const page = (application, items) => ({
  provider: 'gws',
  call_id: 'GW-10',
  endpoint: `https://admin.googleapis.com/admin/reports/v1/activity/users/all/applications/${application}`,
  request_params: { application },
  collected_at: '2026-01-01T00:00:00Z',
  __file: `gws/GW-10-${application}.json`,
  payload: { items },
})

const row = (time, actor, name, params) => ({
  id: { time },
  actor: { email: actor },
  events: [{ name, parameters: Object.entries(params).map(([k, value]) => ({ name: k, value })) }],
})

test('ScriptTrigger: 만든 트리거만 객체가 되고, 같은 id 에 delete_script_trigger 가 있으면 빠진다', async () => {
  const created = (id, time) => row(time, 'Owner@example.test', 'create_script_trigger', {
    script_trigger_id: id, script_trigger_type: 'ON_FORM_SUBMIT', doc_id: `script-${id}`, doc_type: 'script', doc_title: `t-${id}`,
  })
  const objects = await run('new-script-trigger.yaml', 'ScriptTrigger', 'audit', [page('drive', [
    created('kept', '2026-01-01T00:00:00Z'),
    created('gone', '2026-01-01T00:00:00Z'),
    row('2026-01-02T00:00:00Z', 'owner@example.test', 'delete_script_trigger', { script_trigger_id: 'gone' }),
    // 이름이 비슷해도 다른 이벤트는 받지 않는다
    row('2026-01-03T00:00:00Z', 'owner@example.test', 'edit_script_trigger_note', { script_trigger_id: 'other' }),
  ])])
  assert.deepEqual(objects.map(o => o.canonical.identifiers.id.value), ['kept'])
  assert.equal(objects[0].canonical.properties.creator, 'owner@example.test')
  assert.equal(objects[0].canonical.properties.trigger_type, 'ON_FORM_SUBMIT')
})

test('WorkspaceStudioFlow: last_run_at 은 로그 순서와 무관하게 연동 단계의 가장 늦은 시각이다', async () => {
  const step = (time, account) => row(time, 'builder@example.test', 'end_flow_step', {
    flow_id: 'f1', flow_name: 'Flow', step_type: 'action', step_name: 'Post', step_app: 'Slack Connector', integration_account_email: account,
  })
  // Reports API 처럼 최신순으로 넣는다(group_sort 가 행을 시각순으로 맞추고, last_run_at 은 max 라 순서에 기대지 않는다)
  const objects = await run('new-workspace-studio-flow.yaml', 'WorkspaceStudioFlow', 'audit', [page('workspace_studio', [
    step('2026-01-03T00:00:00Z', 'Bot@example.test'),
    step('2026-01-02T00:00:00Z', 'bot@example.test'),
    row('2026-01-01T00:00:00Z', 'builder@example.test', 'create_flow', { flow_id: 'f1', flow_name: 'Flow' }),
  ])])
  assert.equal(objects.length, 1)
  const props = objects[0].canonical.properties
  assert.equal(props.last_run_at, '2026-01-03T00:00:00Z')
  assert.equal(props.creator, 'builder@example.test')
  assert.deepEqual(props.run_accounts_slack, ['bot@example.test'])
})
