CREATE TABLE `ieum_rest_poll` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`digest` text NOT NULL,
	`revision` text NOT NULL,
	`issued_at` integer NOT NULL,
	`last_test` integer,
	`last_poll` integer,
	`previous_poll` integer,
	`polls` integer DEFAULT 0 NOT NULL,
	`last_ready` integer,
	PRIMARY KEY(`owner`, `role`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_rest_credential` ON `ieum_rest_poll` (`digest`);