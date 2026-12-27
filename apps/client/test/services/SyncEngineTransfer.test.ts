/**
 * @jest-environment node
 */
import axios from 'axios';
import { eq } from 'drizzle-orm';
import * as schema from '@/src/db/schema';
import { createCommentService } from '@/src/services/storymanagement/notes-tags-comments/CommentService';
import { createFavoriteService } from '@/src/services/storymanagement/notes-tags-comments/FavoriteService';
import { createServerService } from '@/src/services/servers/ServerService';
import { createStoryService } from '@/src/services/storymanagement/story-lifecycle/StoryService';
import type { SyncEngineService } from '@/src/services/sync/SyncEngineService';
import { createAppSyncEngine } from '@/src/services/sync/appSyncEngine';
import {
  downloadAndImportStory,
  fetchServerStoryPreviews,
  fetchServerStoryPreviewsOrNull,
  isPlanLimitMessage,
  uploadNewStoryToServer,
} from '@/src/services/sync/StoryTransfer';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const mockShowNotification = jest.fn();
jest.mock('@/src/state/ui/notificationStore', () => ({
  __esModule: true,
  useNotificationStore: { getState: () => ({ showNotification: mockShowNotification }) },
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  __esModule: true,
  createServerService: jest.fn(),
}));

jest.mock('@/src/services/storymanagement/story-lifecycle/StoryService', () => ({
  __esModule: true,
  createStoryService: jest.fn(),
}));

jest.mock('@/src/services/storymanagement/notes-tags-comments/FavoriteService', () => ({
  __esModule: true,
  createFavoriteService: jest.fn(),
}));

jest.mock('@/src/services/storymanagement/notes-tags-comments/CommentService', () => ({
  __esModule: true,
  createCommentService: jest.fn(),
}));

jest.mock('@/src/services/media/MediaSyncService', () => ({
  __esModule: true,
  createMediaSyncService: () => ({
    syncStoryMedia: jest.fn(async () => ({
      uploaded: 0,
      downloaded: 0,
      failed: 0,
      offline: false,
    })),
  }),
}));

const STORY_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
/** Forma completa de `ServerSelect`, para os testes chamarem a API real sem cast. */
const SERVER = {
  id: 'server-1',
  name: 'Casa',
  url: 'http://192.168.0.10',
  idUser: 'server-user',
  userName: 'ana',
  tag: 'ana',
  lastSyncDate: null,
  createdAt: new Date('2026-08-10T12:00:00.000Z'),
  updatedAt: new Date('2026-08-10T12:00:00.000Z'),
  version: 1,
  isDeleted: false,
  deletedAt: null,
  tosText: null,
  tosVersion: null,
  tosAcceptedAt: null,
  privacyText: null,
  privacyVersion: null,
  privacyAcceptedAt: null,
};
const LOCAL_USER = 'local-user';
const NOW = new Date('2026-08-10T12:00:00.000Z');

let database: TestDatabase;
let engine: SyncEngineService;
let seen: { method: string; url: string; body: any }[];

/** Respostas roteirizadas por trecho de URL; `null` faz a chamada falhar. */
let routes: Record<string, unknown | null>;

const mockStoryService = {
  getStoryById: jest.fn(async () => ({ id: STORY_ID, lastOperationLog: 4 }) as any),
  exportFullStory: jest.fn(async () => ({ story: { id: STORY_ID }, formatVersion: 3 })),
  importFullStory: jest.fn(async () => undefined),
  updateStory: jest.fn(async () => undefined),
};
const mockServerService = { getServerById: jest.fn(async () => SERVER as any) };
const mockFavoriteService = { migrateUserIdentity: jest.fn(async () => undefined) };
const mockCommentService = { migrateAuthorIdentity: jest.fn(async () => undefined) };

function installAdapter() {
  seen = [];
  (axios.defaults as any).adapter = async (config: any) => {
    const url = `${config.url}`;
    seen.push({
      method: (config.method || 'get').toUpperCase(),
      url,
      body: config.data ? JSON.parse(config.data) : undefined,
    });

    const key = Object.keys(routes).find((fragment) => url.includes(fragment));
    const scripted =
      key === undefined
        ? undefined
        : (routes[key] as { refusedWith?: string; refusedCode?: string; conflictCode?: string });
    if (scripted?.conflictCode) {
      const error: any = new Error('Request failed with status code 409');
      error.config = config;
      error.request = {};
      error.response = {
        status: 409,
        data: { message: 'was here before', code: scripted.conflictCode },
        config,
        headers: {},
      };
      throw error;
    }
    if (scripted?.refusedWith) {
      const error: any = new Error('Request failed with status code 403');
      error.config = config;
      error.request = {};
      error.response = {
        status: 403,
        data: { message: scripted.refusedWith, code: scripted.refusedCode },
        config,
        headers: {},
      };
      throw error;
    }
    if (key === undefined || routes[key] === null) {
      const error: any = new Error('Request failed with status code 500');
      error.config = config;
      error.request = {};
      error.response = { status: 500, data: { message: 'nope' }, config, headers: {} };
      throw error;
    }
    return { data: routes[key], status: 200, statusText: 'OK', headers: {}, config };
  };
}

