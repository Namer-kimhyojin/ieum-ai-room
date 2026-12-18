-- PC 연결 도구(ieum-connect) 코드 연결: PC가 요청 → 소유자가 협업 운영에 확인 코드 입력 → 조회 키를 PC로 한 번 전달
CREATE TABLE `ieum_connect_pair` (
  `device` text PRIMARY KEY NOT NULL,
  `code` text NOT NULL,
  `role` text NOT NULL,
  `created` integer NOT NULL,
  `owner` text,
  `token` text,
  `approved` integer
);
CREATE UNIQUE INDEX `ieum_connect_pair_code` ON `ieum_connect_pair` (`code`);
