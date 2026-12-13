import { boolean, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { describe, it } from 'vitest';
import type { Row, ServerLogEntry } from '@keres/charon';
import {
  checkEntityStoreConformance,
  checkServerOperationLogConformance,
} from '@keres/charon/testing';
import { createPostgresSyncAdapter } from '../index';

/**
 * The shared conformance suite (plan §14.2) over a real Postgres. Gated on
 * `KERES_CHARON_CONFORMANCE_PG_URL`: without a database the suite skips (the fake-db SQL-shape
 * tests in `adapter.test.ts` still run everywhere), unless `KERES_CHARON_REQUIRE_DB` is set - as
 * `bun run test:charon-db` sets it - which makes a missing URL fail instead of skipping. Each
 * subject recreates the tables, so scenarios stay isolated.
 */

const characters = pgTable('characters', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: timestamp('deleted_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

const operationLogs = pgTable('operation_logs', {
  id: text('id').primaryKey(),
  storyId: text('story_id').notNull(),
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

const NOW = new Date('2026-08-10T12:00:00.000Z');

const PG_URL = process.env.KERES_CHARON_CONFORMANCE_PG_URL;
if (process.env.KERES_CHARON_REQUIRE_DB && !PG_URL) {
  throw new Error(
    'KERES_CHARON_REQUIRE_DB is set but KERES_CHARON_CONFORMANCE_PG_URL is not: this suite needs its real database instead of skipping (bun run test:charon-db brings the compose databases up).',
  );
}

async function createSubject() {
  const pool = new Pool({ connectionString: PG_URL });
  const db = drizzle(pool);
  await pool.query(`
    DROP TABLE IF EXISTS operation_logs, characters, stories;
    CREATE TABLE characters (
      id TEXT PRIMARY KEY, story_id TEXT NOT NULL, name TEXT NOT NULL,
      version INTEGER NOT NULL, is_deleted BOOLEAN NOT NULL DEFAULT false,
      deleted_at TIMESTAMP, created_at TIMESTAMP NOT NULL, updated_at TIMESTAMP NOT NULL
    );
    CREATE TABLE operation_logs (
      id TEXT PRIMARY KEY, story_id TEXT NOT NULL, user_id TEXT NOT NULL,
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
  return { pool, adapter };
}

let entryCounter = 0;
const entry = (over: Partial<ServerLogEntry> = {}): ServerLogEntry => {
  const n = ++entryCounter;
  return {
    id: `log-${n}`,
    scopeId: 'story-1',
    userId: 'user-1',
    operationType: 'create',
    entityType: 'Todo',
    entityId: `todo-${n}`,
    payload: { title: `Todo ${n}` },
    ...over,
  };
};

describe.skipIf(!PG_URL)('@keres/charon-drizzle-postgres conformance (real Postgres)', () => {
  it('passes the server operation log suite', async () => {
    await checkServerOperationLogConformance(async () => {
      const { pool, adapter } = await createSubject();
      return {
        log: adapter.serverOperationLog,
        scopeId: 'story-1',
        entry,
        cleanup: async () => pool.end(),
      };
    });
  });

  it('passes the entity store suite', async () => {
    await checkEntityStoreConformance(async () => {
      const { pool, adapter } = await createSubject();
      return {
        store: adapter.entityStore('Character'),
        scopeId: 'story-1',
        row: (over: Partial<Row> & { id: string }): Row => ({
          storyId: 'story-1',
          name: 'Ada',
          version: 1,
          isDeleted: false,
          createdAt: NOW,
          updatedAt: NOW,
          ...over,
        }),
        cleanup: async () => pool.end(),
      };
    });
  });
});
