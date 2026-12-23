-- 원드라이브 연결(개인 계정 · '앱/이음' 폴더만). 구글용 ieum_drive와 같은 칸이고, 비밀은 모두 암호화해 둔다.
CREATE TABLE IF NOT EXISTS ieum_onedrive (
  owner TEXT PRIMARY KEY NOT NULL,
  state_hash TEXT,
  state_until INTEGER,
  verifier TEXT,
  token_box TEXT,
  client_box TEXT,
  connected_at INTEGER
);
