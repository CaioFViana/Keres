import type { EffectiveStoryRole, StoryUpdate } from '@keres/shared';
import type { PolicyPort, ServerOperationLogPort } from '@keres/sync';
import { PullService, ScopeAccessDeniedError, ScopeNotFoundError } from '@keres/sync/server';
import type { favorites } from '@/db/schema';
import { AppError } from '@/utils/errors';
import type { FavoritesFingerprint } from './publicFavoriteRepair';
import { createSyncPullExtrasPort, type SyncPullExtrasInput } from './syncPullExtras';

/**
 * Read side of the API sync protocol, bound to the generic `PullService` in `@keres/sync/server`.
 * This binding keeps the API vocabulary (story ids, the favourites fingerprint) and translates
 * the package's access errors back to the HTTP errors the routes have always returned.
 */
export class SyncPullService {
  private readonly pull: PullService<
    {
      publicFavorites: (typeof favorites.$inferSelect)[];
      favoritesFingerprint: FavoritesFingerprint | undefined;
    },
    SyncPullExtrasInput
  >;

  constructor(policy: PolicyPort, serverOperationLog: ServerOperationLogPort) {
    this.pull = new PullService({
      policy,
      operationLog: serverOperationLog,
      extras: createSyncPullExtrasPort(),
    });
  }

  async getUpdatesForStory(
    userId: string,
    storyId: string,
    lastOperationVersion: number,
    lastPublicFavoriteVersion = 0,
    clientFavorites?: FavoritesFingerprint | null,
  ): Promise<{
    updates: StoryUpdate[];
    publicFavorites: (typeof favorites.$inferSelect)[];
    serverMaxOperationVersion: number;
    role: EffectiveStoryRole;
    favoritesFingerprint: FavoritesFingerprint | undefined;
  }> {
    try {
      const result = await this.pull.getUpdatesForScope({
        userId,
        scopeId: storyId,
        lastOperationVersion,
        input: { lastPublicFavoriteVersion, clientFavorites },
      });
      return {
        updates: result.updates as unknown as StoryUpdate[],
        publicFavorites: result.extras?.publicFavorites ?? [],
        serverMaxOperationVersion: result.serverMaxOperationVersion,
        role: result.role,
        favoritesFingerprint: result.extras?.favoritesFingerprint,
      };
    } catch (error) {
      // 404, not 500: a deleted story is a settled fact, not a broken server. The client
      // deactivates instead of retrying forever.
      if (error instanceof ScopeNotFoundError) throw new AppError(404, 'Story not found.');
      if (error instanceof ScopeAccessDeniedError) {
        throw new AppError(403, 'Unauthorized: User does not have read permission for this story.');
      }
      throw error;
    }
  }
}
