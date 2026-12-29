import { z } from 'zod';

export const SharedStoryPermissionTypeEnum = z.enum(['reader', 'writer']);

/**
 * The caller's effective access level for a story, combining implicit ownership (no
 * `story_permissions` row needed) with the explicit reader/writer grants above.
 */
export const EffectiveStoryRoleEnum = z.enum(['owner', 'writer', 'reader']);
export type EffectiveStoryRole = z.infer<typeof EffectiveStoryRoleEnum>;

export const CreateStoryPermissionSchema = z.object({
  storyId: z.string().ulid(),
  targetUserId: z.string().ulid(),
  permissionType: SharedStoryPermissionTypeEnum,
  /** A per-story custom role (`story_roles`); when set, its grants govern over the tier. `null` clears it back to the plain tier. */
  roleId: z.string().ulid().nullable().optional(),
});

export const UpdateStoryPermissionSchema = z.object({
  permissionType: SharedStoryPermissionTypeEnum,
  roleId: z.string().ulid().nullable().optional(),
});

export const StoryPermissionIdParam = z.object({
  permissionId: z.string().ulid(),
});

export const StoryIdParam = z.object({
  storyId: z.string().ulid(),
});

export const StoryAndTargetUserParams = z.object({
  storyId: z.string().ulid(),
  targetUserId: z.string().ulid(),
});

export type CreateStoryPermissionDto = z.infer<typeof CreateStoryPermissionSchema>;
export type UpdateStoryPermissionDto = z.infer<typeof UpdateStoryPermissionSchema>;
