CREATE TABLE IF NOT EXISTS `donations` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`campaign_id` text,
	`team_event_id` text,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`amount_cmp_minor` integer NOT NULL,
	`donor_name` text NOT NULL,
	`donor_comment` text,
	`completed_at` text NOT NULL,
	`reward_ids` text,
	`poll_id` text,
	`poll_option_id` text,
	`target_id` text,
	`has_match` integer DEFAULT 0 NOT NULL,
	`sustained` integer DEFAULT 0 NOT NULL,
	`facts` text,
	`fx_estimated` integer DEFAULT 0 NOT NULL,
	`source_at` text,
	`first_seen_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `donations_completed` ON `donations` (`completed_at`,`id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `donations_amount` ON `donations` (`amount_cmp_minor`,`id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `donations_fx_estimated` ON `donations` (`currency`) WHERE fx_estimated = 1;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `meta` (
	`k` text PRIMARY KEY NOT NULL,
	`v` text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `read_marks` (
	`donation_id` text PRIMARY KEY NOT NULL,
	`read_by_user_id` integer NOT NULL,
	`read_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `undo_batches` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`donation_ids` text NOT NULL,
	`read_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `webhook_events` (
	`meta_id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL
);
