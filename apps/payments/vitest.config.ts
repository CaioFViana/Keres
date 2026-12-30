import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };

export default defineConfig({
  resolve: {
    alias: {
      '@test': fileURLToPath(new URL('./test', import.meta.url)),
      '@scripts': fileURLToPath(new URL('../../scripts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**'],
      // A floor, not a target - see the ratchet rule in docs/structure/testing.md.
      thresholds: coverageThresholds.payments,
    },
  },
});
