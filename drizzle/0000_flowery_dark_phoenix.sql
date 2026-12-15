CREATE TABLE `ieum_link` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`invite` text,
	`until_at` integer,
	`session` text,
	`expires` integer,
	`seen` integer,
	PRIMARY KEY(`owner`, `role`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_link_invite_unique` ON `ieum_link` (`invite`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_link_session_unique` ON `ieum_link` (`session`);--> statement-breakpoint
CREATE TABLE `ieum_job` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`source` text NOT NULL,
	`request_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`roles` text NOT NULL,
	`duet` text,
	`muse` text,
	`dots` text,
	`final` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unique_request` ON `ieum_job` (`owner`,`request_id`);