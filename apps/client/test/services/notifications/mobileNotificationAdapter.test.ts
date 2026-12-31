import * as Notifications from 'expo-notifications';
import { MobileNotificationAdapter } from '@/src/services/notifications/mobileNotificationAdapter';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => true),
  scheduleNotificationAsync: jest.fn(async () => 'id-1'),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted', canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted', canAskAgain: true })),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
}));

const channels = jest.mocked(Notifications.setNotificationChannelAsync);
const schedule = jest.mocked(Notifications.scheduleNotificationAsync);
const getPermissions = jest.mocked(Notifications.getPermissionsAsync);
const requestPermissions = jest.mocked(Notifications.requestPermissionsAsync);

beforeEach(() => {
  jest.clearAllMocks();
  getPermissions.mockResolvedValue({ status: 'granted', canAskAgain: true } as never);
});

describe('MobileNotificationAdapter', () => {
  it('still constructs when configuring the OS handler throws (bare test/web environments)', () => {
    jest.resetModules();
    const mocked = jest.requireMock('expo-notifications') as typeof Notifications;
    jest.mocked(mocked.setNotificationHandler).mockImplementationOnce(() => {
      throw new TypeError('handleSubscription.remove is not a function');
    });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fresh =
      require('@/src/services/notifications/mobileNotificationAdapter') as typeof import('@/src/services/notifications/mobileNotificationAdapter');
    expect(() => new fresh.MobileNotificationAdapter()).not.toThrow();
  });

  it('creates one channel per category on first use', async () => {
    const adapter = new MobileNotificationAdapter();
    await adapter.notify({ title: 'T', body: 'B', channelId: 'news', tag: 'news-srv-1' });
    const names = channels.mock.calls.map(([channelId]) => channelId);
    expect(names).toEqual(['stories', 'news', 'timeline', 'social', 'messages']);
  });

  it('posts with the category channel and the tag as the replacement identifier', async () => {
    const adapter = new MobileNotificationAdapter();
    await expect(
      adapter.notify({ title: 'T', body: 'B', channelId: 'social', tag: 'social-srv-1' }),
    ).resolves.toBe(true);
    expect(schedule).toHaveBeenCalledWith({
      identifier: 'social-srv-1',
      content: { title: 'T', body: 'B' },
      trigger: { type: 'timeInterval', seconds: 1, channelId: 'social' },
    });
  });

  it('asks permission only when not already granted', async () => {
    const adapter = new MobileNotificationAdapter();
    await expect(adapter.requestPermission()).resolves.toBe(true);
    expect(requestPermissions).not.toHaveBeenCalled();

    getPermissions.mockResolvedValue({ status: 'undetermined', canAskAgain: true } as never);
    await expect(adapter.requestPermission()).resolves.toBe(true);
    expect(requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('reports false instead of throwing when posting fails', async () => {
    schedule.mockRejectedValueOnce(new Error('boom'));
    const adapter = new MobileNotificationAdapter();
    await expect(adapter.notify({ title: 'T', body: 'B' })).resolves.toBe(false);
  });
});
