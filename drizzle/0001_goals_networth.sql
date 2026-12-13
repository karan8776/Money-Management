CREATE TABLE `goal_contributions` (
	`id` text PRIMARY KEY NOT NULL,
	`hlc` text NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`goal_id` text NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`period_start` text
);
--> statement-breakpoint
CREATE INDEX `goal_contribution_goal_idx` ON `goal_contributions` (`goal_id`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`hlc` text NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`icon` text DEFAULT 'flag-outline' NOT NULL,
	`color` text DEFAULT '#0F766E' NOT NULL,
	`target` integer NOT NULL,
	`target_date` text NOT NULL,
	`inflation_bp` integer DEFAULT 600 NOT NULL,
	`return_bp` integer DEFAULT 1000 NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `valuations` (
	`id` text PRIMARY KEY NOT NULL,
	`hlc` text NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `valuation_account_idx` ON `valuations` (`account_id`,`date`);--> statement-breakpoint
ALTER TABLE `accounts` ADD `invest_kind` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `asset_class` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `start_date` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `maturity_date` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `rate_bp` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `goal_id` text;--> statement-breakpoint
ALTER TABLE `sync_peers` ADD `tables` text;