/**
 * @jest-environment node
 */
import { createKeresAxiosInstance } from '@/src/services/api/apiClient';
import { createFriendshipService } from '@/src/services/social/FriendshipService';
import { createPublicationService } from '@/src/services/publication/PublicationService';
import { ServerRealtimeService } from '@/src/services/servers/ServerRealtimeService';
import { createStoryService } from '@/src/services/storymanagement/story-lifecycle/StoryService';
import { useStoryListStore } from '@/src/state/story/storyListStore';
import { logger } from '@/src/utils/logging/logger';

jest.mock('@/src/services/api/apiClient', () => ({
  createKeresAxiosInstance: jest.fn(),
  apiBaseUrl: (serverUrl: string) => `${serverUrl.replace(/\/+$/, '')}/api`,
  apiUrl: (serverUrl: string, endpoint: string) =>
    `${serverUrl.replace(/\/+$/, '')}/api${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`,
}));
jest.mock('@/src/services/auth/AuthTokenManager', () => ({ authTokenManager: {} }));
jest.mock('@/src/services/social/FriendshipService', () => ({
  createFriendshipService: jest.fn(),
}));
jest.mock('@/src/services/publication/PublicationService', () => ({
  createPublicationService: jest.fn(),
}));
jest.mock('@/src/services/storymanagement/story-lifecycle/StoryService', () => ({
  createStoryService: jest.fn(),
}));
jest.mock('@/src/state/story/storyListStore', () => ({
  useStoryListStore: { getState: jest.fn() },
}));
const mockSyncInvitations = jest.fn(async () => undefined);
jest.mock('@/src/services/social/StoryInvitationService', () => ({
  __esModule: true,
  createStoryInvitationService: () => ({ syncWithServer: mockSyncInvitations }),
}));

const mockClient = {
  post: jest.fn(),
  setActiveServer: jest.fn(),
  setTokenProvider: jest.fn(),
};
const mockFriendshipService = { syncFriendshipsWithServer: jest.fn() };
const mockPublicationService = { syncPublicationsWithServer: jest.fn() };
const mockSyncEngine = {
  requestSync: jest.fn(),
  realtimeLinkChanged: jest.fn(),
  fetchServerStoryPreviews: jest.fn(),
  downloadAndImportStory: jest.fn(),
};
const mockStoryService = {};
const mockFetchStories = jest.fn();

class MockWebSocket {
  static OPEN = 1;
  static instances: MockWebSocket[] = [];

  readonly readyState = MockWebSocket.OPEN;
  readonly send = jest.fn();
  readonly close = jest.fn();
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;

  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }
}

const server = { id: 'server', idUser: 'me', name: 'Casa', url: 'https://server.test' } as any;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  MockWebSocket.instances = [];
  (globalThis as any).WebSocket = MockWebSocket;
  (createKeresAxiosInstance as jest.Mock).mockReturnValue(mockClient);
  mockClient.post.mockResolvedValue({ data: { ticket: 'ticket with space' } });
  mockFriendshipService.syncFriendshipsWithServer.mockResolvedValue(undefined);
  (createFriendshipService as jest.Mock).mockReturnValue(mockFriendshipService);
  mockPublicationService.syncPublicationsWithServer.mockResolvedValue(undefined);
  (createPublicationService as jest.Mock).mockReturnValue(mockPublicationService);
  mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([]);
  mockSyncEngine.downloadAndImportStory.mockResolvedValue(undefined);
  (createStoryService as jest.Mock).mockReturnValue(mockStoryService);
  mockFetchStories.mockResolvedValue(undefined);
  (useStoryListStore.getState as jest.Mock).mockReturnValue({ fetchStories: mockFetchStories });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('subscribes after connecting and requests a sync for a changed story notification', async () => {
  const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
  const remoteChanged = jest.fn();
  entityEventEmitter.on('story_remote_changed', remoteChanged);
  const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
  service.start('story');
  await flush();

  const socket = MockWebSocket.instances[0];
  expect(socket.url).toBe('wss://server.test/api/ws/events?ticket=ticket%20with%20space');
  socket.onopen?.();
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'subscribe', storyId: 'story' }));
  expect(mockFriendshipService.syncFriendshipsWithServer).toHaveBeenCalledWith('me', server);

  mockSyncEngine.requestSync.mockClear(); // drop the connect-time catch-up call, tested on its own below
  socket.onmessage?.({ data: JSON.stringify({ type: 'story.changed', storyId: 'story' }) });
  await flush();
  expect(mockSyncEngine.requestSync).toHaveBeenCalledWith('websocket');
  // The nudge itself is announced too: the sync request above only pulls the open story, so a
  // listener counting unfocused stories (the notification digest) needs it.
  expect(remoteChanged).toHaveBeenCalledWith('story', 'server', undefined);

  socket.onmessage?.({
    data: JSON.stringify({ type: 'story.changed', storyId: 'story', maxOperationVersion: 42 }),
  });
  await flush();
  expect(remoteChanged).toHaveBeenCalledWith('story', 'server', 42);
  entityEventEmitter.off('story_remote_changed', remoteChanged);

  await service.stop();
  expect(socket.close).toHaveBeenCalled();
});

