import { assertStorySyncHandlerCoverage } from '@keres/shared';
import { CLIENT_ENTITY_REGISTRY } from './clientEntityRegistry';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';

/**
 * Builds the complete entity-handler map used by each sync-engine instance.
 *
 * The handlers are declared once, in `clientEntityRegistry`; this map is a view of that registry so
 * there is no second list to keep in step.
 */
export function registerClientSyncHandlers(): Map<string, ClientSyncEntityHandler> {
  const handlers = new Map(
    CLIENT_ENTITY_REGISTRY.list().map((definition) => [
      definition.name,
      definition.createHandler(),
    ]),
  );
  assertStorySyncHandlerCoverage(handlers.keys());
  return handlers;
}
