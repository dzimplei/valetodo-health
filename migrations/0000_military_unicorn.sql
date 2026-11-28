CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`visit_id` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`uploaded_at` text NOT NULL,
	FOREIGN KEY (`visit_id`) REFERENCES `visits`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attachments_visit` ON `attachments` (`visit_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`owner` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`visit_id` text NOT NULL,
	PRIMARY KEY(`owner`, `source`, `external_id`),
	FOREIGN KEY (`visit_id`) REFERENCES `visits`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `events_visit` ON `events` (`visit_id`);--> statement-breakpoint
CREATE TABLE `visits` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`provider` text NOT NULL,
	`provider_key` text NOT NULL,
	`occurred_at` text NOT NULL,
	`amount` integer,
	`status` text NOT NULL,
	`reference` text,
	`reimbursed` integer,
	`reason` text,
	`updated_at` text NOT NULL,
	`seen_at` text
);
--> statement-breakpoint
CREATE INDEX `visits_owner_date` ON `visits` (`owner`,`occurred_at`);