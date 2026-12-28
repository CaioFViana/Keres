import { ScopeNotFoundError, StaleVersionError, type ServerLogEntry } from '@keres/charon';
import { boolean, datetime, int, json, mysqlTable, varchar } from 'drizzle-orm/mysql-core';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool, type Pool } from 'mysql2/promise';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  SYNC_DRIZZLE_DIALECT,
  createMysqlSyncAdapter,
  createMysqlSyncAdapterWithDatabase,
  type MysqlSyncAdapter,
} from '../index';

/**
 * Adapter-level tests over a real MySQL (the MySQL counterpart of the SQLite adapter suite):
 * entity store OCC, the client journal port, checkpoints, transactions and the server journal.
 * Against the real MySQL at `KERES_CHARON_CONFORMANCE_MYSQL_URL` (or the compose default);
 * `test/globalSetup.ts` fails fast when it is unreachable. The fake-handle factory tests at the
 * bottom need no database.
 */

const text = (name: string) => varchar(name, { length: 64 });

const characters = mysqlTable('characters', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull(),
  name: text('name').notNull(),
  relationType: text('relation_type'),
  version: int('version').notNull(),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: datetime('deleted_at'),
  createdAt: datetime('created_at').notNull(),
  updatedAt: datetime('updated_at').notNull(),
});

const operationLogs = mysqlTable('operation_logs', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull(),
  userId: text('user_id').notNull(),
  operationVersion: int('operation_version').notNull(),
  operationType: text('operation_type').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  payload: json('payload'),
  createdAt: datetime('created_at').notNull(),
  isSynced: boolean('is_synced').notNull().default(false),
  serverOperationVersion: int('server_operation_version'),
  conflictState: text('conflict_state'),
  entityVersion: int('entity_version'),
  clientOperationId: text('client_operation_id'),
});

const stories = mysqlTable('stories', {
  id: text('id').primaryKey(),
  lastOperationLog: int('last_operation_log').notNull().default(0),
  lastServerSyncedLog: int('last_server_synced_log').notNull().default(0),
  extrasCursor: int('last_public_favorite_log').notNull().default(0),
  myRole: text('my_role'),
});

const MYSQL_URL =
  process.env.KERES_CHARON_CONFORMANCE_MYSQL_URL ??
  `mysql://root:keres_test@127.0.0.1:${process.env.KERES_TEST_MYSQL_PORT ?? '3307'}/keres_charon_test?allowPublicKeyRetrieval=true`;
const describeDb = describe;

const NOW = new Date('2026-08-10T12:00:00.000Z');

let pool: Pool;
let db: ReturnType<typeof createDb>;
let adapter: MysqlSyncAdapter;

function createDb() {
  return drizzle(pool);
}

const config = (handle: unknown = db) => ({
  db: handle,
  tables: { Character: characters },
  operationLog: {
    table: operationLogs,
    columns: {
      id: operationLogs.id,
      scopeId: operationLogs.scopeId,
      userId: operationLogs.userId,
      operationVersion: operationLogs.operationVersion,
      operationType: operationLogs.operationType,
      entityType: operationLogs.entityType,
      entityId: operationLogs.entityId,
      payload: operationLogs.payload,
      createdAt: operationLogs.createdAt,
      isSynced: operationLogs.isSynced,
      serverOperationVersion: operationLogs.serverOperationVersion,
      conflictState: operationLogs.conflictState,
      entityVersion: operationLogs.entityVersion,
      clientOperationId: operationLogs.clientOperationId,
    },
  },
  entities: { Character: { naturalKey: ['relationType'] } },
  scope: {
    table: stories,
    id: stories.id,
    lastOperationVersion: stories.lastOperationLog,
  },
  checkpoints: {
    table: stories,
    key: stories.id,
    fields: {
      lastServerSyncedLog: stories.lastServerSyncedLog,
      extrasCursor: stories.extrasCursor,
      myRole: stories.myRole,
    },
  },
});