it('requests a catch-up sync on every (re)connect, so events missed while offline are not lost', async () => {
  // The server's eventManager is in memory, not a durable queue - any event emitted while this client was
  // disconnected is never redelivered. Without this, the story only synchronized again on the next local
  // edit.
  const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
  service.start('story');
  await flush();

  const socket = MockWebSocket.instances[0];
  socket.onopen?.();

  expect(mockSyncEngine.requestSync).toHaveBeenCalledWith('websocket');
  await service.stop();
});

it('re-observes every preview version on connect, for nudges missed while offline', async () => {
  const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
  const remoteChanged = jest.fn();
  entityEventEmitter.on('story_remote_changed', remoteChanged);
  mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([
    { storyId: 'other-story', lastOperationVersion: 9, role: 'reader' },
  ]);
  const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
  service.start();
  await flush();
  const socket = MockWebSocket.instances[0];
  socket.onopen?.();
  await flush();

  expect(remoteChanged).toHaveBeenCalledWith('other-story', 'server', 9);
  entityEventEmitter.off('story_remote_changed', remoteChanged);
  await service.stop();
});

it('does not request a sync on connect when not subscribed to any story yet', async () => {
  const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
  service.start(); // no storyId
  await flush();

  const socket = MockWebSocket.instances[0];
  socket.onopen?.();

  expect(mockSyncEngine.requestSync).not.toHaveBeenCalled();
  await service.stop();
});

/**
 * Regression: a new story (somebody adding you as a collaborator, say) arrived through this event, was
 * downloaded and saved in the local database, but `StorySelectionScreen` carried on showing the old
 * list - nothing told `useStoryListStore` there was something new to fetch.
 */
describe('stories.catalog-changed', () => {
  it('downloads only the stories missing locally, then refreshes the story list store', async () => {
    const mockDb = {
      query: {
        stories: {
          findMany: jest.fn().mockResolvedValue([{ id: 'existing' }]),
        },
      },
    };
    mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([
      { storyId: 'existing', role: 'owner', lastOperationVersion: 0 },
      { storyId: 'new-story', role: 'reader', lastOperationVersion: 0 },
    ]);

    const service = new ServerRealtimeService(mockDb as any, server, 'me', mockSyncEngine);
    service.start('existing');
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
    await flush();

    expect(mockSyncEngine.downloadAndImportStory).toHaveBeenCalledTimes(1);
    expect(mockSyncEngine.downloadAndImportStory).toHaveBeenCalledWith(
      'server',
      'new-story',
      'me',
      'reader',
    );
    expect(mockFetchStories).toHaveBeenCalledWith(mockStoryService);

    await service.stop();
  });

  it('does not refresh the story list when there is nothing new to download', async () => {
    const mockDb = {
      query: {
        stories: {
          findMany: jest.fn().mockResolvedValue([{ id: 'existing' }]),
        },
      },
    };
    mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([
      { storyId: 'existing', role: 'owner', lastOperationVersion: 0 },
    ]);

    const service = new ServerRealtimeService(mockDb as any, server, 'me', mockSyncEngine);
    service.start('existing');
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
    await flush();

    expect(mockSyncEngine.downloadAndImportStory).not.toHaveBeenCalled();
    expect(mockFetchStories).not.toHaveBeenCalled();

    await service.stop();
  });
});

