import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { useDrizzle } from '@/src/db';
import type { GuestServerSelect } from '@/src/db/schemas/guestServers';
import { showcaseApiService } from '@/src/services/api/ShowcaseApiService';
import {
  createGuestServerService,
  GuestServerUrlAlreadySavedError,
  ServerUrlNotSecureError,
} from '@/src/services/servers/GuestServerService';
import { createServerService } from '@/src/services/servers/ServerService';
import { isDefaultServerUrl } from '@/src/utils/auth/defaultServer';
import { parseShowcaseLink, type ShowcaseLinkProblem } from '@/src/utils/format/showcaseLinks';
import { logger } from '@/src/utils/logging/logger';
import type { GuestServerAddError } from '@/src/components/features/servers/GuestServersSection';

const PROBLEM_KEYS: Record<ShowcaseLinkProblem, string> = {
  empty: 'showcase_link_problem_empty',
  not_a_url: 'showcase_link_problem_not_a_url',
  unsupported_scheme: 'showcase_link_problem_unsupported_scheme',
  insecure_http: 'showcase_link_problem_insecure_http',
  not_showcase: 'showcase_link_problem_not_showcase',
};

/**
 * The servers this device visits without an account. Read again whenever Server management comes back,
 * and after every change made here. Adding one asks the server whether it has a public site first - the
 * same probe a pasted guest link makes - so a visit is only ever saved when it can actually be opened,
 * in the Showcase or in News; the address is read the forgiving way a pasted link is, so a showcase link
 * saves the server it points at.
 */
export function useGuestServers() {
  const db = useDrizzle();
  const [guestService] = useState(() => createGuestServerService(db));
  const [serverService] = useState(() => createServerService(db));
  const [guests, setGuests] = useState<GuestServerSelect[]>([]);

  const refresh = useCallback(async () => {
    try {
      setGuests(await guestService.getAllGuestServers());
    } catch (error) {
      logger.error('useGuestServers: failed to load the visited servers.', error);
    }
  }, [guestService]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  /** Saves a visit from the typed address or link; `null` when saved, the wording to show when not. */
  const addGuest = useCallback(
    async (text: string): Promise<GuestServerAddError | null> => {
      const parsed = parseShowcaseLink(text);
      if (!parsed.ok) return { key: PROBLEM_KEYS[parsed.problem] };
      const origin = parsed.origin;
      if (
        (await guestService.getGuestServerByUrl(origin)) ||
        (await serverService.getServerByUrl(origin)) ||
        isDefaultServerUrl(origin)
      ) {
        return { key: 'server_url_already_registered' };
      }
      const config = await showcaseApiService.getConfig({ kind: 'guest', origin });
      if (!config) return { key: 'showcase_link_unreachable', server: origin };
      if (!config.showcaseEnabled) return { key: 'showcase_link_site_off', server: origin };
      try {
        await guestService.createGuestServer(origin);
      } catch (error) {
        if (error instanceof GuestServerUrlAlreadySavedError) {
          return { key: 'server_url_already_registered' };
        }
        if (error instanceof ServerUrlNotSecureError) {
          return { key: 'server_url_must_be_https' };
        }
        logger.error('useGuestServers: failed to save the visited server.', error);
        return { key: 'failed_to_save_server' };
      }
      await refresh();
      return null;
    },
    [guestService, serverService, refresh],
  );

  const removeGuest = useCallback(
    async (guestServerId: string) => {
      await guestService.deleteGuestServer(guestServerId);
      await refresh();
    },
    [guestService, refresh],
  );

  return { guests, refresh, addGuest, removeGuest };
}
