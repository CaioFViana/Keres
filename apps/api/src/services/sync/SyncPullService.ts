import type { PolicyPort, ServerOperationLogPort } from '@keres/charon';
import { PullService, type LoggerPort } from '@keres/charon/server';
import type { favorites } from '@/db/schema';
import { logger } from '@/utils/logger';
import type { FavoritesFingerprint } from './publicFavoriteRepair';
import { createSyncPullExtrasPort, type SyncPullExtrasInput } from './syncPullExtras';

/**
 * Read side of the API sync protocol, bound to the generic `PullService` in `@keres/charon/server`:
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
    logger: apiLoggerPort,
  });
}

/**
 * The host logger behind the package's `LoggerPort`, translating the engine's `scopeId` meta
 * key to the `storyId` every API log line carries.
 */
const apiLoggerPort: LoggerPort = {
  debug: () => {},
  info: (message, meta) => logger.info(message, meta as Record<string, unknown>),
  warn: (message, meta) =>
    logger.warn(
      message,
      meta && typeof meta === 'object' && 'scopeId' in meta
        ? { ...(meta as Record<string, unknown>), storyId: (meta as { scopeId?: unknown }).scopeId }
        : (meta as Record<string, unknown> | undefined),
    ),
  error: (message, meta) =>
    logger.error(
      message,
      meta instanceof Error ? meta : undefined,
      meta instanceof Error ? undefined : (meta as Record<string, unknown>),
    ),
};