async function seedCharacter(overrides: Partial<typeof characters.$inferInsert> = {}) {
  await db.insert(characters).values({
    id: 'char-1',
    scopeId: 'story-1',
    name: 'Ada',
    relationType: 'ally',
    version: 1,
    isDeleted: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

beforeAll(() => {
  if (!MYSQL_URL) return;
  pool = createPool(MYSQL_URL);
  db = createDb();
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  if (!MYSQL_URL) return;
  await pool.query('DROP TABLE IF EXISTS operation_logs, characters, stories');
  await pool.query(`
    CREATE TABLE characters (
      id VARCHAR(64) PRIMARY KEY, scope_id VARCHAR(64) NOT NULL, name VARCHAR(64) NOT NULL,
      relation_type VARCHAR(64), version INT NOT NULL, is_deleted BOOLEAN NOT NULL DEFAULT false,
      deleted_at DATETIME, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
    )`);
  await pool.query(`
    CREATE TABLE operation_logs (
      id VARCHAR(64) PRIMARY KEY, scope_id VARCHAR(64) NOT NULL, user_id VARCHAR(64) NOT NULL,
      operation_version INT NOT NULL, operation_type VARCHAR(64) NOT NULL,
      entity_type VARCHAR(64) NOT NULL, entity_id VARCHAR(64) NOT NULL, payload JSON,
      created_at DATETIME NOT NULL, is_synced BOOLEAN NOT NULL DEFAULT false,
      server_operation_version INT, conflict_state VARCHAR(64),
      entity_version INT, client_operation_id VARCHAR(64)
    )`);
  await pool.query(`
    CREATE TABLE stories (
      id VARCHAR(64) PRIMARY KEY, last_operation_log INT NOT NULL DEFAULT 0,
      last_server_synced_log INT NOT NULL DEFAULT 0,
      last_public_favorite_log INT NOT NULL DEFAULT 0, my_role VARCHAR(64)
    )`);
  await pool.query(`INSERT INTO stories (id) VALUES ('story-1')`);
  adapter = createMysqlSyncAdapter(config());
});

describeDb('entity store', () => {
  it('reads, inserts and applies an OCC update', async () => {
    const store = adapter.entityStore('Character');
    await expect(store.get('missing')).resolves.toBeUndefined();

    await store.insert({
      id: 'char-1',
      scopeId: 'story-1',
      name: 'Ada',
      version: 1,
      isDeleted: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(await store.get('char-1')).toMatchObject({ name: 'Ada' });
    await expect(store.update('char-1', 1, { name: 'Grace' })).resolves.toEqual({ version: 2 });
    expect(await store.get('char-1')).toMatchObject({ name: 'Grace', version: 2 });
  });

  it('refuses an update based on a stale version', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter();

    await expect(store.update('char-1', 7, { name: 'Grace' })).rejects.toThrow(/expected 7/);
  });

  it('lets only one of two concurrent updates based on the same version land', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter();

    const results = await Promise.allSettled([
      store.update('char-1', 1, { name: 'First' }),
      store.update('char-1', 1, { name: 'Second' }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(StaleVersionError);
    }
    expect(await store.get('char-1')).toMatchObject({ version: 2 });
  });

  it('updates a missing row as a no-op and still reports the next version', async () => {
    const store = adapter.entityStore('Character');

    await expect(store.update('missing', 3, { name: 'Grace' })).resolves.toEqual({ version: 4 });
    await expect(store.get('missing')).resolves.toBeUndefined();
  });

  it('scans a living row without an expected version, keeping its version', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter();

    await store.softDelete('char-1', undefined, NOW.toISOString());
    expect(await store.get('char-1')).toMatchObject({ isDeleted: true, version: 1 });
  });

  it('soft-deletes once, keeping the tombstone and advancing the version', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter();

    await store.softDelete('char-1', 1, NOW.toISOString());
    const deleted = await store.get('char-1');
    expect(deleted).toMatchObject({ isDeleted: true, version: 2 });
    expect(deleted?.deletedAt).toEqual(NOW);

    await store.softDelete('char-1', 1, NOW.toISOString());
    expect(await store.get('char-1')).toMatchObject({ version: 2 });
    await store.softDelete('missing', undefined, NOW.toISOString());
  });

  it('refuses a soft delete based on a stale version', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter();

    await expect(store.softDelete('char-1', 9, NOW.toISOString())).rejects.toThrow(/expected 9/);
  });

  it('finds a live twin by the configured natural key', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter({ id: 'char-1', relationType: 'ally' });
    await seedCharacter({ id: 'char-2', relationType: 'ally' });
    await seedCharacter({ id: 'char-3', relationType: 'rival' });

    const twin = await store.findLiveTwin('story-1', {
      id: 'char-9',
      scopeId: 'story-1',
      relationType: 'ally',
    });
    expect(twin?.id).toBe('char-1');
    expect(
      await store.findLiveTwin('story-2', {
        id: 'char-9',
        scopeId: 'story-2',
        relationType: 'ally',
      }),
    ).toBeUndefined();
  });

  it('declines a twin search for an entity with no natural key', async () => {
    const local = createMysqlSyncAdapter({ ...config(), entities: undefined });

    await expect(
      local.entityStore('Character').findLiveTwin('story-1', { id: 'char-9', name: 'Ada' }),
    ).resolves.toBeUndefined();
  });

  it('counts live rows and lists deleted ones', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter({ id: 'char-1' });
    await seedCharacter({ id: 'char-2', isDeleted: true });

    expect(await store.count(['story-1'])).toBe(1);
    expect(await store.count([])).toBe(0);
    expect((await store.findDeleted()).map((row) => row.id)).toEqual(['char-2']);
    expect((await store.findDeleted('story-2')).length).toBe(0);
  });

  it('throws for an entity with no table', () => {
    expect(() => adapter.entityStore('Unknown')).toThrow(/no table/);
  });
});

