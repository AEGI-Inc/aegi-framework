-- 위협 위험도와 객체 개인정보 표시 (src/model/threatRisk.ts, src/model/objectSensitivity.ts, server/threatRisk.ts, server/objectSensitivity.ts).
-- 2026-12-04 결정: AEGI 는 심각도를 판단하지 않는다. 기업 보안 담당자가 위협마다 위험도를 고르고 이유를 적는다.
-- 실측 데이터셋(measured, measured-v2)만 여기에 둔다. 합성 데이터셋과 공개 데모는 브라우저에만 저장한다.

-- 위협 하나(지문)에 한 행. 위협 ID 와 제목은 마지막으로 바꿀 때의 것이다. level 'unset' 은 미지정으로 되돌린 것이다
CREATE TABLE IF NOT EXISTS threat_risk (
  dataset      TEXT NOT NULL CHECK (dataset IN ('measured', 'measured-v2')),
  fingerprint  TEXT NOT NULL,
  finding_id   TEXT NOT NULL,
  title        TEXT NOT NULL,
  level        TEXT NOT NULL CHECK (level IN ('critical', 'high', 'medium', 'low', 'unset')),
  reason       TEXT,
  updated_at   TEXT NOT NULL,
  updated_by   TEXT,
  PRIMARY KEY (dataset, fingerprint)
);

-- 이력은 지우지 않고 쌓는다. 시각은 서버가 찍는다
CREATE TABLE IF NOT EXISTS threat_risk_events (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset      TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,
  at           TEXT NOT NULL,
  level        TEXT NOT NULL,
  reason       TEXT,
  actor        TEXT
);

CREATE INDEX IF NOT EXISTS idx_threat_risk_events ON threat_risk_events (dataset, fingerprint, seq);

-- 객체 하나에 한 행. 객체 키는 그래프 객체 키, 메일함은 mail:<계정 키>. 이름과 SaaS 는 마지막으로 바꿀 때의 것이다.
-- 민감정보(sensitive)나 고유식별정보(unique_id)가 1 이면 개인정보(personal)도 1 이다
CREATE TABLE IF NOT EXISTS object_sensitivity (
  dataset      TEXT NOT NULL CHECK (dataset IN ('measured', 'measured-v2')),
  object_key   TEXT NOT NULL,
  name         TEXT NOT NULL,
  provider     TEXT,
  personal     INTEGER NOT NULL CHECK (personal IN (0, 1)),
  sensitive    INTEGER NOT NULL CHECK (sensitive IN (0, 1)),
  unique_id    INTEGER NOT NULL CHECK (unique_id IN (0, 1)),
  updated_at   TEXT NOT NULL,
  updated_by   TEXT,
  PRIMARY KEY (dataset, object_key)
);

CREATE TABLE IF NOT EXISTS object_sensitivity_events (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset      TEXT NOT NULL,
  object_key   TEXT NOT NULL,
  at           TEXT NOT NULL,
  personal     INTEGER NOT NULL,
  sensitive    INTEGER NOT NULL,
  unique_id    INTEGER NOT NULL,
  actor        TEXT
);

CREATE INDEX IF NOT EXISTS idx_object_sensitivity_events ON object_sensitivity_events (dataset, object_key, seq);