describe('catalog-driven resubscription', () => {
  const emptyDb = () => ({
    query: { stories: { findMany: jest.fn().mockResolvedValue([]) } },
  });

  it('reconnects on stories.catalog-changed so subscriptions follow the new permissions', async () => {
    mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([]);
    const service = new ServerRealtimeService(emptyDb() as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();

    const first = MockWebSocket.instances[0];
    first.onopen?.();
    mockClient.post.mockClear();

    first.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
    await flush();
    await flush();

    // The old socket is dropped and exactly one fresh socket takes its place...
    expect(first.close).toHaveBeenCalled();
    expect(mockClient.post).toHaveBeenCalledWith('/auth/ws-ticket');
    expect(MockWebSocket.instances).toHaveLength(2);
    // ...which resubscribes to the story on open, like any (re)connect.
    const second = MockWebSocket.instances[1];
    second.onopen?.();
    expect(second.send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'subscribe', storyId: 'story' }),
    );

    await service.stop();
  });

  it('discards a stale ticket fetch instead of opening a second socket', async () => {
    mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([]);
    const service = new ServerRealtimeService(emptyDb() as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();

    const first = MockWebSocket.instances[0];
    first.onopen?.();

    let resolveStale!: (value: { data: { ticket: string } }) => void;
    mockClient.post.mockImplementationOnce(
      () =>
        new Promise<{ data: { ticket: string } }>((resolve) => {
          resolveStale = resolve;
        }),
    );
    first.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
    await flush();
    // A second catalog event supersedes the still-pending reconnect...
    first.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
    await flush();
    await flush();
    expect(MockWebSocket.instances).toHaveLength(2);

    // ...so when the stale ticket finally lands, no third socket opens.
    resolveStale({ data: { ticket: 'stale-ticket' } });
    await flush();
    await flush();
    expect(MockWebSocket.instances).toHaveLength(2);

    await service.stop();
  });

  it('ignores the late close of a replaced socket instead of reconnecting again', async () => {
    jest.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockResolvedValue({});
    try {
      mockSyncEngine.fetchServerStoryPreviews.mockResolvedValue([]);
      const service = new ServerRealtimeService(emptyDb() as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);

      const first = MockWebSocket.instances[0];
      first.onopen?.();
      first.onmessage?.({ data: JSON.stringify({ type: 'stories.catalog-changed' }) });
      await jest.advanceTimersByTimeAsync(0);
      expect(MockWebSocket.instances).toHaveLength(2);

      // The replaced socket's close arrives late: it must not schedule another reconnect.
      first.onclose?.();
      await jest.advanceTimersByTimeAsync(30_000);

      expect(MockWebSocket.instances).toHaveLength(2);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      await service.stop();
    } finally {
      globalThis.fetch = realFetch;
      jest.useRealTimers();
    }
  });
});

describe('payments.changed', () => {
  it('tells whoever shows the plan which server changed, and does nothing else', async () => {
    const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
    const listener = jest.fn();
    entityEventEmitter.on('payments_changed', listener);
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    mockSyncEngine.requestSync.mockClear();

    socket.onmessage?.({ data: JSON.stringify({ type: 'payments.changed' }) });
    await flush();

    expect(listener).toHaveBeenCalledWith('server');
    expect(mockSyncEngine.requestSync).not.toHaveBeenCalled();
    entityEventEmitter.off('payments_changed', listener);
    await service.stop();
  });
});

describe('news.changed', () => {
  it('tells whoever shows the feed which server changed, without syncing', async () => {
    const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
    const listener = jest.fn();
    entityEventEmitter.on('news_changed', listener);
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    mockSyncEngine.requestSync.mockClear();

    socket.onmessage?.({ data: JSON.stringify({ type: 'news.changed' }) });
    await flush();

    expect(listener).toHaveBeenCalledWith('server');
    expect(mockSyncEngine.requestSync).not.toHaveBeenCalled();
    entityEventEmitter.off('news_changed', listener);
    await service.stop();
  });
});

