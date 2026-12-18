-- 보안 강화(기반): 보안 기록, 소유자 세션 만료·본인 재확인, 패스키 이름, 설정 코드 만료,
-- PC 연결 요청자 정보, 연결 자격 만료(기존 자격은 오늘부터 계산해 바로 끊기지 않음)
CREATE TABLE IF NOT EXISTS ieum_security_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  ip_hash TEXT,
  country TEXT,
  asn INTEGER,
  org TEXT,
  ua TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS ieum_security_log_owner ON ieum_security_log(owner, at);
-- 접속 주소는 저장하지 않고, 이 설치 전용 소금으로 만든 HMAC 앞 16자리만 남긴다
CREATE TABLE IF NOT EXISTS ieum_security_salt (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL
);
INSERT OR IGNORE INTO ieum_security_salt(id, salt) VALUES (1, lower(hex(randomblob(32))));
-- 소유자 세션: 미사용 14일·최대 90일. 지금 로그인한 세션은 오늘부터 14일 유지
ALTER TABLE ieum_owner_session ADD COLUMN ua TEXT;
ALTER TABLE ieum_owner_session ADD COLUMN country TEXT;
ALTER TABLE ieum_owner_session ADD COLUMN ip_hash TEXT;
ALTER TABLE ieum_owner_session ADD COLUMN stepup_at INTEGER;
UPDATE ieum_owner_session SET seen = CAST(strftime('%s', 'now') AS INTEGER), expires = CAST(strftime('%s', 'now') AS INTEGER) + 1209600 WHERE expires > CAST(strftime('%s', 'now') AS INTEGER);
ALTER TABLE ieum_passkey ADD COLUMN label TEXT;
-- 설정 코드: 발급 후 24시간. 발급 시각이 없는 예전 코드는 처음 쓴 때부터 24시간
ALTER TABLE ieum_owner ADD COLUMN code_hash TEXT;
ALTER TABLE ieum_owner ADD COLUMN code_seen INTEGER;
-- PC 연결 요청자 정보(확인 화면 표시용, 원본 IP 없음)
ALTER TABLE ieum_connect_pair ADD COLUMN ip_hash TEXT;
ALTER TABLE ieum_connect_pair ADD COLUMN country TEXT;
ALTER TABLE ieum_connect_pair ADD COLUMN asn INTEGER;
ALTER TABLE ieum_connect_pair ADD COLUMN org TEXT;
ALTER TABLE ieum_connect_pair ADD COLUMN ua TEXT;
-- MCP 키·REST 조회 키·비서 브라우저: 60일 동안 안 쓰면 만료
ALTER TABLE ieum_link ADD COLUMN grace INTEGER;
UPDATE ieum_link SET grace = CAST(strftime('%s', 'now') AS INTEGER) WHERE mcp_hash IS NOT NULL OR session IS NOT NULL;
ALTER TABLE ieum_rest_poll ADD COLUMN grace INTEGER;
UPDATE ieum_rest_poll SET grace = CAST(strftime('%s', 'now') AS INTEGER);
-- 앱 연결 refresh 토큰: 최대 90일·미사용 30일
ALTER TABLE ieum_duet_oauth ADD COLUMN refresh_floor INTEGER;
UPDATE ieum_duet_oauth SET refresh_floor = CAST(strftime('%s', 'now') AS INTEGER) WHERE issued IS NOT NULL;
ALTER TABLE ieum_connect_grant ADD COLUMN refresh_floor INTEGER;
UPDATE ieum_connect_grant SET refresh_floor = CAST(strftime('%s', 'now') AS INTEGER) WHERE issued IS NOT NULL;
ALTER TABLE ieum_muse_trial ADD COLUMN refresh_floor INTEGER;
UPDATE ieum_muse_trial SET refresh_floor = CAST(strftime('%s', 'now') AS INTEGER) WHERE issued IS NOT NULL;
ALTER TABLE ieum_muse_work ADD COLUMN refresh_floor INTEGER;
UPDATE ieum_muse_work SET refresh_floor = CAST(strftime('%s', 'now') AS INTEGER) WHERE issued IS NOT NULL;
