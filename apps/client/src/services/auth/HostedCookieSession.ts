import axios from 'axios';
import type { AppDrizzleClient } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import apiClient, { apiUrl } from '@/src/services/api/apiClient';
import { hostedApiOrigin, usesHttpOnlyCookieSession } from './browserCookieSession';
import { createServerService } from '@/src/services/servers/ServerService';

interface HostedMeResponse {
  userId: string;
  username: string;
  tag: string;
}

export type HostedSessionProbe =
  | { status: 'valid'; me: HostedMeResponse }
  | { status: 'invalid' }
  | { status: 'unknown' };

/**
 * Asks the origin server whether the cookie session still lives: `invalid` when it refuses the
 * session (401/403 - signing in again is the fix), `unknown` when nothing can be concluded
 * (unreachable, 5xx) - an offline-first app must not claim a re-login is needed on a guess.
 */
export async function probeHostedSession(origin: string): Promise<HostedSessionProbe> {
  try {
    const response = await axios.get<HostedMeResponse>(apiUrl(origin, '/auth/me'), {
      timeout: 5000,
      validateStatus: () => true,
    });
    if (response.status === 200 && response.data?.userId && response.data?.username) {
      return { status: 'valid', me: response.data };
    }
    if (response.status === 401 || response.status === 403) {
      return { status: 'invalid' };
    }
    return { status: 'unknown' };
  } catch {
    return { status: 'unknown' };
  }
}

/**
 * Recovers the web session after an F5: the JWTs are in the HttpOnly cookie, not in the vault. It
 * creates or updates the local server pointing at this page's origin. Mobile and Electron never call
 * this with any effect - `usesHttpOnlyCookieSession()` is false there.
 */
export async function restoreHostedCookieSession(
  db: AppDrizzleClient,
): Promise<ServerSelect | null> {
  if (!usesHttpOnlyCookieSession()) {
    return null;
  }

  const origin = hostedApiOrigin();
  const probe = await probeHostedSession(origin);
  if (probe.status !== 'valid') {
    return null;
  }
  const me = probe.me;

  const serverService = createServerService(db);
  const existing = await serverService.getServerByUrl(origin);

  let server: ServerSelect;
  if (existing) {
    await serverService.updateServer(existing.id, {
      idUser: me.userId,
      userName: me.username,
      tag: me.tag,
    });
    server = {
      ...existing,
      idUser: me.userId,
      userName: me.username,
      tag: me.tag,
    };
  } else {
    server = await serverService.createServer({
      idUser: me.userId,
      userName: me.username,
      tag: me.tag ?? me.username,
      name: origin.replace(/^https?:\/\//, ''),
      url: origin,
    });
  }

  useUserSettingsStore.getState().setActiveServer(server);
  apiClient.setBaseUrl(origin);
  apiClient.setActiveServer(server);
  return server;
}
