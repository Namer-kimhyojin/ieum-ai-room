-- 분야: 내가 정한 분야를 질문으로 펼쳐 깊이 쌓고, 쌓은 지식으로 SNS 글을 쓴다(worker/field.js). 표 둘을 더한다. 있던 자료는 바뀌지 않는다.
-- ieum_field: 분야 하나. body.course 쌓기를 이어 가는 긴 일(ieum_course) 번호
-- ieum_field_ask: 그 분야의 질문 하나와 답. facts 확인된 사실 수 · loose 확인 못 한 수 · view 내 관점 한 줄
-- 예) ‘AI 에이전트를 업무에 쓰기’ → 질문 ‘회의록에 쓰면 몇 시간을 아끼나’ → 지식 창고 #31 · 확인된 사실 5개 → 글 1편
CREATE TABLE IF NOT EXISTS ieum_field (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  name TEXT NOT NULL,
  aim TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_field_request ON ieum_field (owner, request_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_field_ask (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  field_id INTEGER NOT NULL,
  owner TEXT NOT NULL,
  text TEXT NOT NULL,
  why TEXT,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  rank INTEGER NOT NULL,
  note_id INTEGER,
  job_id INTEGER,
  facts INTEGER NOT NULL DEFAULT 0,
  loose INTEGER NOT NULL DEFAULT 0,
  view TEXT,
  parent_id INTEGER,
  tries INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_field_ask_state ON ieum_field_ask (owner, field_id, state);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_field_ask_note ON ieum_field_ask (owner, note_id);
