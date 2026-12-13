CREATE TABLE `sms_inbox` (
	`id` text PRIMARY KEY NOT NULL,
	`sender` text NOT NULL,
	`body` text NOT NULL,
	`received_at` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`tx_id` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sms_inbox_status_idx` ON `sms_inbox` (`status`,`received_at`);