import { apiAliases } from './vitest.alias.ts';
import { configDefaults, defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };

/**
 * The unit project of the single API run (see `vitest.config.ts`): everything that needs no
 * database. The integration files run in the Postgres and SQLite projects instead, so one
 * `bun run test` measures the whole API once.
 */
export default defineConfig({
  // One cache per project: the wrapper runs the three projects as concurrent processes, and
  // three Vite servers writing one cache directory would race each other.
  cacheDir: 'node_modules/.vite-unit',
  resolve: { alias: apiAliases },
  test: {
    name: 'unit',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'test/**/*.integration.test.ts'],
    setupFiles: ['test/setup.ts', 'test/drainBackgroundSetup.ts'],
    env: { DATABASE_DRIVER: 'postgres' },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**'],
      reportsDirectory: 'coverage-unit',
      // This project's own floor, over what runs without a database (utils, config, storage
      // adapters). The merged floor over all three projects is `api`, enforced by the wrapper.
      thresholds: coverageThresholds.apiUnit,
    },
  },
});
