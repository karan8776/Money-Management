CREATE TABLE `policies` (
	`id` text PRIMARY KEY NOT NULL,
	`hlc` text NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`insurer` text,
	`member_id` text,
	`cover` integer DEFAULT 0 NOT NULL,
	`premium` integer DEFAULT 0 NOT NULL,
	`frequency` text DEFAULT 'yearly' NOT NULL,
	`due_date` text,
	`end_date` text,
	`employer` integer DEFAULT false NOT NULL,
	`note` text
);
