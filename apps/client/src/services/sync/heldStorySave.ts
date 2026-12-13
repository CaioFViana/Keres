import { heldScopeSaveReport } from '@keres/charon/client';
import type { PushOutcomeReport } from './SyncPush';
import type { SyncDatabase } from './syncDatabase';

/**
 * Compatibility shim: the held-save report lives in `@keres/charon/client` now (phase 4). This
 * wrapper keeps the app-shaped signature (`SyncDatabase`, story id) for existing callers.
 * A local edit of an entity that has an open conflict joins that conflict instead of being
 * pushed, so the cycle sends nothing and the push reports nothing; without this the save
 * would show success over a change the server never received.
 */
export async function heldStorySaveReport(
  database: SyncDatabase,
  storyId: string,
): Promise<PushOutcomeReport> {
  return heldScopeSaveReport(database, storyId, 'Story');
}
