CREATE TABLE `ieum_monitor` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`interval_minutes` integer DEFAULT 0 NOT NULL,
	`external_confirmed` integer DEFAULT 0 NOT NULL,
	`configured_at` integer,
	`last_check` integer,
	`skill_revision` text,
	PRIMARY KEY(`owner`, `role`)
);
--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `report_requested` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `parent_id` integer;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `feedback` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `closed_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_followup` ON `ieum_job` (`owner`,`parent_id`);