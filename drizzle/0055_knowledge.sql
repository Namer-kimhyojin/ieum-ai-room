-- 지식 창고. 끝난 업무의 최종 보고(job)와 내가 고른 옵시디언 글(vault)을 쌓아 두고, 새 업무에 가까운 글을 붙인다.
-- ref  업무 번호나 옵시디언 글의 경로 · off  1이면 쓰지 않음(찾기와 새 업무에서 빠짐) · at  글이 생긴 때
-- 예) #5 봄 축제 홍보 문구 → source 'job', ref '5' / 포항/이차전지 현황.md → source 'vault', ref '포항/이차전지 현황.md'
CREATE TABLE IF NOT EXISTS ieum_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  source TEXT NOT NULL,
  ref TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  off INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_knowledge_ref ON ieum_knowledge (owner, source, ref);
--> statement-breakpoint
-- 새 업무에 붙인 글. 업무마다 한 번만 찾아 적어 두므로 비서가 모두 같은 글을 본다. note_id 0은 '찾아봤지만 붙일 글이 없음'.
-- part  그 글에서 가장 가까운 대목의 차례(0부터)
-- 예) #9 가을 축제 홍보 문구 ← 지식 3번 글의 둘째 대목 → (9, 3, 1)
CREATE TABLE IF NOT EXISTS ieum_knowledge_use (
  owner TEXT NOT NULL,
  job_id INTEGER NOT NULL,
  note_id INTEGER NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (owner, job_id, note_id)
);
