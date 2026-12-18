-- PC 연결 도구(ieum-connect) 원격 관리: 기기 보고, 협업실 명령(일시 중지·다시 시작·지금 확인·연결 해제), 실행 기록
-- host·version·cli는 PC가 보낸 표시용 값(신뢰하지 않음). 키·작업 내용·출력은 저장하지 않는다
CREATE TABLE IF NOT EXISTS ieum_connect_device (
  owner TEXT NOT NULL,
  device TEXT NOT NULL,
  host TEXT,
  version TEXT,
  roles TEXT NOT NULL DEFAULT '[]',
  cli TEXT NOT NULL DEFAULT '{}',
  paused INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  ip_hash TEXT,
  country TEXT,
  -- keys: 이 PC가 보고 인증에 쓴 역할별 조회 키 revision. 연결 해제 때 이 PC의 키만 폐기하는 근거
  keys TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (owner, device)
);
--> statement-breakpoint
-- keys: 연결 해제 명령을 만든 때의 역할별 조회 키 revision. 그 뒤 새로 받은 키는 지우지 않는다
CREATE TABLE IF NOT EXISTS ieum_connect_command (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  device TEXT NOT NULL,
  type TEXT NOT NULL,
  roles TEXT,
  keys TEXT,
  created INTEGER NOT NULL,
  acked INTEGER,
  revoked INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_connect_command_device ON ieum_connect_command(owner, device, created);
--> statement-breakpoint
-- 실행 기록: 기기당 최근 200건·30일
CREATE TABLE IF NOT EXISTS ieum_connect_run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  device TEXT NOT NULL,
  role TEXT NOT NULL,
  at INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_connect_run_once ON ieum_connect_run(owner, device, role, at);
--> statement-breakpoint
-- 서버 자동 실행(PC 없이): 역할별 켜기·끄기와 실행 기록(역할당 최근 20건)
CREATE TABLE IF NOT EXISTS ieum_autorun (
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (owner, role)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_autorun_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  at INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_autorun_log_role ON ieum_autorun_log(owner, role, at);
