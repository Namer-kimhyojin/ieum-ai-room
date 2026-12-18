-- 비서별 사용 켜기·끄기. 행이 없으면 켜짐. enabled=0이면 배정·토론 후보에서 빠지고 자동 실행이 멈추며 이음 접근이 막힌다.
-- 연결 정보(키·승인)는 지우지 않으므로 다시 켜면 바로 쓴다. 피클은 협업 중심이라 끌 수 없다.
CREATE TABLE IF NOT EXISTS ieum_role_switch (
  owner TEXT NOT NULL,
  role TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL,
  PRIMARY KEY (owner, role)
);
--> statement-breakpoint
-- 토론 자료를 올린 쪽. NULL이면 소유자, 역할 이름이면 그 비서가 file_add로 등록한 자료.
ALTER TABLE ieum_debate_file ADD COLUMN added_by TEXT;
