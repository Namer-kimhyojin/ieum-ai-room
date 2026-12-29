-- 잠자는 연결. PC 연결 도구가 선을 걸어 둔 채 조회한 마지막 시각(없으면 NULL).
-- 선이 붙어 있는 PC는 일이 생기면 바로 알림을 받으므로 30분마다만 확인한다. 그동안 늦었다고 보지 않으려고 적어 둔다.
-- 예) 뮤즈를 맡은 PC가 14:00에 선을 건 채 조회 → line 14:00 → 14:25에 조회가 없어도 늦음이 아님
ALTER TABLE ieum_rest_poll ADD COLUMN line INTEGER;
ALTER TABLE ieum_role_key ADD COLUMN line INTEGER;
