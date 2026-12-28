import type { PolicyPort, ScopeCapabilities } from '@keres/charon';
import {
  capabilitiesForLegacyRole,
  capabilitiesFromGrants,
  getStorySyncEntityTypes,
  type StoryRoleGrants,
} from '@keres/shared';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { stories } from '@/db/schema';
import { storyPermissionService } from '@/services/stories/StoryPermissionService';
import { storyRoleService } from '@/services/stories/StoryRoleService';

/**
 * The API's `PolicyPort`: scope ownership from the stories table, roles from the permission
 * service, and per-entity capabilities from the assigned custom role (or the legacy tier the
 * grants degrade to). This is the one place sync authorization stops knowing where stories
 * and permissions live; the push and pull services ask it instead.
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

  const resolveCapabilities: NonNullable<PolicyPort['resolveCapabilities']> = async (
    userId,
    scopeId,
  ): Promise<ScopeCapabilities | null> => {
    const story = await db.query.stories.findFirst({
      where: eq(stories.id, scopeId),
      columns: { userId: true, allowReaderComments: true, capabilitiesEpoch: true },
    });
    if (!story) return null;
    // The epoch is the story's monotonic capabilities counter (see `bumpCapabilitiesEpoch`),
    // never a timestamp: two grant changes in the same millisecond must still differ.
    const epoch = story.capabilitiesEpoch;
    if (story.userId === userId) return { role: 'owner', epoch };

    const permission = await storyPermissionService.getUserPermissionForStory(userId, scopeId);
    if (!permission) return null;
    const syncTypes = getStorySyncEntityTypes();

    if (permission.roleId) {
      const role = await storyRoleService.getLiveRole(scopeId, permission.roleId);
      if (role) {
        return capabilitiesFromGrants({
          role: `custom:${role.id}`,
          epoch,
          grants: (role.grants ?? {}) as StoryRoleGrants,
          syncEntityTypes: syncTypes,
          allowReaderComments: story.allowReaderComments,
        });
      }
      // The assigned role is gone (deleted out from under the grant): fall back to the tier
      // stored at assignment time rather than failing every sync — the grants it carried are
      // no longer defined anywhere, and the tier is the last owner choice on record.
    }
    return {
      role: permission.permissionType,
      epoch,
      ...capabilitiesForLegacyRole(permission.permissionType, syncTypes, {
        allowReaderComments: story.allowReaderComments,
      }),
    };
  };

  return {
    resolveScope,
    async readRole(userId, scopeId) {
      const scope = await resolveScope(scopeId);
      if (scope?.ownerUserId === userId) return 'owner';
      const permission = await storyPermissionService.getUserPermissionForStory(userId, scopeId);
      if (!permission) return null;
      return permission.roleId
        ? `custom:${permission.roleId}`
        : permission.permissionType === 'reader' || permission.permissionType === 'writer'
          ? permission.permissionType
          : null;
    },
    resolveCapabilities,
  };
}
