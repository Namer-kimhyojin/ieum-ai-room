CREATE TABLE `ieum_rest_native` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`last_test` integer,
	`last_poll` integer,
	`previous_poll` integer,
	`polls` integer DEFAULT 0 NOT NULL,
	`last_ready` integer,
	PRIMARY KEY(`owner`, `role`)
);
