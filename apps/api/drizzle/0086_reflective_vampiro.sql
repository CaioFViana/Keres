CREATE TABLE "timeline_favorites" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"author_user_id" text,
	"story_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "timeline_favorites" ADD CONSTRAINT "timeline_favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_favorites" ADD CONSTRAINT "timeline_favorites_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_favorites" ADD CONSTRAINT "timeline_favorites_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "timeline_favorites_user_created_idx" ON "timeline_favorites" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "timeline_favorites_user_author_idx" ON "timeline_favorites" USING btree ("user_id","author_user_id") WHERE "timeline_favorites"."author_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "timeline_favorites_user_story_idx" ON "timeline_favorites" USING btree ("user_id","story_id") WHERE "timeline_favorites"."story_id" is not null;