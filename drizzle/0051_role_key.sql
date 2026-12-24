-- 비서 키를 쓰는 곳마다 따로 둔다. 앱에 넣는 조회 키(kind='rest')와 PC 연결 도구의 업무 키(kind='mcp').
-- 멈춘 키는 90일 동안 '언제 왜 멈췄는지'만 남긴다. 키 원문은 저장하지 않는다. 새 표만 더한다.
CREATE TABLE IF NOT EXISTS ieum_role_key (
  digest TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision TEXT,
  issued_at INTEGER NOT NULL,
  last_test INTEGER,
  last_poll INTEGER,
  previous_poll INTEGER,
  polls INTEGER NOT NULL DEFAULT 0,
  last_ready INTEGER,
  grace INTEGER,
  seen INTEGER,
  retired_at INTEGER,
  retired_by TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_role_key_live ON ieum_role_key (owner, role, kind) WHERE retired_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_role_key_owner ON ieum_role_key (owner, retired_at);