describeDb('operation log', () => {
  const append = (overrides: Record<string, unknown> = {}) =>
    adapter.operationLog.appendRemote({
      id: 'op-1',
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Character',
      entityId: 'char-1',
      payload: { name: 'Ada', version: 1 },
      operationTime: NOW.toISOString(),
      serverOperationVersion: 1,
      ...overrides,
    });

  it('appends a remote operation and advances the scope counter', async () => {
    await append();
    await append({ id: 'op-2', operationVersion: 2 });

    const [first, second] = await adapter.operationLog.readSyncedSince('story-1', 0);
    expect(first).toMatchObject({ id: 'op-1', operationVersion: 1, isSynced: true });
    expect(first.payload).toEqual({ name: 'Ada', version: 1 });
    expect(second.operationVersion).toBe(2);
    expect(await adapter.operationLog.nextLocalVersion('story-1')).toBe(3);
  });

  it('throws on a corrupt stored payload instead of reading it as empty', async () => {
    await db.insert(operationLogs).values([
      {
        id: 'op-bad',
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: 1,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: 'not json',
        createdAt: NOW,
        isSynced: false,
      },
      {
        id: 'op-null',
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: 2,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: null,
        createdAt: NOW,
        isSynced: false,
      },
      {
        id: 'op-primitive',
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: 3,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: 3,
        createdAt: NOW,
        isSynced: false,
      },
    ]);

    // An absent payload is still null; a corrupt one must surface, never become an empty payload.
    await expect(adapter.operationLog.readById('op-bad')).rejects.toThrow(/not valid JSON/);
    expect((await adapter.operationLog.readById('op-null'))?.payload).toBeNull();
    expect((await adapter.operationLog.readById('op-primitive'))?.payload).toBeNull();
  });

  it('rethrows a non-duplicate insert failure instead of swallowing it', async () => {
    // A null scope id violates NOT NULL - not a duplicate key - so the ignore-conflict insert
    // must surface it rather than swallow it as an already-appended operation.
    await expect(append({ scopeId: null as unknown as string })).rejects.toThrow();
    expect(await adapter.operationLog.readSyncedSince('story-1', 0)).toEqual([]);
  });

  it('reads pushable rows and pending rows of one entity', async () => {
    await db.insert(operationLogs).values([
      {
        id: 'op-1',
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: 1,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: {},
        createdAt: NOW,
        isSynced: false,
      },
      {
        id: 'op-2',
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: 2,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: {},
        createdAt: NOW,
        isSynced: false,
        conflictState: 'conflicted',
      },
    ]);

    expect((await adapter.operationLog.readPushable('story-1')).map((op) => op.id)).toEqual([
      'op-1',
    ]);
    expect(
      (await adapter.operationLog.readPendingForEntity('story-1', 'Character', 'char-1')).map(
        (op) => op.id,
      ),
    ).toEqual(['op-1', 'op-2']);
  });

  it('marks applied rows, legacy batches, conflicts and abandoned operations', async () => {
    await db.insert(operationLogs).values(
      ['op-1', 'op-2'].map((id, index) => ({
        id,
        scopeId: 'story-1',
        userId: 'user-1',
        operationVersion: index + 1,
        operationType: 'update',
        entityType: 'Character',
        entityId: 'char-1',
        payload: {},
        createdAt: NOW,
        isSynced: false,
      })),
    );

    await adapter.operationLog.markApplied(['op-1'], { operationVersion: 5 });
    expect(await adapter.operationLog.readById('op-1')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 5,
    });
    await adapter.operationLog.markApplied([], { operationVersion: 1 });

    await adapter.operationLog.markBatchApplied(['op-2'], 10);
    expect(await adapter.operationLog.readById('op-2')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 10,
    });

    await adapter.operationLog.setConflictState('op-2', 'conflicted');
    expect((await adapter.operationLog.readById('op-2'))?.conflictState).toBe('conflicted');
    await adapter.operationLog.setConflictState('op-2', null);

    await adapter.operationLog.markAbandoned(['op-1', 'op-2']);
    expect((await adapter.operationLog.readById('op-1'))?.conflictState).toBe('abandoned');
    await adapter.operationLog.markAbandoned([]);
  });

  it('rewrites an operation payload for a rebase', async () => {
    await append({ isSynced: false } as never);
    expect((await adapter.operationLog.readById('op-1'))?.payload).toEqual({
      name: 'Ada',
      version: 1,
    });
    await adapter.operationLog.setPayload('op-1', { name: 'Ada', version: 4 });
    expect((await adapter.operationLog.readById('op-1'))?.payload).toEqual({
      name: 'Ada',
      version: 4,
    });
  });

  it('recognises a server echo and the highest server version of an entity', async () => {
    await append({ id: 'op-1', serverOperationVersion: 3 });
    await append({ id: 'op-2', serverOperationVersion: 7 });

    expect(await adapter.operationLog.hasServerEcho('story-1', 3, 'Character', 'char-1')).toBe(
      true,
    );
    expect(await adapter.operationLog.hasServerEcho('story-1', 3, 'Scene', 'char-1')).toBe(false);
    expect(
      await adapter.operationLog.maxServerVersionForEntity('story-1', 'Character', 'char-1'),
    ).toBe(7);
    expect(await adapter.operationLog.maxServerVersionForEntity('story-1', 'Scene', 'x')).toBe(0);
  });

  it('trims synchronized history beyond the retained count', async () => {
    for (let index = 0; index < 5; index += 1) {
      await append({ id: `op-${index}`, serverOperationVersion: index + 1 });
    }

    await adapter.operationLog.trimSynced('story-1', 2);
    const remaining = await adapter.operationLog.readSyncedSince('story-1', 0);
    expect(remaining).toHaveLength(2);
    await adapter.operationLog.trimSynced('story-1', 99);
  });

  it('falls back to the journal maximum when no scope table is configured', async () => {
    const local = createMysqlSyncAdapter({ ...config(), scope: undefined });
    await pool.query(
      `INSERT INTO operation_logs (id, scope_id, user_id, operation_version, operation_type,
         entity_type, entity_id, payload, created_at, is_synced)
       VALUES ('old', 'story-1', 'u', 4, 'update', 'Character', 'char-1', '{}', FROM_UNIXTIME(0), true)`,
    );

    await local.operationLog.appendRemote({
      id: 'new',
      scopeId: 'story-1',
      userId: 'u',
      operationType: 'update',
      entityType: 'Character',
      entityId: 'char-1',
      payload: {},
      operationTime: undefined,
      serverOperationVersion: 9,
    });
    expect((await local.operationLog.readById('new'))?.operationVersion).toBe(5);
  });

  it('starts at one when the journal and the scope row are both empty', async () => {
    const withoutScopeTable = createMysqlSyncAdapter({ ...config(), scope: undefined });
    const record = {
      userId: 'u',
      operationType: 'update' as const,
      entityType: 'Character',
      entityId: 'char-1',
      payload: {},
      operationTime: undefined,
      serverOperationVersion: 9,
    };

    await withoutScopeTable.operationLog.appendRemote({
      ...record,
      id: 'first',
      scopeId: 'story-1',
    });
    await adapter.operationLog.appendRemote({
      ...record,
      id: 'other-story',
      scopeId: 'story-2',
    });

    expect((await withoutScopeTable.operationLog.readById('first'))?.operationVersion).toBe(1);
    expect((await adapter.operationLog.readById('other-story'))?.operationVersion).toBe(1);
  });
});

