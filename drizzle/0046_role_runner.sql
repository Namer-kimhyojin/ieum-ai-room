-- 비서별 자동 실행 방식(앱 app · 서버 server · PC 연결 도구 pc 중 하나)과 조회 간격(초). 행이 없거나 runner가 NULL이면 아직 고르지 않은 상태(예전처럼 모든 방식 허용).
CREATE TABLE IF NOT EXISTS ieum_role_runner (
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  runner TEXT,
  pc_interval INTEGER,
  server_interval INTEGER,
  updated INTEGER NOT NULL,
  PRIMARY KEY (owner, role)
);
--> statement-breakpoint
-- PC 연결 도구가 보고한 비서별 상태. 예: {"duet":{"state":"error","text":"키 없음 · …"}} · 협업실과 PC 창이 같은 값을 보여 준다.
ALTER TABLE ieum_connect_device ADD COLUMN status TEXT;
