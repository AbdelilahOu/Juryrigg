CREATE TABLE `user_policies` (
	`user_id` text PRIMARY KEY,
	`approval_email` text,
	`email_notifications_enabled` integer DEFAULT true NOT NULL,
	`patchable_threshold` real DEFAULT 0.5 NOT NULL,
	`max_files_per_incident` integer DEFAULT 8 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_user_policies_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
