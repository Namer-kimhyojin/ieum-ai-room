-- 피클 배정: 업무별 사용자 요청 사항과 역할별 지시, 소유자가 피클에게 맡긴 배정 요청.
ALTER TABLE ieum_job ADD COLUMN directive TEXT;
ALTER TABLE ieum_job ADD COLUMN tasks TEXT;
CREATE TABLE IF NOT EXISTS ieum_plan_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  directive TEXT,
  roles TEXT NOT NULL,
  roles_locked INTEGER NOT NULL DEFAULT 0,
  workflow TEXT,
  delay_minutes INTEGER,
  dispatch INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  job_id INTEGER,
  cancelled_at INTEGER,
  UNIQUE(owner, request_id)
);
