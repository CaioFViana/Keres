import { deriveBaseVersion } from '../core/operationLog';
import type { LocalOperationRow } from '../ports/ClientDatabasePort';
import type { ClientSyncContext } from './ClientSyncContext';

/**
 * Parking an operation that can never be pushed as a visible `validation` conflict, so the
 * person can decide on it instead of it sitting unsynced forever in silence.
 */
export async function quarantineUnpushableOperation(
  context: ClientSyncContext,
  op: LocalOperationRow,
  reason: string,
): Promise<void> {
  let localValues: Record<string, unknown> = {};
  let unparseable = false;
  try {
    const parsed: unknown = JSON.parse(op.payload);
    if (parsed && typeof parsed === 'object') {
      localValues = { ...(parsed as Record<string, unknown>) };
    } else {
      unparseable = true;
    }
  } catch {
    unparseable = true;
  }
  // A row can carry an operation type this build does not know; the conflict still needs one of
  // the valid kinds, and `update` is the neutral fallback.
  const localOperationType =
    op.operationType === 'create' || op.operationType === 'update' || op.operationType === 'delete'
      ? op.operationType
      : 'update';

  await context.database().setConflictState(op.id, 'conflicted');
  await context.conflictService().recordConflict({
    scopeId: context.scopeId()!,
    entityType: op.entityType,
    entityId: op.entityId,
    reason: 'validation',
    localOperationType,
    localOperationIds: [op.id],
    localValues,
    serverValues: null,
    clientVersion: deriveBaseVersion(localValues) ?? null,
    serverVersion: null,
    message: unparseable ? `${reason} The stored payload could not be parsed.` : reason,
  });
}
