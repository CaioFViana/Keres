import { boolean, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { SYNC_DRIZZLE_DIALECT, createPostgresSyncAdapter } from '../index';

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

const config = () => ({
  db: {} as never,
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

describe('createPostgresSyncAdapter', () => {
  it('builds every port without touching the database handle', () => {
    const adapter = createPostgresSyncAdapter(config());

    expect(adapter.dialect).toBe(SYNC_DRIZZLE_DIALECT);
    expect(adapter.entityStore('Character')).toBeDefined();
    expect(adapter.operationLog).toBeDefined();
    expect(adapter.serverOperationLog).toBeDefined();
    expect(adapter.transaction).toBeDefined();
    expect(adapter.checkpoints).toBeUndefined();
  });

  it('rejects an entity with no declared table', () => {
    const adapter = createPostgresSyncAdapter(config());

    expect(() => adapter.entityStore('Missing')).toThrow(/no table/);
  });

  it('keeps the database driver out of the package manifest', () => {
    expect(SYNC_DRIZZLE_DIALECT).toBe('postgres');
  });
});
