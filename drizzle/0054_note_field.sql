-- 옵시디언 글의 분야를 내가 직접 고른 것. 고르지 않은 업무는 피클이 최종 보고에 적은 분야를 쓰므로 행이 없다.
-- 예) #5 포항시 주요 현황 조사 → '지역·정책'
CREATE TABLE IF NOT EXISTS ieum_note_field (
  owner TEXT NOT NULL,
  job_id INTEGER NOT NULL,
  field TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (owner, job_id)
);