async function seedLocalStory(overrides: Partial<typeof schema.stories.$inferInsert> = {}) {
  await database.db.insert(schema.stories).values({
    id: STORY_ID,
    userId: LOCAL_USER,
    title: 'A Queda',
    type: 'linear',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    isDeleted: false,
    lastOperationLog: 4,
    ...overrides,
  });
}

async function seedOperation(
  id: string,
  overrides: Partial<typeof schema.operationLogs.$inferInsert> = {},
) {
  await database.db.insert(schema.operationLogs).values({
    id,
    storyId: STORY_ID,
    userId: LOCAL_USER,
    operationVersion: 1,
    operationType: 'create',
    entityType: 'Character',
    entityId: 'char-1',
    payload: '{}',
    createdAt: NOW,
    isSynced: false,
    ...overrides,
  });
}

const readOperation = (id: string) =>
  database.db.query.operationLogs.findFirst({ where: eq(schema.operationLogs.id, id) });

beforeEach(async () => {
  jest.clearAllMocks();
  database = await createTestDatabase();
  (createServerService as jest.Mock).mockReturnValue(mockServerService);
  (createStoryService as jest.Mock).mockReturnValue(mockStoryService);
  (createFavoriteService as jest.Mock).mockReturnValue(mockFavoriteService);
  (createCommentService as jest.Mock).mockReturnValue(mockCommentService);
  mockServerService.getServerById.mockResolvedValue(SERVER);
  mockStoryService.getStoryById.mockResolvedValue({ id: STORY_ID, lastOperationLog: 4 });
  mockStoryService.exportFullStory.mockResolvedValue({ story: { id: STORY_ID }, formatVersion: 3 });

  routes = {
    '/sync/pullpreviews': { message: 'ok', storyPreviews: [] },
    '/export': { story: { id: STORY_ID } },
    '/stories/import': { storyId: STORY_ID },
  };
  installAdapter();

  engine = createAppSyncEngine();
  await engine.bindDatabase(database.db);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await engine.deactivateStory();
  delete (axios.defaults as any).adapter;
  database.close();
  jest.restoreAllMocks();
});

