import type { FavoriteBehavior } from '@keres/shared/entities/story/Story';
import type { StoryCapabilities } from '@keres/shared';
import type { ConflictStorePort } from '@keres/charon';
import { createSqliteClientDatabase } from '@keres/charon-drizzle-sqlite';
import { eq, getTableColumns } from 'drizzle-orm';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';
import * as schema from '@/src/db/schema';
import type { OperationLogSelect, SyncConflictSelect } from '@/src/db/schema';
import { ENTITY_TABLES } from '@/src/db/entityTableRegistry';
import { CLIENT_COMMON_PROTECTED_FIELDS } from '@/src/db/entityColumns';
import { getClientEntityDefinition } from './clientEntityRegistry';
import { createULID } from '@/src/utils/entity/entityUtils';
import { trimSyncedOperationLogs } from './syncUtils';
import type { SyncContext } from './SyncContext';
import type { WireValues } from '@/src/types/wireValues';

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
  /** The last capability snapshot a pull carried; null before any protocol-7 pull. */
  capabilities?: StoryCapabilities | null;
  capabilityEpoch?: number | null;
  readonly [field: string]: unknown;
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
 * The engine's view of the local database, in Keres vocabulary. The implementation is the
 * shipped `createSqliteClientDatabase` wired over this schema below: journal, scope state,
 * entities and conflicts all live behind the generic ports, and only `favoriteTarget` (a
 * Keres-only lookup for the post-apply favorite bookkeeping) stays a host query.
 */
export interface SyncDatabase {
  scope(scopeId: string): Promise<StorySyncState | undefined>;
  writeScopeSyncState(
    scopeId: string,
    values: {
      lastServerSyncedLog?: number;
      extrasCursor?: number;
      myRole?: 'owner' | 'writer' | 'reader';
      capabilities?: StoryCapabilities | null;
      capabilityEpoch?: number | null;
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
  /** Ids of one entity type's rows in a story — the capability purge's working set. */
  listEntityIds?(entityType: string, scopeId: string): Promise<string[]>;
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

/** Per-entity metadata for the generic factory: this schema's `storyId` scope key, and the
 * protected-fields rule the entity registry has always applied. */
function clientEntityConfigs() {
  return Object.fromEntries(
    Object.entries(ENTITY_TABLES).map(([name, table]) => [
      name,
      {
        columns: 'storyId' in getTableColumns(table) ? { scopeId: 'storyId' } : undefined,
        protectedFields:
          getClientEntityDefinition(name)?.protectedFields ?? CLIENT_COMMON_PROTECTED_FIELDS,
      },
    ]),
  );
}

/** The database a sync context resolves to: its own when supplied, else the shipped one. */
export function databaseOf(context: SyncContext): SyncDatabase {
  return context.database ? context.database() : createSyncDatabase(context.db());
}

export function createSyncDatabase(db: AppDrizzleClient): SyncDatabase & ConflictStorePort {
  const generic = createSqliteClientDatabase({
    db,
    tables: ENTITY_TABLES,
    entities: clientEntityConfigs(),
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
    scopeState: {
      table: schema.stories,
      key: schema.stories.id,
      version: schema.stories.version,
      fields: {
        lastServerSyncedLog: schema.stories.lastServerSyncedLog,
        extrasCursor: schema.stories.lastPublicFavoriteLog,
        myRole: schema.stories.myRole,
      },
      extraFields: {
        favoriteBehavior: schema.stories.favoriteBehavior,
        capabilities: schema.stories.capabilities,
        capabilityEpoch: schema.stories.capabilityEpoch,
      },
      writableFields: {
        capabilities: schema.stories.capabilities,
        capabilityEpoch: schema.stories.capabilityEpoch,
      },
    },
    conflicts: {
      table: schema.syncConflicts,
      columns: {
        id: schema.syncConflicts.id,
        scopeId: schema.syncConflicts.storyId,
        entityType: schema.syncConflicts.entityType,
        entityId: schema.syncConflicts.entityId,
        localOperationType: schema.syncConflicts.localOperationType,
        localOperationIds: schema.syncConflicts.localOperationIds,
        localValues: schema.syncConflicts.localValues,
        serverValues: schema.syncConflicts.serverValues,
        clientVersion: schema.syncConflicts.clientVersion,
        serverVersion: schema.syncConflicts.serverVersion,
        reason: schema.syncConflicts.reason,
        message: schema.syncConflicts.message,
        status: schema.syncConflicts.status,
        resolution: schema.syncConflicts.resolution,
        detectedAt: schema.syncConflicts.detectedAt,
        resolvedAt: schema.syncConflicts.resolvedAt,
      },
    },
    scopeColumnName: 'storyId',
    extrasEntityType: 'Favorite',
    trim: async (storyId) => {
      await trimSyncedOperationLogs(db, storyId);
    },
    newId: createULID,
  });

  return {
    ...generic,
    async listEntityIds(entityType: string, scopeId: string) {
      const table = (ENTITY_TABLES as Record<string, unknown>)[entityType] as
        | Record<string, unknown>
        | undefined;
      if (!table || !('storyId' in getTableColumns(table as never))) return [];
      const rows = (await db
        .select({ id: table.id as never })
        .from(table as never)
        .where(eq(table.storyId as never, scopeId))) as { id: string }[];
      return rows.map((row) => row.id);
    },
    async favoriteTarget(id: string) {
      const favorite = await db.query.favorites.findFirst({
        where: eq(schema.favorites.id, id),
      });
      return favorite ?? undefined;
    },
  } as unknown as SyncDatabase & ConflictStorePort;
}
