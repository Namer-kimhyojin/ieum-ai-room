-- 연결·자동 실행 테스트: 소유자·비서·종류(access 이음 연결 · tracking 자동 실행)마다 한 줄. 새로 시작하면 그 줄을 새로 쓴다.
-- 창이나 브라우저를 닫아도 서버가 기다리고, 시작 뒤 처음 온 때(arrived_at)가 until_at 안이면 ok, 아니면 bad로 한 번만 정한다.
-- way 시작할 때의 방식(app·pc·cloud·routine·self), minutes 그 주기, seen_at 결과를 본 때. 기다리는 중(wait)에 seen_at이 있으면 그만둔 테스트다.
-- 예) 피클 매일 08:01 시작 → 다음 날 00:06 도착 → ok, '됐습니다'
CREATE TABLE IF NOT EXISTS ieum_route_test (
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  route TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  until_at INTEGER NOT NULL,
  way TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'wait',
  arrived_at INTEGER,
  result TEXT,
  seen_at INTEGER,
  PRIMARY KEY (owner, role, route)
);
