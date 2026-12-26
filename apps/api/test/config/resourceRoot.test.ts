import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adminDistPath,
  clientDistPath,
  envFilePath,
  firstExistingPath,
  migrationsFolder,
} from '@/config/resourceRoot';

describe('resourceRoot', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the first path that exists', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-resource-'));
    const missing = path.join(root, 'nope');
    const present = path.join(root, 'here');
    mkdirSync(present);
    expect(firstExistingPath([missing, present])).toBe(present);
    expect(firstExistingPath([missing])).toBeUndefined();
  });

  it('finds checkout migrations without KERES_RESOURCE_ROOT', () => {
    const folder = migrationsFolder(true);
    expect(folder.replace(/\\/g, '/')).toMatch(/drizzle-sqlite$/);
  });

  it('prefers KERES_RESOURCE_ROOT when the packaged layout is present', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-pack-'));
    const sqlite = path.join(root, 'drizzle-sqlite');
    mkdirSync(sqlite);
    writeFileSync(path.join(sqlite, 'meta.json'), '{}');
    vi.stubEnv('KERES_RESOURCE_ROOT', root);
    expect(migrationsFolder(true)).toBe(sqlite);
  });

  it('finds dist-admin under the resource override', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-admin-'));
    const dist = path.join(root, 'dist-admin');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'index.html'), '<html></html>');
    vi.stubEnv('KERES_RESOURCE_ROOT', root);
    expect(adminDistPath()).toBe(dist);
  });

  it('finds .env under the resource override', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-env-'));
    const envFile = path.join(root, '.env');
    writeFileSync(envFile, 'PORT=3000\n');
    vi.stubEnv('KERES_RESOURCE_ROOT', root);
    expect(envFilePath()).toBe(envFile);
  });

  it('falls back to the checkout .env without an override', () => {
    // The checkout .env exists on a developer machine but not in a fresh clone; either way the
    // answer is that path or nothing - never a path from the executable's own folder.
    const checkout = path.resolve(__dirname, '..', '..', '.env');
    const found = envFilePath();
    expect(found === undefined || found === checkout).toBe(true);
  });

  it('finds dist-client under the resource override', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-client-'));
    const dist = path.join(root, 'dist-client');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'index.html'), '<html></html>');
    vi.stubEnv('KERES_RESOURCE_ROOT', root);
    expect(clientDistPath()).toBe(dist);
  });
});