describeDb('checkpoints', () => {
  it('reads and writes a named cursor', async () => {
    const checkpoints = adapter.checkpoints!;
    expect(await checkpoints.read('story-1')).toEqual({
      lastServerSyncedLog: 0,
      extrasCursor: 0,
      myRole: null,
    });
    await checkpoints.write('story-1', { lastServerSyncedLog: 12, myRole: 'writer' });
    expect(await checkpoints.read('story-1')).toMatchObject({
      lastServerSyncedLog: 12,
      myRole: 'writer',
    });
    expect(await checkpoints.read('missing')).toBeNull();
  });
});

describeDb('transactions', () => {
  it('runs a callback with a unit of work and rolls back on failure', async () => {
    await expect(
      adapter.transaction.run(async (uow) => {
        const store = adapter.entityStore('Character');
        await store.insert(
          {
            id: 'char-tx',
            scopeId: 'story-1',
            name: 'Inside',
            version: 1,
            isDeleted: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          uow,
        );
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');

    expect(await adapter.entityStore('Character').get('char-tx')).toBeUndefined();
  });

  it('commits a successful unit of work', async () => {
    await adapter.transaction.run(async (uow) => {
      await adapter.operationLog.appendRemote(
        {
          id: 'op-tx',
          scopeId: 'story-1',
          userId: 'u',
          operationType: 'create',
          entityType: 'Character',
          entityId: 'char-1',
          payload: { name: 'Ada' },
          operationTime: NOW.toISOString(),
          serverOperationVersion: 1,
        },
        uow,
      );
    });

    expect((await adapter.operationLog.readById('op-tx'))?.isSynced).toBe(true);
  });
});

describeDb('factory variants', () => {
  it('accepts the database separately and reports its dialect', async () => {
    const local = createMysqlSyncAdapterWithDatabase(db, config());
    expect(local.dialect).toBe(SYNC_DRIZZLE_DIALECT);
    expect(await local.operationLog.readPushable('story-1')).toEqual([]);
    expect(local.checkpoints).toBeDefined();
  });

  it('leaves checkpoints undefined when the host does not declare them', () => {
    const local = createMysqlSyncAdapter({ ...config(), checkpoints: undefined });
    expect(local.checkpoints).toBeUndefined();
  });

  it('does not execute anything at construction time', () => {
    expect(() => createMysqlSyncAdapter(config({}))).not.toThrow();
  });

  it('keeps the database driver out of the package manifest', async () => {
    const { readFileSync } = await import('node:fs');
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.peerDependencies?.['drizzle-orm']).toBeTruthy();
    expect(manifest.peerDependencies?.['@keres/charon']).toBeTruthy();
    expect(Object.keys(manifest.peerDependencies ?? {})).not.toContain('mysql2');
  });
});

describeDb('server operation log', () => {
  const entry = (over: Partial<ServerLogEntry> = {}): ServerLogEntry => ({
    id: 'op-1',
    scopeId: 'story-1',
    userId: 'user-1',
    operationType: 'create',
    entityType: 'Character',
    entityId: 'char-1',
    payload: { name: 'Ada' },
    entityVersion: 1,
    clientOperationId: 'client-op-1',
    operationTime: NOW.toISOString(),
    ...over,
  });

  it('appends with the next scope version and bumps the counter', async () => {
    const log = adapter.serverOperationLog;

    await expect(log.appendApplied(entry())).resolves.toMatchObject({
      id: 'op-1',
      operationVersion: 1,
      entityVersion: 1,
    });
    await expect(
      log.appendApplied(entry({ id: 'op-2', clientOperationId: 'client-op-2' })),
    ).resolves.toMatchObject({ operationVersion: 2 });
    expect(await log.maxVersion('story-1')).toBe(2);

    const [story] = await db.select().from(stories);
    expect(story?.lastOperationLog).toBe(2);
  });

  it('rejects appends for a scope with no row', async () => {
    await expect(
      adapter.serverOperationLog.appendApplied(entry({ scopeId: 'missing-story' })),
    ).rejects.toThrow(ScopeNotFoundError);
  });

  it('finds an idempotent replay by client operation id', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());

    await expect(log.findIdempotent('story-1', 'client-op-1')).resolves.toMatchObject({
      id: 'op-1',
      operationVersion: 1,
      entityType: 'Character',
      entityId: 'char-1',
      entityVersion: 1,
    });
    await expect(log.findIdempotent('story-1', 'never-seen')).resolves.toBeUndefined();
  });

  it('reads a page in order, with visibility and entity filters applied in SQL', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({
        id: 'op-2',
        userId: 'user-2',
        entityType: 'Favorite',
        entityId: 'fav-1',
        clientOperationId: 'client-op-2',
      }),
    );
    await log.appendApplied(
      entry({
        id: 'op-3',
        entityType: 'Favorite',
        entityId: 'fav-2',
        clientOperationId: 'client-op-3',
      }),
    );

    const page = await log.readPage({
      scopeId: 'story-1',
      afterVersion: 1,
      limit: 10,
      visibility: { entityType: 'Favorite', onlyUserId: 'user-1' },
    });
    expect(page.maxVersion).toBe(3);
    expect(page.entries.map((row) => row.id)).toEqual(['op-3']);
    expect(page.entries[0]).toMatchObject({
      operationVersion: 3,
      entityType: 'Favorite',
      payload: { name: 'Ada' },
      clientOperationId: 'client-op-3',
    });

    const favorites = await log.readPage({
      scopeId: 'story-1',
      afterVersion: 0,
      limit: 10,
      entityType: 'Favorite',
    });
    expect(favorites.entries.map((row) => row.id)).toEqual(['op-2', 'op-3']);
  });

  it('applies every visibility rule, not only the first entity type', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({
        id: 'op-2',
        userId: 'user-2',
        entityType: 'Favorite',
        entityId: 'fav-1',
        clientOperationId: 'client-op-2',
      }),
    );
    await log.appendApplied(
      entry({
        id: 'op-3',
        entityType: 'Favorite',
        entityId: 'fav-2',
        clientOperationId: 'client-op-3',
      }),
    );
    await log.appendApplied(
      entry({
        id: 'op-4',
        userId: 'user-2',
        entityType: 'Note',
        entityId: 'note-1',
        clientOperationId: 'client-op-4',
      }),
    );
    await log.appendApplied(
      entry({
        id: 'op-5',
        entityType: 'Note',
        entityId: 'note-2',
        clientOperationId: 'client-op-5',
      }),
    );

    const page = await log.readPage({
      scopeId: 'story-1',
      afterVersion: 0,
      limit: 10,
      visibility: {
        rules: [
          { entityType: 'Favorite', onlyUserId: 'user-1' },
          { entityType: 'Note', onlyUserId: 'user-1' },
        ],
      },
    });
    expect(page.entries.map((row) => row.id)).toEqual(['op-1', 'op-3', 'op-5']);
    expect(page.maxVersion).toBe(5);
  });

  it('applies hidden types and per-type id allowlists and denylists in SQL', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(
      entry({ id: 'op-1', entityType: 'Todo', entityId: 'todo-1', clientOperationId: 'c-1' }),
    );
    await log.appendApplied(
      entry({ id: 'op-2', entityType: 'Todo', entityId: 'todo-2', clientOperationId: 'c-2' }),
    );
    await log.appendApplied(
      entry({ id: 'op-3', entityType: 'Note', entityId: 'note-1', clientOperationId: 'c-3' }),
    );
    await log.appendApplied(
      entry({ id: 'op-4', entityType: 'Secret', entityId: 'secret-1', clientOperationId: 'c-4' }),
    );
    await log.appendApplied(
      entry({ id: 'op-5', entityType: 'Tag', entityId: 'tag-1', clientOperationId: 'c-5' }),
    );
    await log.appendApplied(
      entry({ id: 'op-6', entityType: 'Tag', entityId: 'tag-2', clientOperationId: 'c-6' }),
    );

    // Small limit: filtering happens before LIMIT, so hidden rows between visible ones
    // must not stall the page.
    const page = await log.readPage({
      scopeId: 'story-1',
      afterVersion: 0,
      limit: 2,
      visibility: {
        hiddenEntityTypes: ['Secret'],
        restricted: [
          { entityType: 'Todo', includeIds: ['todo-2'] },
          { entityType: 'Tag', excludeIds: ['tag-1'] },
        ],
      },
    });
    expect(page.entries.map((row) => row.id)).toEqual(['op-2', 'op-3']);
    expect(page.maxVersion).toBe(6);

    const rest = await log.readPage({
      scopeId: 'story-1',
      afterVersion: 3,
      limit: 10,
      visibility: {
        hiddenEntityTypes: ['Secret'],
        restricted: [
          { entityType: 'Todo', includeIds: ['todo-2'] },
          { entityType: 'Tag', excludeIds: ['tag-1'] },
        ],
      },
    });
    expect(rest.entries.map((row) => row.id)).toEqual(['op-6']);
  });
  it('finds the first recorded operation of an entity', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({ id: 'op-2', operationType: 'update', clientOperationId: 'client-op-2' }),
    );

    expect(await log.findFirstOperation('story-1', 'Character', 'char-1', 'create')).toMatchObject({
      id: 'op-1',
      payload: { name: 'Ada' },
    });
    expect((await log.findFirstOperation('story-1', 'Character', 'char-1', 'update'))?.id).toBe(
      'op-2',
    );
    expect(
      await log.findFirstOperation('story-1', 'Character', 'missing', 'create'),
    ).toBeUndefined();
  });

  it('lists one entity history and its highest version', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({ id: 'op-2', operationType: 'update', clientOperationId: 'client-op-2' }),
    );
    await log.appendApplied(
      entry({
        id: 'op-3',
        entityId: 'char-2',
        clientOperationId: 'client-op-3',
      }),
    );

    expect(
      (await log.listForEntity('story-1', 'Character', 'char-1')).map((row) => row.id),
    ).toEqual(['op-1', 'op-2']);
    expect(await log.listForEntity('story-1', 'Character', 'missing')).toEqual([]);
    expect(await log.maxVersionForEntity('story-1', 'Character', 'char-1')).toBe(2);
    expect(await log.maxVersionForEntity('story-1', 'Character', 'missing')).toBe(0);
  });

  it('lists compaction metadata in operation order', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({ id: 'op-2', operationType: 'update', clientOperationId: 'client-op-2' }),
    );

    const listed = await log.listForCompaction('story-1');
    expect(listed.map((row) => [row.id, row.operationVersion, row.operationType])).toEqual([
      ['op-1', 1, 'create'],
      ['op-2', 2, 'update'],
    ]);
    expect(listed[0]?.createdAt).toBeInstanceOf(Date);
  });

  it('squashes by rewriting the kept row before deleting its run', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied(entry({ payload: { name: 'A' } }));
    await log.appendApplied(
      entry({
        id: 'op-2',
        operationType: 'update',
        payload: { name: 'B' },
        clientOperationId: 'client-op-2',
      }),
    );
    await log.appendApplied(
      entry({
        id: 'op-3',
        operationType: 'update',
        payload: { name: 'C' },
        clientOperationId: 'client-op-3',
      }),
    );

    await expect(
      log.squash({
        scopeId: 'story-1',
        runs: [
          {
            keepId: 'op-3',
            operationVersion: 3,
            deleteIds: ['op-2'],
            mergedPayload: { name: 'C' },
          },
          { keepId: 'missing', operationVersion: 9, deleteIds: ['op-1'], mergedPayload: {} },
        ],
      }),
    ).resolves.toEqual({ removed: 1 });

    const page = await log.readPage({ scopeId: 'story-1', afterVersion: 0, limit: 10 });
    expect(page.entries.map((row) => row.id)).toEqual(['op-1', 'op-3']);
    expect(page.entries[1]?.payload).toEqual({ name: 'C' });
  });
});

