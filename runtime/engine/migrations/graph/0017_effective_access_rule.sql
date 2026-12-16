-- 실효 접근 색인(dashboard server/snapshotView.ts viewEaIndex)이 쓰는 규칙 이름을 칸으로 둔다(#209).
-- detail 은 압축 BLOB 이라 json_extract 로 읽을 수 없다. 게시 때 detail.source.rule 을 이 칸에 한 번 적는다.
-- 이 칸이 생기기 전에 게시한 행은 비어 있고, 색인은 그 행만 detail 을 풀어 규칙을 읽는다
ALTER TABLE snap_effective_access ADD COLUMN rule TEXT;
