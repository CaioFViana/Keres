import setup from './globalSetupImpl';

/**
 * The Postgres project's global setup: pins the dialect for the migrations, whatever the
 * process environment happens to carry, then delegates (see `globalSetupImpl.ts`).
 */
export default async function setupPostgres(): Promise<void> {
  delete process.env.DATABASE_DRIVER;
  await setup();
}
