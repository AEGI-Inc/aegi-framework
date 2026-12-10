-- 게시 접근 표 v2 (#164 2단계, engine src/detection/threat/accessV2.ts)
-- 사람 × 대상 표 대신 보유 주체 단위로 싣고 사람 줄과 대상 줄은 서버가 물을 때 푼다. 모두 snapshot_id 로 가른다.
-- holder 는 보유 주체 키(역할에서 빠진 구성원을 거친 변형은 키 뒤에 \u0001 과 번호가 붙는다. 뜻을 읽지 않는 식별자로만 쓴다)

-- 보유 주체 × 대상의 직접 수준. direct: 확정과 모름 근거 전부, sure: 확정만. 쌍은 [읽기, 쓰기(2)/관리(3)]
CREATE TABLE IF NOT EXISTS snap_access_holders (
  snapshot_id TEXT NOT NULL,
  holder      TEXT NOT NULL,
  target      TEXT NOT NULL,
  direct_r    INTEGER NOT NULL,
  direct_w    INTEGER NOT NULL,
  sure_r      INTEGER NOT NULL,
  sure_w      INTEGER NOT NULL,
  PRIMARY KEY (snapshot_id, holder, target)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_saholders_target ON snap_access_holders(snapshot_id, target, holder);

-- 사람(대표 계정 키)의 계정이 소속으로 닿은 보유 주체. ord 는 사람 안의 닿은 차례
CREATE TABLE IF NOT EXISTS snap_access_members (
  snapshot_id TEXT NOT NULL,
  person      TEXT NOT NULL,
  ord         INTEGER NOT NULL,
  account     TEXT NOT NULL,
  holder      TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, person, ord)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_samembers_holder ON snap_access_members(snapshot_id, holder, person);

-- 보유 주체로 만들 수 없는 값(파생 접근, 연동 지점, 신규 권한)이 있는 사람 × 대상. detail: JSON
CREATE TABLE IF NOT EXISTS snap_access_exceptions (
  snapshot_id TEXT NOT NULL,
  person      TEXT NOT NULL,
  target      TEXT NOT NULL,
  detail      TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, person, target)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_saexceptions_target ON snap_access_exceptions(snapshot_id, target, person);
