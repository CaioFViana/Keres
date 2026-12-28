import type { SQLiteDatabase } from 'expo-sqlite';

export default async function (db: SQLiteDatabase) {
  await db.execAsync(`
  ALTER TABLE "stories" ADD "capabilities" text;--> statement-breakpoint
ALTER TABLE "stories" ADD "capability_epoch" integer;
`);
}
