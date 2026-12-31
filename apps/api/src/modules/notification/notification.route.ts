import { NotificationSummaryRequestSchema, NotificationSummarySchema } from '@keres/shared';
import { Elysia } from 'elysia';
import type { JWTPayload } from '@/index';
import { notificationSummaryService } from '@/services/notifications/NotificationSummaryService';
import { AppError } from '@/utils/errors';

/**
 * The notification summary route (`POST /notifications/summary`): one authenticated, stateless
 * call per server answers "what changed since my watermark" for a device that wakes itself
 * periodically and asks (see `docs/structure/notifications.md`, ADR-05). The server stores
 * nothing per device for this — the watermark and story versions ride in the request. Older
 * servers do not serve it; clients detect that from `/kerescheck` and fall back to the reads
 * they already had (ADR-06).
 */
export const notificationRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)
  .derive(({ user }) => {
    if (!user?.userId) {
      throw new AppError(401, 'Unauthorized: User not authenticated.');
    }
    return { userId: user.userId };
  })
  .post(
    '/summary',
    async ({ body, userId }) => {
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
  );
