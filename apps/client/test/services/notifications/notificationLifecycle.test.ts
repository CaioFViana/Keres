import {
  BACKGROUND_INTERVAL_FLOOR_MINUTES,
  NotificationLifecycleCoordinator,
  type LifecycleSourcePort,
} from '@/src/services/notifications/notificationLifecycle';
import type { BackgroundDeliveryPort } from '@/src/services/notifications/backgroundDeliveryPort';

function harness(options: { available?: boolean; interval?: number; initial?: string } = {}) {
  let state = options.initial ?? 'active';
  let listener: ((next: string) => void) | null = null;
  const lifecycle: LifecycleSourcePort = {
    currentState: () => state,
    subscribe: (callback) => {
      listener = callback;
      return () => {
        listener = null;
      };
    },
  };
  const background: BackgroundDeliveryPort = {
    isAvailable: () => options.available ?? true,
    register: jest.fn(async () => {}),
    cancel: jest.fn(async () => {}),
  };
  const realtime = { setSuppressed: jest.fn(async () => {}) };
  const coordinator = new NotificationLifecycleCoordinator({
    lifecycle,
    realtime,
    background,
    intervalMinutes: () => options.interval ?? 10,
  });
  return {
    coordinator,
    background,
    realtime,
    emit: (next: string) => {
      state = next;
      listener?.(next);
    },
  };
}

describe('NotificationLifecycleCoordinator', () => {
  it('suppresses sockets and arms the background check on background, with the OS floor', async () => {
    const { coordinator, background, realtime, emit } = harness({ interval: 5 });
    coordinator.start();
    emit('background');
    // Transitions are async fire-and-forget from the subscription; drive the same path directly
    // to await its completion deterministically.
    await coordinator.applyState('background');

    expect(realtime.setSuppressed).toHaveBeenCalledWith(true);
    expect(background.register).toHaveBeenCalledWith(BACKGROUND_INTERVAL_FLOOR_MINUTES);
  });

  it('keeps a longer setting interval above the floor', async () => {
    const { coordinator, background } = harness({ interval: 30 });
    await coordinator.applyState('background');
    expect(background.register).toHaveBeenCalledWith(30);
  });

  it('restores sockets and cancels the check on foreground, exactly once per transition', async () => {
    const { coordinator, background, realtime } = harness();
    await coordinator.applyState('background');
    await coordinator.applyState('background');
    expect(realtime.setSuppressed).toHaveBeenCalledTimes(1);

    await coordinator.applyState('active');
    await coordinator.applyState('active');
    expect(background.cancel).toHaveBeenCalledTimes(1);
    expect(realtime.setSuppressed).toHaveBeenLastCalledWith(false);
    expect(realtime.setSuppressed).toHaveBeenCalledTimes(2);
  });

  it('ignores transient inactive states', async () => {
    const { coordinator, background, realtime } = harness();
    await coordinator.applyState('inactive');
    expect(background.register).not.toHaveBeenCalled();
    expect(realtime.setSuppressed).not.toHaveBeenCalled();
  });

  it('stays inert where no background scheduler exists (web/desktop)', async () => {
    const { coordinator, background, realtime } = harness({ available: false });
    coordinator.start();
    await coordinator.applyState('background');
    expect(background.register).not.toHaveBeenCalled();
    expect(realtime.setSuppressed).not.toHaveBeenCalled();
  });

  it('arms immediately when started already backgrounded, and disarms on stop', async () => {
    const { coordinator, background } = harness({ initial: 'background' });
    coordinator.start();
    await coordinator.applyState('background');
    expect(background.register).toHaveBeenCalled();

    await coordinator.stop();
    expect(background.cancel).toHaveBeenCalled();
  });
});
