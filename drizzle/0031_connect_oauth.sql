-- 범용 MCP 연결: 동적 등록 클라이언트와 역할별 연결(소유자·역할에 묶인 토큰).
CREATE TABLE IF NOT EXISTS ieum_connect_client (
  client_id TEXT PRIMARY KEY,
  secret_hash TEXT,
  auth_method TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  redirect_uris TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ieum_connect_grant (
  request_hash TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  role TEXT,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scope TEXT NOT NULL,
  state TEXT,
  challenge TEXT NOT NULL,
  pending_until INTEGER NOT NULL,
  code_hash TEXT UNIQUE,
  access_hash TEXT UNIQUE,
  family_hash TEXT,
  refresh_hash TEXT UNIQUE,
  access_until INTEGER,
  issued INTEGER,
  refreshed INTEGER,
  seen INTEGER
);
CREATE INDEX IF NOT EXISTS ieum_connect_grant_owner ON ieum_connect_grant(owner, role);
CREATE INDEX IF NOT EXISTS ieum_connect_grant_family ON ieum_connect_grant(family_hash);
