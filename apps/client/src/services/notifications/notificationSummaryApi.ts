import {
  hasNotificationSummary,
  NotificationSummarySchema,
  type NotificationSummary,
  type NotificationSummaryRequest,
  type PushSubscriptionRegistration,
  type VapidPublicKeyResponse,
} from '@keres/shared';
import type { ServerSelect } from '@/src/db/schema';
import { apiUrl, createKeresAxiosInstance } from '@/src/services/api/apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { logger } from '@/src/utils/logging/logger';

/**
 * The client's half of the notification summary and push registration routes (ADR-05/06).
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

/** Registers pushes for this device on one server. Resolves false when the server did not take it. */
export async function registerServerPushEndpoint(
  server: ServerSelect,
  registration: PushSubscriptionRegistration,
): Promise<boolean> {
  if (!server?.url) return false;
  try {
    await clientFor(server).post('/notifications/push/subscriptions', registration);
    return true;
  } catch (error) {
    logger.debug('Push registration failed.', error);
    return false;
  }
}

/** Stops wakes for one endpoint on one server (logout, toggle-off). Best-effort by design. */
export async function unregisterServerPushEndpoint(
  server: ServerSelect,
  endpoint: string,
): Promise<boolean> {
  if (!server?.url) return false;
  try {
    await clientFor(server).delete('/notifications/push/subscriptions', {
      data: { endpoint },
    });
    return true;
  } catch (error) {
    logger.debug('Push unregistration failed.', error);
    return false;
  }
}

/** The server's VAPID answer: a public key to subscribe with, or push disabled here. */
export async function fetchServerVapidPublicKey(
  server: ServerSelect,
): Promise<VapidPublicKeyResponse | null> {
  if (!server?.url) return null;
  try {
    const response = await clientFor(server).get('/notifications/push/public-key');
    const data = response.data as VapidPublicKeyResponse;
    return data?.enabled ? data : { enabled: false };
  } catch (error) {
    logger.debug('VAPID public key fetch failed.', error);
    return null;
  }
}
