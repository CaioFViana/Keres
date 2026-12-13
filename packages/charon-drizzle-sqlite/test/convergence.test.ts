import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import { ConvergenceHarness, ReferenceSyncServer, runConvergenceFuzz } from '@keres/charon/testing';
import { createSqliteSyncAdapter } from '../index';

/**
 * Phase 7 exit evidence over a real adapter: the generic convergence harness (reference server
 * + devices + fuzz) running against the SQLite Drizzle adapter's server log and entity store.
 * Devices stay on the in-memory client database; the server side is the real adapter.
 */

const characters = sqliteTable('characters', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  name: text('name').notNull(),
  relationType: text('relation_type'),
  version: integer('version').notNull(),
  isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  deletedAt: integer('deleted_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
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

const stories = sqliteTable('stories', {
  id: text('id').primaryKey(),
  lastOperationLog: integer('last_operation_log').notNull().default(0),
});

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

function createHarness() {
  const raw = new Database(':memory:');
  patchAsyncTransactions(raw);
  raw.exec(`
    CREATE TABLE characters (
      id TEXT PRIMARY KEY, story_id TEXT NOT NULL, name TEXT NOT NULL, relation_type TEXT,
      version INTEGER NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE operation_logs (
      id TEXT PRIMARY KEY, story_id TEXT NOT NULL, user_id TEXT NOT NULL,
      operation_version INTEGER NOT NULL, operation_type TEXT NOT NULL,
      entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, payload TEXT,
      created_at INTEGER NOT NULL, is_synced INTEGER NOT NULL DEFAULT 0,
      server_operation_version INTEGER, conflict_state TEXT,
      entity_version INTEGER, client_operation_id TEXT
    );
    CREATE TABLE stories (
      id TEXT PRIMARY KEY, last_operation_log INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO stories (id) VALUES ('story-1');
  `);
  const adapter = createSqliteSyncAdapter({
    db: drizzle(raw),
    tables: { Character: characters },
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
    entities: { Character: { naturalKey: ['name'] } },
    scope: {
      table: stories,
      id: stories.id,
      lastOperationVersion: stories.lastOperationLog,
    },
  });
  const server = new ReferenceSyncServer({
    scopeId: 'story-1',
    userId: 'user-1',
    entities: ['Character'],
    operationLog: adapter.serverOperationLog,
    entityStoreFor: (name) => adapter.entityStore(name),
    transactions: adapter.transaction,
    naturalKeys: { Character: ['name'] },
  });
  return { raw, harness: new ConvergenceHarness({ server }) };
}

describe('convergence over the SQLite adapter', () => {
  it('converges edits across devices', async () => {
    const { raw, harness } = createHarness();
    try {
      const alice = harness.addDevice('alice');
      const bob = harness.addDevice('bob');
      await alice.createLocal('Character', 'char-1', { name: 'Ada' });
      await harness.syncAll();
      await bob.updateLocal('Character', 'char-1', { name: 'Ada Lovelace' });
      await harness.syncAll();
      await harness.assertConverged();
      expect(alice.row('Character', 'char-1')).toMatchObject({
        name: 'Ada Lovelace',
        version: 2,
      });
    } finally {
      raw.close();
    }
  });

  it('fuzz seed converges', async () => {
    const { raw, harness } = createHarness();
    try {
      harness.addDevice('alice');
      harness.addDevice('bob');
      await runConvergenceFuzz(harness, {
        seed: 3,
        steps: 40,
        entities: [
          {
            name: 'Character',
            createFields: (ctx) => ({ name: `Ada-${ctx.counter}` }),
            updateFields: (_row, ctx) => ({ name: `Ada-${ctx.counter}-edited` }),
          },
        ],
      });
    } finally {
      raw.close();
    }
  });
});
