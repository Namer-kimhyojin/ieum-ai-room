ALTER TABLE `ieum_link` ADD `mcp_hash` text;--> statement-breakpoint
ALTER TABLE `ieum_link` ADD `mcp_issued` integer;--> statement-breakpoint
ALTER TABLE `ieum_link` ADD `mcp_seen` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_link_mcp_hash_unique` ON `ieum_link` (`mcp_hash`);--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `automatic` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `created_via` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `duet_via` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `muse_via` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `dots_via` text;--> statement-breakpoint
ALTER TABLE `ieum_job` ADD `final_via` text;