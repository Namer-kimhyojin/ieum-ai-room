CREATE TABLE `ieum_dots_event_attempt` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`operation` text NOT NULL,
	`started_ms` integer NOT NULL,
	`code` integer,
	`reason` text NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `operation`)
);
