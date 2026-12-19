-- 휴대폰 웹 알림(발신 키·기기별 구독·이미 알린 요청·마지막 알림 문구)과 비서별 사용량.
CREATE TABLE `ieum_push_key` (`id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1), `public_key` text NOT NULL, `private_jwk` text NOT NULL, `created` integer NOT NULL);--> statement-breakpoint
CREATE TABLE `ieum_push_sub` (`owner` text NOT NULL, `endpoint_hash` text NOT NULL, `endpoint` text NOT NULL, `roles` text NOT NULL, `label` text, `created` integer NOT NULL, `last_ok` integer, `fails` integer DEFAULT 0 NOT NULL, PRIMARY KEY(`owner`, `endpoint_hash`));--> statement-breakpoint
CREATE TABLE `ieum_push_sent` (`owner` text NOT NULL, `event_key` text NOT NULL, `at` integer NOT NULL, PRIMARY KEY(`owner`, `event_key`));--> statement-breakpoint
CREATE TABLE `ieum_push_note` (`owner` text PRIMARY KEY NOT NULL, `title` text, `body` text, `at` integer);
--> statement-breakpoint
-- 비서별 사용량(일별, 한국 시간): 확인 실행 수 · 그중 할 일이 있던 수 · 처리(제출·발언) 수. 35일 보관.
CREATE TABLE `ieum_role_usage` (`owner` text NOT NULL, `role` text NOT NULL, `day` text NOT NULL, `checks` integer DEFAULT 0 NOT NULL, `ready` integer DEFAULT 0 NOT NULL, `done` integer DEFAULT 0 NOT NULL, `last_check` integer, PRIMARY KEY(`owner`, `role`, `day`));
