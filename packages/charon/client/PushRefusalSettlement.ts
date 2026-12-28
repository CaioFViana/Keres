import { findContestedFields, mergeLocalOperationPayloads } from '../core/conflict';
import type { LocalOperationRow } from '../ports/ClientDatabasePort';
import type { SyncConflict } from '../protocol/SyncResults';
import type { ClientSyncContext } from './ClientSyncContext';
import { rebasePendingOperations } from './PushRebase';

/** What the settlement needs from the push that owns it: the context and the arranged helpers. */
export interface RefusalSettlementDeps {
  context: ClientSyncContext;
  isMoveOnly(entityType: string, values: Record<string, unknown>): boolean;
  withoutDerivedPosition(
    entityType: string,
    values: Record<string, unknown>,
  ): Record<string, unknown>;
  getUnsyncedOperationsForEntity(
    entityType: string,
    entityId: string,
  ): Promise<LocalOperationRow[]>;
}

/**
 * Turns the server's refusals of one entity into a silent merge (returns true) or a pending
 * conflict. Runs under the op-log lock (see `applyPushResult` in `Push.ts`).
 */
export async function settleRefusedEntity(
  deps: RefusalSettlementDeps,
  entityType: string,
  entityId: string,
  group: SyncConflict[],
): Promise<boolean> {
  const { context } = deps;
  const database = context.database();
  const first = group[0]!;
  // Refused only because an earlier operation on the entity in the same batch was (the server
  // sends no snapshot then): nothing about the entity was judged, so there is nothing to decide.
  // The operations stay queued and go again once the earlier one settles. Recorded as a conflict,
  // the missing snapshot would read as "the server does not have it" and delete the entity here.
  if (group.every((conflict) => isBatchSkip(conflict))) return true;
  // Every *unaccepted* local operation for that entity goes into the decision, not only the one the
  // server cited: following ones rested on the refused base. Accepted operations were already marked
  // synchronized, so they never come back into a conflict (a row synced and conflicted at once would
  // leave the local log internally contradictory).
  const relatedOps = (await deps.getUnsyncedOperationsForEntity(entityType, entityId)).filter(
    (op) => op.conflictState === null,
  );
  // A create among the refused ops dominates: whether the row exists on the server at all is
  // the decision a discard must make, and a trailing delete must not reframe it as deleting
  // a server row (that strands the never-applied row live on discard).
  const localOperationType = relatedOps.some((op) => op.operationType === 'create')
    ? 'create'
    : relatedOps.some((op) => op.operationType === 'delete')
      ? 'delete'
      : 'update';
  const localValues =
    relatedOps.length > 0 ? mergeLocalOperationPayloads(relatedOps) : first.attemptedChanges || {};

  // Only a move of a row the server deleted: the deletion loses nothing of it, so it is accepted
  // as it stands - asking where to put something gone decides nothing.
  if (
    first.reason === 'deleted_on_server' &&
    localOperationType === 'update' &&
    relatedOps.length > 0 &&
    deps.isMoveOnly(entityType, localValues)
  ) {
    await database.markAbandoned(relatedOps.map((op) => op.id));
    const tombstone = database.entityColumns(
      entityType,
      deps.withoutDerivedPosition(entityType, first.serverEntity ?? {}),
    );
    await database.writeEntityFields(entityType, entityId, {
      ...tombstone,
      isDeleted: true,
      ...(typeof first.serverVersion === 'number' ? { version: first.serverVersion } : {}),
    });
    return true;
  }

  // `version_conflict` only says the base that was read went stale, not that both sides changed the same
  // fields - `checkVersionConflict` on the server compares only the version number (see
  // `BaseSyncEntityHandler.ts`). If no field is genuinely disputed, merging silently and rebasing the
  // pending operation is the same thing `reconcileRemoteUpdate` already does on the pull path; without
  // this, editing different fields of the same record in two places always became a decision for the
  // user, with nothing to decide. Restricted to an `update` with the entity still alive on the server - a
  // deleted entity arrives with `reason: 'deleted_on_server'`, never `'version_conflict'` (checked
  // earlier, in `BaseSyncEntityHandler.update()` itself), so this never merges over a deletion.
  //
  // Important: `contestedFields` here must NOT come from `findContestedFields(localValues,
  // first.serverEntity)` as on the pull path. There, `remoteValues` is only the delta of ONE specific
  // remote operation, so comparing against `localValues` correctly answers "did the server change this
  // field too?". Here `first.serverEntity` is the whole current row - the value of a field the client
  // itself is editing always "looks" different from the new value, whether the server touched it or not,
  // which would make every edited field look disputed. `first.changedFields` (populated by the server
  // from its own operation history - see `SyncService.getChangedFieldsSinceVersion`) is the real delta:
  // the fields that changed *since the version the client read*. Without it (an old server, a response
  // without that field), there is no way to prove there is no real dispute - the safe move is not to
  // merge, and to leave it as a conflict as usual.
  //
  // Before any of that: a client already holding the operation that last wrote the entity has seen
  // every change to its fields - the base is behind only in version bookkeeping (see
  // `entityOperationVersion`), so nothing is contested and a deletion rebases just the same.
  const seenEveryChange =
    first.reason === 'version_conflict' &&
    typeof first.entityOperationVersion === 'number' &&
    localOperationType !== 'create' &&
    (await database.maxServerVersionForEntity(context.scopeId()!, entityType, entityId)) >=
      first.entityOperationVersion;
  if (
    first.reason === 'version_conflict' &&
    first.serverEntity &&
    (seenEveryChange || (localOperationType === 'update' && first.changedFields))
  ) {
    // A field is only genuinely disputed if (a) somebody else touched it since the client's base AND (b)
    // the value the client wants to write really does differ from what is there now - the second part is
    // what was missing: taking "changedFields" alone reconflicts whenever the final value coincides by
    // chance (both sides renaming to the same text, say), even with nothing actually to decide.
    // `findContestedFields` already does the tolerant value comparison the rest of the system uses.
    // A place is never disputed: this device's rank lands after the other and the last move pushed
    // is the row's place everywhere.
    const contestedFields = seenEveryChange
      ? []
      : findContestedFields(localValues, first.serverEntity).filter(
          (field) => field !== 'rank' && first.changedFields!.includes(field),
        );
    if (contestedFields.length === 0) {
      // Every field merges: the local edits are overlaid on the server's row. Writing the bare
      // server row would clobber them in the local copy (the server's stale values winning
      // visually) while the pending operation still carries them to the server, leaving the
      // row and the server diverged after the push succeeds. The derived position is never
      // written - it follows the rank.
      const columns = database.entityColumns(
        entityType,
        deps.withoutDerivedPosition(entityType, { ...first.serverEntity, ...localValues }),
      );
      if (Object.keys(columns).length > 0) {
        await database.writeEntityFields(entityType, entityId, columns);
      }
      await rebasePendingOperations(context, relatedOps, first.serverVersion);
      return true;
    }
  }

  await context.conflictService().recordConflict({
    scopeId: context.scopeId()!,
    entityType,
    entityId,
    reason: first.reason,
    localOperationType,
    localOperationIds: relatedOps.map((op) => op.id),
    localValues,
    serverValues: first.serverEntity
      ? deps.withoutDerivedPosition(entityType, first.serverEntity)
      : null,
    clientVersion: first.clientVersion ?? null,
    serverVersion: first.serverVersion ?? null,
    message: group.map((conflict) => conflict.message).join(' | '),
  });
  return false;
}

/** A refusal passing no judgement on the entity: skipped behind an earlier refusal in the batch. */
function isBatchSkip(conflict: SyncConflict): boolean {
  return (
    conflict.reason === 'version_conflict' &&
    !conflict.serverEntity &&
    typeof conflict.serverVersion !== 'number'
  );
}
