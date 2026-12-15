CREATE TABLE `ieum_artifact` (
	`owner` text NOT NULL,
	`project_id` integer NOT NULL,
	`version` integer NOT NULL,
	`artifact_id` integer NOT NULL,
	`input_version` integer NOT NULL,
	`template` text NOT NULL,
	`format` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`object_key` text NOT NULL,
	PRIMARY KEY(`owner`, `project_id`, `artifact_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_artifact_object_key_unique` ON `ieum_artifact` (`object_key`);--> statement-breakpoint
CREATE TABLE `ieum_approval` (
	`owner` text NOT NULL,
	`project_id` integer NOT NULL,
	`version` integer NOT NULL,
	`digest` text NOT NULL,
	`decision` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`owner`, `project_id`, `version`)
);
--> statement-breakpoint
CREATE TABLE `ieum_event` (
	`owner` text NOT NULL,
	`project_id` integer NOT NULL,
	`version` integer NOT NULL,
	`request_id` text NOT NULL,
	`signature` text NOT NULL,
	`action` text NOT NULL,
	`role` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`owner`, `project_id`, `version`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_event_replay` ON `ieum_event` (`owner`,`role`,`request_id`);--> statement-breakpoint
CREATE TABLE `ieum_project` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`request_id` text NOT NULL,
	`version` integer NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`body` text NOT NULL,
	`change_id` text NOT NULL,
	`updated` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_project_change_id_unique` ON `ieum_project` (`change_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_project_request` ON `ieum_project` (`owner`,`request_id`);--> statement-breakpoint
CREATE INDEX `ieum_project_list` ON `ieum_project` (`owner`,`updated`);--> statement-breakpoint
CREATE TABLE `ieum_revision` (
	`owner` text NOT NULL,
	`project_id` integer NOT NULL,
	`version` integer NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`owner`, `project_id`, `version`)
);
