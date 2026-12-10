import type { FavoriteBehavior } from '@keres/shared/entities/story/Story';
import { and, asc, eq, gt, inArray, isNull, lt, max, or } from 'drizzle-orm';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';
import * as schema from '@/src/db/schema';
import type { OperationLogSelect, SyncConflictSelect } from '@/src/db/schema';
import {
  columnsOf,
  getEntityTable,
  toEntityColumns,
} from '@/src/db/entityTableRegistry';
import { createULID } from '@/src/utils/entity/entityUtils';
import { computeLocalFavoritesFingerprint } from './syncFavoritesFingerprint';
import { parseJson } from './syncConflictHelpers';
import { trimSyncedOperationLogs } from './syncUtils';
import type { WireValues } from '@/src/types/wireValues';
import type { SyncContext } from './SyncContext';

/** A row of the local operation journal as the engine reads it. */
export type OperationLogRow = OperationLogSelect;

export interface StorySyncState {
  id: string;
  version: number;
  lastServerSyncedLog: number | null;
  lastPublicFavoriteLog: number | null;
  myRole: 'owner' | 'writer' | 'reader' | null;
  favoriteBehavior: FavoriteBehavior;
}

export interface FavoriteTargetRow {
  entityType: string;
  entityId: string;
  userId: string;
}

/** A pending conflict row, as the engine reads it. */
export type PendingConflictRow = Pick<
  SyncConflictSelect,
  | 'id'
  | 'entityType'
  | 'entityId'
  | 'localOperationType'
  | 'localOperationIds'
  | 'serverValues'
  | 'serverVersion'
  | 'reason'
  | 'message'
>;

export interface RemoteOperationWrite {
  id?: string;
  storyId: string;
  userId: string;
  operationType: 'create' | 'update' | 'delete';
  entityType: string;
  entityId: string;
  payload: unknown;
  operationTime?: string;
  serverOperationVersion: number;
}

/**
 * The engine's view of the local database.
 *
 * The engine modules are dialect-free: every SQL statement they need lives here, behind a method
 * named after its purpose. This file and its collaborators are the only ones that know Drizzle and
 * the client's schema, which is what lets the engine move to `packages/sync/client` later without
 * carrying the database with it.
 */
export interface SyncDatabase {
  story(storyId: string): Promise<StorySyncState | undefined>;
  writeStorySyncState(
    storyId: string,
    values: {
      lastServerSyncedLog?: number;
      lastPublicFavoriteLog?: number;
      myRole?: 'owner' | 'writer' | 'reader';
    },
  ): Promise<void>;

  readPushable(storyId: string): Promise<OperationLogRow[]>;
  readPendingForEntity(
    storyId: string,
    entityType: string,
    entityId: string,
  ): Promise<OperationLogRow[]>;
  readById(id: string): Promise<OperationLogRow | undefined>;
  readIncorporatedOperations(storyId: string, afterServerVersion: number): Promise<OperationLogRow[]>;
  hasServerEcho(
    storyId: string,
    serverOperationVersion: number,
    entityType: string,
    entityId: string,
  ): Promise<boolean>;
  maxServerVersionForEntity(
    storyId: string,
    entityType: string,
    entityId: string,
  ): Promise<number>;

  markApplied(id: string, serverOperationVersion: number): Promise<void>;
  markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void>;
  setConflictState(id: string, state: 'conflicted' | 'abandoned' | null): Promise<void>;
  markAbandoned(ids: readonly string[]): Promise<void>;
  setPayload(id: string, payload: WireValues): Promise<void>;
  appendRemote(operation: RemoteOperationWrite, tx?: AppDrizzleTransaction): Promise<void>;
  trim(storyId: string): Promise<void>;
  transaction<T>(run: (tx: AppDrizzleTransaction) => Promise<T>): Promise<T>;

  entityExists(entityType: string): boolean;
  entityHasStoryColumn(entityType: string): boolean;
  entityColumns(entityType: string, values: WireValues): WireValues;
  readEntity(
    entityType: string,
    id: string,
    tx?: AppDrizzleTransaction,
  ): Promise<WireValues | undefined>;
  writeEntityFields(
    entityType: string,
    id: string,
    fields: WireValues,
    tx?: AppDrizzleTransaction,
  ): Promise<void>;
  favoriteTarget(id: string): Promise<FavoriteTargetRow | undefined>;
  favoritesFingerprint(storyId: string): Promise<{ count: number; maxVersion: number }>;

  readPendingConflicts(
    storyId: string,
    entityType?: string,
    entityId?: string,
  ): Promise<PendingConflictRow[]>;
  /**
   * Takes an operation the server turned out to have applied (its push answer was lost) out of
   * the pending conflict holding it. Returns whether any conflict changed.
   */
  detachLandedOperation(storyId: string, operationId: string): Promise<boolean>;
  /** Pending conflicts on an entity learn the version the server moved it to. */
  raiseConflictsServerVersion(
    storyId: string,
    entityType: string,
    entityId: string,
    version: number | null | undefined,
  ): Promise<void>;
  /** Whether any of these operations is still queued unsynced and unheld by a conflict. */
  anyOperationPending(ids: readonly string[]): Promise<boolean>;
}

