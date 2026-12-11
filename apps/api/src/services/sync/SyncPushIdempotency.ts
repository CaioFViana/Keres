import type { StoryUpdate, SyncAppliedOperation } from '@keres/shared';
import type { ServerOperationLogPort } from '@keres/sync';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';

/**
 * The idempotent acknowledgement for an already-recorded client operation, or null when this
 * key was never logged. A hit reports the ORIGINAL operation version from the recorded row -
 * never the current max - while the entity version is refreshed from the live row when there
 * is one, exactly as the already-applied paths report it. The lookup runs outside any
 * transaction: the recorded row is immutable.
 */
export async function findIdempotentHit(
  storyId: string,
  update: StoryUpdate,
  entityId: string,
  entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
  serverOperationLog: ServerOperationLogPort,
): Promise<SyncAppliedOperation | null> {
  if (!update.clientOperationId) return null;
  const recorded = await serverOperationLog.findIdempotent(storyId, update.clientOperationId);
  if (!recorded) return null;
  let entityVersion = recorded.entityVersion ?? undefined;
  // The live version is read from the entity the RECORDED row names, never from the incoming
  // envelope: a resend pairing one of the caller's own keys with a foreign entity id would
  // otherwise read that entity's version out of any story.
  const hitHandler = entityHandlers.get(recorded.entityType);
  if (hitHandler && recorded.entityId) {
    const live = await hitHandler.findById(recorded.entityId).catch(() => undefined);
    if (typeof live?.version === 'number') entityVersion = live.version;
  }
  return {
    clientOperationId: update.clientOperationId,
    operationVersion: recorded.operationVersion,
    entityVersion,
    entity: update.entity,
    entityId,
  };
}
