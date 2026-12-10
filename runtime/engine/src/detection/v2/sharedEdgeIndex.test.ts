// 정규화가 간선 색인(EdgeIndex)을 계보와 EA 가 나눠 쓰는 것이 각자 만든 것과 같은지 본다 (#173 7번)
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readDatasetFiles } from '../../../scripts/loader/engine.ts'
import { datasetEffectiveAccess } from '../../../scripts/accessRules/production.ts'
import { buildEvidenceStore, buildGraphStoreV2 } from '../../data/datasetStore.ts'
import { lineageFromDataset } from '../../lineage/build.ts'
import { EdgeIndex } from './engine/edges.ts'
import { runAccessEngine } from './engine/index.ts'

const files = readDatasetFiles(fileURLToPath(new URL('../../../../sample/dataset', import.meta.url)))

test('EA 를 돌린 뒤의 간선 색인이 범용 접근 엔진이 만든 색인과 같다', () => {
  const graph = buildGraphStoreV2(files.objects, files.relations, files.links)
  const evidence = buildEvidenceStore(files.observations, files.evidence_links)
  const old = runAccessEngine({ graph: buildGraphStoreV2(files.objects, files.relations, files.links), evidence: buildEvidenceStore(files.observations, files.evidence_links) }).engine.ix
  const shared = new EdgeIndex(graph, evidence)
  datasetEffectiveAccess(files, { graph, evidenceStore: evidence, index: shared })
  assert.ok(shared.edges.size > 0)
  assert.deepEqual([...shared.edges.values()], [...old.edges.values()])
})

test('색인을 나눠 만든 EA 와 계보가 각자 만든 것과 같다', () => {
  const graph = buildGraphStoreV2(files.objects, files.relations, files.links)
  const evidence = buildEvidenceStore(files.observations, files.evidence_links)
  const index = new EdgeIndex(graph, evidence)
  const lineage = lineageFromDataset(files, index)
  const ea = datasetEffectiveAccess(files, { graph, evidenceStore: evidence, index })
  assert.deepEqual(lineage, lineageFromDataset(files))
  assert.deepEqual(ea, datasetEffectiveAccess(files))
  assert.ok(ea.rows.length > 0)
})
