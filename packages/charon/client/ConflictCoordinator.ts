import {
  EMPTY_ARRANGED,
  withoutDerivedPosition as stripDerivedPositionValue,
  type ArrangedMap,
} from '../core/arranged';
import { findContestedFields } from '../core/conflict';
import { foldServerSnapshot, parseJson } from '../core/conflictSnapshot';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { ConflictRow, ConflictStorePort } from '../ports/ConflictStorePort';
import type {
  RecordConflictInput,
  RefreshServerSnapshotInput,
} from '../ports/ConflictRecorderPort';
import type { SyncConflictReason } from '../protocol/SyncConflictReason';
import type { SyncOperationType } from '../protocol/SyncOperation';
import {
  silentClientSyncLogger,
  type ClientEventPort,
  type ClientSyncLogger,
} from './ClientSyncContext';
import { createConflictResolutions } from './ConflictResolutions';
import { withOpLogLock } from './OpLogMutex';

type WireValues = Record<string, unknown>;

export type { RecordConflictInput, RefreshServerSnapshotInput };

export type ConflictResolution = 'keep_local' | 'keep_server' | 'merge' | 'restore' | 'discard';

/** A conflict with the JSONs already unpacked, as the screen consumes it. */
export interface PendingConflict {
  id: string;
  scopeId: string;
  entityType: string;
  entityId: string;
  reason: SyncConflictReason;
  localOperationType: SyncOperationType;
  localOperationIds: string[];
  /** Fields the user changed that have not been accepted by the server yet. */
  localValues: WireValues;
  /** The entity's state on the server. `null` when it no longer exists there. */
  serverValues: WireValues | null;
  clientVersion: number | null;
  serverVersion: number | null;
  message: string | null;
  detectedAt: Date;
  /** Fields where the two sides diverge - what the screen asks the user to decide. */
  contestedFields: string[];
  /** The entity was deleted on the server but the user carried on editing. */
  isDeletedOnServer: boolean;
  /** The user deleted locally something the server carried on editing. */
  isLocalDelete: boolean;
}

export interface ConflictCoordinatorOptions {
  readonly store: ConflictStorePort;
  readonly database: () => ClientDatabasePort;
  readonly events: ClientEventPort;
  readonly logger?: ClientSyncLogger;
  /** Clock for detection/resolution stamps. Default: `now()`. */
  readonly now?: () => Date;
  /** Id generator for new conflict rows. */
  readonly newId: () => string;
  /** Arranged entities (derived position), supplied by the host. */
  readonly arranged?: ArrangedMap;
  /** Host decision: this conflict is a route-path conflict resolved as one path. */
  readonly isRoutePathConflict?: (conflict: PendingConflict) => boolean;
  /** Host landing of a kept route path, after the decision closed. */
  readonly landRoutePath?: (conflict: PendingConflict) => Promise<void>;
}

export interface ConflictCoordinatorService {
  recordConflict(input: RecordConflictInput): Promise<void>;
  /**
   * Folds a remote operation that arrived while the entity's conflict was pending into its
   * server snapshot, so resolving later accepts the server as it is now - not as it was when the
   * conflict opened. No-op without a pending conflict, for a quarantine, or for an older snapshot.
   */
  refreshServerSnapshot(input: RefreshServerSnapshotInput): Promise<void>;
  getConflict(conflictId: string): Promise<PendingConflict | undefined>;
  getPendingConflicts(scopeId?: string): Promise<PendingConflict[]>;
  countPendingConflicts(scopeId?: string): Promise<number>;
  /** Preserves the user's work, rebased onto the server's current version. */
  resolveKeepLocal(conflictId: string, chosenValues?: WireValues): Promise<void>;
  /** Accepts what the server has and discards the pending local operations. */
  resolveKeepServer(conflictId: string): Promise<void>;
  /**
   * Gets the conflict out of the way without resolving it: the local operations are abandoned
   * (not left blocked - there would be no way back to them), and the row reverts to the
   * server's copy so it stops showing values that will never sync.
   */
  dismissConflict(conflictId: string): Promise<void>;
}

