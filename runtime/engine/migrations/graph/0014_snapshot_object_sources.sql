-- 객체 출처 기록(canonical.source.observations)을 객체 행에서 빼서 따로 둔다(#133).
-- 이 표가 생기기 전에 게시한 스냅샷은 행이 없다(graph_snapshots.counts 에 snap_object_sources 가 없다). 그런 스냅샷은 조회 쪽이 옛 방식으로 읽는다.
CREATE TABLE IF NOT EXISTS snap_object_sources (
  snapshot_id  TEXT NOT NULL,
  object_key   TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  provider     TEXT,
  api          TEXT,
  call_id      TEXT,
  params_json  TEXT,
  record       TEXT,
  collected_at TEXT,
  detail       TEXT,
  PRIMARY KEY (snapshot_id, object_key, ord)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_sos_provider_collected ON snap_object_sources(snapshot_id, provider, collected_at);
