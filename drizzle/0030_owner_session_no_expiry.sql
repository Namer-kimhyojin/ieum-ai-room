-- 소유자 로그인 세션: 만료 없음 (로그아웃할 때까지 유지). 쿠키는 사용할 때마다 자동 연장.
ALTER TABLE ieum_owner_session ADD COLUMN seen INTEGER;
UPDATE ieum_owner_session SET expires = 253402300799, seen = created;
