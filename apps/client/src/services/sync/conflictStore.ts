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
      return row as unknown as ConflictRow | undefined;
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
      return row as unknown as ConflictRow | undefined;
    },

    async listPending(scopeId) {
      const rows = await db.query.syncConflicts.findMany({
        where: pendingWhere(scopeId),
        orderBy: asc(schema.syncConflicts.detectedAt),
      });
      return rows as unknown as ConflictRow[];
    },

    async countPending(scopeId) {
      const rows = await db.query.syncConflicts.findMany({
        where: pendingWhere(scopeId),
        columns: { id: true },
      });
      return rows.length;
    },

    async insert(row) {
      await db.insert(schema.syncConflicts).values({
        ...row,
        localOperationType: row.localOperationType as 'create' | 'update' | 'delete',
        status: 'pending',
        resolution: null,
        resolvedAt: null,
      });
    },

    async update(id, patch) {
      await db
        .update(schema.syncConflicts)
        .set(patch as never)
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
