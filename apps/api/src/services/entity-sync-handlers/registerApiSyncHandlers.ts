import type { SyncEntityHandler } from './BaseSyncEntityHandler';
import { apiEntityRegistry } from './apiEntityRegistry';

/**
 * The handler map used by each sync-service instance. The handlers are declared once, in
 * `apiEntityRegistry`; this map is a view of that registry so there is no second list to keep
 * in step. API handlers are stateless (the database arrives per call), so instances are shared.
 */
export function registerApiSyncHandlers(): Map<string, SyncEntityHandler> {
  return new Map(
    apiEntityRegistry.list().map((definition) => [definition.name, definition.handler]),
  );
}
