import { boolean, datetime, int, json, mysqlTable, varchar } from 'drizzle-orm/mysql-core';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool, type Pool } from 'mysql2/promise';
import { describe, it } from 'vitest';
import { ConvergenceHarness, ReferenceSyncServer, runConvergenceFuzz } from '@keres/charon/testing';
import { createMysqlSyncAdapter } from '../index';

/**
 * Phase 7 exit evidence over a real adapter: the generic convergence harness against the
 * MySQL Drizzle adapter. Gated on `KERES_CHARON_CONFORMANCE_MYSQL_URL` (same gate as the
 * conformance suite); devices stay on the in-memory client database.
 */

const characters = mysqlTable('characters', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storyId: varchar('story_id', { length: 64 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  version: int('version').notNull(),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: datetime('deleted_at'),
  createdAt: datetime('created_at').notNull(),
  updatedAt: datetime('updated_at').notNull(),
});

const operationLogs = mysqlTable('operation_logs', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storyId: varchar('story_id', { length: 64 }).notNull(),
  userId: varchar('user_id', { length: 64 }).notNull(),
  operationVersion: int('operation_version').notNull(),
  operationType: varchar('operation_type', { length: 32 }).notNull(),
  entityType: varchar('entity_type', { length: 64 }).notNull(),
  entityId: varchar('entity_id', { length: 64 }).notNull(),
  payload: json('payload'),
  entityVersion: int('entity_version'),
  clientOperationId: varchar('client_operation_id', { length: 64 }),
  createdAt: datetime('created_at').notNull(),
});

const stories = mysqlTable('stories', {
  id: varchar('id', { length: 64 }).primaryKey(),
  lastOperationLog: int('last_operation_log').notNull().default(0),
});

const MYSQL_URL = process.env.KERES_CHARON_CONFORMANCE_MYSQL_URL;
if (process.env.KERES_CHARON_REQUIRE_DB && !MYSQL_URL) {
  throw new Error(
    'KERES_CHARON_REQUIRE_DB is set but KERES_CHARON_CONFORMANCE_MYSQL_URL is not: this suite needs its real database instead of skipping (bun run test:charon-db brings the compose databases up).',
  );
}

async function createHarness() {
  const pool: Pool = createPool(MYSQL_URL as string);
  const db = drizzle(pool);
  await pool.query(`DROP TABLE IF EXISTS operation_logs, characters, stories`);
  await pool.query(`
    CREATE TABLE characters (
      id VARCHAR(64) PRIMARY KEY, story_id VARCHAR(64) NOT NULL, name VARCHAR(255) NOT NULL,
      version INT NOT NULL, is_deleted BOOLEAN NOT NULL DEFAULT 0,
      deleted_at DATETIME NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
    )`);
  await pool.query(`
    CREATE TABLE operation_logs (
      id VARCHAR(64) PRIMARY KEY, story_id VARCHAR(64) NOT NULL, user_id VARCHAR(64) NOT NULL,
      operation_version INT NOT NULL, operation_type VARCHAR(32) NOT NULL,
      entity_type VARCHAR(64) NOT NULL, entity_id VARCHAR(64) NOT NULL, payload JSON NULL,
      entity_version INT NULL, client_operation_id VARCHAR(64) NULL,
      created_at DATETIME NOT NULL
    )`);
  await pool.query(`
    CREATE TABLE stories (
      id VARCHAR(64) PRIMARY KEY, last_operation_log INT NOT NULL DEFAULT 0
    )`);
  await pool.query(`INSERT INTO stories (id) VALUES ('story-1')`);
  const adapter = createMysqlSyncAdapter({
    db,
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
  return { pool, harness: new ConvergenceHarness({ server }) };
}

describe.skipIf(!MYSQL_URL)('convergence over the MySQL adapter (real MySQL)', () => {
  it('converges edits and a fuzz seed', async () => {
    const { pool, harness } = await createHarness();
    try {
      const alice = harness.addDevice('alice');
      harness.addDevice('bob');
      await alice.createLocal('Character', 'char-1', { name: 'Ada' });
      await harness.syncAll();
      await harness.assertConverged();

      await runConvergenceFuzz(harness, {
        seed: 5,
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
      await pool.end();
    }
  });
});
