import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SQLiteDatabase } from 'expo-sqlite';
import { resetDatabase, type AppDrizzleClient } from '@/src/db';
import { servers } from '@/src/db/schema';
import { deleteCjkPack } from '@/src/services/platform-web/cjkFontPack';
import { defaultSongAudioStore } from '@/src/services/media/SongAudioService';
import { authTokenManager, setAuthDb } from '@/src/services/auth/AuthTokenManager';
import { setEditorDraftDb } from '@/src/services/drafts/EditorDraftService';
import { mediaFileService } from '@/src/services/media/MediaFileService';
import { syncEngine } from '@/src/services/sync/appSyncEngine';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { resetAllClientStores } from '@/src/state/resetAllClientStores';
import { logger } from '@/src/utils/logging/logger';

/**
 * What the application reset must also forget: everything the app keeps OUTSIDE its database. The database, the media,
 * the saved logins and the stores are the reset's own; this is the rest - the choices and records kept as small
 * entries on the device (what was accepted, drafts, recent icons, which messages were seen, the music switch, which
 * groups of the menu are open, the payment warnings) and the files downloaded or rendered on the side (the CJK font
 * pack, the song renderings).
 *
 * Without it a "reset" came back with both legal texts already accepted and half-written drafts of stories that no
 * longer exist.
 */

/**
 * The admin panel, when this app is served by a server together with it, keeps its own entries in the same browser
 * storage under this prefix. They are not the app's to wipe.
 */
const FOREIGN_PREFIX = 'keres_admin_';

/** Removes every entry the app wrote, and nothing that is not its own. */
export async function clearLocalPreferences(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const ours = keys.filter((key) => !key.startsWith(FOREIGN_PREFIX));
  if (ours.length > 0) await AsyncStorage.multiRemove(ours);
}

/** Removes what was downloaded or rendered on the side. Each part on its own: one that cannot go does not hold the rest. */
export async function clearDownloadedFiles(): Promise<void> {
  await deleteCjkPack().catch((error: unknown) => {
    logger.debug('Reset: could not remove the CJK font pack.', error);
  });
  await defaultSongAudioStore()
    .prune(0)
    .catch((error: unknown) => {
      logger.debug('Reset: could not remove the song renderings.', error);
    });
}

/** All of it. A failure to forget a preference is not worth failing the reset over, but it is said. */
export async function clearEverythingOutsideDatabase(): Promise<void> {
  await clearLocalPreferences().catch((error: unknown) => {
    logger.debug('Reset: could not clear the stored preferences.', error);
  });
  await clearDownloadedFiles();
}

export interface ApplicationResetDependencies {
  drizzleClient: AppDrizzleClient;
  sqliteDb: SQLiteDatabase;
  /** Clears the signed-in user first, so sync effects cannot rebuild a socket mid-reset. */
  resetSettings: () => void;
  /** Re-reads the theme default once the database holding the choice is gone. */
  resetTheme: () => void;
}

/**
 * The full application reset, in the only order that is safe:
 *
 * 1. retain the server ids (credentials live outside SQLite, so they must be read before any
 *    table is dropped) and signal `application_resetting`, which synchronously closes every
 *    realtime socket;
 * 2. clear the user, so `SyncInitializer` effects cannot rebuild a WebSocket while the rest is
 *    still cleaning up, then stop the sync engine and wipe the saved logins;
 * 3. drop the database, reset every in-memory store that could retain its rows, and only then
 *    clear what lives outside it - the stores above may write their own entries while they
 *    reset, so this goes last.
 *
 * Navigation back to the cold-install screen stays with the caller: it is the screen's own.
 */
export async function resetApplication({
  drizzleClient,
  sqliteDb,
  resetSettings,
  resetTheme,
}: ApplicationResetDependencies): Promise<void> {
  const savedServers = await drizzleClient.select({ id: servers.id }).from(servers).all();
  const serverIds = savedServers.map((server) => server.id);
  const realtimeShutdown = entityEventEmitter.emitAsync('application_resetting');

  resetSettings();
  await Promise.all([realtimeShutdown, syncEngine.reset()]);
  await authTokenManager.clearAllAuth(serverIds);
  setAuthDb(null);
  setEditorDraftDb(null);
  await mediaFileService.deleteAllMedia();

  await resetDatabase(sqliteDb);
  logger.debug('Database reset complete.');

  resetAllClientStores();
  resetTheme();
  await clearEverythingOutsideDatabase();
  logger.debug('Credentials, media, stores and synchronization services reset.');
}
