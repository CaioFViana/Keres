import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The dialect swap: `DATABASE_DRIVER` alone decides which adapter `chooseDB` binds, and both
 * selections build a working adapter shape without touching a database.
 */
describe('chooseDB', () => {
  afterEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_DRIVER;
    delete process.env.DATABASE_URL;
  });

  it('binds the SQLite adapter when DATABASE_DRIVER=sqlite', async () => {
    vi.resetModules();
    process.env.DATABASE_DRIVER = 'sqlite';
    process.env.DATABASE_URL = 'file::memory:';

    const { createSyncAdapter, databaseDialect } = await import('@/db/chooseDB');

    expect(databaseDialect).toBe('sqlite');
    const adapter = createSyncAdapter({});
    expect(adapter.dialect).toBe('sqlite');
    expect(adapter.serverOperationLog).toBeDefined();
    expect(adapter.transaction).toBeDefined();
    expect(() => adapter.entityStore('Character')).not.toThrow();
    // The reset-modules import above pays the whole db graph's transform cold.
  }, 30_000);

  it('binds the Postgres adapter by default', async () => {
    vi.resetModules();
    delete process.env.DATABASE_DRIVER;
    process.env.DATABASE_URL = 'postgres://keres_test:keres_test@localhost:45432/keres_test';

    const { createSyncAdapter, databaseDialect } = await import('@/db/chooseDB');

    expect(databaseDialect).toBe('postgres');
    const adapter = createSyncAdapter({});
    expect(adapter.dialect).toBe('postgres');
    expect(adapter.serverOperationLog).toBeDefined();
    expect(adapter.transaction).toBeDefined();
    expect(() => adapter.entityStore('Character')).not.toThrow();
  }, 30_000);
});
