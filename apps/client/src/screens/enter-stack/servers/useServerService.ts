import { useState } from 'react';
import { useDrizzle } from '@/src/db';
import { createServerService } from '@/src/services/servers/ServerService';

/**
 * The server service bound to this device's database, created once per mount.
 *
 * The database handle rides along because deleting the account (`deleteServerAccount`) takes it
 * directly; the screen passes it through and never opens Drizzle itself.
 */
export function useServerService() {
  const drizzleDb = useDrizzle();
  const [serverService] = useState(() => createServerService(drizzleDb));
  return { drizzleDb, serverService };
}
