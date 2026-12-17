import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Read, not imported with `with { type: 'json' }` like the other configs: this package is
// CommonJS (Electron's main process), whose `module` setting supports neither import
// attributes (TS2823) nor `import.meta` (TS1343). The config is bundled to CJS when loaded,
// so `__dirname` is available.
const coverageThresholds = JSON.parse(
  readFileSync(resolve(__dirname, '../../scripts/coverage-thresholds.json'), 'utf8'),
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
