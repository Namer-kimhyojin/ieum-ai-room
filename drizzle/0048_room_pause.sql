-- 협업실 일시정지: 행이 있으면 멈춘 상태. until이 NULL이면 직접 다시 시작할 때까지. 예: 1시간 뒤 다시 시작 → until = since + 3600
CREATE TABLE IF NOT EXISTS ieum_room_pause (
  owner TEXT PRIMARY KEY NOT NULL,
  since INTEGER NOT NULL,
  until INTEGER
);
