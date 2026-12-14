import type { FavoriteBehavior } from '@keres/shared/entities/story/Story';
import type { LocalOperation, Row, UnitOfWork } from '@keres/charon';
import { createSqliteSyncAdapter } from '@keres/charon-drizzle-sqlite';
import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';
import * as schema from '@/src/db/schema';
import type { OperationLogSelect, SyncConflictSelect } from '@/src/db/schema';
import { columnsOf, getEntityTable, toEntityColumns } from '@/src/db/entityTableRegistry';
import { createULID } from '@/src/utils/entity/entityUtils';
import { computeLocalFavoritesFingerprint } from './syncFavoritesFingerprint';
import { parseJson } from './syncConflictHelpers';
import { trimSyncedOperationLogs } from './syncUtils';
import type { WireValues } from '@/src/types/wireValues';
import type { SyncContext } from './SyncContext';

/**
 * A row of the local operation journal as the engine reads it: the stored row plus the
 * generic `scopeId` alias of its `storyId` column, which is how the port names it.
 */
export type OperationLogRow = OperationLogSelect & { scopeId: string };

export interface StorySyncState {
  id: string;
  version: number;
  lastServerSyncedLog: number | null;
  /** The stored `lastPublicFavoriteLog` column, under the port's generic name. */
  extrasCursor: number | null;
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
  scopeId: string;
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
 * The engine modules are dialect-free: every SQL statement they need lives behind a method
 * named after its purpose. The operation journal goes through `@keres/charon-drizzle-sqlite`
 * (wired in `createSyncDatabase` below); story state, conflicts, entity rows and the
 * cursor-aware trim stay here, over the client's schema. This file is what lets the engine
 * move to `packages/charon/client` later without carrying the database with it.
 */
export interface SyncDatabase {
  scope(scopeId: string): Promise<StorySyncState | undefined>;
  writeScopeSyncState(
    scopeId: string,
    values: {
      lastServerSyncedLog?: number;
      extrasCursor?: number;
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
  readIncorporatedOperations(
    storyId: string,
    afterServerVersion: number,
  ): Promise<OperationLogRow[]>;
  hasServerEcho(
    storyId: string,
    serverOperationVersion: number,
    entityType: string,
    entityId: string,
  ): Promise<boolean>;
  maxServerVersionForEntity(storyId: string, entityType: string, entityId: string): Promise<number>;

  markApplied(id: string, serverOperationVersion: number): Promise<void>;
  markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void>;
  setConflictState(id: string, state: 'conflicted' | 'abandoned' | null): Promise<void>;
  markAbandoned(ids: readonly string[]): Promise<void>;
  setPayload(id: string, payload: WireValues): Promise<void>;
  appendRemote(operation: RemoteOperationWrite, tx?: AppDrizzleTransaction): Promise<void>;
  trim(storyId: string): Promise<void>;
  transaction<T>(run: (tx: AppDrizzleTransaction) => Promise<T>): Promise<T>;

  entityExists(entityType: string): boolean;
  entityHasScopeColumn(entityType: string): boolean;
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
  scopeFingerprint(scopeId: string): Promise<{ count: number; maxVersion: number }>;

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

/**
 * Back to the row shape the engine reads. The adapter parses the payload into an object (or
 * `null` when it cannot be read); serializing that back is lossless for every payload this
 * journal holds, and a corrupted one stays unparseable either way, which is how the push treats
 * both.
 */
function toOperationLogRow(operation: LocalOperation): OperationLogRow {
  return {
    id: operation.id,
    storyId: operation.scopeId,
    scopeId: operation.scopeId,
    userId: operation.userId,
    operationVersion: operation.operationVersion,
    operationType: operation.operationType,
    entityType: operation.entityType,
    entityId: operation.entityId,
    payload: JSON.stringify(operation.payload),
    createdAt: operation.createdAt,
    isSynced: operation.isSynced,
    serverOperationVersion: operation.serverOperationVersion,
    conflictState: operation.conflictState,
  };
}

export function createSyncDatabase(db: AppDrizzleClient): SyncDatabase {
  const adapter = createSqliteSyncAdapter({
    db,
    tables: {},
    operationLog: {
      table: schema.operationLogs,
      columns: {
        id: schema.operationLogs.id,
        scopeId: schema.operationLogs.storyId,
        userId: schema.operationLogs.userId,
        operationVersion: schema.operationLogs.operationVersion,
        operationType: schema.operationLogs.operationType,
        entityType: schema.operationLogs.entityType,
        entityId: schema.operationLogs.entityId,
        payload: schema.operationLogs.payload,
        createdAt: schema.operationLogs.createdAt,
        isSynced: schema.operationLogs.isSynced,
        serverOperationVersion: schema.operationLogs.serverOperationVersion,
        conflictState: schema.operationLogs.conflictState,
      },
    },
    scope: {
      table: schema.stories,
      id: schema.stories.id,
      lastOperationVersion: schema.stories.lastOperationLog,
    },
  });
  const journal = adapter.operationLog;
  return {
    async scope(scopeId) {
      const row = await db.query.stories.findFirst({
        where: eq(schema.stories.id, scopeId),
        columns: {
          id: true,
          version: true,
          lastServerSyncedLog: true,
          lastPublicFavoriteLog: true,
          myRole: true,
          favoriteBehavior: true,
        },
      });
      return row ? { ...row, extrasCursor: row.lastPublicFavoriteLog } : undefined;
    },

    async writeScopeSyncState(scopeId, values) {
      await db
        .update(schema.stories)
        .set({
          ...(values.lastServerSyncedLog !== undefined
            ? { lastServerSyncedLog: values.lastServerSyncedLog }
            : {}),
          ...(values.extrasCursor !== undefined
            ? { lastPublicFavoriteLog: values.extrasCursor }
            : {}),
          ...(values.myRole !== undefined ? { myRole: values.myRole } : {}),
        })
        .where(eq(schema.stories.id, scopeId));
    },

    async readPushable(storyId) {
      return (await journal.readPushable(storyId)).map(toOperationLogRow);
    },

    async readPendingForEntity(storyId, entityType, entityId) {
      return (await journal.readPendingForEntity(storyId, entityType, entityId)).map(
        toOperationLogRow,
      );
    },

    async readById(id) {
      const operation = await journal.readById(id);
      return operation ? toOperationLogRow(operation) : undefined;
    },

    async readIncorporatedOperations(storyId, afterServerVersion) {
      return (await journal.readSyncedSince(storyId, afterServerVersion)).map(toOperationLogRow);
    },

    hasServerEcho(storyId, serverOperationVersion, entityType, entityId) {
      return journal.hasServerEcho(storyId, serverOperationVersion, entityType, entityId);
    },

    maxServerVersionForEntity(storyId, entityType, entityId) {
      return journal.maxServerVersionForEntity(storyId, entityType, entityId);
    },

    markApplied(id, serverOperationVersion) {
      return journal.markApplied([id], { operationVersion: serverOperationVersion });
    },

    markBatchApplied(ids, firstServerVersion) {
      return journal.markBatchApplied(ids, firstServerVersion);
    },

    setConflictState(id, state) {
      return journal.setConflictState(id, state);
    },

    markAbandoned(ids) {
      return journal.markAbandoned(ids);
    },

    setPayload(id, payload) {
      return journal.setPayload(id, payload as Row);
    },

    appendRemote(operation, tx) {
      return journal.appendRemote(
        {
          id: operation.id ?? createULID(),
          scopeId: operation.scopeId,
          userId: operation.userId,
          operationType: operation.operationType,
          entityType: operation.entityType,
          entityId: operation.entityId,
          payload: operation.payload as Row,
          operationTime: operation.operationTime,
          serverOperationVersion: operation.serverOperationVersion,
        },
        tx as unknown as UnitOfWork | undefined,
      );
    },

    async trim(storyId) {
      // Cursor-aware retention stays host policy: rows above the pull cursors are what a lagging
      // pull masks against, so the adapter's keep-newest trim is not a substitute.
      await trimSyncedOperationLogs(db, storyId);
    },

    transaction(run) {
      return adapter.transaction.run((uow) => run(uow as unknown as AppDrizzleTransaction));
    },

    entityExists(entityType) {
      return getEntityTable(entityType) !== undefined;
    },

    entityHasScopeColumn(entityType) {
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

    async scopeFingerprint(scopeId) {
      return computeLocalFavoritesFingerprint(db, scopeId);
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
