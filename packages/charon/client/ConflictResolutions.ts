import { syncConflictValuesDiffer } from '../core/conflict';
import { SNAPSHOT_BOOKKEEPING } from '../core/conflictSnapshot';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { ConflictStorePort } from '../ports/ConflictStorePort';
import type { ClientEventPort, ClientSyncLogger } from './ClientSyncContext';
import type { ConflictResolution, PendingConflict } from './ConflictCoordinator';

type WireValues = Record<string, unknown>;

/**
 * What a resolution needs from the coordinator that owns it: the store, the database access,
 * the clock and the shared helpers. The resolutions themselves - keep mine, keep server's,
 * discard - live here; `ConflictCoordinator.ts` owns recording, locking and the service shape.
 */
export interface ConflictResolutionDeps {
  readonly store: ConflictStorePort;
  readonly database: () => ClientDatabasePort;
  readonly events: ClientEventPort;
  readonly logger: ClientSyncLogger;
  readonly now: () => Date;
  readonly withoutDerivedPosition: (entityType: string, values: WireValues) => WireValues;
  readonly abandonOperations: (operationIds: string[]) => Promise<void>;
  readonly closeConflict: (conflictId: string, resolution: ConflictResolution) => Promise<void>;
  readonly recordRebasedOperation: (
    conflict: PendingConflict,
    operationType: 'create' | 'update' | 'delete',
    values: WireValues,
    baseVersion: number,
  ) => Promise<void>;
}

export interface ConflictResolutions {
  keepLocal(conflict: PendingConflict, chosenValues?: WireValues): Promise<void>;
  acceptServerState(conflict: PendingConflict): Promise<void>;
  resolveUnpushable(conflict: PendingConflict): Promise<void>;
  restoreDiscardedDelete(conflict: PendingConflict): Promise<void>;
  forgetUnlandedCreate(conflict: PendingConflict): Promise<void>;
}

