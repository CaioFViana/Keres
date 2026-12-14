import type { ConflictRow, ConflictStorePort } from '@keres/charon/client';
import { and, asc, eq } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import * as schema from '@/src/db/schema';
import { createULID } from '@/src/utils/entity/entityUtils';

/**
 * The Drizzle binding of the generic `ConflictStorePort`: every conflict-table query the
 * coordinator needs, plus the local-operation append a resolution records its rebased edit
 * through (sequenced against the story's counter, under the caller's op-log lock).
 */
/** A stored conflict row under the port's names: the scope column is `storyId` here. */
function toConflictRow(row: schema.SyncConflictSelect): ConflictRow {
  return { ...row, scopeId: row.storyId } as unknown as ConflictRow;
}

export function createConflictStore(db: AppDrizzleClient): ConflictStorePort {
  const pendingWhere = (scopeId?: string) =>
    scopeId
      ? and(eq(schema.syncConflicts.status, 'pending'), eq(schema.syncConflicts.storyId, scopeId))
      : eq(schema.syncConflicts.status, 'pending');

  return {
    async getById(id) {
      const row = await db.query.syncConflicts.findFirst({
        where: eq(schema.syncConflicts.id, id),
      });
      return row ? toConflictRow(row) : undefined;
    },

    async findPending(scopeId, entityType, entityId) {
      const row = await db.query.syncConflicts.findFirst({
        where: and(
          eq(schema.syncConflicts.storyId, scopeId),
          eq(schema.syncConflicts.entityType, entityType),
          eq(schema.syncConflicts.entityId, entityId),
          eq(schema.syncConflicts.status, 'pending'),
        ),
      });
      return row ? toConflictRow(row) : undefined;
    },

    async listPending(scopeId) {
      const rows = await db.query.syncConflicts.findMany({
        where: pendingWhere(scopeId),
        orderBy: asc(schema.syncConflicts.detectedAt),
      });
      return rows.map(toConflictRow);
    },

    async countPending(scopeId) {
      const rows = await db.query.syncConflicts.findMany({
        where: pendingWhere(scopeId),
        columns: { id: true },
      });
      return rows.length;
    },

    async insert(row) {
      const { scopeId, ...rest } = row as unknown as Record<string, unknown> & {
        scopeId: string;
        localOperationType: string;
      };
      await db.insert(schema.syncConflicts).values({
        ...rest,
        storyId: scopeId,
        localOperationType: rest.localOperationType as 'create' | 'update' | 'delete',
        status: 'pending',
        resolution: null,
        resolvedAt: null,
      } as never);
    },

    async update(id, patch) {
      const { scopeId, ...rest } = patch as unknown as Record<string, unknown> & {
        scopeId?: string;
      };
      await db
        .update(schema.syncConflicts)
        .set({ ...rest, ...(scopeId !== undefined ? { storyId: scopeId } : {}) } as never)
        .where(eq(schema.syncConflicts.id, id));
    },

    async appendLocalOperation(input) {
      const story = await db.query.stories.findFirst({
        where: eq(schema.stories.id, input.scopeId),
        columns: { lastOperationLog: true, userId: true },
      });
      const nextOperationVersion = (story?.lastOperationLog || 0) + 1;

      await db.insert(schema.operationLogs).values({
        id: createULID(),
        storyId: input.scopeId,
        userId: story?.userId || 'local_user',
        operationVersion: nextOperationVersion,
        operationType: input.operationType,
        entityType: input.entityType,
        entityId: input.entityId,
        payload: JSON.stringify(input.payload),
        createdAt: new Date(),
        isSynced: false,
        conflictState: null,
      });

      await db
        .update(schema.stories)
        .set({ lastOperationLog: nextOperationVersion })
        .where(eq(schema.stories.id, input.scopeId));
    },
  };
}
