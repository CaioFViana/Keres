import { findContestedFields, mergeLocalOperationPayloads } from '../core/conflict';
import { deriveBaseVersion } from '../core/operationLog';
import type { ClientDatabasePort, LocalOperationRow } from '../ports/ClientDatabasePort';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler';
import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation';
import type { ClientSyncContext } from './ClientSyncContext';

/**
 * Reconciling one remote update against the entity's pending local operations: what merges
 * silently, what rebases, and what becomes a conflict for the person to decide. Split out of
 * `Pull.ts`; the pull class supplies the database access and the arranged helpers.
 */

export interface PullReconcileDeps<TExtras = unknown> {
  context: ClientSyncContext<TExtras>;
  database: ClientDatabasePort;
  rebasePendingOperations: (
    operations: LocalOperationRow[],
    newEntityVersion?: number,
  ) => Promise<void>;
  withoutDerivedPosition(
    entityType: string,
    values: Record<string, unknown>,
  ): Record<string, unknown>;
  isMoveOnly(entityType: string, values: Record<string, unknown>): boolean;
  isPlacementOnly(entityType: string, values: Record<string, unknown>): boolean;
  applyRemoteDelete(update: SyncDeleteOperation, handler: ClientEntityHandler): Promise<void>;
}

/** Parses a local op payload without ever throwing; null means corrupted or not an object. */
export function parseLocalOpPayload(payload: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The base the conflicted edit rests on, re-read from the database: an earlier remote update in
 * the same batch may have rebased these ops already (the rebase writes only to the DB), leaving
 * the in-memory snapshot stale. Falls back to the snapshot when the row is gone, and to null when
 * the payload cannot be parsed at all - never throws. Only the version is re-read; the merge above
 * is untouched, since version is bookkeeping the merge already ignores.
 */
async function deriveFreshClientVersion(
  deps: PullReconcileDeps,
  op: LocalOperationRow,
  snapshot: Record<string, unknown> | null,
): Promise<number | null> {
  try {
    const row = await deps.database.readById(op.id);
    const fresh = row ? parseLocalOpPayload(row.payload) : null;
    const version = fresh ? deriveBaseVersion(fresh) : undefined;
    if (typeof version === 'number') return version;
  } catch {
    // Fall through to the in-memory snapshot below.
  }
  if (!snapshot) {
    deps.context.logger.warn(
      `Local operation ${op.id} has a payload that cannot be parsed; recording the conflict without a client version.`,
    );
    return null;
  }
  return deriveBaseVersion(snapshot) ?? null;
}

/**
 * Reconciles one remote update against the entity's pending local operations.
 *
 * The rule is to preserve what the person did: fields only the server changed are applied, fields the
 * person also changed keep their value and become a conflict for them to decide. Before, the remote
 * update was written on top and the offline edit disappeared with no warning.
 *
 * `pendingLocalOps` holds every unsynchronized operation of the entity, including the ones already
 * parked in a pending conflict: a remote operation arriving while that conflict is open must fold
 * into it (`refreshServerSnapshot`), or resolving later would write back the snapshot taken when
 * the conflict opened - a server state that no longer exists.
 */
export async function reconcileRemoteUpdate<TExtras = unknown>(
  deps: PullReconcileDeps<TExtras>,
  update: SyncOperation,
  pendingLocalOps: LocalOperationRow[],
  handler: ClientEntityHandler,
): Promise<{ conflicted: boolean }> {
  const { context, database } = deps;
  const entityId = update.id!;
  const fieldOps = pendingLocalOps;
  const pushableOps = fieldOps.filter((op) => op.conflictState === null);
  const hasOpenConflict = pushableOps.length < fieldOps.length;
  const refreshOpenConflict = async (serverValues: Record<string, unknown>) => {
    if (!hasOpenConflict) return;
    await context.conflictService().refreshServerSnapshot({
      scopeId: context.scopeId()!,
      entityType: update.entity,
      entityId,
      serverValues: deps.withoutDerivedPosition(update.entity, serverValues),
      serverVersion: update.version ?? null,
    });
  };

  // The pending chain rests on the server version its first operation names, and every path that
  // sets that base (a pull, a silent merge, a resolution) brought the row to the server's state at
  // it. A remote operation at or below the base is history this row already holds - typically one a
  // lagging pull delivers after a silent merge absorbed it from the server's row. Reconciling it
  // again would dispute the user's own newer edits with a value they already saw and replaced.
  // Deletions excepted: a deletion skipped as history is lost for good (its tombstone never lands,
  // or the row stays alive), while held here already it settles harmlessly below.
  const pushableBase = pushableOps[0]
    ? deriveBaseVersion(parseLocalOpPayload(pushableOps[0].payload) ?? {})
    : undefined;
  if (
    !hasOpenConflict &&
    update.type !== 'delete' &&
    typeof update.version === 'number' &&
    typeof pushableBase === 'number' &&
    update.version <= pushableBase
  ) {
    return { conflicted: false };
  }
  const rebaseOnto = async (version: number | undefined) => {
    // The rebase only ever moves forward: a remote operation older than the local base (history
    // the device already absorbed, see `maskSupersededUpdate`) must not drag the chain back.
    // Operations parked in a conflict are not rebased - the resolution rebases what it keeps.
    if (typeof version === 'number' && (pushableBase === undefined || version > pushableBase)) {
      await deps.rebasePendingOperations(pushableOps, version);
    }
  };

  const localWantsDelete = fieldOps.some((op) => op.operationType === 'delete');
  const localValues = mergeLocalOperationPayloads(fieldOps);
  const localOperationIds = fieldOps.map((op) => op.id);
  const localOperationType = localWantsDelete
    ? 'delete'
    : fieldOps.some((op) => op.operationType === 'create')
      ? 'create'
      : 'update';

  const firstOpSnapshot = fieldOps[0] ? parseLocalOpPayload(fieldOps[0].payload) : null;
  const recordConflict = async (
    reason: 'deleted_on_server' | 'edited_on_server' | 'concurrent_edit',
    serverValues: Record<string, unknown> | null,
  ) =>
    context.conflictService().recordConflict({
      scopeId: context.scopeId()!,
      entityType: update.entity,
      entityId,
      reason,
      localOperationType,
      localOperationIds,
      localValues,
      serverValues: serverValues ? deps.withoutDerivedPosition(update.entity, serverValues) : null,
      clientVersion: fieldOps[0]
        ? await deriveFreshClientVersion(deps, fieldOps[0], firstOpSnapshot)
        : null,
      serverVersion: update.version ?? null,
      message:
        update.type === 'delete'
          ? `Server deleted ${update.entity} ${entityId} while it had unsynced local edits.`
          : `Server and local changes overlap on ${update.entity} ${entityId}.`,
    });

  if (update.type === 'delete') {
    if (localWantsDelete) {
      // Both sides deleted: the same intent, nothing to decide.
      await deps.applyRemoteDelete(update as SyncDeleteOperation, handler);
      await refreshOpenConflict({ ...(update as SyncDeleteOperation).data, isDeleted: true });
      return { conflicted: false };
    }
    if (!hasOpenConflict && deps.isMoveOnly(update.entity, localValues)) {
      // Only a move of the row waited here: the deletion loses nothing of it, so it lands and
      // the move is dropped - asking about the place of something gone would decide nothing.
      await database.markAbandoned(localOperationIds);
      await deps.applyRemoteDelete(update as SyncDeleteOperation, handler);
      return { conflicted: false };
    }
    // The remote deletion is deliberately not applied: discarding what the person wrote here would take
    // away their chance to recover the entity.
    // The tombstone the deletion carries is the snapshot: accepting the deletion then leaves
    // this row equal to the server's, not holding the abandoned local values.
    await recordConflict('deleted_on_server', {
      ...(update as SyncDeleteOperation).data,
      isDeleted: true,
      version: update.version,
    });
    return { conflicted: true };
  }

  // Only scalar types reach the merge below: delete is handled above. An unknown type carries no
  // interpretable values - rebasing onto nothing would silently advance past it, so fail closed
  // instead. Unreachable through the batch applier (it stops unknown types before dispatch);
  // this guards future direct callers.
  // (Hoisted: after the checks below, the type union narrows `update` to `never` - which is
  // exactly the point, since only foreign runtime data can arrive here.)
  const remoteType: string = update.type;
  const remoteEntity: string = update.entity;
  if (update.type !== 'create' && update.type !== 'update') {
    throw new Error(
      `SyncPull: cannot reconcile remote operation type '${remoteType}' for ${remoteEntity} ${entityId}.`,
    );
  }
  const remoteValues: Record<string, unknown> =
    update.type === 'create'
      ? { ...(update as SyncCreateOperation).data }
      : { ...(update as SyncUpdateOperation).changes };

  if (localWantsDelete) {
    // A remote edit that only moved the row changes nothing the deletion would lose. The row
    // still takes the new place: should the deletion be given up later, it comes back where the
    // server has it.
    if (deps.isPlacementOnly(update.entity, remoteValues)) {
      const placement = Object.fromEntries(
        Object.entries(remoteValues).filter(([key]) => key !== 'version'),
      );
      if (Object.keys(placement).length > 0) {
        await handler.applyUpdate(
          {
            ...update,
            type: 'update',
            id: entityId,
            changes: placement,
          } as SyncUpdateOperation,
          context.scopeId()!,
        );
      }
      await rebaseOnto(update.version);
      await refreshOpenConflict(remoteValues);
      return { conflicted: false };
    }
    await recordConflict('edited_on_server', remoteValues);
    return { conflicted: true };
  }

  // A place is never a dispute: this device's rank reaches the server after the remote one, and
  // the last move to land is the row's place everywhere - so a pending local rank stays.
  const contestedFields = findContestedFields(localValues, remoteValues).filter(
    (field) => field !== 'rank',
  );
  // `version` is not merged as a field: with local work pending, the row's version belongs to the
  // local chain, and the rebase below is what moves it (to the remote version plus the chain).
  // Writing the remote version here regressed the row whenever the rebase rightly did not run.
  const mergeableEntries = Object.entries(remoteValues).filter(
    ([key]) =>
      key !== 'version' &&
      !contestedFields.includes(key) &&
      !(key === 'rank' && 'rank' in localValues),
  );

  if (mergeableEntries.length > 0) {
    await handler.applyUpdate(
      {
        ...update,
        type: 'update',
        id: entityId,
        changes: Object.fromEntries(mergeableEntries),
      } as SyncUpdateOperation,
      context.scopeId()!,
    );
  }

  if (contestedFields.length === 0) {
    // The two edits fit together. The local one only has to be rebased onto the new version, and then it
    // goes through on the next push without bothering the user with a decision.
    await rebaseOnto(update.version);
    await refreshOpenConflict(remoteValues);
    return { conflicted: false };
  }

  await recordConflict('concurrent_edit', remoteValues);
  return { conflicted: true };
}
