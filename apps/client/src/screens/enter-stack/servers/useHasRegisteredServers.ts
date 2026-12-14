import { useCallback, useEffect, useState } from 'react';
import { useDrizzle } from '@/src/db';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { createServerService } from '@/src/services/servers/ServerService';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';

/**
 * Whether this device has any registered server at all - the story-selection drawer's
 * re-login entry is offered only then, since with none there is no session to renew.
 * Re-read on every connection change: registering or removing a server emits it, so the
 * entry follows without a restart. Starts `false` (not read yet), like the account
 * notice's server count: "not read yet" must not show an entry that may have nothing behind it.
 */
export function useHasRegisteredServers(): boolean {
  const drizzleDb = useDrizzle();
  const [serverService] = useState(() => createServerService(drizzleDb));
  const [hasServers, setHasServers] = useState(false);

  const load = useCallback(async () => {
    try {
      const servers = await serverService.getAllServers();
      setHasServers(servers.length > 0);
    } catch (err) {
      logger.error('Failed to read the registered servers:', err);
    }
  }, [serverService]);

  useEntityInitialLoad(load);

  useEffect(() => {
    const reload = () => fireAndLog(load(), 'useHasRegisteredServers');
    entityEventEmitter.on('server_connection_changed', reload);
    return () => entityEventEmitter.off('server_connection_changed', reload);
  }, [load]);

  return hasServers;
}
