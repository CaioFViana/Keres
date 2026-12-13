import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { repoRoot } from './lib/packages';

/**
 * The Charon adapter suites against their real databases, with the databases required.
 *
 *   bun run test:charon-db
 *
 * Brings `postgres-test` and `mysql-test` from `apps/api/docker-compose.test.yml` up, waits for their
 * healthchecks, runs both adapter packages' tests with `KERES_CHARON_REQUIRE_DB=1` - a missing URL then
 * fails the suite instead of skipping it, so a run that reaches no database can never pass by absence -
 * and brings the databases down again. When both conformance URLs are already in the environment (the
 * CI services), compose is left alone and the suites run against those.
 *
 * The ports follow the compose file's variables (`KERES_TEST_DB_PORT`, `KERES_TEST_MYSQL_PORT`), and
 * the URLs use 127.0.0.1, not localhost: Bun resolves localhost to ::1 first, where Docker may not listen.
 */

const composeFile = join(repoRoot, 'apps/api/docker-compose.test.yml');
const pgPort = process.env.KERES_TEST_DB_PORT ?? '45432';
const mysqlPort = process.env.KERES_TEST_MYSQL_PORT ?? '3307';
const externalPgUrl = process.env.KERES_CHARON_CONFORMANCE_PG_URL;
const externalMysqlUrl = process.env.KERES_CHARON_CONFORMANCE_MYSQL_URL;
const managesCompose = !(externalPgUrl && externalMysqlUrl);

const suites: { pkg: string; envVar: string; url: string }[] = [
  {
    pkg: 'charon-drizzle-postgres',
    envVar: 'KERES_CHARON_CONFORMANCE_PG_URL',
    url: externalPgUrl ?? `postgres://keres_test:keres_test@127.0.0.1:${pgPort}/keres_test`,
  },
  {
    pkg: 'charon-drizzle-mysql',
    envVar: 'KERES_CHARON_CONFORMANCE_MYSQL_URL',
    url:
      externalMysqlUrl ??
      `mysql://root:keres_test@127.0.0.1:${mysqlPort}/keres_charon_test?allowPublicKeyRetrieval=true`,
  },
];

function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<number> {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env,
      stdio: 'inherit',
    });
    child.on('error', () => resolveRun(1));
    child.on('close', (code) => resolveRun(code ?? 1));
  });
}

const compose = (...args: string[]) => run('docker', ['compose', '-f', composeFile, ...args]);

let exitCode = 0;
try {
  if (managesCompose) {
    const upCode = await compose('up', '-d', '--wait', 'postgres-test', 'mysql-test');
    if (upCode !== 0) {
      throw new Error(
        'Could not start the test databases with docker compose (is Docker running?). ' +
          'Start them by hand, or set both KERES_CHARON_CONFORMANCE_*_URL variables to databases that are already up.',
      );
    }
    console.log('Test databases are up; running the Charon adapter suites against them.');
  }

  for (const suite of suites) {
    const code = await run('bun', ['run', 'test'], {
      cwd: join(repoRoot, 'packages', suite.pkg),
      env: { ...process.env, KERES_CHARON_REQUIRE_DB: '1', [suite.envVar]: suite.url },
    });
    if (code !== 0) exitCode = code;
  }
} finally {
  if (managesCompose) {
    await compose('down');
  }
}

process.exit(exitCode);
