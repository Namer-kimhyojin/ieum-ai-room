ALTER TABLE `ieum_link` ADD `pair_ticket` text;--> statement-breakpoint
ALTER TABLE `ieum_link` ADD `pair_until` integer;--> statement-breakpoint
ALTER TABLE `ieum_link` ADD `pair_hash` text;--> statement-breakpoint
ALTER TABLE `ieum_link` ADD `pair_mark` text;--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_link_pair_ticket_unique` ON `ieum_link` (`pair_ticket`);--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_link_pair_hash_unique` ON `ieum_link` (`pair_hash`);