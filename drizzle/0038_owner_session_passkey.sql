-- 로그인 세션에 사용한 패스키 기록: 패스키를 삭제하면 그 패스키로 로그인한 세션도 함께 끊는다
-- 이전 세션은 비어 있음(삭제 시 자동으로 끊기지 않으므로 보안 화면에서 직접 끊기)
ALTER TABLE ieum_owner_session ADD COLUMN passkey TEXT;