describe('downloadAndImportStory', () => {
  it('fetches the export from the right server and imports it', async () => {
    await engine.downloadAndImportStory(SERVER.id, STORY_ID, 'server-user', 'reader');

    expect(seen[0]).toMatchObject({ method: 'GET', url: `/stories/${STORY_ID}/export` });
    expect(mockStoryService.importFullStory).toHaveBeenCalledWith(
      'server-user',
      { story: { id: STORY_ID } },
      SERVER.id,
      'reader',
    );
  });

  it('tells the user it worked', async () => {
    await engine.downloadAndImportStory(SERVER.id, STORY_ID, 'server-user', 'owner');

    expect(mockShowNotification).toHaveBeenCalledWith(
      expect.stringContaining('downloaded and imported'),
      'success',
    );
  });

  it.each([
    ['no server id', '', STORY_ID, 'server-user'],
    ['no user id', 'server-1', STORY_ID, ''],
  ])('refuses with %s, without calling the server', async (_label, serverId, storyId, userId) => {
    await engine.downloadAndImportStory(serverId, storyId, userId, 'owner');

    expect(seen).toEqual([]);
    expect(mockShowNotification).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('refuses when the server is not registered locally', async () => {
    mockServerService.getServerById.mockResolvedValue(undefined);

    await engine.downloadAndImportStory(SERVER.id, STORY_ID, 'server-user', 'owner');

    expect(seen).toEqual([]);
    expect(mockStoryService.importFullStory).not.toHaveBeenCalled();
  });

  it('reports a failed download without importing anything', async () => {
    routes['/export'] = null;

    await engine.downloadAndImportStory(SERVER.id, STORY_ID, 'server-user', 'owner');

    expect(mockStoryService.importFullStory).not.toHaveBeenCalled();
    expect(mockShowNotification).toHaveBeenCalledWith(
      expect.stringContaining('Failed to download'),
      'error',
    );
  });

  it('reports a failed import without pretending it worked', async () => {
    mockStoryService.importFullStory.mockRejectedValueOnce(new Error('pacote inválido'));

    await engine.downloadAndImportStory(SERVER.id, STORY_ID, 'server-user', 'owner');

    expect(mockShowNotification).not.toHaveBeenCalledWith(expect.any(String), 'success');
    expect(mockShowNotification).toHaveBeenCalledWith(
      expect.stringContaining('Failed to download'),
      'error',
    );
  });
});

/**
 * Sending a story created offline. The local id has to survive: from here on the
 * client carries on referencing each of its entities by the id it already had.
 */
describe('uploadNewStoryToServer', () => {
  it('checks on the server before sending, then imports preserving the id', async () => {
    await seedLocalStory();

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({ success: true });
    expect(seen[0].url).toBe('/sync/pullpreviews');
    expect(seen[1].url).toBe(`/stories/import?storyId=${STORY_ID}`);
  });

  /**
   * The check is made straight on the server, and not by `fetchServerStoryPreviews`, which swallows
   * a network error and would return `[]` - which would look like "it does not exist" even while offline.
   */
  it('refuses to send a story the server already has', async () => {
    await seedLocalStory();
    routes['/sync/pullpreviews'] = { message: 'ok', storyPreviews: [{ storyId: STORY_ID }] };

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({ success: false, reason: 'already_exists' });
    expect(seen).toHaveLength(1);
  });

  it('does not send anything when the existence check fails', async () => {
    await seedLocalStory();
    routes['/sync/pullpreviews'] = null;

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toMatchObject({ success: false, reason: 'error' });
    expect(seen).toHaveLength(1);
  });

  it('refuses a story that is not here', async () => {
    mockStoryService.getStoryById.mockResolvedValue(undefined);

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toMatchObject({ success: false, reason: 'error' });
    expect(seen.some((request) => request.url.includes('/stories/import'))).toBe(false);
  });

  it('refuses without a server URL', async () => {
    const result = await engine.uploadNewStoryToServer(STORY_ID, { id: 'x' } as never, LOCAL_USER);

    expect(result).toMatchObject({ success: false, reason: 'error' });
    expect(seen).toEqual([]);
  });

  it('links the story and starts its server-operation cursor at the empty imported log', async () => {
    await seedLocalStory({ lastOperationLog: 4 });

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(mockStoryService.updateStory).toHaveBeenCalledWith(LOCAL_USER, STORY_ID, {
      serverId: SERVER.id,
      lastServerSyncedLog: 0,
      lastPublicFavoriteLog: 0,
      myRole: 'owner',
    });
  });

  it('moves the local identity of favourites and comments to the server account', async () => {
    await seedLocalStory();

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(mockFavoriteService.migrateUserIdentity).toHaveBeenCalledWith(
      STORY_ID,
      LOCAL_USER,
      'server-user',
    );
    expect(mockCommentService.migrateAuthorIdentity).toHaveBeenCalledWith(
      STORY_ID,
      LOCAL_USER,
      'server-user',
    );
  });

  it('migrates identity before exporting, so the server snapshot carries the server id', async () => {
    await seedLocalStory();

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    // The server stores the snapshot verbatim and the identity columns are immutable
    // afterwards: exporting first would freeze the local id server-side forever.
    expect(mockFavoriteService.migrateUserIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      mockStoryService.exportFullStory.mock.invocationCallOrder[0],
    );
    expect(mockCommentService.migrateAuthorIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      mockStoryService.exportFullStory.mock.invocationCallOrder[0],
    );
  });

  it('migrates identity back when the import POST fails, so nothing sits invisible', async () => {
    await seedLocalStory();
    routes['/stories/import'] = null;

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toMatchObject({ success: false, reason: 'error' });
    expect(mockFavoriteService.migrateUserIdentity).toHaveBeenLastCalledWith(
      STORY_ID,
      'server-user',
      LOCAL_USER,
    );
    expect(mockCommentService.migrateAuthorIdentity).toHaveBeenLastCalledWith(
      STORY_ID,
      'server-user',
      LOCAL_USER,
    );
  });

  it('hands on the reason when the server refuses the story, such as the plan limit', async () => {
    await seedLocalStory();
    routes['/stories/import'] = { refusedWith: 'Story limit reached for your plan (1).' };

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({
      success: false,
      reason: 'refused',
      message: 'Story limit reached for your plan (1).',
      planLimit: true,
    });
    expect(mockStoryService.updateStory).not.toHaveBeenCalled();
  });

  /**
   * The server's own `tier_limit` code is what the app trusts first: the words are only a fallback for older servers,
   * so a plan refusal stays a plan refusal even when its text no longer says "your plan".
   */
  it('takes the tier_limit code as a plan limit, whatever the message says', async () => {
    await seedLocalStory();
    routes['/stories/import'] = {
      refusedWith: 'Anything without the words',
      refusedCode: 'tier_limit',
    };

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({
      success: false,
      reason: 'refused',
      message: 'Anything without the words',
      planLimit: true,
    });
  });

  it('does not call an adults-only refusal a plan limit, so no plan hint is shown for it', async () => {
    await seedLocalStory();
    routes['/stories/import'] = {
      refusedWith: 'This server has no age verification, so it has no adults-only area.',
    };

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({
      success: false,
      reason: 'refused',
      message: 'This server has no age verification, so it has no adults-only area.',
      planLimit: false,
    });
  });

  it("says the story was on the server before when the server asks for the owner's agreement", async () => {
    await seedLocalStory();
    routes['/stories/import'] = { conflictCode: 'STORY_PREVIOUSLY_ON_SERVER' };

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toEqual({ success: false, reason: 'previously_on_server' });
    expect(mockStoryService.updateStory).not.toHaveBeenCalled();
  });

  it('asks the server to erase the old copy only when the owner agreed to it', async () => {
    await seedLocalStory();
    routes['/stories/import'] = { storyId: STORY_ID };

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);
    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER, { replaceOldCopy: true });

    const imports = seen.filter((request) => request.url.includes('/stories/import'));
    expect(imports[0].url).not.toContain('replaceUnlinked');
    expect(imports[1].url).toContain('replaceUnlinked=true');
  });

  it('marks every operation included in the imported snapshot as already sent', async () => {
    await seedLocalStory({ lastOperationLog: 4 });
    await seedOperation('op-favorite', { entityType: 'Favorite', operationVersion: 2 });
    await seedOperation('op-comment', { entityType: 'Comment', operationVersion: 3 });
    await seedOperation('op-character', { entityType: 'Character', operationVersion: 4 });
    await seedOperation('op-board', { entityType: 'Board', operationVersion: 1 });

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect((await readOperation('op-favorite'))!.isSynced).toBe(true);
    expect((await readOperation('op-comment'))!.isSynced).toBe(true);
    expect((await readOperation('op-character'))!.isSynced).toBe(true);
    expect((await readOperation('op-board'))!.isSynced).toBe(true);
  });

  it('does not touch operations newer than the snapshot it sent', async () => {
    await seedLocalStory({ lastOperationLog: 4 });
    await seedOperation('op-depois', { entityType: 'Favorite', operationVersion: 9 });

    await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect((await readOperation('op-depois'))!.isSynced).toBe(false);
  });

  it('does not link the story when the upload itself fails', async () => {
    await seedLocalStory();
    routes['/stories/import'] = null;

    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);

    expect(result).toMatchObject({ success: false, reason: 'error' });
    expect(mockStoryService.updateStory).not.toHaveBeenCalled();
  });
});

