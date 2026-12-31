import type { PushSubscriptionRegistration } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { pushSubscriptions } from '@/db/schema';

/** One stored registration, as the sender consumes it. */
export interface StoredPushSubscription {
  endpoint: string;
  kind: 'web-vapid' | 'unifiedpush';
  p256dh: string | null;
  auth: string | null;
}

/**
 * Registration bookkeeping for wakes: one row per device endpoint. The endpoint is the identity —
 * re-registering the same device updates its owner and keys instead of duplicating, and an
 * endpoint the push service answers 410 for is pruned at send time. Account deletion cascades.
 */
export class PushSubscriptionService {
  async register(userId: string, registration: PushSubscriptionRegistration): Promise<void> {
    const keys =
      registration.kind === 'web-vapid' ? registration.keys : { p256dh: null, auth: null };
    await db
      .insert(pushSubscriptions)
      .values({
        userId,
        endpoint: registration.endpoint,
        kind: registration.kind,
        p256dh: keys.p256dh,
        auth: keys.auth,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId,
          kind: registration.kind,
          p256dh: keys.p256dh,
          auth: keys.auth,
          lastSeenAt: new Date(),
        },
      });
  }

  async unregister(userId: string, endpoint: string): Promise<void> {
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async listForUser(userId: string): Promise<StoredPushSubscription[]> {
    return db
      .select({
        endpoint: pushSubscriptions.endpoint,
        kind: pushSubscriptions.kind,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
  }

  /** Every user holding at least one registration — the broadcast wake's candidate set. */
  async registeredUserIds(): Promise<string[]> {
    const rows = await db
      .selectDistinct({ userId: pushSubscriptions.userId })
      .from(pushSubscriptions);
    return rows.map((row) => row.userId);
  }

  /** Drops a dead endpoint (the push service answered 410/404). */
  async prune(endpoint: string): Promise<void> {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }
}

export const pushSubscriptionService = new PushSubscriptionService();
