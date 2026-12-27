-- 늦은 일을 챙긴 기록. 이음(system)·피클(pickle)·나(owner)가 다시 부르거나 담당을 바꾼 일을 한 줄씩 적는다.
-- scope  job 업무 · plan 배정 요청 · room 협업실 전체. item_id는 업무나 배정 요청 번호(협업실은 0)
-- kind   start 기준 번호(이 번호보다 큰 것만 챙긴다) · nudge 다시 부름 · hand 넘김 · undo 되돌림 · assign 대신 배정 · late 넘긴 뒤 온 글 · ask 나에게 물음 · wait 쉰 구간
-- role 늦은 비서 · target 새 담당 · body 되돌리기용 사본이나 쉰 구간(JSON) · event_key 같은 일을 두 번 적지 않게 하는 열쇠
-- 예) #41에서 듀엣이 2시간 넘게 답이 없음 → nudge:job:41:duet:<맡은 시각>:1 한 줄
CREATE TABLE IF NOT EXISTS ieum_manage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  scope TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  role TEXT,
  target TEXT,
  actor TEXT NOT NULL,
  reason TEXT,
  body TEXT,
  event_key TEXT NOT NULL,
  at INTEGER NOT NULL,
  undone_at INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_manage_event ON ieum_manage(owner, event_key);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_manage_item ON ieum_manage(owner, scope, item_id, at);
