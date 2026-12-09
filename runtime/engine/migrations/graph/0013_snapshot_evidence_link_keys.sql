-- 객체 상세가 증거 연결을 끝점 키로 찾는다(#95). 전에는 detail 의 JSON 을 행마다 풀어 표 전체를 훑었다
CREATE INDEX IF NOT EXISTS idx_snap_evidence_links_from_key ON snap_evidence_links(snapshot_id, from_key);
CREATE INDEX IF NOT EXISTS idx_snap_evidence_links_to_key ON snap_evidence_links(snapshot_id, to_key);
