-- 피클 배정: 사용자가 정한 순차 처리 순서(없으면 피클이 정함)
ALTER TABLE ieum_plan_request ADD COLUMN flow_order TEXT;
