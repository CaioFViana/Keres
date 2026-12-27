CREATE TABLE `timeline_favorites` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`author_user_id` text,
	`story_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `timeline_favorites_user_created_idx` ON `timeline_favorites` (`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `timeline_favorites_user_author_idx` ON `timeline_favorites` (`user_id`,`author_user_id`) WHERE "timeline_favorites"."author_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `timeline_favorites_user_story_idx` ON `timeline_favorites` (`user_id`,`story_id`) WHERE "timeline_favorites"."story_id" is not null;