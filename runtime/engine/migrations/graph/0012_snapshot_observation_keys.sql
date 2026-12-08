-- 관찰이 가리키는 객체 키마다 한 행. 객체 상세가 관찰을 찾을 때 snap_observations.detail 전체를 json_each 로 훑지 않고 키로 찾는다.
-- 이 표가 생기기 전에 게시한 스냅샷은 행이 없다(graph_snapshots.counts 에 snap_observation_keys 가 없다). 그런 스냅샷은 조회 쪽이 옛 방식으로 찾는다.
CREATE TABLE IF NOT EXISTS snap_observation_keys (
  snapshot_id    TEXT NOT NULL,
  id             TEXT NOT NULL,
  ord            INTEGER NOT NULL,
  object_key     TEXT NOT NULL,
  observation_id TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, id)
);
CREATE INDEX IF NOT EXISTS idx_sobk_key ON snap_observation_keys(snapshot_id, object_key);
