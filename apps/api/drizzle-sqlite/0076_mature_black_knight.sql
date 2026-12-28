CREATE TABLE `story_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`name` text NOT NULL,
	`grants` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`is_deleted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `story_roles_story_idx` ON `story_roles` (`story_id`);--> statement-breakpoint
ALTER TABLE `story_invitations` ADD `role_id` text REFERENCES story_roles(id);--> statement-breakpoint
ALTER TABLE `story_permissions` ADD `role_id` text REFERENCES story_roles(id);