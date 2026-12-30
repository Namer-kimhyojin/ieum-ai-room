-- 저장소 사용량과 5분 점검 기록.
-- ieum_storage_day: 서버가 하루(UTC) 동안 읽고 쓴 줄 수. 무료 요금의 하루 한도(읽기 500만 줄)에 얼마나 가까운지 보이려고 적는다.
-- ieum_beat: 5분 점검이 마지막으로 돈 때. 멈췄을 때 소유자가 알 수 있게 한다.
-- 예) ('2026-12-30', 4100000, 9000, 110000) → 화면에 “오늘 저장소 82% 사용” · ('cron', 1798770000, NULL) → “5분 점검 · 3분 전”
CREATE TABLE IF NOT EXISTS ieum_storage_day (
  day TEXT PRIMARY KEY,
  reads INTEGER NOT NULL DEFAULT 0,
  writes INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_beat (
  name TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  note TEXT
);
