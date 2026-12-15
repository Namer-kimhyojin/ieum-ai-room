CREATE TABLE `ieum_drive` (
	`owner` text PRIMARY KEY NOT NULL,
	`state_hash` text,
	`state_until` integer,
	`verifier` text,
	`token_box` text,
	`client_box` text,
	`connected_at` integer
);
--> statement-breakpoint
CREATE TABLE `ieum_file` (
	`file_id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`job_id` integer NOT NULL,
	`author` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`kind` text NOT NULL,
	`version` integer NOT NULL,
	`previous_id` integer,
	`roles` text NOT NULL,
	`created_at` integer NOT NULL,
	`sha256` text,
	`object_key` text,
	`drive_url` text,
	`upload_id` text NOT NULL,
	`has_text` integer DEFAULT 0 NOT NULL,
	`notice` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_file_upload_id_unique` ON `ieum_file` (`upload_id`);--> statement-breakpoint
CREATE INDEX `ieum_library_job` ON `ieum_file` (`owner`,`job_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_file_revision` ON `ieum_file` (`owner`,`previous_id`);--> statement-breakpoint
CREATE TABLE `ieum_upload` (
	`upload_id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`author` text NOT NULL,
	`details` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_transfer_expiry` ON `ieum_upload` (`expires`);--> statement-breakpoint
CREATE INDEX `ieum_transfer_owner` ON `ieum_upload` (`owner`,`author`);--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `duet_file` integer;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `muse_file` integer;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `dots_file` integer;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `final_file` integer;