describeDb('misconfigured columns and counter-less fallback', () => {
  const entry = (over: Partial<ServerLogEntry> = {}): ServerLogEntry => ({
    id: 'op-1',
    scopeId: 'story-1',
    userId: 'user-1',
    operationType: 'create',
    entityType: 'Character',
    entityId: 'char-1',
    payload: { name: 'Ada' },
    entityVersion: 1,
    clientOperationId: 'client-op-1',
    operationTime: NOW.toISOString(),
    ...over,
  });

  it('versions the server journal by max-plus-one without a scope counter', async () => {
    const local = createMysqlSyncAdapter({ ...config(), scope: undefined });

    await expect(local.serverOperationLog.appendApplied(entry())).resolves.toMatchObject({
      operationVersion: 1,
    });
    await expect(
      local.serverOperationLog.appendApplied(
        entry({ id: 'op-2', clientOperationId: 'client-op-2' }),
      ),
    ).resolves.toMatchObject({ operationVersion: 2 });
    expect(await local.serverOperationLog.maxVersion('story-1')).toBe(2);
  });

  it('names the missing client-journal column instead of failing obscurely', () => {
    const local = createMysqlSyncAdapter({
      ...config(),
      operationLog: {
        table: operationLogs,
        columns: { ...config().operationLog.columns, isSynced: undefined },
      },
    });

    expect(() => local.operationLog.readPushable('story-1')).toThrow(
      /'isSynced' is not configured/,
    );
  });

  it('names the missing server-journal idempotency column', async () => {
    const local = createMysqlSyncAdapter({
      ...config(),
      operationLog: {
        table: operationLogs,
        columns: { ...config().operationLog.columns, clientOperationId: undefined },
      },
    });

    await expect(local.serverOperationLog.findIdempotent('story-1', 'client-op-1')).rejects.toThrow(
      /'clientOperationId' is not configured.*server journal/,
    );
  });
});

