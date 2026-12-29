import type { StoryRole, StoryRoleGrants } from '@keres/shared';
import type { ServerSelect } from '@/src/db/schema';
import { createKeresAxiosInstance } from '@/src/services/api/apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';

/**
 * Calls to the `/story-permissions` routes of the server a story is linked to - collaborator
 * management, never stored locally (the server is what knows who has access). Access is never granted
 * here: a collaborator is invited, and only their acceptance creates the permission.
 */

export interface StoryCollaborator {
  id: string;
  storyId: string;
  userId: string;
  permissionType: 'reader' | 'writer';
  /** The custom role assigned to this collaborator, or null for the plain reader/writer tier. */
  roleId: string | null;
  user: {
    id: string;
    username: string;
    /** The avatar they picked on the server; absent on older responses, when the fallback seed colour shows. */
    avatarColor?: string | null;
    avatarIcon?: string | null;
  } | null;
}

function clientFor(server: ServerSelect) {
  const client = createKeresAxiosInstance({ baseURL: server.url });
  client.setTokenProvider(authTokenManager);
  client.setActiveServer(server);
  return client;
}

export const storyPermissionApi = {
  /** It throws with `response.status === 403` when the caller is not the story's owner on the server. */
  async getCollaborators(server: ServerSelect, storyId: string): Promise<StoryCollaborator[]> {
    const response = await clientFor(server).get<StoryCollaborator[]>(
      `/story-permissions/story/${storyId}`,
    );
    return response.data;
  },

  async removeCollaborator(
    server: ServerSelect,
    storyId: string,
    targetUserId: string,
  ): Promise<void> {
    await clientFor(server).delete(`/story-permissions/story/${storyId}/user/${targetUserId}`);
  },

  /**
   * The caller gives up their own access to the story. It throws with `response.status === 400` for the
   * owner and 404 for somebody who no longer collaborates.
   */
  async leaveStory(server: ServerSelect, storyId: string): Promise<void> {
    await clientFor(server).delete(`/story-permissions/story/${storyId}/me`);
  },

  /** Owner-only: the story's custom role definitions. Throws 403 for anyone who is not the owner. */
  async listRoles(server: ServerSelect, storyId: string): Promise<StoryRole[]> {
    const response = await clientFor(server).get<StoryRole[]>(
      `/story-permissions/story/${storyId}/roles`,
    );
    return response.data;
  },

  async createRole(
    server: ServerSelect,
    storyId: string,
    name: string,
    grants: StoryRoleGrants,
  ): Promise<StoryRole> {
    const response = await clientFor(server).post<StoryRole>('/story-permissions/roles', {
      storyId,
      name,
      grants,
    });
    return response.data;
  },

  async updateRole(
    server: ServerSelect,
    storyId: string,
    roleId: string,
    changes: { name?: string; grants?: StoryRoleGrants; version?: number },
  ): Promise<StoryRole> {
    const response = await clientFor(server).put<StoryRole>(
      `/story-permissions/story/${storyId}/roles/${roleId}`,
      changes,
    );
    return response.data;
  },

  /** Refused (409) while a collaborator carries the role or a pending invitation offers it. */
  async deleteRole(server: ServerSelect, storyId: string, roleId: string): Promise<void> {
    await clientFor(server).delete(`/story-permissions/story/${storyId}/roles/${roleId}`);
  },

  /**
   * Changes an existing collaborator's role. New collaborators are invited (`StoryInvitationApiService`).
   * `roleId` names the custom role to assign, `null` clears it back to the plain tier, and omitting
   * it leaves the current assignment alone.
   */
  async updateCollaboratorPermission(
    server: ServerSelect,
    storyId: string,
    targetUserId: string,
    permissionType: 'reader' | 'writer',
    roleId?: string | null,
  ): Promise<void> {
    await clientFor(server).post('/story-permissions/', {
      storyId,
      targetUserId,
      permissionType,
      ...(roleId !== undefined ? { roleId } : {}),
    });
  },
};
