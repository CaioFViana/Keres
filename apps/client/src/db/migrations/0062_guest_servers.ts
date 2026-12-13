import type { SQLiteDatabase } from 'expo-sqlite';

export default async function (db: SQLiteDatabase) {
  await db.execAsync(`
  CREATE TABLE "guest_servers" (
	"id" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "guest_servers_url_unique" ON "guest_servers" ("url");
`);
}