describe('isPlanLimitMessage', () => {
  it('recognises every plan ceiling the API words for the story import', () => {
    for (const message of [
      'Story limit reached for your plan (1).',
      'This story has 900 entities, more than your plan allows in one story (500).',
      "This story has 3 entities and you already have 9: together that is over your plan's total (10).",
      'Storage limit for this story reached for your plan (1000 bytes).',
    ]) {
      expect(isPlanLimitMessage(message)).toBe(true);
    }
  });

  it('does not take any other refusal for a plan limit', () => {
    for (const message of [
      'This server has no age verification, so it has no adults-only area.',
      'Only age-verified (+18) users can flag stories adults-only.',
      'The showcase is disabled on this server.',
      'Only the owner of a story can publish it.',
    ]) {
      expect(isPlanLimitMessage(message)).toBe(false);
    }
  });
});

describe('StoryTransfer guards', () => {
  it('reports previews as unknown when the server has no URL to ask', async () => {
    await expect(fetchServerStoryPreviewsOrNull({ url: '' } as never)).resolves.toBeNull();
    await expect(fetchServerStoryPreviews({ url: '' } as never)).resolves.toEqual([]);
  });

  it('refuses a download without a database before touching the network', async () => {
    const notifier = { message: jest.fn() };
    await downloadAndImportStory(null, SERVER.id, STORY_ID, LOCAL_USER, 'owner', notifier as never);
    expect(notifier.message).toHaveBeenCalledWith(
      `Failed to download story '${STORY_ID}': Database not set.`,
      'error',
    );
    expect(seen).toEqual([]);
  });

  it('refuses an upload without a database before touching the network', async () => {
    await expect(
      uploadNewStoryToServer(null, STORY_ID, SERVER as never, LOCAL_USER),
    ).resolves.toMatchObject({ success: false, reason: 'error', message: 'Database not set.' });
    expect(seen).toEqual([]);
  });

  it('treats a 403 with no readable message as a generic error, not a refusal to relay', async () => {
    await seedLocalStory();
    routes['/stories/import'] = { refusedWith: '   ' };
    const result = await engine.uploadNewStoryToServer(STORY_ID, SERVER, LOCAL_USER);
    expect(result).toMatchObject({ success: false, reason: 'error' });
  });
});
