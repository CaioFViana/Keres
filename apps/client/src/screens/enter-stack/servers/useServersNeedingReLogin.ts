import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useState } from 'react';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { probeHostedSession } from '@/src/services/auth/HostedCookieSession';
import type { AuthTokens } from '@/src/services/auth/TokenVault';
import {
  canRefreshSessionWithCookie,
  hostedApiOrigin,
  usesHttpOnlyCookieSession,
} from '@/src/services/auth/browserCookieSession';
import { createServerService } from '@/src/services/servers/ServerService';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { isJwtExpired } from '@/src/utils/auth/jwtUtils';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';

/** How often the vault is re-read while the story list is in front - a local read, not a ping. */
const REFRESH_INTERVAL_MS = 7000;

/**
 * Whether the saved session of a server can no longer be renewed on its own: no tokens at all
 * (a rejected refresh clears them), or both tokens expired. An expired access token with a
 * living refresh token is *not* this - the next sync renews it by itself. The hosted web
 * client's origin server is judged by probing instead (see the hook): the vault does not hold
 * its cookie, so this token verdict never applies to it. `cookieSession` stays as a guard for
 * callers that cannot tell the servers apart.
 */
export function sessionNeedsReLogin(tokens: AuthTokens | null, cookieSession: boolean): boolean {
  if (cookieSession) return false;
  if (!tokens) return true;
  return isJwtExpired(tokens.accessToken) && isJwtExpired(tokens.refreshToken);
}

/**
 * The registered servers whose session needs signing in again, for the story list's card and
 * the server rows. Token servers are read locally (servers + vault), so the answer is the same
 * offline as online. The hosted web client's origin server holds its session in a cookie the
 * vault cannot read, so it is judged by asking the server (`GET /auth/me`): only an explicit
 * refusal counts - unreachable or 5xx claims nothing, so an offline device never cries re-login.
 * Re-read on a connection change (a re-login just landed, or a refresh was just refused and
 * cleared the tokens) and while the list is focused.
 */
export function useServersNeedingReLogin(): ServerSelect[] {
  const drizzleDb = useDrizzle();
  const [serverService] = useState(() => createServerService(drizzleDb));
  const isFocused = useIsFocused();
  const [servers, setServers] = useState<ServerSelect[]>([]);

  const load = useCallback(async () => {
    try {
      const saved = await serverService.getAllServers();
      const origin = usesHttpOnlyCookieSession() ? hostedApiOrigin() : null;
      const settled = await Promise.all(
        saved.map(async (server) => {
          if (origin && canRefreshSessionWithCookie(server.url)) {
            const probe = await probeHostedSession(origin);
            return { server, needs: probe.status === 'invalid' };
          }
          return {
            server,
            needs: sessionNeedsReLogin(await authTokenManager.getTokens(server.id), false),
          };
        }),
      );
      setServers(settled.filter((entry) => entry.needs).map((entry) => entry.server));
    } catch (err) {
      logger.error('Failed to check which servers need a re-login:', err);
    }
  }, [serverService]);

  useEntityInitialLoad(load);

  useEffect(() => {
    if (!isFocused) return;
    const intervalId = setInterval(() => void load(), REFRESH_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [isFocused, load]);

  useEffect(() => {
    const reload = () => fireAndLog(load(), 'useServersNeedingReLogin');
    entityEventEmitter.on('server_connection_changed', reload);
    return () => entityEventEmitter.off('server_connection_changed', reload);
  }, [load]);

  return servers;
}
