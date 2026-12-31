import { WebNotificationAdapter } from '@/src/services/notifications/webNotificationAdapter';

class FakeNotification {
  static permission = 'granted';
  static requestPermission = jest.fn(async () => 'granted');
  constructor(
    public title: string,
    public options?: { body?: string; tag?: string },
  ) {}
}

beforeEach(() => {
  (globalThis as { Notification: unknown }).Notification = FakeNotification;
});

describe('WebNotificationAdapter', () => {
  it('delivers in-page with its tag when permission is granted', () => {
    const adapter = new WebNotificationAdapter();
    expect(adapter.notify({ title: 'T', body: 'B', tag: 'keres-digest' })).toBe(true);
  });

  it('refuses delivery without permission and asks only from a user gesture path', async () => {
    FakeNotification.permission = 'denied';
    const adapter = new WebNotificationAdapter();
    expect(adapter.notify({ title: 'T', body: 'B' })).toBe(false);
    await expect(adapter.requestPermission()).resolves.toBe(false);
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });
});
