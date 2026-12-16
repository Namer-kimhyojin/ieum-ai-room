CREATE TABLE `ieum_guidance` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`via` text NOT NULL,
	`revision` text NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `role`, `via`)
);
