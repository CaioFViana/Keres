import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Read, not imported with `with { type: 'json' }` like the other configs: this package is
// CommonJS (Electron's main process), whose `module` setting does not support import
// attributes (TS2823). The config itself is `.mts`, so it loads as ESM wherever the package
// type says CommonJS, and `import.meta.dirname` is the directory - it stays out of
// `tsconfig.test.json` for the same reason (TS1343 under a CommonJS `module`).
const coverageThresholds = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../scripts/coverage-thresholds.json'), 'utf8'),
) as typeof import('../../scripts/coverage-thresholds.json');

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**'],
      // A floor, not a target - see the ratchet rule in docs/structure/testing.md.
      thresholds: coverageThresholds.desktop,
    },
  },
});
