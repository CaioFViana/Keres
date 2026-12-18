import { and, eq } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { ServerInsert, ServerSelect } from '@/src/db/schema';
import {
  friendships,
  guestServers,
  servers,
  serverPayments,
  stories,
  storyInvitations,
  storyPublications,
} from '@/src/db/schema';
import { useConnectivityStore } from '@/src/state/sync/connectivityStore';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useStoryListStore } from '@/src/state/story/storyListStore';
import { useStoryStore } from '@/src/state/story/storyStore';
import type { Create } from '@/src/utils/entity/entityUtils';
import { prepareNewEntityData } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { isJwtExpired } from '@/src/utils/auth/jwtUtils'; // Added
import { isAllowedServerUrl, normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { isOfflineError } from '@/src/services/api/apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { mediaFileService } from '@/src/services/media/MediaFileService';
import { deleteStoryChildRows } from '@/src/services/storymanagement/story-lifecycle/storyLocalPurge';
import { logger } from '@/src/utils/logging/logger';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import i18n from '@/src/utils/format/i18n';

export interface OwnedServerStory {
  id: string;
  title: string;
}

export class ServerHasOwnedStoriesError extends Error {
  constructor(public readonly ownedStories: OwnedServerStory[]) {
    super('Cannot remove a server while locally linked stories are owned by this account.');
    this.name = 'ServerHasOwnedStoriesError';
  }
}

export class ServerUrlAlreadyRegisteredError extends Error {
  constructor(public readonly existingServer: ServerSelect) {
    super('A server with this URL is already registered.');
    this.name = 'ServerUrlAlreadyRegisteredError';
  }
}

export class ServerUrlNotSecureError extends Error {
  constructor() {
    super('Server addresses must use https, except on this device or the local network.');
    this.name = 'ServerUrlNotSecureError';
  }
}

export interface ServerService {
  getAllServers(): Promise<ServerSelect[]>;
  getServerById(serverId: string): Promise<ServerSelect | undefined>;
  getServerByUrl(url: string): Promise<ServerSelect | undefined>;
  createServer(serverData: Create<ServerInsert>): Promise<ServerSelect>;
  updateServer(
    serverId: string,
    serverData: Partial<
      Omit<ServerInsert, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'>
    >,
  ): Promise<void>;
  getOwnedStories(serverId: string): Promise<OwnedServerStory[]>;
  deleteServer(serverId: string): Promise<void>;
  refreshServerToken(server: ServerSelect): Promise<ServerSelect>; // Added
}

/** The name a notice calls a server by: the official one from the translation, in the language now. */
const nameOf = (server: ServerSelect) => serverDisplayName(server, (key) => i18n.t(key));

type GuestDropDb = Pick<AppDrizzleClient, 'query' | 'delete'>;

/**
 * The two server lists never hold the same address: a visit row for a server the person now owns
 * would list it twice, once as theirs and once as a guest. Drops every visit row at this address.
 * Runs on the caller's client - the registration transaction, or the plain db after an update.
 */
async function dropGuestVisitForUrl(db: GuestDropDb, canonicalUrl: string): Promise<void> {
  const visits = await db.query.guestServers.findMany();
  for (const visit of visits) {
    if (normalizeServerUrl(visit.url) === canonicalUrl) {
      await db.delete(guestServers).where(eq(guestServers.id, visit.id)).run();
    }
  }
}

export const createServerService = (db: AppDrizzleClient): ServerService => {
  const { showNotification } = useNotificationStore.getState();

  return {
    async getAllServers(): Promise<ServerSelect[]> {
      const fetchedServers = await db.query.servers.findMany({
        // Added await here
        where: eq(servers.isDeleted, false),
      });
      return fetchedServers;
    },

    async getServerById(serverId: string): Promise<ServerSelect | undefined> {
      return db.query.servers.findFirst({
        where: and(eq(servers.id, serverId), eq(servers.isDeleted, false)),
      });
    },

    async getServerByUrl(url: string): Promise<ServerSelect | undefined> {
      const canonical = normalizeServerUrl(url);
      const live = await this.getAllServers();
      return live.find((server) => normalizeServerUrl(server.url) === canonical);
    },

    async createServer(serverData): Promise<ServerSelect> {
      if (!isAllowedServerUrl(serverData.url)) {
        throw new ServerUrlNotSecureError();
      }
      const url = normalizeServerUrl(serverData.url);
      const existing = await this.getServerByUrl(url);
      if (existing) {
        throw new ServerUrlAlreadyRegisteredError(existing);
      }
      const newServer = prepareNewEntityData<ServerInsert>({ ...serverData, url });
      // Registering and dropping the matching visit are one step: the lists never overlap.
      return db.transaction(async (tx) => {
        const result = await tx.insert(servers).values(newServer).returning().get();
        await dropGuestVisitForUrl(tx, url);
        return result;
      });
    },

    async updateServer(serverId: string, serverData): Promise<void> {
      const nextData =
        serverData.url === undefined
          ? serverData
          : { ...serverData, url: normalizeServerUrl(serverData.url) };
      let adoptedUrl: string | null = null;
      if (nextData.url !== undefined) {
        const current = await this.getServerById(serverId);
        const urlChanged = !current || normalizeServerUrl(current.url) !== nextData.url;
        if (urlChanged) {
          if (!isAllowedServerUrl(nextData.url)) {
            throw new ServerUrlNotSecureError();
          }
          const existing = await this.getServerByUrl(nextData.url);
          if (existing && existing.id !== serverId) {
            throw new ServerUrlAlreadyRegisteredError(existing);
          }
          adoptedUrl = nextData.url;
        }
      }
      await db
        .update(servers)
        .set({ ...nextData, updatedAt: new Date() })
        .where(eq(servers.id, serverId))
        .run();
      // Moving onto a visited address adopts it: the visit row goes, the lists never overlap.
      if (adoptedUrl) {
        await dropGuestVisitForUrl(db, adoptedUrl);
      }
    },

    async getOwnedStories(serverId: string): Promise<OwnedServerStory[]> {
      return db
        .select({ id: stories.id, title: stories.title })
        .from(stories)
        .where(
          and(
            eq(stories.serverId, serverId),
            eq(stories.myRole, 'owner'),
            eq(stories.isDeleted, false),
          ),
        )
        .all();
    },

    async deleteServer(serverId: string): Promise<void> {
      const linkedStories = await db
        .select({
          id: stories.id,
          title: stories.title,
          myRole: stories.myRole,
          isDeleted: stories.isDeleted,
        })
        .from(stories)
        .where(eq(stories.serverId, serverId))
        .all();
      const ownedStories = linkedStories.filter(
        (story) => story.myRole === 'owner' && !story.isDeleted,
      );
      if (ownedStories.length > 0) {
        throw new ServerHasOwnedStoriesError(ownedStories);
      }
      // A server-owned story that is already deleted is only a stale local tombstone. Every other
      // non-owner row is a reader/writer cache. Neither may remain once its server registration,
      // credentials and sync route are gone.
      const storyIdsToPurge = linkedStories
        .filter((story) => story.myRole !== 'owner' || story.isDeleted)
        .map((story) => story.id);

      await db.transaction(async (tx) => {
        for (const storyId of storyIdsToPurge) {
          await deleteStoryChildRows(tx, storyId);
          await tx.delete(stories).where(eq(stories.id, storyId)).run();
        }
        // Publications are server cache too. They do not go through operation logs and must not
        // make a removed server appear to still own data in a later session.
        await tx.delete(storyPublications).where(eq(storyPublications.serverId, serverId)).run();
        // Friendships are a local cache of server state. Leaving the server must remove
        // only this local copy; logging in again will repopulate it from the unchanged API.
        await tx.delete(friendships).where(eq(friendships.serverId, serverId)).run();
        await tx.delete(storyInvitations).where(eq(storyInvitations.serverId, serverId)).run();
        // The payment history is the server's own record: only this copy goes, and it comes back on the next look.
        await tx.delete(serverPayments).where(eq(serverPayments.serverId, serverId)).run();
        await tx
          .update(servers)
          .set({ isDeleted: true, deletedAt: new Date(), updatedAt: new Date() })
          .where(eq(servers.id, serverId))
          .run();
      });

      for (const storyId of storyIdsToPurge) {
        mediaFileService.deleteStoryMedia(storyId);
        useStoryListStore.getState().removeStory(storyId);
      }
      const selectedStory = useStoryStore.getState().selectedStory;
      if (selectedStory && storyIdsToPurge.includes(selectedStory.id)) {
        useStoryStore.getState().setSelectedStory(null);
      }
      await authTokenManager.clearAuthForServer(serverId);
      entityEventEmitter.emit('friendship_changed');
      entityEventEmitter.emit('server_connection_changed');
    },

    async refreshServerToken(server: ServerSelect): Promise<ServerSelect> {
      const tokens = await authTokenManager.getTokens(server.id);
      if (!tokens) {
        // Persistent state (the server was never authenticated), re-evaluated on every
        // sync cycle - log it, but don't notify the user every interval.
        logger.debug(
          `Server ${server.name} does not have JWT or Refresh Token. Please re-authenticate.`,
        );
        return server;
      }

      // Check if the JWT is actually expired before trying to refresh
      if (!isJwtExpired(tokens.accessToken)) {
        logger.debug(`JWT for server ${server.name} is not expired. No refresh needed.`);
        return server; // Return current server if not expired
      }

      logger.debug(`Attempting to refresh token for server ${server.name}...`);
      try {
        // Trigger the token refresh via the AuthTokenManager
        // This will update the tokens in the database and the user settings store
        const refreshedTokens = await authTokenManager.refreshAccessToken(
          server.id,
          tokens.refreshToken,
        );

        if (!refreshedTokens) {
          // `refreshAccessToken` itself swallows an offline failure into this same `null`
          // return (it can't tell "unreachable" from "credentials rejected" apart from in
          // here) - the request's own interceptor already reported the server unreachable
          // to `connectivityStore` before returning, so that's the signal to tell them apart.
          if (useConnectivityStore.getState().isOffline(server.id)) {
            logger.debug(`Server ${server.name} is unreachable; deferring token refresh.`);
            return server;
          }
          const message = i18n.t('server_token_refresh_failed', { server: nameOf(server) });
          logger.debug(message);
          showNotification(message, 'error');
          return server; // Return original server if refresh failed
        }

        logger.debug(`Successfully refreshed tokens for server ${server.name}.`);
        showNotification(i18n.t('server_tokens_refreshed', { server: nameOf(server) }), 'success');
        return server;
      } catch (error) {
        if (isOfflineError(error)) {
          // Can't refresh while the server is unreachable - not a credentials problem.
          logger.debug(`Server ${server.name} is unreachable, token refresh deferred.`);
          return server;
        }
        const message = i18n.t('server_token_refresh_error', { server: nameOf(server) });
        logger.debug(message, (error as Error)?.message || error);
        showNotification(message, 'error');
        return server; // Return original server on any refresh error
      }
    },
  };
};
