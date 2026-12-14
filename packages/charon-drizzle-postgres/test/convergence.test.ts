import { boolean, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { describe, it } from 'vitest';
import { ConvergenceHarness, ReferenceSyncServer, runConvergenceFuzz } from '@keres/charon/testing';
import { createPostgresSyncAdapter } from '../index';

/**
 * Phase 7 exit evidence over a real adapter: the generic convergence harness against the
 * Postgres Drizzle adapter. Gated on `KERES_CHARON_CONFORMANCE_PG_URL` (same gate as the
 * conformance suite); devices stay on the in-memory client database.
 */

const characters = pgTable('characters', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull(),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: timestamp('deleted_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

const operationLogs = pgTable('operation_logs', {
  id: text('id').primaryKey(),
  scopeId: text('scope_id').notNull(),
  userId: text('user_id').notNull(),
  operationVersion: integer('operation_version').notNull(),
  operationType: text('operation_type').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  payload: jsonb('payload').notNull(),
  entityVersion: integer('entity_version'),
  clientOperationId: text('client_operation_id'),
  createdAt: timestamp('created_at').notNull(),
});

const stories = pgTable('stories', {
  id: text('id').primaryKey(),
  lastOperationLog: integer('last_operation_log').notNull().default(0),
});

const PG_URL = process.env.KERES_CHARON_CONFORMANCE_PG_URL;
if (process.env.KERES_CHARON_REQUIRE_DB && !PG_URL) {
  throw new Error(
    'KERES_CHARON_REQUIRE_DB is set but KERES_CHARON_CONFORMANCE_PG_URL is not: this suite needs its real database instead of skipping (bun run test:charon-db brings the compose databases up).',
  );
}

async function createHarness() {
  // One client on its own schema: this file may run beside the conformance suite, which
  // recreates the same table names in the public schema.
  const pool = new Client({ connectionString: PG_URL });
  await pool.connect();
  await pool.query(
    `DROP SCHEMA IF EXISTS conv CASCADE; CREATE SCHEMA conv; SET search_path TO conv;`,
  );
  const db = drizzle(pool);
  await pool.query(`
    DROP TABLE IF EXISTS operation_logs, characters, stories;
    CREATE TABLE characters (
      id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, name TEXT NOT NULL,
      version INTEGER NOT NULL, is_deleted BOOLEAN NOT NULL DEFAULT false,
      deleted_at TIMESTAMP, created_at TIMESTAMP NOT NULL, updated_at TIMESTAMP NOT NULL
    );
    CREATE TABLE operation_logs (
      id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, user_id TEXT NOT NULL,
      operation_version INTEGER NOT NULL, operation_type TEXT NOT NULL,
      entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, payload JSONB NOT NULL,
      entity_version INTEGER, client_operation_id TEXT,
      created_at TIMESTAMP NOT NULL
    );
    CREATE TABLE stories (
      id TEXT PRIMARY KEY, last_operation_log INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO stories (id) VALUES ('story-1');
  `);
  const adapter = createPostgresSyncAdapter({
    db,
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

describe.skipIf(!PG_URL)('convergence over the Postgres adapter (real Postgres)', () => {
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
