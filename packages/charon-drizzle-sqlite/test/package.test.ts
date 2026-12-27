import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SYNC_DRIZZLE_DIALECT } from '../index';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

describe('@keres/charon-drizzle-sqlite', () => {
  it('identifies its dialect and declares no runtime dependencies', () => {
    expect(SYNC_DRIZZLE_DIALECT).toBe('sqlite');
    expect(manifest.dependencies ?? {}).toEqual({});
  });

  it('keeps the database driver out of the package', () => {
    expect(manifest.peerDependencies?.['drizzle-orm']).toBeTruthy();
    expect(manifest.peerDependencies?.['@keres/charon']).toBeTruthy();
    expect(Object.keys(manifest.peerDependencies ?? {})).not.toContain('@libsql/client');
  });
});
