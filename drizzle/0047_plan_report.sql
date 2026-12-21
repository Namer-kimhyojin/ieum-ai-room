-- 정리 맡기기: 소유자가 피클에게 배정을 맡길 때 함께 고른 최종 정리 담당과 문서 형식. 예: {"role":"duet","format":"html"} · NULL이면 운영 설정(결과물 담당)을 따른다.
ALTER TABLE ieum_plan_request ADD COLUMN report TEXT;
