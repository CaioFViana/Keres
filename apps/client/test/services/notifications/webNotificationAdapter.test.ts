import { WebNotificationAdapter } from '@/src/services/notifications/webNotificationAdapter';

let mockHosted = true;
jest.mock('@/src/utils/platform/clientFlavor', () => ({
  isHostedByApi: () => mockHosted,
}));

const subscription = {
  endpoint: 'https://push.example/sub/1',
  toJSON: () => ({
    endpoint: 'https://push.example/sub/1',
    keys: { p256dh: 'p256', auth: 'auth-secret' },
  }),
  unsubscribe: jest.fn(async () => true),
};
const pushManager = {
  subscribe: jest.fn(async () => subscription),
  getSubscription: jest.fn(async () => subscription),
};
const serviceWorker = {
  register: jest.fn(async () => ({ pushManager })),
  getRegistration: jest.fn(async () => ({ pushManager })),
};

class FakeNotification {
  static permission = 'granted';
  static requestPermission = jest.fn(async () => 'granted');
  constructor(
    public title: string,
    public options?: { body?: string; tag?: string },
  ) {}
}

const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockHosted = true;
  FakeNotification.permission = 'granted';
  globalThis.atob = (value: string) => Buffer.from(value, 'base64').toString('binary');
  (globalThis as { location?: unknown }).location = { href: 'https://keres.example/client/' };
  (globalThis as { document?: unknown }).document = {
    scripts: [],
    hidden: false,
    hasFocus: () => true,
    addEventListener: () => {},
  };
  (globalThis as { Notification: unknown }).Notification = FakeNotification;
  Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true });
  globalThis.fetch = fetchMock as never;
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('/push/public-key')) {
      return { ok: true, json: async () => ({ enabled: true, publicKey: 'BExampleKey' }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });
});

afterEach(() => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe('WebNotificationAdapter push registration', () => {
  it('registers only in the mockHosted build, subscribing with the server key and storing the endpoint', async () => {
    const adapter = new WebNotificationAdapter();
    const record = await adapter.registerPushEndpoint('');

    expect(record).toEqual({
      kind: 'web-vapid',
      endpoint: 'https://push.example/sub/1',
      keys: { p256dh: 'p256', auth: 'auth-secret' },
    });
    expect(serviceWorker.register).toHaveBeenCalledWith(expect.stringContaining('push-sw.js'));
    expect(pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    );
    const post = fetchMock.mock.calls.find(([url]: [string]) =>
      String(url).includes('/push/subscriptions'),
    );
    expect(post).toBeDefined();
    expect(JSON.parse((post?.[1] as RequestInit).body as string)).toEqual(record);
  });

  it('registers nothing outside the mockHosted build or without granted permission', async () => {
    mockHosted = false;
    await expect(new WebNotificationAdapter().registerPushEndpoint('')).resolves.toBeNull();
    expect(serviceWorker.register).not.toHaveBeenCalled();

    mockHosted = true;
    FakeNotification.permission = 'denied';
    await expect(new WebNotificationAdapter().registerPushEndpoint('')).resolves.toBeNull();
    expect(serviceWorker.register).not.toHaveBeenCalled();
  });

  it('registers nothing when the server has no VAPID pair', async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ enabled: false }),
    }));
    await expect(new WebNotificationAdapter().registerPushEndpoint('')).resolves.toBeNull();
    expect(serviceWorker.register).not.toHaveBeenCalled();
  });

  it('unregisters by unsubscribing locally and deleting server-side', async () => {
    const adapter = new WebNotificationAdapter();
    await expect(adapter.unregisterPushEndpoint?.('https://push.example/sub/1')).resolves.toBe(
      true,
    );
    expect(subscription.unsubscribe).toHaveBeenCalled();
    const deletion = fetchMock.mock.calls.find(
      ([, init]: [string, RequestInit]) => init?.method === 'DELETE',
    );
    expect(deletion).toBeDefined();
  });

  it('still delivers in-page with its tag', () => {
    const adapter = new WebNotificationAdapter();
    expect(adapter.notify({ title: 'T', body: 'B', tag: 'keres-wake' })).toBe(true);
  });
});
