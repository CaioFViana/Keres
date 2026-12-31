import { useNotificationCheckpointStore } from '@/src/state/ui/notificationCheckpointStore';

const mockStorage = new Map<string, string>();
const mockGetItem = jest.fn(async (key: string) => mockStorage.get(key) ?? null);
const mockSetItem = jest.fn(async (key: string, value: string) => {
  mockStorage.set(key, value);
});
const mockRemoveItem = jest.fn(async (key: string) => {
  mockStorage.delete(key);
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (...args: [string]) => mockGetItem(...args),
    setItem: (...args: [string, string]) => mockSetItem(...args),
    removeItem: (...args: [string]) => mockRemoveItem(...args),
  },
}));

const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';
const store = () => useNotificationCheckpointStore.getState();

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  store().reset();
  jest.clearAllMocks();
});

describe('notificationCheckpointStore', () => {
  it('reads an untouched server as the empty checkpoint', async () => {
    await store().hydrate();
    expect(store().checkpointOf('srv-1')).toEqual({
      watermark: null,
      announcedNewsAt: null,
      announcedTimelineAt: null,
      lastMessageIdByPeer: {},
    });
  });

  it('advances marks forward only and persists them across a rehydrate', async () => {
    await store().advance('srv-1', {
      watermark: T2,
      newsAt: T2,
      messageIdByPeer: { 'user-9': 'm2' },
    });
    // Older marks never move anything backward.
    await store().advance('srv-1', {
      watermark: T1,
      newsAt: T1,
      messageIdByPeer: { 'user-9': 'm1' },
    });

    const checkpoint = store().checkpointOf('srv-1');
    expect(checkpoint.watermark).toBe(T2);
    expect(checkpoint.announcedNewsAt).toBe(T2);
    expect(checkpoint.lastMessageIdByPeer).toEqual({ 'user-9': 'm2' });

    store().reset();
    jest.clearAllMocks();
    mockStorage.set(
      '@keres/notification-checkpoints',
      JSON.stringify({ servers: { 'srv-1': checkpoint } }),
    );
    await store().hydrate();
    expect(store().checkpointOf('srv-1')).toEqual(checkpoint);
  });

  it('keeps servers independent and survives a corrupt entry', async () => {
    await store().advance('srv-1', { watermark: T1 });
    await store().advance('srv-2', { watermark: T2 });
    expect(store().checkpointOf('srv-1').watermark).toBe(T1);
    expect(store().checkpointOf('srv-2').watermark).toBe(T2);

    mockStorage.set('@keres/notification-checkpoints', '{broken');
    store().reset();
    await store().hydrate();
    expect(store().checkpointOf('srv-1').watermark).toBeNull();
  });
});
