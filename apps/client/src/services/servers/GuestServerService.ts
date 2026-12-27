import { asc, eq } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { GuestServerSelect } from '@/src/db/schema';
import { guestServers } from '@/src/db/schema';
import { createULID } from '@/src/utils/entity/entityUtils';
import { isDefaultServerUrl } from '@/src/utils/auth/defaultServer';
import { isAllowedServerUrl, normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { createServerService, ServerUrlNotSecureError } from './ServerService';

export { ServerUrlNotSecureError };

/** The address is already kept here, or is one of the person's own servers (which needs no visit row). */
export class GuestServerUrlAlreadySavedError extends Error {
  constructor(public readonly url: string) {
    super('That server is already saved.');
    this.name = 'GuestServerUrlAlreadySavedError';
  }
}

export interface GuestServerService {
  getAllGuestServers(): Promise<GuestServerSelect[]>;
  getGuestServerByUrl(url: string): Promise<GuestServerSelect | undefined>;
  createGuestServer(url: string): Promise<GuestServerSelect>;
  deleteGuestServer(guestServerId: string): Promise<void>;
}

/**
 * The servers the person visits without an account, saved by address so the Showcase and News lists can
 * reopen them. A visit row carries no identity and never syncs: it is created and removed here only, and
 * an address that is already one of the person's own servers - or the official server, which is always
 * there as a guest already - is refused: the other list already holds it, and the lists never overlap.
 */
export const createGuestServerService = (db: AppDrizzleClient): GuestServerService => ({
  async getAllGuestServers(): Promise<GuestServerSelect[]> {
    return db.query.guestServers.findMany({
      orderBy: [asc(guestServers.createdAt), asc(guestServers.id)],
    });
  },

  async getGuestServerByUrl(url: string): Promise<GuestServerSelect | undefined> {
    const canonical = normalizeServerUrl(url);
    const live = await this.getAllGuestServers();
    return live.find((server) => normalizeServerUrl(server.url) === canonical);
  },

  async createGuestServer(url: string): Promise<GuestServerSelect> {
    if (!isAllowedServerUrl(url)) {
      throw new ServerUrlNotSecureError();
    }
    const canonical = normalizeServerUrl(url);
    if (await this.getGuestServerByUrl(canonical)) {
      throw new GuestServerUrlAlreadySavedError(canonical);
    }
    if (await createServerService(db).getServerByUrl(canonical)) {
      throw new GuestServerUrlAlreadySavedError(canonical);
    }
    if (isDefaultServerUrl(canonical)) {
      throw new GuestServerUrlAlreadySavedError(canonical);
    }
    const result = await db
      .insert(guestServers)
      .values({ id: createULID(), url: canonical, createdAt: new Date() })
      .returning()
      .get();
    return result;
  },

  async deleteGuestServer(guestServerId: string): Promise<void> {
    await db.delete(guestServers).where(eq(guestServers.id, guestServerId)).run();
  },
});
