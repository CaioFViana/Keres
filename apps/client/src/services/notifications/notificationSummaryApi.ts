import {
  hasNotificationSummary,
  NotificationSummarySchema,
  type NotificationSummary,
  type NotificationSummaryRequest,
} from '@keres/shared';
import type { ServerSelect } from '@/src/db/schema';
import { apiUrl, createKeresAxiosInstance } from '@/src/services/api/apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { logger } from '@/src/utils/logging/logger';

/**
 * The client's half of the notification summary route (ADR-05/06).
 * Every call is per server — each Keres server is authoritative only for its own data — and every
 * failure reads as "not answered": an older server without the route (404) is indistinguishable
 * from an unreachable one, and both fall back to the reads the client already had. Nothing here
 * throws into a background wake; the caller decides what an unanswered server means.
 */

function clientFor(server: ServerSelect) {
  const client = createKeresAxiosInstance({ baseURL: server.url });
  client.setTokenProvider(authTokenManager);
  client.setActiveServer(server);
  return client;
}

/** Whether this server advertises the summary route in `/kerescheck` (older servers omit it). */
export async function serverAdvertisesNotificationSummary(server: ServerSelect): Promise<boolean> {
  if (!server?.url) return false;
  try {
    const response = await clientFor(server).get(apiUrl(server.url, '/kerescheck'), {
      timeout: 5000,
      validateStatus: () => true,
    });
    return response.status === 200 && hasNotificationSummary(response.data);
  } catch (error) {
    logger.debug('Notification capability check failed.', error);
    return false;
  }
}

/**
 * One summary call. Returns the parsed answer, or `null` when the server did not answer with one
 * (unsupported, offline, expired session) — the caller's fallback ladder decides from there.
 */
export async function fetchServerNotificationSummary(
  server: ServerSelect,
  request: NotificationSummaryRequest,
): Promise<NotificationSummary | null> {
  if (!server?.url) return null;
  try {
    const response = await clientFor(server).post('/notifications/summary', request);
    const parsed = NotificationSummarySchema.safeParse(response.data);
    if (!parsed.success) {
      logger.debug('Notification summary answer did not parse.', parsed.error);
      return null;
    }
    return parsed.data;
  } catch (error) {
    logger.debug('Notification summary call failed.', error);
    return null;
  }
}
