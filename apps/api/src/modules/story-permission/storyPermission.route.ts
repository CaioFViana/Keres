import {
  CreateStoryPermissionSchema,
  CreateStoryRoleSchema,
  StoryAndTargetUserParams,
  StoryAndRoleParams,
  StoryIdParam,
  UpdateStoryRoleSchema,
} from '@keres/shared';
import { Elysia, t } from 'elysia';
import type { JWTPayload } from '@/index';
import { storyPermissionService } from '@/services/stories/StoryPermissionService';
import { storyRoleService } from '@/services/stories/StoryRoleService';
import { AppError } from '@/utils/errors';

/** Shape of a `story_roles` row as returned by the role endpoints. */
const StoryRoleResponseSchema = t.Object({
  id: t.String(),
  storyId: t.String(),
  name: t.String(),
  grants: t.Record(t.String(), t.String()),
  version: t.Number(),
  createdAt: t.String(),
  updatedAt: t.String(),
});

/** Shape of a `story_permissions` row as returned by updateStoryPermission. */
const StoryPermissionResponseSchema = t.Object({
  id: t.String(),
  storyId: t.String(),
  userId: t.String(),
  permissionType: t.String(),
  roleId: t.Union([t.String(), t.Null()]),
  version: t.Number(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  isDeleted: t.Boolean(),
  deletedAt: t.Nullable(t.Date()),
});

/**
 * `StoryPermissionService` throws plain `Error`s for its ownership checks (message starting
 * with "Unauthorized") - without translating those to a real status here, they'd fall through
 * to Elysia's generic 500 fallback, indistinguishable from an actual server fault. Clients
 * (e.g. the "unlink from server" ownership/collaborator gate) need a reliable 403 to tell
 * "you're not the owner" apart from "something broke".
 */
async function withOwnershipCheck<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Unauthorized')) {
      throw new AppError(403, error.message);
    }
    throw error;
  }
}

export const storyPermissionRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)
  .post(
    '/',
    async ({ body, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return withOwnershipCheck(() =>
        storyPermissionService.updateStoryPermission(
          user.userId,
          body.storyId,
          body.targetUserId,
          body.permissionType,
          body.roleId,
        ),
      );
    },
    {
      body: CreateStoryPermissionSchema,
      response: StoryPermissionResponseSchema,
      detail: {
        summary: "Change a collaborator's role",
        description:
          'Allows the story owner to switch an existing collaborator between reader and writer. Access is never created here: new collaborators are invited through /friend/story-invitations and gain access when they accept (409 for somebody who does not collaborate yet). The target user must still be a friend of the owner (403 otherwise).',
        tags: ['Story Permissions'],
      },
    },
  )
  .delete(
    '/story/:storyId/user/:targetUserId',
    async ({ params, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return withOwnershipCheck(() =>
        storyPermissionService.deleteStoryPermission(
          user.userId,
          params.storyId,
          params.targetUserId,
        ),
      );
    },
    {
      params: StoryAndTargetUserParams,
      response: t.Object({ message: t.String() }),
      detail: {
        summary: 'Delete a story permission',
        description:
          'Allows the story owner to revoke an existing story permission for a specific user on a specific story.',
        tags: ['Story Permissions'],
      },
    },
  )
  .delete(
    '/story/:storyId/me',
    async ({ params, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return storyPermissionService.leaveStory(user.userId, params.storyId);
    },
    {
      params: StoryIdParam,
      response: t.Object({ message: t.String() }),
      detail: {
        summary: 'Leave a story you collaborate on',
        description:
          'The caller gives up their own access to a story shared with them. The owner can invite them again later. The owner cannot leave (400) and somebody who does not collaborate gets 404.',
        tags: ['Story Permissions'],
      },
    },
  )
  .get(
    '/story/:storyId',
    async ({ params, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return withOwnershipCheck(() =>
        storyPermissionService.getStoryPermissionsForStory(user.userId, params.storyId),
      );
    },
    {
      params: StoryIdParam,
      response: t.Array(
        t.Composite([
          StoryPermissionResponseSchema,
          t.Object({
            user: t.Object({
              id: t.String(),
              username: t.String(),
              avatarColor: t.Nullable(t.String()),
              avatarIcon: t.Nullable(t.String()),
            }),
          }),
        ]),
      ),
      detail: {
        summary: 'Get all story permissions for a specific story',
        description:
          'Allows the story owner to retrieve a list of all permissions granted for a specific story.',
        tags: ['Story Permissions'],
      },
    },
  )
  .get(
    '/story/:storyId/roles',
    async ({ params, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return storyRoleService.listRoles(user.userId, params.storyId);
    },
    {
      params: StoryIdParam,
      response: t.Array(StoryRoleResponseSchema),
      detail: {
        summary: 'List a story custom roles',
        description:
          'Owner only. The per-story role definitions (entity-type grants) the owner may assign to collaborators.',
        tags: ['Story Permissions'],
      },
    },
  )
  .post(
    '/roles',
    async ({ body, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return storyRoleService.createRole(user.userId, body.storyId, body.name, body.grants);
    },
    {
      body: CreateStoryRoleSchema,
      response: StoryRoleResponseSchema,
      detail: {
        summary: 'Create a custom role for a story',
        description:
          'Owner only. Grants map sync entity types to none|read|write; unknown entity types are refused (400).',
        tags: ['Story Permissions'],
      },
    },
  )
  .put(
    '/story/:storyId/roles/:roleId',
    async ({ params, body, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      return storyRoleService.updateRole(user.userId, params.storyId, params.roleId, body);
    },
    {
      params: StoryAndRoleParams,
      body: UpdateStoryRoleSchema,
      response: StoryRoleResponseSchema,
      detail: {
        summary: 'Update a custom role',
        description:
          'Owner only. Editing grants takes effect on the next sync of every collaborator carrying the role.',
        tags: ['Story Permissions'],
      },
    },
  )
  .delete(
    '/story/:storyId/roles/:roleId',
    async ({ params, user }) => {
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }
      await storyRoleService.deleteRole(user.userId, params.storyId, params.roleId);
      return { message: 'Story role deleted successfully.' };
    },
    {
      params: StoryAndRoleParams,
      response: t.Object({ message: t.String() }),
      detail: {
        summary: 'Delete a custom role',
        description:
          'Owner only. Refused (409) while a collaborator still carries the role; soft-deleted.',
        tags: ['Story Permissions'],
      },
    },
  );
