ALTER TABLE `accounts` ADD `tracked` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `recurring_rules` ADD `for_member_id` text;--> statement-breakpoint
ALTER TABLE `recurring_rules` ADD `pay_back` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `transactions` ADD `for_member_id` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `pay_back` integer DEFAULT false NOT NULL;