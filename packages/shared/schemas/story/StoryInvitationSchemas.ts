import { z } from 'zod';
import { SharedStoryPermissionTypeEnum } from './StoryPermissionSchemas';
import { UlidSchema } from '../sync/SyncSchemas';

/** An owner inviting a friend to a story; inviting again only changes the offered role. */
export const CreateStoryInvitationSchema = z.object({
  storyId: UlidSchema,
  targetUserId: UlidSchema,
  permissionType: SharedStoryPermissionTypeEnum,
  /** A per-story custom role offered with the invitation; accepting grants it. */
  roleId: UlidSchema.optional(),
});
export type CreateStoryInvitationDto = z.infer<typeof CreateStoryInvitationSchema>;

export const StoryInvitationIdParam = z.object({
  invitationId: UlidSchema,
});

/**
 * An open invitation as either side sees it. Access is only granted when the invitee accepts; until
 * then the story is neither listed nor downloadable for them. Dates are ISO strings on the wire.
 */
export interface StoryInvitation {
  id: string;
  storyId: string;
  storyTitle: string;
  inviterId: string;
  inviterUsername: string;
  inviteeId: string;
  inviteeUsername: string;
  permissionType: z.infer<typeof SharedStoryPermissionTypeEnum>;
  roleId?: string | null;
  createdAt: string;
}

/**
 * A story one friend owns and the other collaborates on: what two friends do together. `ownedByMe` is from
 * the point of view of whoever asked; `permissionType` is the role of the one who does not own it.
 */
export interface SharedStory {
  storyId: string;
  title: string;
  ownedByMe: boolean;
  permissionType: z.infer<typeof SharedStoryPermissionTypeEnum>;
}
