-- 내장 소유자 로그인 (IEUM_AUTH=passkey): 설정 코드 + 패스키
CREATE TABLE IF NOT EXISTS ieum_owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner TEXT NOT NULL,
  used_code TEXT
);
CREATE TABLE IF NOT EXISTS ieum_passkey (
  id TEXT PRIMARY KEY NOT NULL,
  jwk TEXT NOT NULL,
  alg INTEGER NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  last_used INTEGER
);
CREATE TABLE IF NOT EXISTS ieum_owner_challenge (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  challenge TEXT NOT NULL,
  code TEXT,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ieum_owner_session (
  hash TEXT PRIMARY KEY NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ieum_owner_session_expiry ON ieum_owner_session(expires);
