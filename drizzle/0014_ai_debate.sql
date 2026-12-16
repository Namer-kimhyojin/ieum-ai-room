CREATE TABLE `ieum_debate_file` (
	`file_id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`debate_id` integer NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`upload_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`object_key` text,
	`extracted` text,
	`notice` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_debate_file_upload_id_unique` ON `ieum_debate_file` (`upload_id`);--> statement-breakpoint
CREATE INDEX `ieum_debate_files` ON `ieum_debate_file` (`owner`,`debate_id`,`file_id`);--> statement-breakpoint
CREATE TABLE `ieum_debate` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`participants` text NOT NULL,
	`turn` text,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`body` text NOT NULL,
	`request_id` text NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_debate_create` ON `ieum_debate` (`owner`,`request_id`);--> statement-breakpoint
CREATE INDEX `ieum_debate_list` ON `ieum_debate` (`owner`,`id`);--> statement-breakpoint
CREATE INDEX `ieum_debate_turn` ON `ieum_debate` (`owner`,`turn`,`updated`);