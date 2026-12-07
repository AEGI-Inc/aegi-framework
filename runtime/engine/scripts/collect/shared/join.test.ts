import test from 'node:test'
import assert from 'node:assert/strict'
import { runJoin, type Crosswalk } from './join'

type MatchObject = Parameters<typeof runJoin>[1][string]

test('runJoin handles >200k unjoined items without stack overflow', () => {
  const count = 205_000
  const objects: Record<string, MatchObject> = {}
  for (let i = 0; i < count; i++) {
    const k = `okta:User:u${i}`
    objects[k] = { k, p: 'okta', t: 'User', props: {} }
  }
  const cw = {
    kinds: { test_kind: { same: 'exact' } },
    fields: [
      { kind: 'test_kind', side: 'a', provider: 'okta', object_type: 'User', path: 'properties.email', pointer: true },
    ],
  } as unknown as Crosswalk
  const res = runJoin(cw, objects, [])
  assert.equal(res.unjoined.length, count)
})
