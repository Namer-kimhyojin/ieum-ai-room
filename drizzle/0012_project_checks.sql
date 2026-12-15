CREATE TABLE `ieum_project_check` (
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`project_id` integer NOT NULL,
	`first_read` text NOT NULL,
	`last_read` text NOT NULL,
	`calls` integer NOT NULL,
	PRIMARY KEY(`owner`, `role`, `project_id`)
);
