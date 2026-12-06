-- 위협 심각도 칸 삭제 (2026-12-04 결정, docs/spec/AEGI_THREAT_JUDGMENT_V2.md 「맞춤 심각도 재료」)
-- AEGI 는 위협에 등급을 매기지 않는다. 기업이 세운 규칙이 detail 의 사실값(entries, extent)으로 정한다.
-- 칸을 지우려면 그 칸을 쓰는 색인과 뷰를 먼저 지운다. graph_findings 뷰는 severity 없이 다시 만든다.
-- snap_expected_findings 의 severity 도 지운다(2026-11-13 부터 행을 쓰지 않는 옛 정답지 표). 0003 은 이력으로 둔다.
DROP VIEW IF EXISTS graph_findings;
DROP INDEX IF EXISTS idx_sfind_severity;
ALTER TABLE snap_findings DROP COLUMN severity;
ALTER TABLE snap_expected_findings DROP COLUMN severity;
CREATE VIEW IF NOT EXISTS graph_findings AS
  SELECT f.id, f.rule_id, f.category, f.status, f.target_keys, f.path_json, f.detail, h.updated_at
  FROM snap_findings f JOIN graph_head h ON h.name = 'current' AND f.snapshot_id = h.snapshot_id;
