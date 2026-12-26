import {
  DesktopNotificationAdapter,
  electronNotifyBridge,
  type ElectronNotifyBridge,
} from '@/src/services/notifications/desktopNotificationAdapter';
import { getNotificationAdapter } from '@/src/services/notifications/notificationAdapters';

const bridge = (): ElectronNotifyBridge & { show: ReturnType<typeof jest.fn> } => ({
  show: jest.fn(async () => true),
});

describe('DesktopNotificationAdapter', () => {
  afterEach(() => {
    delete (window as { keresNotify?: unknown }).keresNotify;
  });

  it('delivers through the bridge and needs no permission prompt', async () => {
    const fake = bridge();
    const adapter = new DesktopNotificationAdapter(fake);

    await expect(adapter.requestPermission()).resolves.toBe(true);
    await expect(adapter.notify({ title: 'Keres updates', body: 'Stories: 2' })).resolves.toBe(
      true,
    );
    expect(fake.show).toHaveBeenCalledWith('Keres updates', 'Stories: 2');
  });

  it('is occluded while the window is blurred, focused again on focus', () => {
    // The jest environment's window has no real event target: capture the listeners instead.
    const handlers = new Map<string, () => void>();
    const target = window as unknown as { addEventListener: unknown };
    const original = target.addEventListener;
    const originalDocument = (globalThis as { document?: unknown }).document;
    target.addEventListener = (event: string, handler: () => void) => handlers.set(event, handler);
    (globalThis as { document?: unknown }).document = { hidden: false, hasFocus: () => true };
    try {
      const adapter = new DesktopNotificationAdapter(bridge());

      handlers.get('blur')?.();
      expect(adapter.isOccluded()).toBe(true);

      handlers.get('focus')?.();
      expect(adapter.isOccluded()).toBe(false);
    } finally {
      target.addEventListener = original;
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  it('the factory prefers the desktop bridge over the web adapter', () => {
    expect(electronNotifyBridge()).toBeUndefined();
    (window as { keresNotify?: ElectronNotifyBridge }).keresNotify = bridge();

    expect(electronNotifyBridge()).toBeDefined();
    expect(getNotificationAdapter()).toBeInstanceOf(DesktopNotificationAdapter);
  });
});
