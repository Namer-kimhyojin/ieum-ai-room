-- 닷츠 Cloudflare 클라우드 실행(선택): 소유자별 켜기·모델·최근 실행 기록.
CREATE TABLE IF NOT EXISTS ieum_dots_cloud (
  owner TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  updated INTEGER,
  last_check INTEGER,
  last_run INTEGER,
  last_result TEXT,
  last_ok INTEGER,
  runs INTEGER NOT NULL DEFAULT 0
);
