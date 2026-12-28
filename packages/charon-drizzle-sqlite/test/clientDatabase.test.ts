import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import { checkClientDatabaseConformance } from '@keres/charon/testing';
import { createSqliteClientDatabase } from '../index';
import type { Row } from '@keres/charon';

/**
 * The shipped client database over a Keres-shaped schema: every scope column is keyed
 * `storyId` instead of the generic `scopeId`, which the config maps explicitly.
 */

const scopes = sqliteTable('scopes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  lastOperationLog: integer('last_operation_log').notNull().default(0),
  lastServerSyncedLog: integer('last_server_synced_log').notNull().default(0),
  lastPublicFavoriteLog: integer('last_public_favorite_log').notNull().default(0),
  myRole: text('my_role'),
  favoriteBehavior: text('favorite_behavior').notNull().default('individual'),
  capabilities: text('capabilities', { mode: 'json' }),
  capabilityEpoch: integer('capability_epoch'),
  version: integer('version').notNull().default(1),
});

const operationLogs = sqliteTable('operation_logs', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  userId: text('user_id').notNull(),
  operationVersion: integer('operation_version').notNull(),
  operationType: text('operation_type').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  payload: text('payload'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  isSynced: integer('is_synced', { mode: 'boolean' }).notNull().default(false),
  serverOperationVersion: integer('server_operation_version'),
  conflictState: text('conflict_state'),
  entityVersion: integer('entity_version'),
  clientOperationId: text('client_operation_id'),
});

const todos = sqliteTable('todos', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  title: text('title').notNull(),
  version: integer('version').notNull(),
  isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const favorites = sqliteTable('favorites', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  version: integer('version').notNull(),
});

const syncConflicts = sqliteTable('sync_conflicts', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  reason: text('reason').notNull(),
  localOperationType: text('local_operation_type').notNull(),
  localOperationIds: text('local_operation_ids').notNull(),
  localValues: text('local_values').notNull(),
  serverValues: text('server_values'),
  clientVersion: integer('client_version'),
  serverVersion: integer('server_version'),
  message: text('message'),
  status: text('status').notNull(),
  resolution: text('resolution'),
  detectedAt: integer('detected_at', { mode: 'timestamp' }).notNull(),
  resolvedAt: integer('resolved_at', { mode: 'timestamp' }),
});

const SCHEMA = { scopes, operationLogs, todos, favorites, syncConflicts };
const NOW = new Date('2026-08-10T12:00:00.000Z');
const SCOPE = 'story-1';

const DDL = `
  CREATE TABLE scopes (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    last_operation_log INTEGER NOT NULL DEFAULT 0,
    last_server_synced_log INTEGER NOT NULL DEFAULT 0,
    last_public_favorite_log INTEGER NOT NULL DEFAULT 0,
    my_role TEXT, favorite_behavior TEXT NOT NULL DEFAULT 'individual',
    capabilities TEXT, capability_epoch INTEGER,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE operation_logs (
    id TEXT PRIMARY KEY, story_id TEXT NOT NULL, user_id TEXT NOT NULL,
    operation_version INTEGER NOT NULL, operation_type TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, payload TEXT,
    created_at INTEGER NOT NULL, is_synced INTEGER NOT NULL DEFAULT 0,
    server_operation_version INTEGER, conflict_state TEXT,
    entity_version INTEGER, client_operation_id TEXT
  );
  CREATE TABLE todos (
    id TEXT PRIMARY KEY, story_id TEXT NOT NULL, title TEXT NOT NULL,
    version INTEGER NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE favorites (
    id TEXT PRIMARY KEY, story_id TEXT NOT NULL, version INTEGER NOT NULL
  );
  CREATE TABLE sync_conflicts (
    id TEXT PRIMARY KEY, story_id TEXT NOT NULL, entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL, reason TEXT NOT NULL, local_operation_type TEXT NOT NULL,
    local_operation_ids TEXT NOT NULL, local_values TEXT NOT NULL, server_values TEXT,
    client_version INTEGER, server_version INTEGER, message TEXT,
    status TEXT NOT NULL, resolution TEXT, detected_at INTEGER NOT NULL, resolved_at INTEGER
  );
`;

