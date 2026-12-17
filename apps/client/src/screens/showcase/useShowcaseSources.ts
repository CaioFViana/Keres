import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { useDrizzle } from '@/src/db';
import type { GuestServerSelect } from '@/src/db/schemas/guestServers';
import type { ServerSelect } from '@/src/db/schemas/servers';
import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { createGuestServerService } from '@/src/services/servers/GuestServerService';
import { createServerService } from '@/src/services/servers/ServerService';
import { defaultServerUrl, isDefaultServerUrl } from '@/src/utils/auth/defaultServer';
import { normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { logger } from '@/src/utils/logging/logger';

/**
 * The servers whose public sites this device can read: the ones registered on it, and the ones it
 * only visits (saved by address, no account) - a visit whose address is an own server's, or the
 * default server's (already first in every list), left out. Read again whenever the calling
 * screen comes back: one may have been registered meanwhile.
 */
export function useShowcaseSources(): {
  servers: ServerSelect[];
  guestServers: GuestServerSelect[];
} {
  const db = useDrizzle();
  const [servers, setServers] = useState<ServerSelect[]>([]);
  const [visited, setVisited] = useState<GuestServerSelect[]>([]);

  useFocusEffect(
    useCallback(() => {
      createServerService(db)
        .getAllServers()
        .then(setServers)
        .catch((error) => logger.error('useShowcaseSources: failed to load the servers.', error));
      createGuestServerService(db)
        .getAllGuestServers()
        .then(setVisited)
        .catch((error) =>
          logger.error('useShowcaseSources: failed to load the visited servers.', error),
        );
    }, [db]),
  );

  const guestServers = visited.filter(
    (guest) =>
      !isDefaultServerUrl(guest.url) &&
      !servers.some((server) => normalizeServerUrl(server.url) === normalizeServerUrl(guest.url)),
  );

  return { servers, guestServers };
}

/** A stable key for one source, for filtering and for keeping its pages apart. */
export function showcaseSourceKey(source: ShowcaseSource): string {
  return source.kind === 'server'
    ? `server:${source.server.id}`
    : `guest:${normalizeServerUrl(source.origin)}`;
}

/**
 * Every source an aggregated listing reads: the person's own servers as theirs, the visited ones
 * as guests - and the default server as a guest when neither list has it, since its public site
 * is open to read without an account.
 */
export function showcaseSourcesOf(
  servers: ServerSelect[],
  guestServers: GuestServerSelect[],
): ShowcaseSource[] {
  const sources: ShowcaseSource[] = servers.map((server) => ({ kind: 'server', server }));
  for (const guest of guestServers) sources.push({ kind: 'guest', origin: guest.url });
  const hasDefault = sources.some((source) =>
    isDefaultServerUrl(source.kind === 'server' ? source.server.url : source.origin),
  );
  if (!hasDefault) sources.unshift({ kind: 'guest', origin: defaultServerUrl() });
  return sources;
}
