CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`level` text,
	`days` integer DEFAULT 127 NOT NULL,
	`week` integer,
	`title` text NOT NULL,
	`artist` text,
	`duration_sec` real NOT NULL,
	`weight` real DEFAULT 1 NOT NULL,
	`blob_url` text NOT NULL,
	`blob_pathname` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`is_station_bed` integer DEFAULT false NOT NULL,
	`origin` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_blob_pathname_unique` ON `assets` (`blob_pathname`);--> statement-breakpoint
CREATE INDEX `assets_kind_idx` ON `assets` (`kind`);--> statement-breakpoint
CREATE INDEX `assets_level_idx` ON `assets` (`level`);--> statement-breakpoint
CREATE INDEX `assets_artist_idx` ON `assets` (`artist`);--> statement-breakpoint
CREATE INDEX `assets_week_idx` ON `assets` (`week`);--> statement-breakpoint
CREATE TABLE `day_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`day_index` integer NOT NULL,
	`template_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `day_overrides_day_index_unique` ON `day_overrides` (`day_index`);--> statement-breakpoint
CREATE TABLE `db_usage` (
	`month` text PRIMARY KEY NOT NULL,
	`rows_read` integer DEFAULT 0 NOT NULL,
	`rows_written` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lesson_transcripts` (
	`asset_id` text PRIMARY KEY NOT NULL,
	`lines` text NOT NULL,
	`source` text NOT NULL,
	`source_hash` text NOT NULL,
	`origin` text,
	`version` text NOT NULL,
	`has_portuguese` integer DEFAULT false NOT NULL,
	`estimated_lines` integer DEFAULT 0 NOT NULL,
	`sync_proven_version` text,
	`sync_proof` text,
	`doubts` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `listen_heartbeats` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`listener_id` text NOT NULL,
	`day_index` integer NOT NULL,
	`seconds_of_day` real NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `listen_heartbeats_created_at_idx` ON `listen_heartbeats` (`created_at`);--> statement-breakpoint
CREATE TABLE `migration_log` (
	`step` text PRIMARY KEY NOT NULL,
	`report` text NOT NULL,
	`done_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `old_database_copy` (
	`table_name` text NOT NULL,
	`part` integer NOT NULL,
	`row_count` integer NOT NULL,
	`data` text NOT NULL,
	`copied_at` integer NOT NULL,
	PRIMARY KEY(`table_name`, `part`)
);
--> statement-breakpoint
CREATE TABLE `script_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`reference` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`lesson_id` text,
	`lesson_title` text NOT NULL,
	`lesson_level` text,
	`payment_method` text NOT NULL,
	`price_usd` real NOT NULL,
	`status` text DEFAULT 'pending_payment' NOT NULL,
	`created_at` integer NOT NULL,
	`paid_at` integer,
	`sent_at` integer,
	FOREIGN KEY (`lesson_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `script_requests_reference_unique` ON `script_requests` (`reference`);--> statement-breakpoint
CREATE INDEX `script_requests_created_at_idx` ON `script_requests` (`created_at`);--> statement-breakpoint
CREATE INDEX `script_requests_email_idx` ON `script_requests` (`email`);--> statement-breakpoint
CREATE TABLE `station_days` (
	`day_index` integer PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`rotation` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `station_settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`auto_daily` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `station_weeks` (
	`day_index` integer NOT NULL,
	`from_sec` integer DEFAULT 0 NOT NULL,
	`week` integer NOT NULL,
	`source` text NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`day_index`, `from_sec`)
);
--> statement-breakpoint
CREATE TABLE `template_segments` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`asset_id` text,
	`start_sec` real NOT NULL,
	`duration_sec` real NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_segments_template_position_idx` ON `template_segments` (`template_id`,`position`);--> statement-breakpoint
CREATE TABLE `templates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`is_override` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
-- The links between tables, kept by the database itself even where foreign keys are switched off for a connection.
CREATE TRIGGER `templates_gone` AFTER DELETE ON `templates` BEGIN
	DELETE FROM `template_segments` WHERE `template_id` = OLD.`id`;
	DELETE FROM `day_overrides` WHERE `template_id` = OLD.`id`;
	DELETE FROM `station_days` WHERE `template_id` = OLD.`id`;
END;--> statement-breakpoint
CREATE TRIGGER `assets_gone` AFTER DELETE ON `assets` BEGIN
	DELETE FROM `lesson_transcripts` WHERE `asset_id` = OLD.`id`;
	UPDATE `template_segments` SET `asset_id` = NULL WHERE `asset_id` = OLD.`id`;
	UPDATE `script_requests` SET `lesson_id` = NULL WHERE `lesson_id` = OLD.`id`;
END;
