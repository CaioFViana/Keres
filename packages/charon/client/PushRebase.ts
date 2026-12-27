import type { LocalOperationRow } from '../ports/ClientDatabasePort';
import type { ClientSyncContext } from './ClientSyncContext';

/**
 * Rewrites the base of the pending local operations to the version the entity holds now,
 * chaining them (the first rests on the new version, the second on the following one, and so
 * on) so the server accepts them in sequence.
 */
export async function rebasePendingOperations(
  context: ClientSyncContext,
  pendingLocalOps: LocalOperationRow[],
  newEntityVersion?: number,
): Promise<void> {
  if (typeof newEntityVersion !== 'number') {
    return;
  }

  const database = context.database();
  let base = newEntityVersion;
  let rebased = 0;
  for (const op of pendingLocalOps) {
    let payload: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(op.payload);
      if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (!payload) {
      // A corrupted op cannot be rebased; the push quarantines it visibly instead. Skipping it
      // here - without advancing the chain, since it will never push - keeps one bad row from
      // aborting the rebase of every other op on the entity.
      context.logger.warn(`Skipping rebase of local operation ${op.id}: payload cannot be parsed.`);
      continue;
    }
    // The engine derives the base as `payload.version - 1`, so we write base + 1.
    payload.version = base + 1;
    await database.setPayload(op.id, payload);
    base += 1;
    rebased += 1;
  }

  // Restore the optimistic invariant (row version = last base + 1): the merge wrote the
  // server's version into the row, but the rebased operations will advance the server past
  // it on push. Without this the next edit bases itself on the stale version and conflicts
  // spuriously. All operations here belong to one entity, so the row follows the chain's
  // end (skipped ops excluded - they will never push); an entity this build does not store
  // has no row to advance.
  const first = pendingLocalOps[0];
  if (first) {
    await database.writeEntityFields(first.entityType, first.entityId, {
      version: newEntityVersion + rebased,
    });
  }
}
