import { createKeresAxiosInstance } from '@/src/services/api/apiClient';
import {
  fetchServerNotificationSummary,
  fetchServerVapidPublicKey,
  registerServerPushEndpoint,
  serverAdvertisesNotificationSummary,
  unregisterServerPushEndpoint,
} from '@/src/services/notifications/notificationSummaryApi';

jest.mock('@/src/services/api/apiClient', () => ({
  createKeresAxiosInstance: jest.fn(),
  apiUrl: (base: string, path: string) => `${base}/api${path}`,
}));
jest.mock('@/src/services/auth/AuthTokenManager', () => ({
  authTokenManager: { getToken: () => 'token' },
}));

const server = { id: 'srv-1', url: 'https://keres.example', name: 'Keres' } as never;
const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  delete: jest.fn(),
  setTokenProvider: jest.fn(),
  setActiveServer: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockClient.get.mockResolvedValue({ status: 200, data: {} });
  mockClient.post.mockResolvedValue({ status: 200, data: {} });
  mockClient.delete.mockResolvedValue({ status: 200, data: {} });
  (createKeresAxiosInstance as jest.Mock).mockReturnValue(mockClient);
});

describe('serverAdvertisesNotificationSummary', () => {
  it('reads the capability flag from /kerescheck', async () => {
    mockClient.get.mockResolvedValueOnce({
      status: 200,
      data: { version: '1.13.0', notificationSummary: true },
    });
    await expect(serverAdvertisesNotificationSummary(server)).resolves.toBe(true);
  });

  it('is false for a 1.11 server that omits the flag, and when unreachable', async () => {
    mockClient.get.mockResolvedValueOnce({ status: 200, data: { version: '1.11.1' } });
    await expect(serverAdvertisesNotificationSummary(server)).resolves.toBe(false);
    mockClient.get.mockRejectedValueOnce(new Error('offline'));
    await expect(serverAdvertisesNotificationSummary(server)).resolves.toBe(false);
  });
});

describe('fetchServerNotificationSummary', () => {
  const answer = {
    serverNow: '2026-12-31T01:00:00.000Z',
    stories: [{ storyId: 's1', pending: 2 }],
    newStories: [],
    missingStories: [],
    news: { count: 1, newestAt: '2026-12-31T00:30:00.000Z' },
    timeline: { count: 0, newestAt: null },
    social: { invitations: [], friendships: [] },
    messages: [],
  };

  it('posts the watermark and manifest and parses the answer', async () => {
    mockClient.post.mockResolvedValueOnce({ status: 200, data: answer });
    const request = { since: null, stories: [{ storyId: 's1', localVersion: 3 }] };
    await expect(fetchServerNotificationSummary(server, request)).resolves.toEqual(answer);
    expect(mockClient.post).toHaveBeenCalledWith('/notifications/summary', request);
  });

  it('reads an unanswered or unparsable server as null (the fallback signal)', async () => {
    mockClient.post.mockRejectedValueOnce(new Error('404'));
    await expect(
      fetchServerNotificationSummary(server, { since: null, stories: [] }),
    ).resolves.toBeNull();
    mockClient.post.mockResolvedValueOnce({ status: 200, data: { nope: true } });
    await expect(
      fetchServerNotificationSummary(server, { since: null, stories: [] }),
    ).resolves.toBeNull();
  });
});

describe('push registration calls', () => {
  it('registers and unregisters endpoints, reporting failure as false', async () => {
    const registration = { kind: 'unifiedpush', endpoint: 'https://ntfy.example/up/1' } as const;
    await expect(registerServerPushEndpoint(server, registration)).resolves.toBe(true);
    expect(mockClient.post).toHaveBeenCalledWith('/notifications/push/subscriptions', registration);

    await expect(unregisterServerPushEndpoint(server, registration.endpoint)).resolves.toBe(true);
    expect(mockClient.delete).toHaveBeenCalledWith('/notifications/push/subscriptions', {
      data: { endpoint: registration.endpoint },
    });

    mockClient.post.mockRejectedValueOnce(new Error('offline'));
    await expect(registerServerPushEndpoint(server, registration)).resolves.toBe(false);
  });

  it('reads the VAPID answer, disabled when the server has no keypair', async () => {
    mockClient.get.mockResolvedValueOnce({ status: 200, data: { enabled: false } });
    await expect(fetchServerVapidPublicKey(server)).resolves.toEqual({ enabled: false });
    mockClient.get.mockResolvedValueOnce({
      status: 200,
      data: { enabled: true, publicKey: 'pk' },
    });
    await expect(fetchServerVapidPublicKey(server)).resolves.toEqual({
      enabled: true,
      publicKey: 'pk',
    });
  });
});
