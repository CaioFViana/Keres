CREATE TABLE "story_roles" (
	"id" text PRIMARY KEY NOT NULL,
	"story_id" text NOT NULL,
	"name" text NOT NULL,
	"grants" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "story_invitations" ADD COLUMN "role_id" text;--> statement-breakpoint
ALTER TABLE "story_permissions" ADD COLUMN "role_id" text;--> statement-breakpoint
ALTER TABLE "story_roles" ADD CONSTRAINT "story_roles_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "story_roles_story_idx" ON "story_roles" USING btree ("story_id");--> statement-breakpoint
ALTER TABLE "story_invitations" ADD CONSTRAINT "story_invitations_role_id_story_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."story_roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_permissions" ADD CONSTRAINT "story_permissions_role_id_story_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."story_roles"("id") ON DELETE no action ON UPDATE no action;