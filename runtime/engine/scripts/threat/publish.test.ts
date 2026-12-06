// 위협 판정 V2 게시 행 시험. snap_findings 에는 V2 위협만 싣는다(0008 migration 의 네 열 포함)
import test from 'node:test'
import assert from 'node:assert/strict'
import { snapshotRows } from '../loader/snapshot.ts'
import type { ComputedSnapshot } from '../loader/engine.ts'
import type { ThreatV2 } from '../../src/detection/threat/contract.ts'

const threat: ThreatV2 = {
  id: 'threat:abc', fingerprint: 'abc', point: 'cmd', target: 'repo', primaryType: '권한 상승', types: ['권한 상승'],
  targets: ['repo'], occurrence: '발생 가능', certainty: '확정', reasons: [], path: { hops: [] }, subjects: [], entries: [{ spot: 'member', need: 'read', effort: 'usual', recorded: false, outside: false }], extent: 'some',
}
const base = { findings: [], threatsV2: [threat], blast: [], aggregates: [], files: { objects: [], relations: [], links: [], observations: [], evidence_links: [] } } as unknown as ComputedSnapshot

test('옛 판정 위협은 싣지 않는다', () => {
  const old = { id: 'old', ruleId: 'AEGI-GENERIC-X', severity: 'high', status: 'open' }
  const t = snapshotRows({ ...base, findings: [old] } as unknown as ComputedSnapshot).snap_findings
  assert.equal(t.rows.length, 1)
  assert.equal(t.rows[0][0], 'threat:abc')
})

test('새 위협 행과 네 열', () => {
  const t = snapshotRows(base).snap_findings
  const row = Object.fromEntries(t.columns.map((c, i) => [c, t.rows[0][i]]))
  assert.equal(row.rule_id, 'threat-v2')
  assert.ok(!('severity' in row))
  assert.equal(row.primary_type, '권한 상승')
  assert.equal(row.types, JSON.stringify(['권한 상승']))
  assert.equal(row.occurrence, '발생 가능')
  assert.equal(row.certainty, '확정')
})

test('derived.json 은 서버 번들 derived 와 같은 칸이고 위협은 V2 행 그대로', async () => {
  const { derivedOf } = await import('../loader/derivedFile.ts')
  const d = derivedOf({ ...base, datasetSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64), files: { ...base.files, manifest: { created_at: '2026-11-13T00:00:00Z' } } } as unknown as ComputedSnapshot)
  assert.deepEqual(Object.keys(d), ['snapshot_id', 'findings', 'blast_radius', 'aggregates'])
  assert.deepEqual(d.findings, [threat])
  assert.ok(!('snap_access_gaps' in snapshotRows(base)))
})
