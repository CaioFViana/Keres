import setup from './globalSetupImpl';

/**
 * The SQLite project's global setup: pins the dialect for the migrations, whatever the process
 * environment happens to carry, then delegates (see `globalSetupImpl.ts`).
 */
export default async function setupSqlite(): Promise<void> {
  process.env.DATABASE_DRIVER = 'sqlite';
  await setup();
}
