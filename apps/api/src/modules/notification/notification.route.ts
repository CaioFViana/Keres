import {
  NotificationSummaryRequestSchema,
  NotificationSummarySchema,
  PushSubscriptionDeleteSchema,
  PushSubscriptionRegistrationSchema,
  VapidPublicKeyResponseSchema,
} from '@keres/shared';
import { Elysia } from 'elysia';
import { env } from '@/config/env';
import type { JWTPayload } from '@/index';
import { notificationSummaryService } from '@/services/notifications/NotificationSummaryService';
import { pushSubscriptionService } from '@/services/notifications/PushSubscriptionService';
import { AppError } from '@/utils/errors';

/**
 * Notification routes: the computed summary a background wake asks for
 * (`POST /notifications/summary`, ADR-05) and the push registrations a device maintains so the
 * server can wake it when it holds no socket (`/push/*`, ADR-03). Older servers serve neither —
 * clients detect the summary from `/kerescheck` and fall back to the reads they already had
 * (ADR-06). The VAPID public key is public by design; everything else needs the account session.
 */
export const notificationRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)
  .derive(({ user }) => ({ userId: user?.userId ?? null }))
  .post(
    '/summary',
    async ({ body, userId }) => {
      if (!userId) throw new AppError(401, 'Unauthorized: User not authenticated.');
      return notificationSummaryService.summarize(userId, body);
    },
    {
      body: NotificationSummaryRequestSchema,
      response: NotificationSummarySchema,
      detail: {
        summary: 'Summarize notification-relevant changes since a watermark',
        description:
          'Answers, in one call, what changed on this server since the caller’s server-issued watermark: story pendings against the supplied local versions, new and missing stories, News and favourited-Timeline counts, social changes and message arrivals (peer references only, never bodies). A null watermark baselines the timestamped categories.',
        tags: ['Notifications'],
      },
    },
  )
  .get(
    '/push/public-key',
    () =>
      env.VAPID_PUBLIC_KEY
        ? { enabled: true as const, publicKey: env.VAPID_PUBLIC_KEY }
        : { enabled: false as const },
    {
      response: VapidPublicKeyResponseSchema,
      detail: {
        summary: 'The server’s Web Push (VAPID) public key',
        description:
          'Answers whether this server can wake a browser device, and with which application server key. Absent keys mean push is disabled here; every other behaviour is unchanged.',
        tags: ['Notifications'],
      },
    },
  )
  .post(
    '/push/subscriptions',
    async ({ body, userId }) => {
      if (!userId) throw new AppError(401, 'Unauthorized: User not authenticated.');
      await pushSubscriptionService.register(userId, body);
      return { ok: true as const };
    },
    {
      body: PushSubscriptionRegistrationSchema,
      detail: {
        summary: 'Register this device for wakes',
        description:
          'Stores one push endpoint for the signed-in user. Re-registering the same endpoint updates its owner and keys; the endpoint is the identity.',
        tags: ['Notifications'],
      },
    },
  )
  .delete(
    '/push/subscriptions',
    async ({ body, userId }) => {
      if (!userId) throw new AppError(401, 'Unauthorized: User not authenticated.');
      await pushSubscriptionService.unregister(userId, body.endpoint);
      return { ok: true as const };
    },
    {
      body: PushSubscriptionDeleteSchema,
      detail: {
        summary: 'Unregister a device endpoint',
        description:
          'Stops waking this endpoint. Safe to call repeatedly; unknown endpoints are a no-op.',
        tags: ['Notifications'],
      },
    },
  );
