import type { EffectiveStoryRole, StoryUpdate } from '@keres/shared';
import { and, eq, or } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { stories, storyPermissions } from '@/db/schema';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import {
  apiEntityRegistry,
  apiSyncAdapter,
} from '@/services/entity-sync-handlers/apiEntityRegistry';
import { registerApiSyncHandlers } from '@/services/entity-sync-handlers/registerApiSyncHandlers';
import { createApiPolicyPort } from './apiPolicyPort';
import { SyncOperationLogService } from './SyncOperationLogService';
import { SyncPullService } from './SyncPullService';
import { SyncPushService } from './SyncPushService';

/**
 * Public API facade for synchronization. It owns the API handler registry and keeps the stable
 * entry points used by routes and recovery code; push, pull, and operation-log persistence live in
 * dedicated services so protocol coordination does not turn into entity-specific logic here.
 */
export class SyncService {
  private entityHandlers: Map<string, SyncEntityHandler>;
  private operationLogService: SyncOperationLogService;
  private pullService: SyncPullService;
  private pushService: SyncPushService;

  constructor() {
    this.entityHandlers = registerApiSyncHandlers();
    const policy = createApiPolicyPort();
    this.operationLogService = new SyncOperationLogService(
      this.entityHandlers,
      apiSyncAdapter.serverOperationLog,
    );
    this.pullService = new SyncPullService(policy, apiSyncAdapter.serverOperationLog);
    this.pushService = new SyncPushService(
      apiEntityRegistry,
      policy,
      apiSyncAdapter.serverOperationLog,
      (args, database) => this.appendOperationLog(args, database),
      this.entityHandlers,
    );
  }

  /** Exposed for AdminRecoveryService (restoring entities) and TierEnforcementService (counting usage). */
  getEntityHandlers(): ReadonlyMap<string, SyncEntityHandler> {
    return this.entityHandlers;
  }

  /** Delegates transactional batch application to the sync protocol write coordinator. */
  async processAndRecordUpdates(userId: string, storyId: string, updates: readonly unknown[]) {
    return this.pushService.processAndRecordUpdates(userId, storyId, updates);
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
    clientFavorites?: { count: number; maxVersion: number } | null,
  ) {
    return this.pullService.getUpdatesForStory(
      userId,
      storyId,
      lastOperationVersion,
      lastPublicFavoriteVersion,
      clientFavorites,
    );
  }

  async getStoriesWithLastOperationVersionForUser(
    userId: string,
  ): Promise<{ storyId: string; lastOperationVersion: number; role: EffectiveStoryRole }[]> {
    const ownedStories = await db.query.stories.findMany({
      where: and(eq(stories.userId, userId), eq(stories.isDeleted, false)),
      columns: {
        id: true,
        lastOperationVersion: true,
      },
    });

    const permittedStories = await db.query.storyPermissions.findMany({
      where: and(
        eq(storyPermissions.userId, userId),
        eq(storyPermissions.isDeleted, false),
        or(
          eq(storyPermissions.permissionType, 'reader'),
          eq(storyPermissions.permissionType, 'writer'),
        ),
      ),
      with: {
        story: {
          columns: {
            id: true,
            lastOperationVersion: true,
            isDeleted: true,
          },
        },
      },
    });

    /**
     * Carries role alongside version, not just version: the client persists this role into its
     * local `stories.myRole` column the moment it creates the row for a story it just learned
     * about (see `StoryService.importFullStory`), so there's never a window where the row exists
     * server-linked but with an unknown role that a permissive default could mistake for owner.
     */
    const storyMap = new Map<string, { lastOperationVersion: number; role: EffectiveStoryRole }>();

    ownedStories.forEach((story) => {
      storyMap.set(story.id, {
        lastOperationVersion: story.lastOperationVersion,
        role: 'owner',
      });
    });

    permittedStories.forEach((permission) => {
      if (permission.story && !permission.story.isDeleted && !storyMap.has(permission.story.id)) {
        storyMap.set(permission.story.id, {
          lastOperationVersion: permission.story.lastOperationVersion,
          role: permission.permissionType,
        });
      }
    });

    return Array.from(storyMap.entries()).map(([storyId, { lastOperationVersion, role }]) => ({
      storyId,
      lastOperationVersion,
      role,
    }));
  }
}

export const syncService = new SyncService();
