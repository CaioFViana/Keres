import { defineConfig } from 'vitest/config';

/**
 * The API's suites as Vitest projects: unit, Postgres integration and SQLite integration. Each
 * project carries its own coverage directory and floor; `scripts/test-api.ts` (behind this
 * package's `test`/`test:coverage` scripts) runs them as concurrent processes - in one Vitest
 * process the projects execute one after another - then merges the three reports into
 * `coverage/` and enforces the merged `api` floor over the union.
 *
 * Running this config directly (`bunx vitest run`) still works; it just takes the sequential
 * path.
 */
export default defineConfig({
  test: {
    projects: [
      './vitest.unit.config.ts',
      './vitest.integration.config.ts',
      './vitest.sqlite.config.ts',
    ],
  },
});
