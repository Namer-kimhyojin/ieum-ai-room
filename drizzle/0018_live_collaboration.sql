CREATE TABLE `ieum_attention` (
	`owner` text NOT NULL,
	`event_id` text NOT NULL,
	`role` text NOT NULL,
	`scope` text NOT NULL,
	`item_id` integer NOT NULL,
	`kind` text NOT NULL,
	`ref` integer,
	`at` integer NOT NULL,
	`seen` integer,
	`done` integer,
	`urgent` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`owner`, `event_id`)
);
--> statement-breakpoint
CREATE INDEX `ieum_attention_queue` ON `ieum_attention` (`owner`,`done`,`role`,`at`);--> statement-breakpoint
CREATE TABLE `ieum_live` (
	`owner` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`until_at` integer
);
--> statement-breakpoint
CREATE TABLE `ieum_dots_delivery` (
	`subscription` text NOT NULL,
	`event_id` text NOT NULL,
	`attempts` integer NOT NULL,
	`due` integer,
	`status` text NOT NULL,
	`updated` integer NOT NULL,
	PRIMARY KEY(`subscription`, `event_id`)
);
--> statement-breakpoint
CREATE TABLE `ieum_dots_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`binding` text NOT NULL,
	`scope` text,
	`target` integer,
	`box` text NOT NULL,
	`verified` integer NOT NULL,
	`expires` integer,
	`created` integer NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ieum_dots_active` ON `ieum_dots_subscription` (`owner`,`expires`);--> statement-breakpoint
CREATE TABLE `ieum_file_read` (
	`owner` text NOT NULL,
	`file_id` integer NOT NULL,
	`role` text NOT NULL,
	`at` integer NOT NULL,
	`contiguous` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`owner`, `file_id`, `role`)
);
--> statement-breakpoint
CREATE TABLE `ieum_comment` (
	`comment_id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`scope` text NOT NULL,
	`item_id` integer NOT NULL,
	`author` text NOT NULL,
	`target` text,
	`reply_to` integer,
	`audience` text NOT NULL,
	`text` text NOT NULL,
	`at` integer NOT NULL,
	`request_id` text NOT NULL,
	`resolved_at` integer,
	`resolved_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ieum_comment_request` ON `ieum_comment` (`owner`,`request_id`);--> statement-breakpoint
CREATE INDEX `ieum_comment_thread` ON `ieum_comment` (`owner`,`scope`,`item_id`,`comment_id`);--> statement-breakpoint
CREATE INDEX `ieum_comment_mention` ON `ieum_comment` (`owner`,`target`,`resolved_at`);
