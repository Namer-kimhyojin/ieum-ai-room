CREATE TABLE `ieum_step_read` (
	`owner` text NOT NULL,
	`project_id` integer NOT NULL,
	`step_id` text NOT NULL,
	`binding` text NOT NULL,
	`generation` integer NOT NULL,
	`version` integer NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`owner`, `project_id`, `step_id`)
);
--> statement-breakpoint
ALTER TABLE `ieum_duet_oauth` ADD `refreshed` integer;