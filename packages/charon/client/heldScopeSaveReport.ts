import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { SyncConflict } from '../protocol/SyncResults';
import type { PushOutcomeReport } from './Push';

/**
 * What a save of the scope's own record reports when the server did not get it because the
 * save waits in a pending conflict: the conflict held it instead of pushing it, so a silent
 * success would lie. Only the scope record itself is asked about.
 */
export async function heldScopeSaveReport(
  database: ClientDatabasePort,
  scopeId: string,
  scopeEntityName: string,
): Promise<PushOutcomeReport> {
  const pending = await database.readPendingConflicts(scopeId, scopeEntityName, scopeId);
  const refusals: SyncConflict[] = pending
    .filter((conflict) => !(conflict.reason === 'validation' && !conflict.serverValues))
    .map((conflict) => ({
      entity: conflict.entityType,
      entityId: conflict.entityId,
      type: conflict.localOperationType as SyncConflict['type'],
      reason: conflict.reason as SyncConflict['reason'],
      message: conflict.message ?? conflict.reason,
    }));
  return { conflicts: refusals.length, refusals };
}
