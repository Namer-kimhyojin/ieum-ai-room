CREATE TABLE `ieum_muse_client` (
	`client_id` text PRIMARY KEY NOT NULL,
	`redirects` text NOT NULL,
	`method` text NOT NULL,
	`secret_hash` text,
	`can_refresh` integer NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_muse_created` ON `ieum_muse_client` (`created`);--> statement-breakpoint
CREATE TABLE `ieum_muse_trial` (
	`request_hash` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`client_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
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
	`refreshed` integer,
	`seen` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_trial_code_hash_unique` ON `ieum_muse_trial` (`code_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_trial_access_hash_unique` ON `ieum_muse_trial` (`access_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_trial_family_hash_unique` ON `ieum_muse_trial` (`family_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_trial_refresh_hash_unique` ON `ieum_muse_trial` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `ieum_trial_owner` ON `ieum_muse_trial` (`owner`);--> statement-breakpoint
CREATE INDEX `ieum_trial_expiry` ON `ieum_muse_trial` (`pending_until`);--> statement-breakpoint
CREATE INDEX `ieum_trial_client` ON `ieum_muse_trial` (`client_id`);