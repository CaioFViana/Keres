import type { StoryUpdate, SyncAppliedOperation } from '@keres/shared';
import { findIdempotentHit as findGenericIdempotentHit } from '@keres/sync/server';
import type { ServerOperationLogPort } from '@keres/sync';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';

/**
 * The idempotent acknowledgement for an already-recorded client operation, or null when this
 * key was never logged — the generic mechanism lives in `@keres/sync/server`; this binding
 * keeps the API vocabulary.
 */
export async function findIdempotentHit(
  storyId: string,
  update: StoryUpdate,
  entityId: string,
  entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
  serverOperationLog: ServerOperationLogPort,
): Promise<SyncAppliedOperation | null> {
  return findGenericIdempotentHit(
    storyId,
    { clientOperationId: update.clientOperationId, entity: update.entity },
    entityId,
    entityHandlers,
    serverOperationLog,
  );
}
