import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  clearDownloadedFiles,
  clearEverythingOutsideDatabase,
  clearLocalPreferences,
  resetApplication,
} from '@/src/services/account/LocalDataReset';
import { getAcceptedClientLegal, setAcceptedClientLegal } from '@/src/legal/clientTermsAcceptance';

const mockDeleteCjkPack = jest.fn();
const mockPrune = jest.fn();

jest.mock('@/src/services/platform-web/cjkFontPack', () => ({
  __esModule: true,
  deleteCjkPack: (...args: unknown[]) => mockDeleteCjkPack(...args),
}));
jest.mock('@/src/services/media/SongAudioService', () => ({
  __esModule: true,
  defaultSongAudioStore: () => ({ prune: (...args: unknown[]) => mockPrune(...args) }),
}));

const mockResetDatabase = jest.fn();
const mockSyncReset = jest.fn();
const mockClearAllAuth = jest.fn();
const mockSetAuthDb = jest.fn();
const mockSetEditorDraftDb = jest.fn();
const mockDeleteAllMedia = jest.fn();
const mockResetAllClientStores = jest.fn();
const mockEmitAsync = jest.fn();

jest.mock('@/src/db', () => ({
  __esModule: true,
  resetDatabase: (...args: unknown[]) => mockResetDatabase(...args),
}));
jest.mock('@/src/services/sync/appSyncEngine', () => ({
  __esModule: true,
  syncEngine: { reset: (...args: unknown[]) => mockSyncReset(...args) },
}));
jest.mock('@/src/services/auth/AuthTokenManager', () => ({
  __esModule: true,
  authTokenManager: { clearAllAuth: (...args: unknown[]) => mockClearAllAuth(...args) },
  setAuthDb: (...args: unknown[]) => mockSetAuthDb(...args),
}));
jest.mock('@/src/services/drafts/EditorDraftService', () => ({
  __esModule: true,
  setEditorDraftDb: (...args: unknown[]) => mockSetEditorDraftDb(...args),
}));
jest.mock('@/src/services/media/MediaFileService', () => ({
  __esModule: true,
  mediaFileService: { deleteAllMedia: (...args: unknown[]) => mockDeleteAllMedia(...args) },
}));
jest.mock('@/src/state/resetAllClientStores', () => ({
  __esModule: true,
  resetAllClientStores: (...args: unknown[]) => mockResetAllClientStores(...args),
}));
jest.mock('@/src/state/events/EventEmitter', () => ({
  __esModule: true,
  entityEventEmitter: { emitAsync: (...args: unknown[]) => mockEmitAsync(...args) },
}));

beforeEach(async () => {
  jest.clearAllMocks();
  mockDeleteCjkPack.mockResolvedValue(undefined);
  mockPrune.mockResolvedValue(undefined);
  mockResetDatabase.mockResolvedValue(undefined);
  mockSyncReset.mockResolvedValue(undefined);
  mockClearAllAuth.mockResolvedValue(undefined);
  mockDeleteAllMedia.mockResolvedValue(undefined);
  mockEmitAsync.mockResolvedValue(undefined);
  await AsyncStorage.clear();
});

describe('clearLocalPreferences', () => {
  it('removes every entry the app wrote: what was accepted, drafts, recents, switches', async () => {
    await setAcceptedClientLegal('terms', 3, 'onboarding');
    await setAcceptedClientLegal('privacy', 2, 'onboarding');
    await AsyncStorage.multiSet([
      ['@keres/icon-recents', '["star"]'],
      ['@keres/music-tools', 'true'],
      ['@keres/messages-seen', '{}'],
      ['keres:canvas-draft:sketch:s1:c1', '{}'],
      ['some-drawer-group-state', '{"open":["write"]}'],
    ]);

    await clearLocalPreferences();

    expect(await AsyncStorage.getAllKeys()).toEqual([]);
    expect(await getAcceptedClientLegal('terms')).toBeNull();
    expect(await getAcceptedClientLegal('privacy')).toBeNull();
  });

  it("leaves the admin panel's entries alone when the app is served together with it", async () => {
    await AsyncStorage.multiSet([
      ['keres_admin_access_token', 'token'],
      ['keres_admin_language', 'pt'],
      ['@keres/icon-recents', '[]'],
    ]);

    await clearLocalPreferences();

    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual([
      'keres_admin_access_token',
      'keres_admin_language',
    ]);
  });

  it('is fine with nothing stored', async () => {
    await expect(clearLocalPreferences()).resolves.toBeUndefined();
  });
});

describe('clearDownloadedFiles', () => {
  it('removes the CJK font pack and the song renderings', async () => {
    await clearDownloadedFiles();

    expect(mockDeleteCjkPack).toHaveBeenCalledTimes(1);
    expect(mockPrune).toHaveBeenCalledWith(0);
  });

  it('goes on with the renderings when the font pack cannot be removed', async () => {
    mockDeleteCjkPack.mockRejectedValue(new Error('locked'));

    await clearDownloadedFiles();

    expect(mockPrune).toHaveBeenCalledWith(0);
  });
});

describe('resetApplication', () => {
  it('keeps the only safe order: server ids first, user cleared before sync stops, outside-database clearing last', async () => {
    await AsyncStorage.setItem('@keres/music-tools', 'true');
    const resetSettings = jest.fn();
    const resetTheme = jest.fn();
    const sqliteDb = { execAsync: jest.fn() };
    const drizzleClient = {
      select: () => ({
        from: () => ({ all: async () => [{ id: 'server-1' }, { id: 'server-2' }] }),
      }),
    };

    await resetApplication({
      drizzleClient: drizzleClient as never,
      sqliteDb: sqliteDb as never,
      resetSettings,
      resetTheme,
    });

    expect(mockEmitAsync).toHaveBeenCalledWith('application_resetting');
    expect(mockClearAllAuth).toHaveBeenCalledWith(['server-1', 'server-2']);
    expect(mockSetAuthDb).toHaveBeenCalledWith(null);
    expect(mockSetEditorDraftDb).toHaveBeenCalledWith(null);
    expect(mockResetDatabase).toHaveBeenCalledWith(sqliteDb);
    expect(mockDeleteAllMedia).toHaveBeenCalledTimes(1);
    expect(mockResetAllClientStores).toHaveBeenCalledTimes(1);
    expect(resetTheme).toHaveBeenCalledTimes(1);

    // The user is cleared before the sync engine stops, so no effect rebuilds a socket;
    // everything outside the database is forgotten only after the stores have reset.
    expect(resetSettings.mock.invocationCallOrder[0]).toBeLessThan(
      mockSyncReset.mock.invocationCallOrder[0],
    );
    expect(mockResetAllClientStores.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteCjkPack.mock.invocationCallOrder[0],
    );
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });
});

describe('clearEverythingOutsideDatabase', () => {
  it('does both, and a storage that will not answer does not stop the files from going', async () => {
    jest.spyOn(AsyncStorage, 'getAllKeys').mockRejectedValueOnce(new Error('no storage'));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});

    await clearEverythingOutsideDatabase();

    expect(mockDeleteCjkPack).toHaveBeenCalled();
    expect(mockPrune).toHaveBeenCalledWith(0);
    log.mockRestore();
  });
});
