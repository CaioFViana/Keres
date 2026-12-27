import type { SQLiteDatabase } from 'expo-sqlite';

export default async function (db: SQLiteDatabase) {
  await db.execAsync(`
  ALTER TABLE "client_settings" ADD "notification_settings" text DEFAULT '{"version":1,"stories":true,"news":true,"timeline":true,"social":true,"intervalMinutes":10}' NOT NULL;
`);
}
