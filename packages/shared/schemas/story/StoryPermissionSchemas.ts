import { z } from 'zod';
import { UlidSchema } from '../sync/SyncSchemas';

export const SharedStoryPermissionTypeEnum = z.enum(['reader', 'writer']);

/**
 * The caller's effective access level for a story, combining implicit ownership (no
 * `story_permissions` row needed) with the explicit reader/writer grants above.
 */
export const EffectiveStoryRoleEnum = z.enum(['owner', 'writer', 'reader']);
export type EffectiveStoryRole = z.infer<typeof EffectiveStoryRoleEnum>;

export const CreateStoryPermissionSchema = z.object({
  storyId: UlidSchema,
  targetUserId: UlidSchema,
  permissionType: SharedStoryPermissionTypeEnum,
  /** A per-story custom role (`story_roles`); when set, its grants govern over the tier. `null` clears it back to the plain tier. */
  roleId: UlidSchema.nullable().optional(),
});

export const UpdateStoryPermissionSchema = z.object({
  permissionType: SharedStoryPermissionTypeEnum,
  roleId: UlidSchema.nullable().optional(),
});

export const StoryPermissionIdParam = z.object({
  permissionId: UlidSchema,
});

export const StoryIdParam = z.object({
  storyId: UlidSchema,
});

export const StoryAndTargetUserParams = z.object({
  storyId: UlidSchema,
  targetUserId: UlidSchema,
});

export type CreateStoryPermissionDto = z.infer<typeof CreateStoryPermissionSchema>;
export type UpdateStoryPermissionDto = z.infer<typeof UpdateStoryPermissionSchema>;
