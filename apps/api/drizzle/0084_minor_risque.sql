CREATE TYPE "public"."news_post_kind" AS ENUM('official', 'user');--> statement-breakpoint
CREATE TYPE "public"."news_post_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."post_reaction" AS ENUM('like', 'love', 'fire', 'applause', 'wow', 'joy');--> statement-breakpoint
CREATE TABLE "news_post_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"hash" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"caption" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "news_post_log" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"post_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "news_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"author_user_id" text NOT NULL,
	"kind" "news_post_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"referenced_story_id" text,
	"is_nsfw" boolean DEFAULT false NOT NULL,
	"status" "news_post_status" DEFAULT 'draft' NOT NULL,
	"is_hidden" boolean DEFAULT false NOT NULL,
	"published_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "post_reactions" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reaction" "post_reaction" NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tiers" ADD COLUMN "max_news_posts_per_day" integer;--> statement-breakpoint
ALTER TABLE "tiers" ADD COLUMN "max_news_media_bytes_per_post" bigint;--> statement-breakpoint
ALTER TABLE "tiers" ADD COLUMN "max_news_images_per_post" integer;--> statement-breakpoint
ALTER TABLE "tiers" ADD COLUMN "max_news_storage_bytes_total" bigint;--> statement-breakpoint
ALTER TABLE "news_post_attachments" ADD CONSTRAINT "news_post_attachments_post_id_news_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."news_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_posts" ADD CONSTRAINT "news_posts_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_posts" ADD CONSTRAINT "news_posts_referenced_story_id_stories_id_fk" FOREIGN KEY ("referenced_story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_reactions" ADD CONSTRAINT "post_reactions_post_id_news_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."news_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_reactions" ADD CONSTRAINT "post_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "news_post_attachments_post_order_idx" ON "news_post_attachments" USING btree ("post_id","sort_order");--> statement-breakpoint
CREATE INDEX "news_post_attachments_hash_idx" ON "news_post_attachments" USING btree ("hash");--> statement-breakpoint
CREATE UNIQUE INDEX "news_post_attachments_post_hash_idx" ON "news_post_attachments" USING btree ("post_id","hash");--> statement-breakpoint
CREATE INDEX "news_post_log_user_idx" ON "news_post_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "news_post_log_created_idx" ON "news_post_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "news_posts_kind_status_published_idx" ON "news_posts" USING btree ("kind","status","published_at");--> statement-breakpoint
CREATE INDEX "news_posts_author_status_published_idx" ON "news_posts" USING btree ("author_user_id","status","published_at");--> statement-breakpoint
CREATE INDEX "news_posts_author_idx" ON "news_posts" USING btree ("author_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "post_reactions_post_user_idx" ON "post_reactions" USING btree ("post_id","user_id");--> statement-breakpoint
CREATE INDEX "post_reactions_post_reaction_idx" ON "post_reactions" USING btree ("post_id","reaction");