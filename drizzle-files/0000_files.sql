-- 파일 저장소 (R2 대신 D1). 바인딩 FILES 전용 데이터베이스에 적용합니다.
CREATE TABLE IF NOT EXISTS ieum_object (
  key TEXT PRIMARY KEY NOT NULL,
  size INTEGER NOT NULL,
  parts INTEGER NOT NULL,
  token TEXT NOT NULL,
  created INTEGER NOT NULL,
  committed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ieum_object_part (
  key TEXT NOT NULL,
  part INTEGER NOT NULL,
  token TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (key, part)
);
