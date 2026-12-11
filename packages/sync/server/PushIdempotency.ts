import type { SyncAppliedOperation } from '../protocol/SyncResults.js';
import type { ServerOperationLogPort } from '../ports/ServerOperationLogPort.js';

/** The one live-row read an idempotent replay needs: the entity's current version, when known. */
export interface LiveVersionReader {
  findById(id: string): Promise<{ version?: unknown } | undefined>;
}

/**
 * The idempotent acknowledgement for an already-recorded client operation, or null when this
 * key was never logged. A hit reports the ORIGINAL operation version from the recorded row -
 * never the current max - while the entity version is refreshed from the live row when there
 * is one, exactly as the already-applied paths report it. The lookup runs outside any
 * transaction: the recorded row is immutable.
 */
export async function findIdempotentHit(
  scopeId: string,
  update: { clientOperationId?: string; entity: string },
  entityId: string,
  handlers: ReadonlyMap<string, LiveVersionReader>,
  operationLog: ServerOperationLogPort,
): Promise<SyncAppliedOperation | null> {
  if (!update.clientOperationId) return null;
  const recorded = await operationLog.findIdempotent(scopeId, update.clientOperationId);
  if (!recorded) return null;
  let entityVersion = recorded.entityVersion ?? undefined;
  // The live version is read from the entity the RECORDED row names, never from the incoming
  // envelope: a resend pairing one of the caller's own keys with a foreign entity id would
  // otherwise read that entity's version out of any scope.
  const hitHandler = handlers.get(recorded.entityType);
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
