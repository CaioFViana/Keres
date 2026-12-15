import { spawn } from 'node:child_process';

/**
 * The databases the Charon Postgres/MySQL adapter suites run against, shared by the two runners
 * that need real databases: `scripts/test-charon-databases.ts` (which owns the compose lifecycle)
 * and `scripts/test-report.ts` (which finds them already up).
 *
 * The Postgres adapter gets its own database (`keres_charon_test`) on the API's test server
 * instead of sharing `keres_test`: the adapter fixtures create `characters` and `stories` tables,
 * which the API schema also owns, with dozens of foreign keys depending on them - on a shared
 * database the adapter's DROP fails, and had it succeeded it would have taken the API schema with
 * it. MySQL already had its own database; this only gives Postgres the same isolation.
 *
 * The ports follow the compose file's variables (`KERES_TEST_DB_PORT`, `KERES_TEST_MYSQL_PORT`),
 * and the URLs use 127.0.0.1, not localhost: Bun resolves localhost to ::1 first, where Docker
 * may not listen.
 */

export function charonPostgresUrl(): string {
  const port = process.env.KERES_TEST_DB_PORT ?? '45432';
  return `postgres://keres_test:keres_test@127.0.0.1:${port}/keres_charon_test`;
}

export function charonMysqlUrl(): string {
  const port = process.env.KERES_TEST_MYSQL_PORT ?? '3307';
  return `mysql://root:keres_test@127.0.0.1:${port}/keres_charon_test?allowPublicKeyRetrieval=true`;
}

/**
 * Creates the Charon Postgres database on `postgres-test` when it is missing, so the adapter suite
 * can run against the compose server the API tests also use. Resolves false when docker compose or
 * psql cannot be reached; the caller decides how to report that.
 */
export function ensureCharonPostgresDatabase(composeFile: string): Promise<boolean> {
  return new Promise((resolveEnsure) => {
    const child = spawn(
      'docker',
      [
        'compose',
        '-f',
        composeFile,
        'exec',
        '-T',
        'postgres-test',
        'psql',
        '-U',
        'keres_test',
        '-d',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
      ],
      { stdio: ['pipe', 'ignore', 'ignore'] },
    );
    child.on('error', () => resolveEnsure(false));
    child.on('close', (code) => resolveEnsure(code === 0));
    child.stdin.write(
      "SELECT 'CREATE DATABASE keres_charon_test' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'keres_charon_test')\n\\gexec\n",
    );
    child.stdin.end();
  });
}
