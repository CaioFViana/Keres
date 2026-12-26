import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };
import baseConfig from './vitest.integration.config.ts';

/**
 * The SQLite project of the single API run: the same integration files as the Postgres project,
 * over a disposable SQLite file. The dialect is pinned through the project's `env` (applied to
 * its workers before anything imports the schema, which decides at import time) and its own
 * global setup - never through the shared process environment, which the Postgres project also
 * runs in.
 */
export default defineConfig({
  ...baseConfig,
  cacheDir: 'node_modules/.vite-sqlite',
  test: {
    ...baseConfig.test,
    name: 'sqlite',
    env: { DATABASE_DRIVER: 'sqlite' },
    globalSetup: ['test/helpers/globalSetupSqlite.ts'],
    coverage: {
      ...baseConfig.test?.coverage,
      reportsDirectory: 'coverage-sqlite',
      thresholds: coverageThresholds.apiSqlite,
    },
  },
});
