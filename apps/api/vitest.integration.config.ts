import { apiAliases } from './vitest.alias';
import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json';

export default defineConfig({
  resolve: { alias: apiAliases },
  test: {
    environment: 'node',
    include: ['test/**/*.integration.test.ts'],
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
      // A directory of its own: without it the integration report would overwrite the unit suites', and
      // `test:report` would show one in place of the other.
      reportsDirectory: 'coverage-integration',
      // A floor, not a target - see the ratchet rule in docs/structure/testing.md.
      thresholds: coverageThresholds.apiIntegration,
    },
  },
});
