import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useState } from 'react';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import type { AuthTokens } from '@/src/services/auth/TokenVault';
import { usesHttpOnlyCookieSession } from '@/src/services/auth/browserCookieSession';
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
 * client's session is a cookie the vault does not hold, so it is never judged here.
 */
export function sessionNeedsReLogin(tokens: AuthTokens | null, cookieSession: boolean): boolean {
  if (cookieSession) return false;
  if (!tokens) return true;
  return isJwtExpired(tokens.accessToken) && isJwtExpired(tokens.refreshToken);
}

/**
 * The registered servers whose session needs signing in again, for the story list's card.
 * Read locally (servers + vault), so the answer is the same offline as online: what the card
 * says - "sign in again" - is true either way. Re-read on a connection change (a re-login just
 * landed, or a refresh was just refused and cleared the tokens) and while the list is focused.
 */
export function useServersNeedingReLogin(): ServerSelect[] {
  const drizzleDb = useDrizzle();
  const [serverService] = useState(() => createServerService(drizzleDb));
  const isFocused = useIsFocused();
  const [servers, setServers] = useState<ServerSelect[]>([]);

  const load = useCallback(async () => {
    try {
      const saved = await serverService.getAllServers();
      const cookieSession = usesHttpOnlyCookieSession();
      const settled = await Promise.all(
        saved.map(async (server) => ({
          server,
          needs: sessionNeedsReLogin(await authTokenManager.getTokens(server.id), cookieSession),
        })),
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
