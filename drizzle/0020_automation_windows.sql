CREATE TABLE `ieum_automation_window` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`configured_at` integer NOT NULL,
	`interval_minutes` integer NOT NULL,
	`slot` integer NOT NULL,
	`evidence` integer NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`owner`, `role`, `configured_at`, `interval_minutes`, `slot`)
);