function patchAsyncTransactions(raw: Database.Database): void {
  raw.transaction = ((fn: (...args: never[]) => unknown) => {
    const wrapper = (...args: never[]) => {
      const nested = raw.inTransaction;
      raw.exec(nested ? 'SAVEPOINT async_tx' : 'BEGIN');
      let result: unknown;
      try {
        result = fn(...args);
      } catch (error) {
        raw.exec(nested ? 'ROLLBACK TO async_tx' : 'ROLLBACK');
        if (nested) raw.exec('RELEASE async_tx');
        throw error;
      }
      const commit = <T>(value: T) => {
        raw.exec(nested ? 'RELEASE async_tx' : 'COMMIT');
        return value;
      };
      const rollback = (error: unknown): never => {
        raw.exec(nested ? 'ROLLBACK TO async_tx' : 'ROLLBACK');
        if (nested) raw.exec('RELEASE async_tx');
        throw error;
      };
      return result && typeof (result as { then?: unknown }).then === 'function'
        ? Promise.resolve(result).then(commit, rollback)
        : commit(result);
    };
    wrapper.deferred = wrapper;
    wrapper.immediate = wrapper;
    wrapper.exclusive = wrapper;
    wrapper.default = wrapper;
    wrapper.database = raw;
    return wrapper;
  }) as unknown as Database.Database['transaction'];
}

