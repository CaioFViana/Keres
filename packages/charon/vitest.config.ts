import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: [
        'protocol/**/*.ts',
        'core/**/*.ts',
        'registry/**/*.ts',
        'ports/**/*.ts',
        'codec/**/*.ts',
        'client/**/*.ts',
        'server/**/*.ts',
        'testing/**/*.ts',
        'index.ts',
      ],
      thresholds: coverageThresholds.charon,
    },
  },
});
