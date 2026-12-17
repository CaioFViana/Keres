import { defineConfig } from 'vitest/config';
import coverageThresholds from '../../scripts/coverage-thresholds.json' with { type: 'json' };

export default defineConfig({
  test: {
    environment: 'node',
    // The package is flat (no `src/`), so coverage explicitly excludes what is not production code
    // instead of pointing at a single directory.
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: [
        'entities/**/*.ts',
        'entity-solvers/**/*.ts',
        'graphs/**/*.ts',
        'manuscript/**/*.ts',
        'metadata/**/*.ts',
        'rules/**/*.ts',
        'schemas/**/*.ts',
        'theme/**/*.ts',
        'utils/**/*.ts',
        'index.ts',
      ],
      // A floor, not a target: pinned slightly below the measured value to absorb fluctuation, and to rise
      // along with coverage. See the ratchet rule in docs/structure/testing.md.
      thresholds: coverageThresholds.shared,
    },
  },
});
