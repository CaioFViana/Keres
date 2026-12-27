import { apiAliases } from './vitest.alias.ts';
import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };

/**
 * The Postgres integration project of the API run (see `vitest.config.ts`). Its own coverage
 * directory and floor; the wrapper merges the three projects' reports and enforces the merged
 * `api` floor over the union.
 */
export default defineConfig({
  // One cache per project: the wrapper runs the three projects as concurrent processes, and
  // three Vite servers writing one cache directory would race each other.
  cacheDir: 'node_modules/.vite-postgres',
  resolve: { alias: apiAliases },
  test: {
    name: 'postgres',
    environment: 'node',
    include: ['test/**/*.integration.test.ts'],
    // Pinned per project, not inherited: the SQLite project sets its own driver, and a worker
    // must never pick the other dialect up from the environment it happens to fork in.
    env: { DATABASE_DRIVER: 'postgres' },
    setupFiles: ['test/setup.ts', 'test/drainBackgroundSetup.ts'],
    // Migrations applied exactly once, before any file runs.
    globalSetup: ['test/helpers/globalSetup.ts'],
    // A single disposable database is shared by the whole suite and each file truncates the tables
    // between tests - running files in parallel would make one wipe the other's state.
    fileParallelism: false,
    // `fileParallelism` serializes files in a worker, but a pool with several workers can still
    // overlap their database connections while a file's hooks are truncating. The integration
    // database is intentionally one shared fixture, so use exactly one worker as the hard guard
    // against deadlocks and cross-file state leaks.
    minWorkers: 1,
    maxWorkers: 1,
    // bcryptjs on registration and the first `createApp()` leave the first test of each file
    // bem mais lento que os seguintes.
    testTimeout: 30_000,
    // The truncate hook must wait out a loaded CI runner (and a pool connection finishing the
    // previous test's rollback); a genuinely hung truncate still fails, just later.
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**'],
      reportsDirectory: 'coverage-postgres',
      thresholds: coverageThresholds.apiIntegration,
    },
  },
});
