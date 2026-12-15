CREATE TABLE `ieum_duet_oauth` (
	`request_hash` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`client_id` text NOT NULL,
	`resource` text NOT NULL,
	`scope` text NOT NULL,
	`state` text,
	`challenge` text NOT NULL,
	`pending_until` integer NOT NULL,
	`code_hash` text,
	`access_hash` text,
	`access_until` integer,
	`family_hash` text,
	`refresh_hash` text,
	`issued` integer,
	`seen` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_duet_oauth_code_hash_unique` ON `ieum_duet_oauth` (`code_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_duet_oauth_access_hash_unique` ON `ieum_duet_oauth` (`access_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_duet_oauth_family_hash_unique` ON `ieum_duet_oauth` (`family_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_duet_oauth_refresh_hash_unique` ON `ieum_duet_oauth` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `ieum_duet_owner` ON `ieum_duet_oauth` (`owner`);--> statement-breakpoint
CREATE INDEX `ieum_duet_expiry` ON `ieum_duet_oauth` (`pending_until`);