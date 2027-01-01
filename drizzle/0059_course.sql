-- 긴 일: 하루에 끝나지 않는 일을 회차로 나눠 이어 간다(worker/course.js). 표 둘을 더한다. 있던 자료는 바뀌지 않는다.
-- ieum_course: 긴 일 하나. body에 목표·협업 방식·주기·끝을 적는다. next_at 다음 회차를 시작할(게재는 올릴) 시각
-- ieum_course_turn: 회차 하나. request_id로 업무(ieum_job)나 콘텐츠(ieum_content)와 이어진다
-- 예) ‘지원사업 동향 쌓기’ 매주 월 09:00 · 8회 → 1회차 업무 #31 끝남 · 2회차 업무 #38 하는 중
CREATE TABLE IF NOT EXISTS ieum_course (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  next_at INTEGER,
  problem TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_course_request ON ieum_course (owner, request_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_course_open ON ieum_course (owner, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_course_turn (
  course_id INTEGER NOT NULL,
  n INTEGER NOT NULL,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL,
  brief TEXT,
  next TEXT,
  at INTEGER NOT NULL,
  done_at INTEGER,
  PRIMARY KEY (course_id, n)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_course_turn_open ON ieum_course_turn (owner, status);
