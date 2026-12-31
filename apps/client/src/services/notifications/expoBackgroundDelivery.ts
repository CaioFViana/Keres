import { and, eq } from 'drizzle-orm';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { openDatabaseSync } from 'expo-sqlite';
import type { TFunction } from 'i18next';
import type { ServerSelect } from '@/src/db/schema';
import { stories } from '@/src/db/schema';
import { db as appDb, initializeDrizzle } from '@/src/db';
import i18n from '@/src/utils/format/i18n';
import { createServerService } from '@/src/services/servers/ServerService';
import { authTokenManager, setAuthDb } from '@/src/services/auth/AuthTokenManager';
import { fetchServerStoryPreviews } from '@/src/services/sync/StoryTransfer';
import { createMessageService } from '@/src/services/social/MessageService';
import { reconcileTimelineFavorites } from '@/src/services/showcase/timelineFavoritesService';
import {
  isNotifyWorthyWork,
  originFavoritesOf,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import { useNotificationCheckpointStore } from '@/src/state/ui/notificationCheckpointStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@/src/utils/ui/notificationSettings';
import { logger } from '@/src/utils/logging/logger';
import type { BackgroundDeliveryPort } from './backgroundDeliveryPort';
import {
  runBackgroundNotificationCheck,
  type BackgroundCheckDeps,
} from './backgroundNotificationCheck';
import { MobileNotificationAdapter } from './mobileNotificationAdapter';
import {
  fetchServerNotificationSummary,
  serverAdvertisesNotificationSummary,
} from './notificationSummaryApi';

/**
 * The Android background delivery (ADR-01): WorkManager wakes the headless task every
 * `minimumInterval` (OS floor 15 min, Doze may defer further), the task runs the injected
 * check — one summary call per signed-in server, 1.11 previews fallback — over the real
 * stores/services, and `expo-notifications` presents per-category alerts. The task is defined
 * at module load (the Expo shape); this module is only ever imported on native Android.
 */

export const BACKGROUND_NOTIFICATION_TASK = 'keres-notification-summary';

let taskDefined = false;

async function drizzleForBackground(): Promise<ReturnType<typeof initializeDrizzle>> {
  if (appDb) return appDb;
  const sqlite = openDatabaseSync('keres.db');
  const drizzle = initializeDrizzle(sqlite);
  setAuthDb(drizzle);
  await authTokenManager.hydrateTokens();
  return drizzle;
}

function ensureTaskDefined(): void {
  if (taskDefined) return;
  taskDefined = true;
  TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async () => {
    try {
      const deps = await buildBackgroundCheckDeps(i18n.t.bind(i18n) as TFunction);
      await runBackgroundNotificationCheck(deps);
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch (error) {
      logger.debug('Background notification task failed.', error);
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Builds the real dependencies from the persisted stores — the headless composition root. */
async function buildBackgroundCheckDeps(t: TFunction): Promise<BackgroundCheckDeps> {
  const drizzle = await drizzleForBackground();
  await useUserSettingsStore.getState().initializeSettings(drizzle);
  await useNotificationCheckpointStore.getState().hydrate();
  await useTimelineFavoritesStore.getState().hydrate();
  const presenter = new MobileNotificationAdapter();
  const ownersByStory = new Map<string, string | null>();

  return {
    servers: () => createServerService(drizzle).getAllServers(),
    manifestForServer: async (serverId) => {
      const rows = await drizzle
        .select({
          id: stories.id,
          cursor: stories.lastServerSyncedLog,
          userId: stories.userId,
        })
        .from(stories)
        .where(and(eq(stories.serverId, serverId), eq(stories.isDeleted, false)));
      ownersByStory.clear();
      for (const row of rows) ownersByStory.set(row.id, row.userId);
      return rows.map((row) => ({ storyId: row.id, localVersion: row.cursor }));
    },
    storyTitleById: async (serverId, storyIds) => {
      if (storyIds.length === 0) return new Map();
      const rows = await drizzle
        .select({ id: stories.id, title: stories.title })
        .from(stories)
        .where(and(eq(stories.serverId, serverId), eq(stories.isDeleted, false)));
      return new Map(
        rows.filter((row) => storyIds.includes(row.id)).map((row) => [row.id, row.title]),
      );
    },
    notifyWorthyStoryIds: async (server, storyIds) => {
      await reconcileTimelineFavorites({ kind: 'server', server });
      await useTimelineFavoritesStore.getState().hydrate();
      const favorites = originFavoritesOf(
        useTimelineFavoritesStore.getState().byOrigin,
        server.url,
      );
      return new Set(
        storyIds.filter((storyId) =>
          isNotifyWorthyWork(favorites, {
            storyId,
            ownerUserId: ownersByStory.get(storyId) ?? null,
          }),
        ),
      );
    },
    settings: () => ({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...useUserSettingsStore.getState().notificationSettings,
    }),
    checkpointOf: (serverId) => useNotificationCheckpointStore.getState().checkpointOf(serverId),
    advanceCheckpoint: (serverId, marks) =>
      useNotificationCheckpointStore.getState().advance(serverId, marks),
    advertisesSummary: serverAdvertisesNotificationSummary,
    fetchSummary: fetchServerNotificationSummary,
    fetchPreviews: async (server: ServerSelect) => {
      const previews = await fetchServerStoryPreviews(server);
      return new Map(previews.map((preview) => [preview.storyId, preview.lastOperationVersion]));
    },
    peerName: async (serverId, peerUserId) => {
      if (peerUserId === null) return t('messages_administrators');
      try {
        const contacts = await createMessageService(drizzle).getContacts();
        return (
          contacts.find((contact) => contact.serverId === serverId && contact.userId === peerUserId)
            ?.name ?? ''
        );
      } catch {
        return '';
      }
    },
    present: (notification) => presenter.notify(notification),
    serverName: (server) => serverDisplayName(server, t),
    t,
  };
}

/** The Android `BackgroundDeliveryPort`: WorkManager periodic wake via `expo-background-task`. */
export class ExpoBackgroundDelivery implements BackgroundDeliveryPort {
  constructor() {
    ensureTaskDefined();
  }

  isAvailable(): boolean {
    return true;
  }

  async register(intervalMinutes: number): Promise<void> {
    await BackgroundTask.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK, {
      minimumInterval: intervalMinutes,
    });
  }

  async cancel(): Promise<void> {
    await BackgroundTask.unregisterTaskAsync(BACKGROUND_NOTIFICATION_TASK);
  }
}
