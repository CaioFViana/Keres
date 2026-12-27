import { eq } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { servers, stories, users } from '@/src/db/schema';

/** The locally cached slice of a user row: what friendship sync keeps enriched. */
export interface LocalUserProfile {
  displayName: string | null;
  avatarColor: string | null;
  avatarIcon: string | null;
}

/**
 * The local-database reads behind profile resolution: a user's cached row, and the server a
 * story belongs to. Hooks call this; they never query Drizzle themselves.
 */
export function createUserProfileService(db: AppDrizzleClient) {
  return {
    /** The cached profile for `userId`, or `undefined` when no local user row exists yet. */
    async getLocalProfile(userId: string): Promise<LocalUserProfile | undefined> {
      return db.query.users.findFirst({
        where: eq(users.idUser, userId),
        columns: { displayName: true, avatarColor: true, avatarIcon: true },
      });
    },

    /** The server a story is linked to, when it is linked to one. */
    async getServerForStory(storyId: string): Promise<ServerSelect | undefined> {
      const story = await db.query.stories.findFirst({
        where: eq(stories.id, storyId),
        columns: { serverId: true },
      });
      if (!story?.serverId) {
        return undefined;
      }
      return db.query.servers.findFirst({ where: eq(servers.id, story.serverId) });
    },
  };
}
