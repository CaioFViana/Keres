import { and, eq } from 'drizzle-orm';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { openDatabaseSync } from 'expo-sqlite';
import type { TFunction } from 'i18next';
import type { ServerSelect } from '@/src/db/schema';
import { stories, storyPermissions } from '@/src/db/schema';
import { db as appDb, initializeDrizzle } from '@/src/db';
import i18n from '@/src/utils/format/i18n';
import { useBackgroundCheckDiagnosticsStore } from '@/src/state/ui/backgroundCheckDiagnosticsStore';
import { createServerService } from '@/src/services/servers/ServerService';
import { authTokenManager, setAuthDb } from '@/src/services/auth/AuthTokenManager';
import { fetchServerStoryPreviews } from '@/src/services/sync/StoryTransfer';
import { createMessageService } from '@/src/services/social/MessageService';
import { isSyncParticipant } from './notificationSummary';
import { useNotificationCheckpointStore } from '@/src/state/ui/notificationCheckpointStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import { getPlatformOS } from '@/src/utils/platform/clientFlavor';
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

/**
 * Whether this process has an activity in the foreground, fed by `AppState` *events* — never by
 * reading `AppState.currentState` in the task callback: a headless launch has no activity
 * lifecycle, and the native reading there is unreliable (it has reported `active` for launches
 * that never showed UI), which silently ate every periodic firing. Events only arrive from a
 * real resume/pause, so a fresh headless process stays `false` (run the check) while a warm
 * foregrounded process is `true` (skip: live sockets own announcement there).
 */
let foregroundActive = false;

export function noteAppForegroundState(state: string): void {
  foregroundActive = state === 'active';
}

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
    // A periodic firing while foregrounded has nothing to do: live sockets own announcement
    // there, and answering here too would double it. The registration stays armed permanently
    // (register once at start, unregister at stop) so no transition races the OS freeze.
    if (foregroundActive) return BackgroundTask.BackgroundTaskResult.Success;
    try {
      await runBackgroundNotificationCheckNow();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch (error) {
      logger.error('Background notification task failed.', error);
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/**
 * One immediate check with the real dependencies — the task callback and the lifecycle
 * coordinator's on-backgrounded trigger share it, so a user who backgrounds the app gets the
 * summary answer from the still-warm process instead of waiting out the periodic floor.
 */
export async function runBackgroundNotificationCheckNow(): Promise<void> {
  const diagnostics = useBackgroundCheckDiagnosticsStore.getState();
  try {
    const deps = await buildBackgroundCheckDeps(i18n.t.bind(i18n) as TFunction);
    const result = await runBackgroundNotificationCheck(deps);
    await diagnostics.record({
      ranAt: new Date().toISOString(),
      ok: true,
      serversChecked: result.serversChecked,
      notificationsPosted: result.notificationsPosted,
      error: null,
    });
  } catch (error) {
    // Recorded before rethrowing: "the wake ran and failed" must be distinguishable on-device
    // from "the wake never happened" (Settings → Notifications), since release logs are logcat-only.
    await diagnostics.record({
      ranAt: new Date().toISOString(),
      ok: false,
      serversChecked: 0,
      notificationsPosted: 0,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
    });
    throw error;
  }
}

// Defined at module scope, not lazily: an Android headless launch evaluates the bundle
// (entry → App module graph) without rendering any component, so a definition reached only
// through a hook/constructor would never register and WorkManager would fire into the void.
// `App.tsx` imports this module for exactly this side effect; the factory variant reaches it
// too. Android only — the only platform that registers the task.
if (getPlatformOS() === 'android') {
  try {
    ensureTaskDefined();
    AppState.addEventListener('change', noteAppForegroundState);
  } catch (error) {
    logger.error('Defining the background notification task failed.', error);
  }
}

/** Builds the real dependencies from the persisted stores — the headless composition root. */
async function buildBackgroundCheckDeps(t: TFunction): Promise<BackgroundCheckDeps> {
  const drizzle = await drizzleForBackground();
  await useUserSettingsStore.getState().initializeSettings(drizzle);
  await useNotificationCheckpointStore.getState().hydrate();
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
      // Participation, not favouriting (see isSyncParticipant): owned here, or collaborator
      // rows synced for this account on this server.
      const permissionRows =
        storyIds.length === 0
          ? []
          : await drizzle
              .select({ storyId: storyPermissions.storyId })
              .from(storyPermissions)
              .where(
                and(
                  eq(storyPermissions.serverId, server.id),
                  eq(storyPermissions.userId, server.idUser),
                  eq(storyPermissions.isDeleted, false),
                ),
              );
      const collaboratorStoryIds = new Set(permissionRows.map((row) => row.storyId));
      return new Set(
        storyIds.filter((storyId) =>
          isSyncParticipant(
            server.idUser,
            { storyId, ownerUserId: ownersByStory.get(storyId) ?? null },
            collaboratorStoryIds,
          ),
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

  /** The still-warm immediate check the coordinator fires on backgrounding (see port docs). */
  async runNowOnBackground(): Promise<void> {
    await runBackgroundNotificationCheckNow();
  }
}
