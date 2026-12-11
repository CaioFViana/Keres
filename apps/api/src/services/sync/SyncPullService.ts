import type { PolicyPort, ServerOperationLogPort } from '@keres/sync';
import { PullService } from '@keres/sync/server';
import type { favorites } from '@/db/schema';
import type { FavoritesFingerprint } from './publicFavoriteRepair';
import { createSyncPullExtrasPort, type SyncPullExtrasInput } from './syncPullExtras';

/**
 * Read side of the API sync protocol, bound to the generic `PullService` in `@keres/sync/server`:
 * the Keres favourites extras, wired by `createApiPullService`. Access-error translation to
 * HTTP errors happens in `SyncService`, the composition root.
 */
export type ApiPullExtras = {
  publicFavorites: (typeof favorites.$inferSelect)[];
  favoritesFingerprint: FavoritesFingerprint | undefined;
};

/** Builds the generic pull service with the Keres favourites extras bound. */
export function createApiPullService(
  policy: PolicyPort,
  serverOperationLog: ServerOperationLogPort,
): PullService<ApiPullExtras, SyncPullExtrasInput> {
  return new PullService({
    policy,
    operationLog: serverOperationLog,
    extras: createSyncPullExtrasPort(),
  });
}
