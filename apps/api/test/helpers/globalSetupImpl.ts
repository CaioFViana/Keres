import { createClient } from '@libsql/client';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { migrate as migrateLibsql } from 'drizzle-orm/libsql/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import '@test/setup';

/**
 * Applies the migrations exactly once, before any test file runs.
 *
 * It deliberately does not reuse `runMigrations()` from `src/db/migrate.ts`: that function resolves
 * the folder through `import.meta.dir`, which is a Bun API and comes back `undefined` in Vitest's
 * workers. The path here comes from `import.meta.url`, which works in both runtimes.
 *
 * It also uses a connection of its own, closed at the end, instead of `src/db`'s singleton: the
 * global setup runs outside the tests' context and a connection left open here would keep Vitest's
 * process alive.
 *
 * The suite runs against both engines: `DATABASE_DRIVER=sqlite` runs it over a disposable file, with
 * no Postgres up at all.
 */
const API_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The URL each branch migrates, resolved here rather than inherited: the three projects share
 * this process for their global setups, so `DATABASE_URL` may carry the other dialect's default
 * from `test/setup.ts` by the time a branch runs. A URL of the branch's own scheme is respected
 * (a CI service database, a deliberate file); anything else falls back to the disposable default.
 */
function postgresUrl(): string {
  const current = process.env.DATABASE_URL ?? '';
  // Only the disposable test database is respected (see `test/setup.ts`): anything else the
  // environment carries - the developer `.env`'s own URL, typically - is replaced, so the
  // migrations can never land outside `keres_test`.
  if (/^postgres(ql)?:\/\/[^/]+\/keres_test(\?|$)/.test(current)) return current;
  const port = process.env.KERES_TEST_DB_PORT ?? '45432';
  return `postgres://keres_test:keres_test@localhost:${port}/keres_test`;
}

function sqliteUrl(): string {
  const current = process.env.DATABASE_URL ?? '';
  if (/^(file|libsql|wss?|https?):/.test(current)) return current;
  return `file:${path.join(tmpdir(), 'keres-test.db')}`;
}

async function setupPostgres(): Promise<void> {
  const url = postgresUrl();
  const pool = new Pool({ connectionString: url });
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.join(API_ROOT, 'drizzle') });
  } catch (error) {
    throw new Error(
      `Não foi possível preparar o banco de teste em ${url}. ` +
        'Suba-o com `docker compose -f apps/api/docker-compose.test.yml up -d`.\n' +
        `Causa: ${(error as Error).message}`,
    );
  } finally {
    await pool.end();
  }
}

async function setupSqlite(): Promise<void> {
  // A fresh file on every run: the migrations are applied from scratch, and no residue from a previous
  // run leaks into a new one.
  const url = sqliteUrl();
  const file = url.replace(/^file:/, '');
  await rm(file, { force: true });
  await rm(`${file}-wal`, { force: true });
  await rm(`${file}-shm`, { force: true });

  const client = createClient({ url });
  try {
    await migrateLibsql(drizzleLibsql(client), {
      migrationsFolder: path.join(API_ROOT, 'drizzle-sqlite'),
    });
  } finally {
    client.close();
  }
}

export default async function setup(): Promise<void> {
  if (process.env.DATABASE_DRIVER === 'sqlite') {
    await setupSqlite();
    return;
  }
  await setupPostgres();
}
