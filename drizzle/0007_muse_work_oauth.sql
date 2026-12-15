CREATE TABLE `ieum_muse_work` (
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
	`seen` integer,
	`last_status` integer,
	`last_read` integer,
	`last_submit` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_work_code_hash_unique` ON `ieum_muse_work` (`code_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_work_access_hash_unique` ON `ieum_muse_work` (`access_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_work_family_hash_unique` ON `ieum_muse_work` (`family_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_muse_work_refresh_hash_unique` ON `ieum_muse_work` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `ieum_muse_work_owner` ON `ieum_muse_work` (`owner`);--> statement-breakpoint
CREATE INDEX `ieum_muse_work_expiry` ON `ieum_muse_work` (`pending_until`);--> statement-breakpoint
CREATE INDEX `ieum_muse_work_client_lookup` ON `ieum_muse_work` (`client_id`);--> statement-breakpoint
CREATE TABLE `ieum_muse_work_client` (
	`client_id` text PRIMARY KEY NOT NULL,
	`redirects` text NOT NULL,
	`method` text NOT NULL,
	`secret_hash` text,
	`can_refresh` integer NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_muse_work_created` ON `ieum_muse_work_client` (`created`);