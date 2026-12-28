import type { EffectiveStoryRole, StoryUpdate } from '@keres/shared';
import {
  OperationLogService,
  ScopeAccessDeniedError,
  ScopeNotFoundError,
  ServerSyncService,
} from '@keres/charon/server';
import { ulid } from 'ulid';
import { db, type CompatibleDb } from '@/db';
import { AppError } from '@/utils/errors';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import {
  apiEntityRegistry,
  apiSyncAdapter,
} from '@/services/entity-sync-handlers/apiEntityRegistry';
import { registerApiSyncHandlers } from '@/services/entity-sync-handlers/registerApiSyncHandlers';
import { createApiPolicyPort } from './apiPolicyPort';
import { createApiScopeDirectoryPort } from './apiScopeDirectoryPort';
import { SyncOperationLogService } from './SyncOperationLogService';
import { createApiPullService, type ApiPullExtras } from './SyncPullService';
import { createApiPushService } from './SyncPushService';
import type { SyncPullExtrasInput } from './syncPullExtras';
import type { FavoritesFingerprint } from './publicFavoriteRepair';

/**
 * Composition root for synchronization. The protocol itself - batch application, paging,
 * operation logging, preview listing - is the package's `ServerSyncService`; this class only
 * wires the Keres bindings (registry, policy, adapters, scope directory, favourites extras)
 * and keeps the stable entry points used by routes and recovery code, including their HTTP
 * error vocabulary.
 */
export class SyncService {
  private entityHandlers: Map<string, SyncEntityHandler>;
  private operationLogService: SyncOperationLogService;
  private sync: ServerSyncService<ApiPullExtras, SyncPullExtrasInput>;

  constructor() {
    this.entityHandlers = registerApiSyncHandlers();
    const policy = createApiPolicyPort();
    const operationLog = apiSyncAdapter.serverOperationLog;
    this.operationLogService = new SyncOperationLogService(this.entityHandlers, operationLog);

    const push = createApiPushService(
      apiEntityRegistry,
      policy,
      operationLog,
      (args, database) => this.appendOperationLog(args, database),
      this.entityHandlers,
    );
    const pull = createApiPullService(policy, operationLog);
    this.sync = new ServerSyncService({
      push,
      pull,
      operationLog: new OperationLogService({
        handlers: this.entityHandlers,
        operationLog,
        ids: { next: () => ulid() },
      }),
      scopes: createApiScopeDirectoryPort(),
    });
  }

  /** Exposed for AdminRecoveryService (restoring entities) and TierEnforcementService (counting usage). */
  getEntityHandlers(): ReadonlyMap<string, SyncEntityHandler> {
    return this.entityHandlers;
  }

  /** Delegates transactional batch application to the sync protocol write coordinator. */
  async processAndRecordUpdates(userId: string, storyId: string, updates: readonly unknown[]) {
    try {
      const result = await this.sync.processBatch(userId, storyId, updates);
      return {
        lastOperationVersion: result.lastOperationVersion,
        applied: result.applied,
        conflicts: result.conflicts,
      };
    } catch (error) {
      // 404, not 500: a deleted story is a settled fact, not a broken server. The client
      // deactivates instead of retrying forever.
      if (error instanceof ScopeNotFoundError) throw new AppError(404, 'Story not found.');
      if (error instanceof ScopeAccessDeniedError) {
        throw new AppError(403, 'Unauthorized: User does not have access to this story.');
      }
      throw error;
    }
  }

  /** Public for recovery operations; the implementation owns the story-local atomic counter. */
  async appendOperationLog(
    args: {
      storyId: string;
      userId: string;
      update: StoryUpdate;
      entityId: string;
      entityVersion?: number;
    },
    database: CompatibleDb = db,
  ): Promise<{ id: string; operationVersion: number }> {
    return this.operationLogService.append(args, database);
  }

  async getUpdatesForStory(
    userId: string,
    storyId: string,
    lastOperationVersion: number,
    lastPublicFavoriteVersion = 0,
    clientFavorites?: FavoritesFingerprint | null,
    capabilitiesVersion = 0,
    lastCapabilityEpoch?: number,
    hiddenTypes?: string[],
  ) {
    try {
      const result = await this.sync.pullPage({
        userId,
        scopeId: storyId,
        lastOperationVersion,
        input: {
          lastPublicFavoriteVersion,
          clientFavorites,
          capabilitiesVersion,
          lastCapabilityEpoch,
          hiddenTypes,
        },
      });
      return {
        updates: result.updates as unknown as StoryUpdate[],
        publicFavorites: result.extras?.publicFavorites ?? [],
        serverMaxOperationVersion: result.serverMaxOperationVersion,
        role: result.role as EffectiveStoryRole,
        capabilities: result.extras?.capabilities,
        revealedRows: result.extras?.revealedRows,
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

  async getStoriesWithLastOperationVersionForUser(
    userId: string,
  ): Promise<{ storyId: string; lastOperationVersion: number; role: EffectiveStoryRole }[]> {
    const entries = await this.sync.listScopesForUser(userId);
    return entries.map((entry) => ({
      storyId: entry.scopeId,
      lastOperationVersion: entry.lastOperationVersion,
      role: entry.role as EffectiveStoryRole,
    }));
  }
}

export const syncService = new SyncService();