export function createConflictCoordinator(
  options: ConflictCoordinatorOptions,
): ConflictCoordinatorService {
  const { store, events } = options;
  const database = options.database;
  const logger = options.logger ?? silentClientSyncLogger;
  const now: () => Date = options.now ?? (() => new Date());
  const arranged = options.arranged ?? EMPTY_ARRANGED;
  const withoutDerivedPosition = (entityType: string, values: WireValues): WireValues =>
    stripDerivedPositionValue(entityType, values, arranged);
  const isRoutePathConflict = (conflict: PendingConflict): boolean =>
    options.isRoutePathConflict?.(conflict) ?? false;

  const toPendingConflict = (row: ConflictRow): PendingConflict => {
    const localValues = parseJson<WireValues>(row.localValues, {});
    const serverValues = parseJson<WireValues | null>(row.serverValues, null);

    return {
      id: row.id,
      scopeId: row.scopeId,
      entityType: row.entityType,
      entityId: row.entityId,
      reason: row.reason as SyncConflictReason,
      localOperationType: row.localOperationType as SyncOperationType,
      localOperationIds: parseJson<string[]>(row.localOperationIds, []),
      localValues,
      serverValues,
      clientVersion: row.clientVersion,
      serverVersion: row.serverVersion,
      message: row.message,
      detectedAt: row.detectedAt,
      // A row's place (its rank, and the position derived from it) is never asked about - the last
      // move pushed is the row's place.
      contestedFields: findContestedFields(
        withoutDerivedPosition(row.entityType, localValues),
        serverValues ? withoutDerivedPosition(row.entityType, serverValues) : serverValues,
      ).filter((field) => field !== 'rank'),
      isDeletedOnServer: row.reason === 'deleted_on_server' || !!serverValues?.isDeleted,
      isLocalDelete: row.localOperationType === 'delete',
    };
  };

  /**
   * Marks the conflict's local operations so the synchronization engine does not resend them. Without
   * this the cycle would try to push the same refused operation every 30 seconds, producing a new conflict
   * on every round.
   */
  const blockOperations = async (operationIds: string[]) => {
    for (const id of operationIds) {
      await database().setConflictState(id, 'conflicted');
    }
  };

  const abandonOperations = async (operationIds: string[]) => {
    if (operationIds.length === 0) return;
    await database().markAbandoned(operationIds);
  };

  const getConflict = async (conflictId: string): Promise<PendingConflict | undefined> => {
    const row = await store.getById(conflictId);
    return row ? toPendingConflict(row) : undefined;
  };

  const closeConflict = async (conflictId: string, resolution: ConflictResolution) => {
    await store.update(conflictId, { status: 'resolved', resolution, resolvedAt: now() });
  };

  /**
   * Records a new, already-rebased local operation: the payload carries `version = base + 1`, which is
   * the convention the synchronization engine uses to derive the base sent to the server. Rebasing is
   * what makes "keep mine" work - the edit is resent resting on the version the server holds *now*, so it
   * passes the concurrency check instead of conflicting again.
   */
  const recordRebasedOperation = async (
    conflict: PendingConflict,
    operationType: 'create' | 'update' | 'delete',
    values: WireValues,
    baseVersion: number,
  ) => {
    // Runs inside `withResolutionLock`, which holds the same per-scope lock as the local
    // writers: both sequence operationVersion against the scope counter the store owns.
    await store.appendLocalOperation({
      scopeId: conflict.scopeId,
      operationType,
      entityType: conflict.entityType,
      entityId: conflict.entityId,
      payload: { ...values, version: baseVersion + 1 },
    });
  };

  /**
   * Runs a resolution under the scope's op-log lock, against the conflict as it is NOW. The pull
   * folds later remote operations into a pending conflict under the same lock, so a resolution
   * can neither interleave with a fold (acting on a snapshot the fold just replaced) nor be
   * applied twice: a second tap - or a retry after a failure that already closed it - finds the
   * conflict no longer pending and does nothing, instead of resending the local values again.
   */
  const {
    keepLocal,
    acceptServerState,
    resolveUnpushable,
    restoreDiscardedDelete,
    forgetUnlandedCreate,
  } = createConflictResolutions({
    store,
    database,
    events,
    logger,
    now,
    withoutDerivedPosition,
    abandonOperations,
    closeConflict,
    recordRebasedOperation,
  });

  const withResolutionLock = async (
    conflictId: string,
    resolve: (conflict: PendingConflict) => Promise<void>,
  ): Promise<void> => {
    const initial = await store.getById(conflictId);
    if (!initial) {
      logger.debug(`ConflictCoordinator: conflict ${conflictId} not found.`);
      return;
    }
    await withOpLogLock(initial.scopeId, async () => {
      const row = await store.getById(conflictId);
      if (!row || row.status !== 'pending') {
        logger.debug(`ConflictCoordinator: conflict ${conflictId} is no longer pending.`);
        return;
      }
      await resolve(toPendingConflict(row));
    });
  };

  /**
   * A route's whole path (`sync/routePaths.ts`): this device's path already went, so keeping the
   * server's only closes the decision. Keeping mine replaces the path with this device's again,
   * after the conflict closed and outside the op-log lock (the replace takes it). A path no longer
   * valid (a record of it deleted meanwhile) cannot land, and the decision stays closed.
   */
  const resolveRoutePath = async (
    conflictId: string,
    resolution: 'keep_local' | 'keep_server' | 'dismissed',
  ): Promise<void> => {
    let decided: PendingConflict | undefined;
    await withResolutionLock(conflictId, async (conflict) => {
      if (resolution === 'dismissed') {
        await store.update(conflict.id, { status: 'dismissed', resolvedAt: now() });
      } else {
        await closeConflict(conflict.id, resolution);
      }
      decided = conflict;
    });
    if (!decided) return;
    if (resolution === 'keep_local') await options.landRoutePath?.(decided);
    events.emit('sync_conflicts_changed', decided.scopeId);
    events.emit('operation_log_updated', decided.scopeId);
  };

  const api: ConflictCoordinatorService = {
    getConflict,

    async recordConflict(input: RecordConflictInput): Promise<void> {
      await blockOperations([...input.localOperationIds]);
      // Every other conflict on the entity learns the version too (see the helper).
      await database().raiseConflictsServerVersion(
        input.scopeId,
        input.entityType,
        input.entityId,
        input.serverVersion,
      );

      // One conflict per entity: if there is already one pending, the new refusal only brings fresher
      // information from the server, not a second decision to take.
      const existing = await store.findPending(input.scopeId, input.entityType, input.entityId);

      if (existing) {
        const mergedOperationIds = Array.from(
          new Set([
            ...parseJson<string[]>(existing.localOperationIds, []),
            ...input.localOperationIds,
          ]),
        );
        // A validation quarantine carries no server information, only newly blocked operations:
        // folded into a real conflict it contributes its operation ids and local values, never
        // its reason or (absent) snapshot. Overwriting those would demote a decidable conflict
        // into an unpushable discard, silently dropping the user's conflicting edit.
        // A snapshot older than the one already held (a lagging pull delivering history the
        // push already reported past) contributes operations only, like a quarantine: its
        // values would roll the snapshot back.
        const snapshot = foldServerSnapshot(existing, input.serverValues, input.serverVersion);
        const contributesOpsOnly =
          (input.reason === 'validation' && existing.reason !== 'validation') || snapshot.stale;
        await store.update(existing.id, {
          reason: contributesOpsOnly ? existing.reason : input.reason,
          // A folded create stays the conflict's type: whether the row exists on the server
          // at all is what a discard must decide, and only the create answers it. Letting a
          // later update/delete refusal overwrite it strands the forgotten row live.
          localOperationType: contributesOpsOnly
            ? existing.localOperationType
            : existing.localOperationType === 'create'
              ? 'create'
              : input.localOperationType,
          localOperationIds: JSON.stringify(mergedOperationIds),
          localValues: JSON.stringify({
            ...parseJson<WireValues>(existing.localValues, {}),
            ...input.localValues,
          }),
          serverValues: contributesOpsOnly ? existing.serverValues : snapshot.serverValues,
          clientVersion: contributesOpsOnly
            ? existing.clientVersion
            : (input.clientVersion ?? existing.clientVersion),
          serverVersion: contributesOpsOnly ? existing.serverVersion : snapshot.serverVersion,
          message: contributesOpsOnly ? existing.message : (input.message ?? existing.message),
        });
        events.emit('sync_conflicts_changed', input.scopeId);
        return;
      }

      await store.insert({
        id: options.newId(),
        scopeId: input.scopeId,
        entityType: input.entityType,
        entityId: input.entityId,
        reason: input.reason,
        localOperationType: input.localOperationType,
        localOperationIds: JSON.stringify(input.localOperationIds),
        localValues: JSON.stringify(input.localValues),
        serverValues:
          input.serverValues === undefined || input.serverValues === null
            ? null
            : JSON.stringify(input.serverValues),
        clientVersion: input.clientVersion ?? null,
        serverVersion: input.serverVersion ?? null,
        message: input.message ?? null,
        detectedAt: now(),
      });

      events.emit('sync_conflicts_changed', input.scopeId);
    },

    async refreshServerSnapshot(input: RefreshServerSnapshotInput): Promise<void> {
      // Every pending conflict of the entity: whatever its kind, its snapshot and the version its
      // resolution rebases onto must follow the server.
      const pending = (await store.listPending(input.scopeId)).filter(
        (row) => row.entityType === input.entityType && row.entityId === input.entityId,
      );
      let changed = false;
      for (const existing of pending) {
        // A quarantine's missing snapshot is what routes it to the discard resolution; giving it
        // one would turn "keep mine" into a resend of the unpushable payload.
        if (existing.reason === 'validation' && !existing.serverValues) continue;
        const snapshot = foldServerSnapshot(existing, input.serverValues, input.serverVersion);
        if (snapshot.stale) continue;
        await store.update(existing.id, {
          serverValues: snapshot.serverValues,
          serverVersion: snapshot.serverVersion,
        });
        changed = true;
      }
      if (changed) events.emit('sync_conflicts_changed', input.scopeId);
    },

    async getPendingConflicts(scopeId?: string): Promise<PendingConflict[]> {
      const rows = await store.listPending(scopeId);
      return rows.map(toPendingConflict);
    },

    async countPendingConflicts(scopeId?: string): Promise<number> {
      return store.countPending(scopeId);
    },

    async resolveKeepLocal(conflictId: string, chosenValues?: WireValues): Promise<void> {
      const conflict = await getConflict(conflictId);
      if (conflict && isRoutePathConflict(conflict)) {
        return resolveRoutePath(conflictId, 'keep_local');
      }
      return withResolutionLock(conflictId, (current) => keepLocal(current, chosenValues));
    },

    async resolveKeepServer(conflictId: string): Promise<void> {
      const pending = await getConflict(conflictId);
      if (pending && isRoutePathConflict(pending)) {
        return resolveRoutePath(conflictId, 'keep_server');
      }
      return withResolutionLock(conflictId, async (conflict) => {
        if (conflict.reason === 'validation' && !conflict.serverValues) {
          await resolveUnpushable(conflict);
          return;
        }
        await acceptServerState(conflict);
        await closeConflict(conflict.id, conflict.isDeletedOnServer ? 'discard' : 'keep_server');
        events.emit('sync_conflicts_changed', conflict.scopeId);
        events.emit('operation_log_updated', conflict.scopeId);
      });
    },

    async dismissConflict(conflictId: string): Promise<void> {
      const pending = await getConflict(conflictId);
      if (pending && isRoutePathConflict(pending)) {
        return resolveRoutePath(conflictId, 'dismissed');
      }
      return withResolutionLock(conflictId, async (conflict) => {
        // Without this, dismissing just hides the conflict from the pending list while its
        // operations stay `conflictState: 'conflicted'` forever - excluded from every future
        // push batch (see `getPushableOperations`'s `isNull(conflictState)` filter) with no way
        // left to resolve or retry them.
        if (conflict.reason === 'validation' && !conflict.serverValues) {
          // An operation this device could never send: its quarantine goes as a discard does.
          await abandonOperations(conflict.localOperationIds);
          if (conflict.isLocalDelete) await restoreDiscardedDelete(conflict);
          await forgetUnlandedCreate(conflict);
        } else {
          // Dismissing drops the local operations, so the row converges on the server's state
          // exactly as keep-server does - a create the server refused (its reference deleted
          // meanwhile) goes too: kept here, it would live on this device alone, never to sync.
          await acceptServerState(conflict);
        }
        await store.update(conflictId, { status: 'dismissed', resolvedAt: now() });
        events.emit('sync_conflicts_changed', conflict.scopeId);
        events.emit('operation_log_updated', conflict.scopeId);
      });
    },
  };
  return api;
}
