-- 제미나이 비서: 업무별 결과·출처·파일 열. 기존 행은 비어 있는 채로 둡니다.
ALTER TABLE `ieum_job` ADD `gemini` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `gemini_via` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `gemini_file` integer;
