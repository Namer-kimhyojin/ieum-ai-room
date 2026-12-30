-- 읽기 줄이기. Cloudflare D1 무료 요금은 하루에 읽는 줄 수가 정해져 있다(500만 줄).
-- 자주 도는 질문이 알림·확인 기록·실행 기록을 통째로 훑지 않도록 찾는 길을 더한다. 자료는 바뀌지 않는다.
-- 예) ‘이 업무를 비서가 본 때’ 한 줄을 찾으려고 알림 345줄을 네 번 훑던 것 → 그 업무의 알림 몇 줄만 읽음
CREATE INDEX IF NOT EXISTS ieum_attention_kind ON ieum_attention (owner, kind);
CREATE INDEX IF NOT EXISTS ieum_attention_item ON ieum_attention (owner, scope, item_id, role);
CREATE INDEX IF NOT EXISTS ieum_attention_came ON ieum_attention (owner, role, at);
CREATE INDEX IF NOT EXISTS ieum_attention_gone ON ieum_attention (owner, role, done);
CREATE INDEX IF NOT EXISTS ieum_connect_run_at ON ieum_connect_run (at);
CREATE INDEX IF NOT EXISTS ieum_connect_run_role ON ieum_connect_run (owner, role, at);
CREATE INDEX IF NOT EXISTS ieum_checkin_role ON ieum_checkin (owner, role, at);
CREATE INDEX IF NOT EXISTS ieum_checkin_kind ON ieum_checkin (owner, kind, role, via, at);