export function createSyncDatabase(db: AppDrizzleClient): SyncDatabase {
  return {
    async story(storyId) {
      return db.query.stories.findFirst({
        where: eq(schema.stories.id, storyId),
        columns: {
          id: true,
          version: true,
          lastServerSyncedLog: true,
          lastPublicFavoriteLog: true,
          myRole: true,
          favoriteBehavior: true,
        },
      });
    },

    async writeStorySyncState(storyId, values) {
      await db.update(schema.stories).set(values).where(eq(schema.stories.id, storyId));
    },

    async readPushable(storyId) {
      return db.query.operationLogs.findMany({
        where: and(
          eq(schema.operationLogs.storyId, storyId),
          eq(schema.operationLogs.isSynced, false),
          isNull(schema.operationLogs.conflictState),
        ),
        // Ordered by operationVersion (strictly monotonic per story), not createdAt: the SQLite
        // timestamp column only has second precision, so two writes in the same second could tie.
        orderBy: ({ operationVersion, id }) => [asc(operationVersion), asc(id)],
      });
    },

    async readPendingForEntity(storyId, entityType, entityId) {
      return db.query.operationLogs.findMany({
        where: and(
          eq(schema.operationLogs.storyId, storyId),
          eq(schema.operationLogs.entityType, entityType),
          eq(schema.operationLogs.entityId, entityId),
          eq(schema.operationLogs.isSynced, false),
        ),
        orderBy: ({ operationVersion, id }) => [asc(operationVersion), asc(id)],
      });
    },

    async readById(id) {
      return db.query.operationLogs.findFirst({
        where: eq(schema.operationLogs.id, id),
      });
    },

    async readIncorporatedOperations(storyId, afterServerVersion) {
      return db.query.operationLogs.findMany({
        where: and(
          eq(schema.operationLogs.storyId, storyId),
          eq(schema.operationLogs.isSynced, true),
          isNull(schema.operationLogs.conflictState),
          gt(schema.operationLogs.serverOperationVersion, afterServerVersion),
        ),
      });
    },

    async hasServerEcho(storyId, serverOperationVersion, entityType, entityId) {
      const existing = await db.query.operationLogs.findFirst({
        where: and(
          eq(schema.operationLogs.storyId, storyId),
          eq(schema.operationLogs.serverOperationVersion, serverOperationVersion),
          eq(schema.operationLogs.isSynced, true),
          eq(schema.operationLogs.entityType, entityType),
          eq(schema.operationLogs.entityId, entityId),
        ),
        columns: { id: true },
      });
      return !!existing;
    },

    async maxServerVersionForEntity(storyId, entityType, entityId) {
      const rows = await db
        .select({ last: max(schema.operationLogs.serverOperationVersion) })
        .from(schema.operationLogs)
        .where(
          and(
            eq(schema.operationLogs.storyId, storyId),
            eq(schema.operationLogs.entityType, entityType),
            eq(schema.operationLogs.entityId, entityId),
            eq(schema.operationLogs.isSynced, true),
          ),
        );
      return rows[0]?.last ?? 0;
    },

    async markApplied(id, serverOperationVersion) {
      await db
        .update(schema.operationLogs)
        .set({ isSynced: true, serverOperationVersion })
        .where(eq(schema.operationLogs.id, id));
    },

    async markBatchApplied(ids, firstServerVersion) {
      for (const [index, id] of ids.entries()) {
        await db
          .update(schema.operationLogs)
          .set({ isSynced: true, serverOperationVersion: firstServerVersion + index })
          .where(eq(schema.operationLogs.id, id));
      }
    },

    async setConflictState(id, state) {
      await db
        .update(schema.operationLogs)
        .set({ conflictState: state })
        .where(eq(schema.operationLogs.id, id));
    },

    async markAbandoned(ids) {
      if (ids.length === 0) return;
      await db
        .update(schema.operationLogs)
        .set({ conflictState: 'abandoned', isSynced: true })
        .where(inArray(schema.operationLogs.id, [...ids]));
    },

    async setPayload(id, payload) {
      await db
        .update(schema.operationLogs)
        .set({ payload: JSON.stringify(payload) })
        .where(eq(schema.operationLogs.id, id));
    },

    async appendRemote(operation, tx) {
      const run = async (runner: AppDrizzleClient | AppDrizzleTransaction) => {
        const currentStory = await runner.query.stories.findFirst({
          where: eq(schema.stories.id, operation.storyId),
          columns: { lastOperationLog: true },
        });
        const nextOperationVersion = (currentStory?.lastOperationLog || 0) + 1;

        await runner
          .insert(schema.operationLogs)
          .values({
            id: operation.id ?? createULID(),
            storyId: operation.storyId,
            userId: operation.userId,
            operationVersion: nextOperationVersion,
            operationType: operation.operationType,
            entityType: operation.entityType,
            entityId: operation.entityId,
            payload: JSON.stringify(operation.payload),
            createdAt: operation.operationTime ? new Date(operation.operationTime) : new Date(),
            isSynced: true,
            serverOperationVersion: operation.serverOperationVersion,
          })
          .onConflictDoNothing();

        await runner
          .update(schema.stories)
          .set({ lastOperationLog: nextOperationVersion })
          .where(eq(schema.stories.id, operation.storyId));
      };

      if (tx) {
        await run(tx);
        return;
      }
      await db.transaction(run);
    },

    async trim(storyId) {
      await trimSyncedOperationLogs(db, storyId);
    },

    transaction(run) {
      return db.transaction(run);
    },

    entityExists(entityType) {
      return getEntityTable(entityType) !== undefined;
    },

    entityHasStoryColumn(entityType) {
      const table = getEntityTable(entityType);
      return table !== undefined && 'storyId' in table;
    },

    entityColumns(entityType, values) {
      return toEntityColumns(entityType, values);
    },

    async readEntity(entityType, id, tx) {
      const table = getEntityTable(entityType);
      if (!table) return undefined;
      const runner = tx ?? db;
      const rows = (await runner
        .select()
        .from(table)
        .where(eq(columnsOf(table).id, id))
        .limit(1)) as unknown as WireValues[];
      return rows[0];
    },

    async writeEntityFields(entityType, id, fields, tx) {
      const table = getEntityTable(entityType);
      if (!table) return;
      const runner = tx ?? db;
      await runner
        .update(table)
        .set(fields as never)
        .where(eq(columnsOf(table).id, id));
    },

    async favoriteTarget(id) {
      const favorite = await db.query.favorites.findFirst({
        where: eq(schema.favorites.id, id),
        columns: { entityId: true, entityType: true, userId: true },
      });
      return favorite ?? undefined;
    },

    async favoritesFingerprint(storyId) {
      return computeLocalFavoritesFingerprint(db, storyId);
    },

    async readPendingConflicts(storyId, entityType, entityId) {
      return db.query.syncConflicts.findMany({
        where: and(
          eq(schema.syncConflicts.storyId, storyId),
          eq(schema.syncConflicts.status, 'pending'),
          ...(entityType ? [eq(schema.syncConflicts.entityType, entityType)] : []),
          ...(entityId ? [eq(schema.syncConflicts.entityId, entityId)] : []),
        ),
        columns: {
          id: true,
          entityType: true,
          entityId: true,
          localOperationType: true,
          localOperationIds: true,
          serverValues: true,
          serverVersion: true,
          reason: true,
          message: true,
        },
      });
    },

    async detachLandedOperation(storyId, operationId) {
      const pending = await db.query.syncConflicts.findMany({
        where: and(
          eq(schema.syncConflicts.storyId, storyId),
          eq(schema.syncConflicts.status, 'pending'),
        ),
      });
      let changed = false;
      for (const conflict of pending) {
        const ids = parseJson<string[]>(conflict.localOperationIds, []);
        if (!ids.includes(operationId)) continue;
        const remaining = ids.filter((id) => id !== operationId);
        await db
          .update(schema.syncConflicts)
          .set(
            remaining.length > 0
              ? { localOperationIds: JSON.stringify(remaining) }
              : {
                  localOperationIds: '[]',
                  status: 'resolved',
                  resolution: 'keep_local',
                  resolvedAt: new Date(),
                },
          )
          .where(eq(schema.syncConflicts.id, conflict.id));
        changed = true;
      }
      return changed;
    },

    async raiseConflictsServerVersion(storyId, entityType, entityId, version) {
      if (typeof version !== 'number') return;
      await db
        .update(schema.syncConflicts)
        .set({ serverVersion: version })
        .where(
          and(
            eq(schema.syncConflicts.storyId, storyId),
            eq(schema.syncConflicts.entityType, entityType),
            eq(schema.syncConflicts.entityId, entityId),
            eq(schema.syncConflicts.status, 'pending'),
            or(
              isNull(schema.syncConflicts.serverVersion),
              lt(schema.syncConflicts.serverVersion, version),
            ),
          ),
        );
    },

    async anyOperationPending(ids) {
      if (ids.length === 0) return false;
      const pending = await db
        .select({ id: schema.operationLogs.id })
        .from(schema.operationLogs)
        .where(
          and(
            inArray(schema.operationLogs.id, [...ids]),
            eq(schema.operationLogs.isSynced, false),
            isNull(schema.operationLogs.conflictState),
          ),
        )
        .all();
      return pending.length > 0;
    },
  };
}

/** The host's dialect-free database, or a default view over the context's Drizzle client. */
export function databaseOf(context: SyncContext): SyncDatabase {
  return context.database ? context.database() : createSyncDatabase(context.db());
}
