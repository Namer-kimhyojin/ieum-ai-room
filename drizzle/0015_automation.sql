CREATE TABLE `ieum_checkin` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`via` text NOT NULL,
	`scheduled` integer NOT NULL,
	`ready` integer NOT NULL,
	`revision` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_checkin_series` ON `ieum_checkin` (`owner`,`role`,`kind`,`id`);