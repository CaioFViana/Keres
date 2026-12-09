import { ARRANGED } from '@keres/shared';
import type {
  CreateStoryUpdate,
  DeleteStoryUpdate,
  StoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import {
  maskSupersededUpdate as maskSupersededOperation,
  OPERATION_BOOKKEEPING,
} from '@keres/sync';
import type { IncorporatedOperation, SyncOperation } from '@keres/sync';
import { omitClientProtectedFields, toEntityColumns } from '@/src/db/entityTableRegistry';

/**
 * Pure sync helpers, free of database and network access so they stay unit-testable.
 *
 * The generic ones live in `@keres/sync` and are re-exported here, so existing imports keep
 * working. What stays in this file needs Keres knowledge: the entity registry, the arranged
 * columns and the concrete `StoryUpdate` type.
 *
 * The key invariant here is the version convention: every local write stores the
 * *resulting* version in the operation payload, while the server's optimistic
 * concurrency check needs the *base* the edit was made on.
 */
export {
  deriveBaseVersion,
  describeIncorporatedOperation,
  detailOf,
  syncEntityKey,
  throwIfSyncAborted,
} from '@keres/sync';
export type { IncorporatedOperation } from '@keres/sync';

/**
 * The part of a remote operation this device has not already superseded. The implementation is
 * the generic engine one; this wrapper pins the Keres operation type and keeps the exact
 * signature existing call sites and tests use.
 */
export function maskSupersededUpdate(
  update: StoryUpdate,
  incorporated: readonly IncorporatedOperation[],
  existsLocally: boolean,
): StoryUpdate | null {
  return maskSupersededOperation(
    update as SyncOperation,
    incorporated,
    existsLocally,
  ) as StoryUpdate | null;
}

/**
 * Strips local bookkeeping columns before a server update reaches a client handler.
 *
 * Without this, applying a remote create/update could overwrite the row's sync cursors
 * (`lastOperationLog`, `myRole`, ...) with whatever the server echoed back. Keys that are
 * not columns of the local table are dropped too: a newer server's extra field (or a junk
 * key) would otherwise reach a handler's raw `.set()` spread, fail the apply, and block
 * the pull cursor behind one unprocessable operation. Deletes and reorders carry no
 * entity fields, so they pass through untouched.
 */
export function protectRemoteUpdate(update: StoryUpdate): StoryUpdate {
  if (update.type === 'create') {
    return {
      ...update,
      data: toEntityColumns(update.entity, omitClientProtectedFields(update.entity, update.data)),
    } as CreateStoryUpdate;
  }
  if (update.type === 'update') {
    return {
      ...update,
      changes: toEntityColumns(
        update.entity,
        omitClientProtectedFields(update.entity, update.changes),
      ),
    } as UpdateStoryUpdate;
  }
  if (update.type === 'delete' && update.data) {
    return {
      ...update,
      data: toEntityColumns(update.entity, omitClientProtectedFields(update.entity, update.data)),
    } as DeleteStoryUpdate;
  }
  return update;
}

/**
 * A remote operation on an arranged row, in rank terms (see `rules/rank.ts`): its position is
 * derived here by the local rank triggers, so an update never writes one.
 */
export function withRankProtocol(update: StoryUpdate): StoryUpdate {
  const arranged = ARRANGED[update.entity];
  if (!arranged || update.type !== 'update') return update;
  const changes = { ...(update.changes ?? {}) } as Record<string, unknown>;
  delete changes[arranged.positionField];
  return { ...update, changes } as UpdateStoryUpdate;
}

/**
 * Whether values only place a row - its rank, or the container it sits in - and change nothing
 * of its content. A deletion loses nothing to such an edit, so the two never need a decision.
 */
export function onlyPlaces(entityType: string, values: Record<string, unknown>): boolean {
  const arranged = ARRANGED[entityType];
  return Object.keys(values).every(
    (field) =>
      OPERATION_BOOKKEEPING.has(field) ||
      (!!arranged && (field === 'rank' || arranged.containerFields.includes(field))),
  );
}

/** Values that move a row and do nothing else: a place is there, and no content. */
export function onlyMoves(entityType: string, values: Record<string, unknown>): boolean {
  const arranged = ARRANGED[entityType];
  return (
    !!arranged &&
    onlyPlaces(entityType, values) &&
    Object.keys(values).some(
      (field) => field === 'rank' || arranged.containerFields.includes(field),
    )
  );
}
