CREATE TABLE `ieum_cycle` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`at` integer NOT NULL,
	`via` text NOT NULL,
	`ready` integer NOT NULL,
	`compiled` integer NOT NULL,
	`finalized` integer NOT NULL,
	`failed` integer NOT NULL,
	`recovered` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_cycle_recent` ON `ieum_cycle` (`owner`,`id`);--> statement-breakpoint
CREATE TABLE `ieum_auto_output` (
	`owner` text NOT NULL,
	`scope` text NOT NULL,
	`item_id` integer NOT NULL,
	`digest` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`generated` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`due` integer,
	`artifact` text,
	`bytes` integer,
	`checksum` text,
	`touched` integer NOT NULL,
	PRIMARY KEY(`owner`, `scope`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `ieum_policy` (
	`owner` text PRIMARY KEY NOT NULL,
	`settings` text NOT NULL,
	`revision` text NOT NULL,
	`changed` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ieum_progress` (
	`owner` text NOT NULL,
	`scope` text NOT NULL,
	`item_id` integer NOT NULL,
	`role` text NOT NULL,
	`stage` text NOT NULL,
	`at` integer NOT NULL,
	`via` text NOT NULL,
	PRIMARY KEY(`owner`, `scope`, `item_id`, `role`, `stage`)
);
--> statement-breakpoint
CREATE TABLE `ieum_claude_delivery` (
	`owner` text NOT NULL,
	`event_id` text NOT NULL,
	`binding` text NOT NULL,
	`batch` text NOT NULL,
	`attempts` integer NOT NULL,
	`due` integer,
	`status` text NOT NULL,
	`updated` integer NOT NULL,
	PRIMARY KEY(`owner`, `event_id`)
);
--> statement-breakpoint
CREATE INDEX `ieum_claude_recent` ON `ieum_claude_delivery` (`owner`,`updated`);--> statement-breakpoint
CREATE TABLE `ieum_claude_wake` (
	`owner` text PRIMARY KEY NOT NULL,
	`binding` text NOT NULL,
	`box` text NOT NULL,
	`created` integer NOT NULL
);