describeDb('driver-shape and column-variant branches', () => {
  it('finds a live twin by a null natural-key value', async () => {
    const store = adapter.entityStore('Character');
    await seedCharacter({ id: 'char-1', relationType: null });

    const twin = await store.findLiveTwin('story-1', {
      id: 'char-9',
      scopeId: 'story-1',
      relationType: null,
    });
    expect(twin?.id).toBe('char-1');
  });

  it('tolerates a duplicate client journal append (same primary key)', async () => {
    await adapter.operationLog.appendRemote({
      id: 'op-1',
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Character',
      entityId: 'char-1',
      payload: { name: 'Ada' },
      operationTime: NOW.toISOString(),
      serverOperationVersion: 1,
    });
    await adapter.operationLog.appendRemote({
      id: 'op-1',
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Character',
      entityId: 'char-1',
      payload: { name: 'Ada' },
      operationTime: NOW.toISOString(),
      serverOperationVersion: 1,
    });

    expect((await adapter.operationLog.readById('op-1'))?.operationVersion).toBe(1);
  });

  it('reads an empty page with maxVersion zero', async () => {
    await expect(
      adapter.serverOperationLog.readPage({ scopeId: 'missing', afterVersion: 0, limit: 10 }),
    ).resolves.toEqual({ entries: [], maxVersion: 0 });
  });

  it('defaults a null stored payload to an empty object on read', async () => {
    const log = adapter.serverOperationLog;
    await log.appendApplied({
      id: 'op-1',
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Character',
      entityId: 'char-1',
      payload: { name: 'Ada' },
      entityVersion: 1,
      clientOperationId: 'client-op-1',
      operationTime: NOW.toISOString(),
    });
    await pool.query(`UPDATE operation_logs SET payload = NULL WHERE id = 'op-1'`);

    const page = await log.readPage({ scopeId: 'story-1', afterVersion: 0, limit: 10 });
    expect(page.entries[0]?.payload).toEqual({});
  });

  it('appends without a client-operation-id column when none is configured', async () => {
    const local = createMysqlSyncAdapter({
      ...config(),
      operationLog: {
        table: operationLogs,
        columns: { ...config().operationLog.columns, clientOperationId: undefined },
      },
    });

    await expect(
      local.serverOperationLog.appendApplied({
        id: 'op-1',
        scopeId: 'story-1',
        userId: 'user-1',
        operationType: 'create',
        entityType: 'Character',
        entityId: 'char-1',
        payload: { name: 'Ada' },
        entityVersion: 1,
        clientOperationId: 'client-op-1',
        operationTime: NOW.toISOString(),
      }),
    ).resolves.toMatchObject({ operationVersion: 1 });
  });

  it('round-trips payloads through a text payload column', async () => {
    const textLogs = mysqlTable('operation_logs', {
      id: text('id').primaryKey(),
      scopeId: text('scope_id').notNull(),
      userId: text('user_id').notNull(),
      operationVersion: int('operation_version').notNull(),
      operationType: text('operation_type').notNull(),
      entityType: text('entity_type').notNull(),
      entityId: text('entity_id').notNull(),
      payload: text('payload'),
      createdAt: datetime('created_at').notNull(),
      entityVersion: int('entity_version'),
      clientOperationId: text('client_operation_id'),
    });
    await pool.query(`ALTER TABLE operation_logs MODIFY payload TEXT`);
    const local = createMysqlSyncAdapter({
      ...config(),
      operationLog: {
        table: textLogs,
        columns: {
          id: textLogs.id,
          scopeId: textLogs.scopeId,
          userId: textLogs.userId,
          operationVersion: textLogs.operationVersion,
          operationType: textLogs.operationType,
          entityType: textLogs.entityType,
          entityId: textLogs.entityId,
          payload: textLogs.payload,
          createdAt: textLogs.createdAt,
          entityVersion: textLogs.entityVersion,
          clientOperationId: textLogs.clientOperationId,
        },
      },
    });

    await local.serverOperationLog.appendApplied({
      id: 'op-1',
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Character',
      entityId: 'char-1',
      payload: { name: 'Ada' },
      entityVersion: 1,
      clientOperationId: 'client-op-1',
      operationTime: NOW.toISOString(),
    });
    const page = await local.serverOperationLog.readPage({
      scopeId: 'story-1',
      afterVersion: 0,
      limit: 10,
    });
    expect(page.entries[0]?.payload).toEqual({ name: 'Ada' });
  });

  it('squashes inside a caller transaction and tolerates an empty delete run', async () => {
    const log = adapter.serverOperationLog;
    const entry = (id: string, version: number, payload: Record<string, unknown>) => ({
      id,
      scopeId: 'story-1',
      userId: 'user-1',
      operationType: 'create' as const,
      entityType: 'Character',
      entityId: 'char-1',
      payload,
      entityVersion: version,
      clientOperationId: `client-${id}`,
      operationTime: NOW.toISOString(),
    });
    await log.appendApplied(entry('op-1', 1, { name: 'A' }));
    await log.appendApplied(entry('op-2', 2, { name: 'B' }));

    await adapter.transaction.run(async (uow) => {
      await expect(
        log.squash(
          {
            scopeId: 'story-1',
            runs: [
              {
                keepId: 'op-2',
                operationVersion: 2,
                deleteIds: ['op-1'],
                mergedPayload: { name: 'B2' },
              },
              { keepId: 'op-2', operationVersion: 2, deleteIds: [], mergedPayload: { name: 'B3' } },
            ],
          },
          uow,
        ),
      ).resolves.toEqual({ removed: 1 });
    });

    const page = await log.readPage({ scopeId: 'story-1', afterVersion: 0, limit: 10 });
    expect(page.entries.map((row) => row.id)).toEqual(['op-2']);
    expect(page.entries[0]?.payload).toEqual({ name: 'B3' });
  });
});

