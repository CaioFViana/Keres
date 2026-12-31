import type { WakePayload } from '@keres/shared';
import type { PushSenderPort } from './PushSender';
import type { PushSubscriptionService } from './PushSubscriptionService';

/**
 * The wake gate: decides *whether* a wake goes out, so emit sites never learn push exists.
 *
 * - A user with a live socket is never woken — the socket already delivered the nudge.
 * - Per user, wakes coalesce into one per window: a wake only says "open the client and look",
 *   and the gap sync re-reads everything, so collapsing a burst loses nothing.
 * - Sends are fire-and-forget from the caller's point of view (the realtime layer does not await
 *   them); a dead endpoint (410/404) is pruned, other failures leave the row for the next wake.
 */
export class PushWakeService {
  private readonly lastWakeAt = new Map<string, number>();

  constructor(
    private readonly deps: {
      subscriptions: PushSubscriptionService;
      senders: Record<'web-vapid' | 'unifiedpush', PushSenderPort | null>;
      serverId: string;
      hasLiveSocket: (userId: string) => boolean;
      coalesceWindowMs?: number;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** Wakes one user's registered devices, unless a socket is live or the window already fired. */
  async wakeUser(userId: string): Promise<void> {
    if (this.deps.hasLiveSocket(userId)) return;
    const windowMs = this.deps.coalesceWindowMs ?? 60_000;
    const at = this.now();
    const last = this.lastWakeAt.get(userId);
    if (last !== undefined && at - last < windowMs) return;
    this.lastWakeAt.set(userId, at);

    const subscriptions = await this.deps.subscriptions.listForUser(userId);
    const wake: WakePayload = { v: 1, serverId: this.deps.serverId };
    await Promise.all(
      subscriptions.map(async (subscription) => {
        const sender = this.deps.senders[subscription.kind];
        if (!sender) return;
        const outcome = await sender.send(subscription, wake);
        if (outcome === 'gone') await this.deps.subscriptions.prune(subscription.endpoint);
      }),
    );
  }

  /** Broadcast wakes (public news): every registered user without a live socket, coalesced per user. */
  async wakeBroadcast(): Promise<void> {
    const userIds = await this.deps.subscriptions.registeredUserIds();
    await Promise.all(userIds.map((userId) => this.wakeUser(userId)));
  }
}
