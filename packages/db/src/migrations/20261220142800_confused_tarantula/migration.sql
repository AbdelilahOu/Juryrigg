CREATE TABLE `incident_diagnoses` (
	`id` text PRIMARY KEY,
	`incident_id` text NOT NULL,
	`is_code_bug` integer NOT NULL,
	`confidence` text NOT NULL,
	`reasoning` text NOT NULL,
	`summary` text,
	`unified_diff` text,
	`affected_files_json` text DEFAULT '[]' NOT NULL,
	`files_read_count` integer DEFAULT 0 NOT NULL,
	`model` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_incident_diagnoses_incident_id_incidents_id_fk` FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `incident_diagnoses_incidentId_idx` ON `incident_diagnoses` (`incident_id`);--> statement-breakpoint
CREATE INDEX `incident_diagnoses_createdAt_idx` ON `incident_diagnoses` (`created_at`);