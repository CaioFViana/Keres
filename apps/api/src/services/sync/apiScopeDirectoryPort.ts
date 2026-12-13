import type { ScopeDirectoryPort } from '@keres/charon';
import { and, eq, or } from 'drizzle-orm';
import { db } from '@/db';
import { stories, storyPermissions } from '@/db/schema';

/**
 * The API's `ScopeDirectoryPort`: which stories exist, and which of them one user may open.
 * Ownership comes from the stories table, grants from the permissions table; a deleted story
 * is never listed.
 */
export function createApiScopeDirectoryPort(): ScopeDirectoryPort {
  return {
    async list() {
      const rows = await db.query.stories.findMany({
        columns: { id: true, lastOperationVersion: true },
      });
      return rows.map((row) => ({
        scopeId: row.id,
        meta: { lastOperationVersion: row.lastOperationVersion },
      }));
    },

    async listForUser(userId) {
      const ownedStories = await db.query.stories.findMany({
        where: and(eq(stories.userId, userId), eq(stories.isDeleted, false)),
        columns: {
          id: true,
          lastOperationVersion: true,
        },
      });

      const permittedStories = await db.query.storyPermissions.findMany({
        where: and(
          eq(storyPermissions.userId, userId),
          eq(storyPermissions.isDeleted, false),
          or(
            eq(storyPermissions.permissionType, 'reader'),
            eq(storyPermissions.permissionType, 'writer'),
          ),
        ),
        with: {
          story: {
            columns: {
              id: true,
              lastOperationVersion: true,
              isDeleted: true,
            },
          },
        },
      });

      /**
       * Carries role alongside version, not just version: the client persists this role into its
       * local `stories.myRole` column the moment it creates the row for a story it just learned
       * about (see `StoryService.importFullStory`), so there's never a window where the row exists
       * server-linked but with an unknown role that a permissive default could mistake for owner.
       */
      const byId = new Map<
        string,
        { lastOperationVersion: number; role: 'owner' | 'writer' | 'reader' }
      >();

      ownedStories.forEach((story) => {
        byId.set(story.id, {
          lastOperationVersion: story.lastOperationVersion,
          role: 'owner',
        });
      });

      permittedStories.forEach((permission) => {
        if (permission.story && !permission.story.isDeleted && !byId.has(permission.story.id)) {
          byId.set(permission.story.id, {
            lastOperationVersion: permission.story.lastOperationVersion,
            role: permission.permissionType,
          });
        }
      });

      return Array.from(byId.entries()).map(([scopeId, entry]) => ({ scopeId, ...entry }));
    },
  };
}
