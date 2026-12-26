import type { PolicyPort } from '@keres/charon';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { stories } from '@/db/schema';
import { storyPermissionService } from '@/services/stories/StoryPermissionService';

/**
 * The API's `PolicyPort`: scope ownership from the stories table, roles from the permission
 * service. This is the one place sync authorization stops knowing where stories and permissions
 * live; the push and pull services ask it instead.
 */
export function createApiPolicyPort(): PolicyPort {
  const resolveScope: PolicyPort['resolveScope'] = async (scopeId) => {
    const story = await db.query.stories.findFirst({
      where: eq(stories.id, scopeId),
      columns: { userId: true, isDeleted: true, allowReaderComments: true },
    });
    return story
      ? {
          ownerUserId: story.userId,
          deleted: story.isDeleted,
          meta: { allowReaderComments: story.allowReaderComments },
        }
      : null;
  };

  return {
    resolveScope,
    async readRole(userId, scopeId) {
      const scope = await resolveScope(scopeId);
      if (scope?.ownerUserId === userId) return 'owner';
      const permission = await storyPermissionService.getUserPermissionForStory(userId, scopeId);
      return permission?.permissionType === 'reader' || permission?.permissionType === 'writer'
        ? permission.permissionType
        : null;
    },
  };
}