/** One fresh in-memory database plus the client database wired over it. */
function freshClientDatabase() {
  const raw = new Database(':memory:');
  raw.pragma('foreign_keys = ON');
  patchAsyncTransactions(raw);
  raw.exec(DDL);
  const db = drizzle(raw, { schema: SCHEMA });
  let idCounter = 0;
  const database = createSqliteClientDatabase({
    db,
    tables: { Todo: todos, Favorite: favorites },
    entities: {
      Todo: { columns: { scopeId: 'storyId' }, protectedFields: ['isDeleted'] },
      Favorite: { columns: { scopeId: 'storyId' } },
    },
    operationLog: {
      table: operationLogs,
      columns: {
        id: operationLogs.id,
        scopeId: operationLogs.storyId,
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
    scope: { table: scopes, id: scopes.id, lastOperationVersion: scopes.lastOperationLog },
    scopeState: {
      table: scopes,
      key: scopes.id,
      version: scopes.version,
      fields: {
        lastServerSyncedLog: scopes.lastServerSyncedLog,
        extrasCursor: scopes.lastPublicFavoriteLog,
        myRole: scopes.myRole,
      },
      extraFields: {
        favoriteBehavior: scopes.favoriteBehavior,
        capabilities: scopes.capabilities,
        capabilityEpoch: scopes.capabilityEpoch,
      },
      writableFields: {
        capabilities: scopes.capabilities,
        capabilityEpoch: scopes.capabilityEpoch,
      },
    },
    conflicts: {
      table: syncConflicts,
      columns: {
        id: syncConflicts.id,
        scopeId: syncConflicts.storyId,
        entityType: syncConflicts.entityType,
        entityId: syncConflicts.entityId,
        localOperationType: syncConflicts.localOperationType,
        localOperationIds: syncConflicts.localOperationIds,
        localValues: syncConflicts.localValues,
        serverValues: syncConflicts.serverValues,
        clientVersion: syncConflicts.clientVersion,
        serverVersion: syncConflicts.serverVersion,
        reason: syncConflicts.reason,
        message: syncConflicts.message,
        status: syncConflicts.status,
        resolution: syncConflicts.resolution,
        detectedAt: syncConflicts.detectedAt,
        resolvedAt: syncConflicts.resolvedAt,
      },
    },
    scopeColumnName: 'storyId',
    extrasEntityType: 'Favorite',
    newId: () => `op-${++idCounter}`,
  });

  const seedScope = async () => {
    await db.insert(scopes).values({ id: SCOPE, userId: 'user-1' });
  };
  const seedEntity = async (entityType: string, row: Row) => {
    const { scopeId, ...rest } = row as { scopeId?: string } & Record<string, unknown>;
    if (entityType === 'Todo') {
      await db.insert(todos).values({
        id: String(rest.id),
        storyId: String(scopeId),
        title: String(rest.title ?? 'Seeded'),
        version: Number(rest.version ?? 1),
        isDeleted: false,
        createdAt: NOW,
      });
    } else {
      await db.insert(favorites).values({
        id: String(rest.id),
        storyId: String(scopeId),
        version: Number(rest.version ?? 0),
      });
    }
  };

  return {
    raw,
    db,
    database,
    seedScope,
    seedEntity,
    cleanup: async () => {
      raw.close();
    },
  };
}

describe('client database conformance (storyId-keyed schema)', () => {
  it('passes the shared client database suite', async () => {
    await checkClientDatabaseConformance(async () => {
      const fresh = freshClientDatabase();
      return {
        database: fresh.database,
        scopeId: SCOPE,
        fingerprintEntityType: 'Favorite',
        supportsCapabilities: true,
        seedScope: fresh.seedScope,
        seedEntity: fresh.seedEntity,
        cleanup: fresh.cleanup,
      };
    });
  });
});

describe('storyId-keyed client database', () => {
  it('sequences local appends through the scope counter and aliases rows', async () => {
    const fresh = freshClientDatabase();
    try {
      await fresh.seedScope();
      await fresh.database.appendLocalOperation({
        scopeId: SCOPE,
        operationType: 'create',
        entityType: 'Todo',
        entityId: 'todo-1',
        payload: { title: 'First' },
      });
      await fresh.database.appendLocalOperation({
        scopeId: SCOPE,
        operationType: 'update',
        entityType: 'Todo',
        entityId: 'todo-1',
        payload: { title: 'Second' },
      });

      const pushable = await fresh.database.readPushable(SCOPE);
      expect(pushable.map((row) => row.operationVersion)).toEqual([1, 2]);
      expect(pushable[0]).toMatchObject({ scopeId: SCOPE, storyId: SCOPE, userId: 'user-1' });

      const scopeRow = await fresh.db.query.scopes.findFirst({
        where: eq(scopes.id, SCOPE),
      });
      expect(scopeRow?.lastOperationLog).toBe(2);
    } finally {
      fresh.cleanup();
    }
  });

  it('returns host extra fields on the scope state', async () => {
    const fresh = freshClientDatabase();
    try {
      await fresh.seedScope();
      await fresh.db
        .update(scopes)
        .set({ favoriteBehavior: 'individual_public' })
        .where(eq(scopes.id, SCOPE));
      const state = (await fresh.database.scope(SCOPE)) as {
        favoriteBehavior?: string;
        version?: number;
      };
      expect(state?.favoriteBehavior).toBe('individual_public');
      expect(state?.version).toBe(1);
    } finally {
      fresh.cleanup();
    }
  });

  it('drops protected and unknown fields and converts dates in entityColumns', () => {
    const fresh = freshClientDatabase();
    try {
      const columns = fresh.database.entityColumns('Todo', {
        id: 'todo-1',
        title: 'Kept',
        isDeleted: true,
        bogus: 1,
        createdAt: '2026-08-10T12:00:00.000Z',
      });
      expect(columns.title).toBe('Kept');
      expect('isDeleted' in columns).toBe(false);
      expect('bogus' in columns).toBe(false);
      expect(columns.createdAt).toBeInstanceOf(Date);
    } finally {
      fresh.cleanup();
    }
  });
});
