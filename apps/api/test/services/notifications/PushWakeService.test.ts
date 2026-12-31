import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushSenderPort, PushSendOutcome } from '@/services/notifications/PushSender';
import { PushWakeService } from '@/services/notifications/PushWakeService';
import type {
  PushSubscriptionService,
  StoredPushSubscription,
} from '@/services/notifications/PushSubscriptionService';

let now = 0;
let live = new Set<string>();
let byUser = new Map<string, StoredPushSubscription[]>();
let pruned: string[] = [];

const subscription = (endpoint: string): StoredPushSubscription => ({
  endpoint,
  kind: 'unifiedpush',
  p256dh: null,
  auth: null,
});

const fakeSubscriptions = {
  listForUser: async (userId: string) => byUser.get(userId) ?? [],
  registeredUserIds: async () => [...byUser.keys()],
  prune: async (endpoint: string) => {
    pruned.push(endpoint);
  },
} as unknown as PushSubscriptionService;

let outcome: PushSendOutcome = 'sent';
const send = vi.fn<PushSenderPort['send']>(async () => outcome);
const sender: PushSenderPort = { send };

function wakeService() {
  return new PushWakeService({
    subscriptions: fakeSubscriptions,
    senders: { 'web-vapid': null, unifiedpush: sender },
    serverId: 'srv-1',
    hasLiveSocket: (userId) => live.has(userId),
    coalesceWindowMs: 60_000,
    now: () => now,
  });
}

beforeEach(() => {
  now = 0;
  live = new Set();
  byUser = new Map([['user-1', [subscription('https://ntfy.example/a')]]]);
  pruned = [];
  outcome = 'sent';
  send.mockClear();
});

describe('PushWakeService', () => {
  it('wakes each registered device once with the content-free payload', async () => {
    await wakeService().wakeUser('user-1');
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].endpoint).toBe('https://ntfy.example/a');
    expect(send.mock.calls[0][1]).toEqual({ v: 1, serverId: 'srv-1' });
  });

  it('never wakes a user with a live socket', async () => {
    live.add('user-1');
    await wakeService().wakeUser('user-1');
    expect(send).not.toHaveBeenCalled();
  });

  it('coalesces bursts inside the window, then wakes again after it', async () => {
    const service = wakeService();
    await service.wakeUser('user-1');
    now += 30_000;
    await service.wakeUser('user-1');
    expect(send).toHaveBeenCalledOnce();
    now += 31_000;
    await service.wakeUser('user-1');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('prunes endpoints the distributor reports gone, keeps failures for next time', async () => {
    outcome = 'gone';
    await wakeService().wakeUser('user-1');
    expect(pruned).toEqual(['https://ntfy.example/a']);

    pruned = [];
    outcome = 'failed';
    now += 61_000;
    await wakeService().wakeUser('user-1');
    expect(pruned).toEqual([]);
  });

  it('broadcasts to registered users without a live socket only', async () => {
    byUser.set('user-2', [subscription('https://ntfy.example/b')]);
    live.add('user-2');
    await wakeService().wakeBroadcast();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].endpoint).toBe('https://ntfy.example/a');
  });

  it('skips kinds with no configured sender', async () => {
    byUser.set('user-1', [{ ...subscription('https://push.example/x'), kind: 'web-vapid' }]);
    await wakeService().wakeUser('user-1');
    expect(send).not.toHaveBeenCalled();
  });
});