describe('news.reaction-changed', () => {
  it('hands the feed the post and its fresh counts, without syncing', async () => {
    const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
    const listener = jest.fn();
    entityEventEmitter.on('news_reaction_changed', listener);
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    mockSyncEngine.requestSync.mockClear();

    const summary = {
      counts: { like: 2, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
      total: 2,
      mine: null,
    };
    socket.onmessage?.({
      data: JSON.stringify({ type: 'news.reaction-changed', postId: 'post-1', summary }),
    });
    await flush();

    expect(listener).toHaveBeenCalledWith('server', 'post-1', summary);
    expect(mockSyncEngine.requestSync).not.toHaveBeenCalled();
    entityEventEmitter.off('news_reaction_changed', listener);
    await service.stop();
  });
});

describe('isLive and the link notification', () => {
  const heartbeat = JSON.stringify({ type: 'server.heartbeat' });

  it('is live only once the server has ticked, and not after the socket closes', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    expect(service.isLive).toBe(false);
    service.start('story');
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    expect(service.isLive).toBe(false); // open, but an old server may never tick

    socket.onmessage?.({ data: heartbeat });
    await flush();
    expect(service.isLive).toBe(true);

    socket.onclose?.();
    expect(service.isLive).toBe(false);
    expect(mockSyncEngine.realtimeLinkChanged).toHaveBeenCalledWith('server');
    await service.stop();
  });

  it('stops being live when it was silent for longer than the watchdog tolerates', async () => {
    jest.useFakeTimers();
    try {
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);
      const socket = MockWebSocket.instances[0];
      socket.onopen?.();
      socket.onmessage?.({ data: heartbeat });
      expect(service.isLive).toBe(true);

      jest.setSystemTime(Date.now() + 80_000);
      expect(service.isLive).toBe(false);
      await service.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('tells the engine when it is stopped or reconnected on purpose', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();
    MockWebSocket.instances[0].onopen?.();
    mockSyncEngine.realtimeLinkChanged.mockClear();

    await service.stop();
    expect(mockSyncEngine.realtimeLinkChanged).toHaveBeenCalledWith('server');
  });
});

describe('half-open watchdog', () => {
  const heartbeat = JSON.stringify({ type: 'server.heartbeat' });

  it('reconnects a socket that goes silent after heartbeats started', async () => {
    jest.useFakeTimers();
    try {
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);

      const first = MockWebSocket.instances[0];
      first.onopen?.();
      first.onmessage?.({ data: heartbeat });
      await jest.advanceTimersByTimeAsync(0);
      expect(MockWebSocket.instances).toHaveLength(1);

      // Over two missed beats plus slack: the silence is death, not idleness.
      await jest.advanceTimersByTimeAsync(100_000);

      expect(first.close).toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(2);
      await service.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves alone a socket whose server never ticked, instead of churning old servers', async () => {
    jest.useFakeTimers();
    try {
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);

      const first = MockWebSocket.instances[0];
      first.onopen?.();

      await jest.advanceTimersByTimeAsync(300_000);

      expect(first.close).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(1);
      await service.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('resets the silence window on every message', async () => {
    jest.useFakeTimers();
    try {
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);

      const first = MockWebSocket.instances[0];
      first.onopen?.();
      first.onmessage?.({ data: heartbeat });
      await jest.advanceTimersByTimeAsync(0);

      await jest.advanceTimersByTimeAsync(60_000);
      first.onmessage?.({ data: JSON.stringify({ type: 'story.changed', storyId: 'story' }) });
      await jest.advanceTimersByTimeAsync(60_000);

      // 60s since the last message: silent, but within the window.
      expect(MockWebSocket.instances).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(40_000);

      // 100s since the last message, observed on a 15s tick past the 75s limit: dead.
      expect(MockWebSocket.instances).toHaveLength(2);
      await service.stop();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('subscriptions, failures and reconnects', () => {
  it('forwards a story subscription to the open socket only', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start();
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    service.subscribeToStory('story');
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'subscribe', storyId: 'story' }),
    );

    // A closed socket cannot take the message: the next connect subscribes instead.
    Object.defineProperty(socket, 'readyState', { value: 3 });
    service.subscribeToStory('other');
    expect(socket.send).toHaveBeenCalledTimes(1);

    await service.stop();
  });

  it('refreshes friendships and publications on their events, and ignores garbage', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start();
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onmessage?.({ data: JSON.stringify({ type: 'friendships.changed' }) });
    socket.onmessage?.({ data: JSON.stringify({ type: 'story.published', storyId: 'story' }) });
    socket.onmessage?.({ data: 'not-json{{{' });
    await flush();

    expect(mockFriendshipService.syncFriendshipsWithServer).toHaveBeenCalledWith('me', server);
    expect(mockPublicationService.syncPublicationsWithServer).toHaveBeenCalledWith(server);
    expect(mockSyncEngine.requestSync).not.toHaveBeenCalled();
    // An ended friendship takes its story invitations along: they are fetched again.
    expect(mockSyncInvitations).toHaveBeenCalledWith(server);

    await service.stop();
  });

  it('refreshes the open story invitations on their event, without downloading anything', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start();
    await flush();

    MockWebSocket.instances[0].onmessage?.({
      data: JSON.stringify({ type: 'story-invitations.changed' }),
    });
    await flush();

    expect(mockSyncInvitations).toHaveBeenCalledWith(server);
    expect(mockSyncEngine.fetchServerStoryPreviews).not.toHaveBeenCalled();
    expect(mockSyncEngine.downloadAndImportStory).not.toHaveBeenCalled();

    await service.stop();
  });

  it('tells whoever shows the collaborators that they changed, with the story and the server', async () => {
    const { entityEventEmitter } = jest.requireActual('@/src/state/events/EventEmitter');
    const heard = jest.fn();
    entityEventEmitter.on('story_collaborators_changed', heard);
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start();
    await flush();

    MockWebSocket.instances[0].onmessage?.({
      data: JSON.stringify({ type: 'story.collaborators-changed', storyId: 'story-9' }),
    });
    await flush();

    expect(heard).toHaveBeenCalledWith('story-9', server.id);
    // Only a nudge: nothing is downloaded or synced because of it.
    expect(mockSyncEngine.downloadAndImportStory).not.toHaveBeenCalled();
    entityEventEmitter.off('story_collaborators_changed', heard);
    await service.stop();
  });

  it('logs refresh and event failures instead of crashing the connection', async () => {
    mockFriendshipService.syncFriendshipsWithServer.mockRejectedValueOnce(new Error('db locked'));
    mockPublicationService.syncPublicationsWithServer.mockRejectedValue(new Error('db locked'));
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start();
    await flush();

    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    await flush();
    expect(console.log).toHaveBeenCalledWith('Realtime friendship refresh failed:', 'db locked');

    socket.onmessage?.({ data: JSON.stringify({ type: 'story.published', storyId: 'story' }) });
    await flush();
    expect(console.log).toHaveBeenCalledWith('Realtime event handling failed:', 'db locked');

    await service.stop();
  });

  it('closes a socket that opens after the service stopped', async () => {
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await flush();
    await service.stop();

    const socket = MockWebSocket.instances[0];
    socket.onopen?.();

    expect(socket.close).toHaveBeenCalled();
    expect(socket.send).not.toHaveBeenCalled();
  });

  it('reconnects after a failure, once the health check answers', async () => {
    jest.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({});
    try {
      mockClient.post.mockRejectedValueOnce(new Error('no ticket'));
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      // `flush` uses a faked `setImmediate` under fake timers; advancing zero time only drains
      // the microtask queue the failed connect settles on.
      await jest.advanceTimersByTimeAsync(0);
      expect(console.log).toHaveBeenCalledWith(
        expect.stringContaining('Realtime connection failed'),
        'no ticket',
      );

      // The health check fails first, then answers: either way the client retries the ticket.
      mockClient.post.mockResolvedValue({ data: { ticket: 'retry-ticket' } });
      await jest.advanceTimersByTimeAsync(5_000);

      expect(globalThis.fetch).toHaveBeenCalledWith('https://server.test/api/kerescheck');
      // The failed first attempt opened nothing; the retry opened exactly one socket.
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0]?.url).toContain('ticket=retry-ticket');
      await service.stop();
    } finally {
      globalThis.fetch = realFetch;
      jest.useRealTimers();
    }
  });

  it('does not reconnect after the service stopped', async () => {
    jest.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockResolvedValue({});
    try {
      mockClient.post.mockRejectedValueOnce(new Error('no ticket'));
      const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
      service.start('story');
      await jest.advanceTimersByTimeAsync(0);
      await service.stop();

      await jest.advanceTimersByTimeAsync(30_000);

      expect(MockWebSocket.instances).toHaveLength(0);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
      jest.useRealTimers();
    }
  });
});

describe('background tasks', () => {
  it('logs a task that fails instead of letting the rejection vanish', async () => {
    const failure = new Error('refresh blew up');
    const logged = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);

    (service as any).track(Promise.reject(failure));
    await flush();

    expect(logged).toHaveBeenCalledWith(
      'ServerRealtimeService: a background task failed.',
      failure,
    );
    await service.stop();
  });

  it('reconnects after the retry delay, whatever the probe of the server said', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn().mockRejectedValue(new Error('offline'));
    (globalThis as any).fetch = fetchMock;
    const service = new ServerRealtimeService({} as any, server, 'me', mockSyncEngine);
    service.start('story');
    await jest.advanceTimersByTimeAsync(0);
    const first = MockWebSocket.instances.length;

    MockWebSocket.instances[0].onclose?.();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(fetchMock).toHaveBeenCalled();
    expect(MockWebSocket.instances.length).toBeGreaterThan(first);
    await service.stop();
    jest.useRealTimers();
  });
});
