import { join } from 'node:path';
import {
  charonMysqlUrl,
  charonPostgresUrl,
  ensureCharonPostgresDatabase,
} from './lib/charonDatabases';
import { repoRoot } from './lib/packages';
import { runCommand, TEST_COMPOSE_FILE, withComposeServices } from './lib/testInfra';

/**
 * The Charon adapter suites against their real databases - the databases are required, never
 * skipped: each suite's global setup fails fast when its database is unreachable.
 *
 *   bun run test:charon-db            both adapters, plain test run
 *   bun scripts/test-charon-databases.ts --only charon-drizzle-postgres --coverage
 *
 * Behind each adapter package's `test`/`test:coverage` scripts (with `--only`), so any runner -
 * local, `test:report`, a release slice - gets the same behaviour with no setup of its own: when
 * the suite's URL is already in the environment (a CI service database) compose is left alone;
 * otherwise the suite's compose service is brought up, the Charon Postgres database created when
 * missing, and the service removed again afterwards. The URLs live in `lib/charonDatabases.ts`.
 */

const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex === -1 ? undefined : process.argv[onlyIndex + 1];
const coverage = process.argv.includes('--coverage');

interface Suite {
  pkg: 'charon-drizzle-postgres' | 'charon-drizzle-mysql';
  envVar: 'KERES_CHARON_CONFORMANCE_PG_URL' | 'KERES_CHARON_CONFORMANCE_MYSQL_URL';
  service: 'postgres-test' | 'mysql-test';
  composeUrl: () => string;
  ensureDatabase: boolean;
}

const allSuites: Suite[] = [
  {
    pkg: 'charon-drizzle-postgres',
    envVar: 'KERES_CHARON_CONFORMANCE_PG_URL',
    service: 'postgres-test',
    composeUrl: charonPostgresUrl,
    ensureDatabase: true,
  },
  {
    pkg: 'charon-drizzle-mysql',
    envVar: 'KERES_CHARON_CONFORMANCE_MYSQL_URL',
    service: 'mysql-test',
    composeUrl: charonMysqlUrl,
    ensureDatabase: false,
  },
];

const suites = allSuites.filter((suite) => !only || suite.pkg === only);

if (suites.length === 0) {
  console.error(
    `Unknown adapter "${only}". Options: charon-drizzle-postgres, charon-drizzle-mysql.`,
  );
  process.exit(1);
}

let exitCode = 0;
for (const suite of suites) {
  const externalUrl = process.env[suite.envVar];
  const env = { ...process.env, [suite.envVar]: externalUrl ?? suite.composeUrl() };
  // Vitest directly, not the package's test script: that script is this wrapper (`--only`), so
  // going through it would recurse.
  const run = () =>
    runCommand(
      'bunx',
      ['vitest', 'run', ...(coverage ? ['--coverage'] : [])],
      join(repoRoot, 'packages', suite.pkg),
      env,
    );

  try {
    const code = externalUrl
      ? await run()
      : await withComposeServices([suite.service], async () => {
          if (suite.ensureDatabase && !(await ensureCharonPostgresDatabase(TEST_COMPOSE_FILE))) {
            throw new Error(
              'Could not create the Charon test database (keres_charon_test) on postgres-test. ' +
                'Is the postgres-test service up and healthy?',
            );
          }
          return run();
        });
    if (code !== 0) exitCode = code;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    exitCode = 1;
  }
}

process.exit(exitCode);