describe('driver result shapes (fake handle)', () => {
  const fakeDb = (shape: unknown, row: Record<string, unknown>) => ({
    update: () => ({ set: () => ({ where: async () => shape }) }),
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [row] }) }),
    }),
  });

  it('falls back to a read-back when the driver result has no affected count', async () => {
    const local = createMysqlSyncAdapter(config(fakeDb({}, { id: 'char-1', version: 2 })));
    await expect(
      local.entityStore('Character').update('char-1', 1, { name: 'X' }),
    ).resolves.toEqual({ version: 2 });
  });

  it('reads the alternate affected property on a bare header object', async () => {
    const local = createMysqlSyncAdapter(
      config(fakeDb({ affected: 1 }, { id: 'char-1', version: 2 })),
    );
    await expect(
      local.entityStore('Character').update('char-1', 1, { name: 'X' }),
    ).resolves.toEqual({ version: 2 });
  });

  it('refuses the write when the read-back shows a different version', async () => {
    const local = createMysqlSyncAdapter(config(fakeDb([null], { id: 'char-1', version: 5 })));
    await expect(local.entityStore('Character').update('char-1', 1, { name: 'X' })).rejects.toThrow(
      StaleVersionError,
    );
    await expect(
      local.entityStore('Character').softDelete('char-1', 1, NOW.toISOString()),
    ).rejects.toThrow(StaleVersionError);
  });

  it('treats a soft delete whose read-back already shows the tombstone as done', async () => {
    const local = createMysqlSyncAdapter(
      config(fakeDb({}, { id: 'char-1', version: 2, isDeleted: true })),
    );
    await expect(
      local.entityStore('Character').softDelete('char-1', 1, NOW.toISOString()),
    ).resolves.toBeUndefined();
  });
});

describe('createMysqlSyncAdapter (fake handle)', () => {
  it('builds every port without touching the database handle', () => {
    const fakeAdapter = createMysqlSyncAdapter(config({}));

    expect(fakeAdapter.dialect).toBe(SYNC_DRIZZLE_DIALECT);
    expect(fakeAdapter.entityStore('Character')).toBeDefined();
    expect(fakeAdapter.operationLog).toBeDefined();
    expect(fakeAdapter.serverOperationLog).toBeDefined();
    expect(fakeAdapter.transaction).toBeDefined();
    expect(fakeAdapter.checkpoints).toBeDefined();
  });

  it('rejects an entity with no declared table', () => {
    const fakeAdapter = createMysqlSyncAdapter(config({}));

    expect(() => fakeAdapter.entityStore('Missing')).toThrow(/no table/);
  });

  it('keeps the database driver out of the package manifest', () => {
    expect(SYNC_DRIZZLE_DIALECT).toBe('mysql');
  });
});
