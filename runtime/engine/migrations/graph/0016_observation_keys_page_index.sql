-- 게시 검증(snapshot.ts verifySnapshotFingerprints, verifySnapshotRows)은 표마다 ord 차례로 쪽을 나눠 id 를 읽는다. 색인이 없으면 쪽마다 스냅샷의 모든 행을 정렬한다.
-- 0011 이 만든 다른 표의 쪽 색인과 같은 것이다(이 표는 0012 에서 생겨 빠져 있었다)
CREATE INDEX IF NOT EXISTS idx_snap_observation_keys_page ON snap_observation_keys(snapshot_id, ord);
