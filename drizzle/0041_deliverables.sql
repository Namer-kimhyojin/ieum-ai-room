-- 업무함 파일 제작 의뢰(결과물): 업무·배정 요청에 결과물 요청 목록(JSON)과 결과물별 진행 상태
-- deliverables 예: [{"id":1,"kind":"image","format":"png","options":{"ratio":"3:4"},"role":"dots","fallback":false,"reason":"이미지 · 닷츠 추천 — …"}]
ALTER TABLE ieum_job ADD COLUMN deliverables TEXT;
--> statement-breakpoint
ALTER TABLE ieum_plan_request ADD COLUMN deliverables TEXT;
--> statement-breakpoint
-- 상태: requested(요청됨) → accepted(접수됨, eta) → submitted(제출됨: file_id 또는 fallback_text) → confirmed(확인됨) | revision(수정 요청, note=사유) → accepted …
-- uploaded_by: 제출한 쪽(역할 이름 또는 owner=사용자가 대신 올림). revision: 수정 요청 횟수
CREATE TABLE IF NOT EXISTS ieum_deliverable (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  job_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  format TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  eta INTEGER,
  file_id INTEGER,
  fallback_text TEXT,
  uploaded_by TEXT,
  note TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner, job_id, position)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_deliverable_role ON ieum_deliverable(owner, role, status);
--> statement-breakpoint
-- 직접 업로드 주소(/api/v1/files/upload)의 시도 기록: 역할별 속도 제한(10분 10건)에만 씀. 파일 내용·키는 저장하지 않음
CREATE TABLE IF NOT EXISTS ieum_deliverable_upload (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_deliverable_upload_recent ON ieum_deliverable_upload(owner, actor, at);
