CREATE TABLE `news_post_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`hash` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`caption` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `news_posts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `news_post_attachments_post_order_idx` ON `news_post_attachments` (`post_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `news_post_attachments_hash_idx` ON `news_post_attachments` (`hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `news_post_attachments_post_hash_idx` ON `news_post_attachments` (`post_id`,`hash`);--> statement-breakpoint
CREATE TABLE `news_post_log` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`post_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `news_post_log_user_idx` ON `news_post_log` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `news_post_log_created_idx` ON `news_post_log` (`created_at`);--> statement-breakpoint
CREATE TABLE `news_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`author_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`referenced_story_id` text,
	`is_nsfw` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_hidden` integer DEFAULT false NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`is_deleted` integer DEFAULT false NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`referenced_story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `news_posts_kind_status_published_idx` ON `news_posts` (`kind`,`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `news_posts_author_status_published_idx` ON `news_posts` (`author_user_id`,`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `news_posts_author_idx` ON `news_posts` (`author_user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `post_reactions` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`user_id` text NOT NULL,
	`reaction` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `news_posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `post_reactions_post_user_idx` ON `post_reactions` (`post_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `post_reactions_post_reaction_idx` ON `post_reactions` (`post_id`,`reaction`);--> statement-breakpoint
ALTER TABLE `tiers` ADD `max_news_posts_per_day` integer;--> statement-breakpoint
ALTER TABLE `tiers` ADD `max_news_media_bytes_per_post` integer;--> statement-breakpoint
ALTER TABLE `tiers` ADD `max_news_images_per_post` integer;--> statement-breakpoint
ALTER TABLE `tiers` ADD `max_news_storage_bytes_total` integer;