export function createConflictResolutions(deps: ConflictResolutionDeps): ConflictResolutions {
  const { database, events, logger, now } = deps;
  const { withoutDerivedPosition } = deps;

  /**
   * Local fields the server snapshot says nothing about: never sent, so the server still holds
   * whatever it had before the local edit - a value this device does not know. Abandoning the
   * operations would leave them showing locally forever (and never syncing); the only convergent
   * choice is to send them on, rebased onto the accepted server state. Push-side conflicts carry
   * the whole server row, so this is empty for them; pull-side ones carry only the remote delta.
   */
  const uncontestedLocalValues = (conflict: PendingConflict): WireValues => {
    if (conflict.isDeletedOnServer || !conflict.serverValues) return {};
    const serverValues = conflict.serverValues;
    return Object.fromEntries(
      Object.entries(conflict.localValues).filter(
        ([field]) => !SNAPSHOT_BOOKKEEPING.has(field) && !(field in serverValues),
      ),
    );
  };

  /** Writes values into the local entity and aligns the version with the server's. */
  const writeEntity = async (
    entityType: string,
    entityId: string,
    values: WireValues,
    version: number,
  ) => {
    if (!database().entityExists(entityType)) {
      logger.debug(`ConflictCoordinator: no local table registered for entity type ${entityType}.`);
      return;
    }

    // An arranged row's position follows its rank here (the rank triggers); it is never written.
    const columns = database().entityColumns(
      entityType,
      withoutDerivedPosition(entityType, values),
    );
    await database().writeEntityFields(entityType, entityId, {
      ...columns,
      version,
      updatedAt: now(),
    });
  };

  /**
   * The conflict's server snapshot as it may be written over the row: without the position an
   * arranged row derives from its rank, and without the bookkeeping older builds stamped on it.
   */
  const writableSnapshot = (conflict: PendingConflict): WireValues => {
    if (!conflict.serverValues) return {};
    const { asOf: _asOf, positionAsOf: _positionAsOf, ...snapshot } = conflict.serverValues;
    return withoutDerivedPosition(conflict.entityType, snapshot);
  };

  /** A generic read of the local entity, used when recreating something removed on the server. */
  const readLocalEntity = async (
    entityType: string,
    entityId: string,
  ): Promise<WireValues | undefined> => {
    return database().readEntity(entityType, entityId);
  };

  /**
   * Keep-server and dismiss both end with the row equal to the server: the snapshot's values
   * at the snapshot's version, a local deletion undone when the server still has the entity,
   * and the uncontested local fields (see `uncontestedLocalValues`) sent on as a fresh edit.
   */
  /**
   * A `permission_revoked` refusal discards the local work outright: the role no longer permits
   * the type, so there is nothing to rebase or carry. With a readable server snapshot the row
   * becomes the server's; without one (the type is hidden now) the local row goes — kept, it
   * would live on this device alone, showing edits the server will never take.
   */
  const discardRevoked = async (conflict: PendingConflict): Promise<void> => {
    await deps.abandonOperations(conflict.localOperationIds);
    if (conflict.serverValues) {
      const serverVersion = conflict.serverVersion ?? Number(conflict.serverValues.version ?? 1);
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        {
          ...writableSnapshot(conflict),
          isDeleted: Boolean(conflict.serverValues.isDeleted),
          deletedAt: conflict.serverValues.deletedAt ?? null,
        },
        serverVersion,
      );
      return;
    }
    const local = await readLocalEntity(conflict.entityType, conflict.entityId);
    await writeEntity(
      conflict.entityType,
      conflict.entityId,
      { isDeleted: true, deletedAt: now() },
      Math.max(Number(local?.version ?? 0), conflict.serverVersion ?? 0),
    );
  };

  const acceptServerState = async (conflict: PendingConflict): Promise<void> => {
    if (conflict.reason === 'permission_revoked') {
      await discardRevoked(conflict);
      return;
    }
    if (!conflict.serverValues && conflict.reason === 'version_conflict') {
      // A stale-base refusal that came with nothing (skipped behind another refusal in its batch,
      // recorded by an older build): there is no server state to accept, and none of it says the
      // entity is gone. The edits go again instead of the row being deleted here.
      for (const id of conflict.localOperationIds) {
        await database().setConflictState(id, null);
      }
      return;
    }
    await deps.abandonOperations(conflict.localOperationIds);
    if (!conflict.serverValues) {
      // The server does not have the entity. Accepting that means removing it here - and without
      // recording an operation, because there is nothing to tell whoever no longer has it.
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        { isDeleted: true, deletedAt: now() },
        (conflict.serverVersion ?? 0) + 1,
      );
      return;
    }
    const serverVersion = conflict.serverVersion ?? Number(conflict.serverValues.version ?? 1);
    const revived =
      conflict.isLocalDelete && !conflict.isDeletedOnServer
        ? { isDeleted: false, deletedAt: null }
        : {};
    const carried = uncontestedLocalValues(conflict);
    const carriesLocalWork = Object.keys(carried).length > 0;
    await writeEntity(
      conflict.entityType,
      conflict.entityId,
      { ...writableSnapshot(conflict), ...revived },
      carriesLocalWork ? serverVersion + 1 : serverVersion,
    );
    if (carriesLocalWork) {
      await deps.recordRebasedOperation(conflict, 'update', carried, serverVersion);
    }
  };

  // A quarantined operation failed local validation, so there is no server snapshot to restore or
  // rebase onto: a missing `serverValues` here means "unknown", not "absent". Neither "keep mine"
  // (resend the unpushable payload) nor "keep server" (delete the local row) is well-defined, so
  // the operation is discarded and the row stays as the user's only copy, at its current version.
  // A discarded local delete is restored instead.
  // Restores a discarded local delete: the server still holds the row and no pull would
  // repair the flags, so leaving them deleted would hide a live entity forever. Only for
  // validation quarantines - under any other reason a missing snapshot means the server lacks
  // the row too, and the delete stands.
  const restoreDiscardedDelete = async (conflict: PendingConflict): Promise<void> => {
    const row = await readLocalEntity(conflict.entityType, conflict.entityId);
    if (row) {
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        { isDeleted: false, deletedAt: null },
        Number(row.version ?? 0),
      );
    }
  };

  /**
   * A create the server never took (it refused it, or it could not be sent) and that is being let
   * go: kept, the row would live on this device alone, never to sync. It goes, as the server never
   * had it - without an operation, as there is no one to tell.
   */
  const forgetUnlandedCreate = async (conflict: PendingConflict): Promise<void> => {
    if (conflict.localOperationType !== 'create') return;
    await writeEntity(
      conflict.entityType,
      conflict.entityId,
      { isDeleted: true, deletedAt: now() },
      (conflict.serverVersion ?? 0) + 1,
    );
  };

  const resolveUnpushable = async (conflict: PendingConflict): Promise<void> => {
    await deps.abandonOperations(conflict.localOperationIds);
    await forgetUnlandedCreate(conflict);
    // `isDeletedOnServer` cannot hold here (it needs a server snapshot to compare against), so
    // every local delete in this path restores live flags unconditionally.
    if (conflict.isLocalDelete) {
      await restoreDiscardedDelete(conflict);
    }
    await deps.closeConflict(conflict.id, 'discard');
    events.emit('sync_conflicts_changed', conflict.scopeId);
    events.emit('operation_log_updated', conflict.scopeId);
  };

  /** "Keep mine": the local values, rebased onto the snapshot the conflict holds now. */
  const keepLocal = async (conflict: PendingConflict, chosenValues?: WireValues): Promise<void> => {
    const conflictId = conflict.id;
    if (conflict.reason === 'permission_revoked') {
      // Resending would be refused again on every cycle: keeping local settles as a discard.
      await discardRevoked(conflict);
      await deps.closeConflict(conflict.id, 'discard');
      events.emit('sync_conflicts_changed', conflict.scopeId);
      events.emit('operation_log_updated', conflict.scopeId);
      return;
    }
    if (conflict.reason === 'validation' && !conflict.serverValues) {
      await resolveUnpushable(conflict);
      return;
    }

    // With no server version there is nothing to rebase onto. 0 only works when the entity does not exist
    // there yet (a create); on an update/delete against a live row that comes back as `version_conflict`
    // rather than last-write-wins.
    const baseVersion = conflict.serverVersion ?? 0;
    const values = chosenValues ?? conflict.localValues;

    await deps.abandonOperations(conflict.localOperationIds);

    if (conflict.isLocalDelete && conflict.isDeletedOnServer) {
      // Both sides deleted: the decision already holds on the server. Resending would be an idempotent
      // no-op there while this row ran one version ahead of it, so the tombstone simply aligns.
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        { ...writableSnapshot(conflict), isDeleted: true },
        baseVersion,
      );
    } else if (conflict.isLocalDelete) {
      // The user deleted; keeping their decision means resending the deletion on top of the server's current
      // version - and the edits they made before deleting go first. Abandoning those left their values in the
      // local tombstone while the server's kept its own: a later restore (or a resolution reviving the row)
      // then brought back a row that disagreed with every other device. Sent, both tombstones match.
      const edits = Object.fromEntries(
        Object.entries(values).filter(([field]) => !SNAPSHOT_BOOKKEEPING.has(field)),
      );
      const sendsEdits = Object.keys(edits).length > 0;
      if (sendsEdits) {
        await deps.recordRebasedOperation(conflict, 'update', edits, baseVersion);
      }
      const deleteBase = sendsEdits ? baseVersion + 1 : baseVersion;
      // The snapshot goes under the tombstone: its content stays in step with the server's.
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        { ...writableSnapshot(conflict), ...edits, isDeleted: true, deletedAt: now() },
        deleteBase + 1,
      );
      await deps.recordRebasedOperation(
        conflict,
        'delete',
        { id: conflict.entityId, isDeleted: true },
        deleteBase,
      );
    } else if (
      conflict.localOperationType === 'create' ||
      conflict.reason === 'not_found' ||
      conflict.reason === 'limit_exceeded'
    ) {
      // The entity does not exist on the server - either because the original local operation was already a
      // `create` (whatever the refusal reason - `not_found` from a missing dependency, `limit_exceeded` from
      // the plan's ceiling, or even `unknown` from a validation failure on the server), or because it was
      // removed there afterwards (`not_found` on an operation that was an `update`/`reorder`). In all those
      // cases "keep my version" has to resend as a `create`, not an `update`: an `update` against an entity
      // the server never had would come back as a new `not_found` conflict rather than giving the attempt a
      // real chance to go through - exactly the loop that kept a GalleryRelation stuck forever when its owner
      // did not exist on the server yet.
      const local = await readLocalEntity(conflict.entityType, conflict.entityId);
      await deps.recordRebasedOperation(
        conflict,
        'create',
        { ...(local ?? {}), ...values, isDeleted: false },
        0,
      );
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        { ...values, isDeleted: false, deletedAt: null },
        1,
      );
    } else {
      // It includes the `deleted_on_server` case: sending `isDeleted: false` restores the entity on the
      // server along with the values the user wrote.
      const restoreFields = conflict.isDeletedOnServer ? { isDeleted: false } : {};
      const nextValues = { ...values, ...restoreFields };
      // It only resends the fields that genuinely differ from what the server holds now. Without this, "keep
      // mine" resent the whole value even when it already matched what is there (both sides renaming to the
      // same text, say) - a new operation in the log with no actually new information, just noise.
      const changedValues = Object.fromEntries(
        Object.entries(nextValues).filter(([field, value]) =>
          syncConflictValuesDiffer(value, conflict.serverValues?.[field]),
        ),
      );
      // With nothing to resend there is no optimistic version to anticipate: the row aligns to
      // the server's version instead of base + 1, or the next edit would base itself one ahead
      // of the server and conflict spuriously.
      const hasChanges = Object.keys(changedValues).length > 0;
      // The snapshot goes under the local values: the base version claims the server's state,
      // and a push-side snapshot may carry fields this device never pulled. Leaving them stale
      // under a version that says otherwise is how a device silently drifts from the server.
      await writeEntity(
        conflict.entityType,
        conflict.entityId,
        {
          ...writableSnapshot(conflict),
          ...nextValues,
          deletedAt: null,
        },
        hasChanges ? baseVersion + 1 : baseVersion,
      );
      if (hasChanges) {
        await deps.recordRebasedOperation(conflict, 'update', changedValues, baseVersion);
      }
    }

    await deps.closeConflict(
      conflictId,
      chosenValues ? 'merge' : conflict.isDeletedOnServer ? 'restore' : 'keep_local',
    );
    events.emit('sync_conflicts_changed', conflict.scopeId);
    events.emit('operation_log_updated', conflict.scopeId);
  };

  return {
    keepLocal,
    acceptServerState,
    resolveUnpushable,
    restoreDiscardedDelete,
    forgetUnlandedCreate,
  };
}
