import type { SQLiteDatabase } from 'expo-sqlite';

export default async function (db: SQLiteDatabase) {
  await db.execAsync(`
  -- The scene index becomes 1..N within the chapter, as the chapter index already was.
-- Chapters whose scenes started at 0 all move up by one, preserving the current order.
-- Gaps left by old deletions keep existing on purpose: closing them is
-- the Story Analysis fix's job, which also pushes the new order to the server.
UPDATE "scenes"
SET "index" = "index" + 1
WHERE "chapter_id" IN (
  SELECT "chapter_id" FROM "scenes" WHERE "index" = 0 AND "is_deleted" = 0
);

`);
}
