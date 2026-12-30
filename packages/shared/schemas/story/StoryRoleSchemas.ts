import { z } from 'zod';
import { UlidSchema } from '../sync/SyncSchemas';

/**
 * A per-story custom role: what one collaborator may do, entity type by entity type.
 * `none` hides the type entirely, `read` allows pulls but no pushes, `write` allows both
 * (handler-level owner-only rules still win, as they do for writers today). A type absent
 * from the grants reads as visible and does not write — the secure default for content,
 * the permissive one for reading, matching what membership has always meant.
 */
export const StoryRoleGrantEnum = z.enum(['none', 'read', 'write']);
export type StoryRoleGrant = z.infer<typeof StoryRoleGrantEnum>;

export const StoryRoleGrantsSchema = z.record(z.string(), StoryRoleGrantEnum);
export type StoryRoleGrants = z.infer<typeof StoryRoleGrantsSchema>;

export const CreateStoryRoleSchema = z.object({
  storyId: UlidSchema,
  name: z.string().trim().min(1).max(80),
  grants: StoryRoleGrantsSchema,
});
export type CreateStoryRoleDto = z.infer<typeof CreateStoryRoleSchema>;

export const UpdateStoryRoleSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  grants: StoryRoleGrantsSchema.optional(),
  /** Optimistic-concurrency guard: the version the editor loaded; a mismatch is a 409. */
  version: z.number().int().positive().optional(),
});
export type UpdateStoryRoleDto = z.infer<typeof UpdateStoryRoleSchema>;

export const StoryRoleIdParam = z.object({
  roleId: UlidSchema,
});

/** Both route params of a role endpoint, as one schema (Elysia params take a single schema). */
export const StoryAndRoleParams = z.object({
  storyId: UlidSchema,
  roleId: UlidSchema,
});

/** A custom role as the API returns it. Dates are ISO strings on the wire. */
export interface StoryRole {
  id: string;
  storyId: string;
  name: string;
  grants: StoryRoleGrants;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * The capability snapshot a pull carries for a v7 client: the same grants the server enforces,
 * mirrored locally so screens and services can gate before anything reaches the server. The
 * server stays authoritative — a stale snapshot only degrades to refused pushes, never access.
 */
export const StoryCapabilitiesSchema = z.object({
  role: z.string(),
  /** Display name of a custom role (`role` is `custom:<id>`); absent on tiers and older servers. */
  roleName: z.string().optional(),
  epoch: z.number().int().nonnegative(),
  read: z.record(
    z.string(),
    z.union([z.literal('all'), z.literal('own'), z.literal('none'), z.array(z.string())]),
  ),
  write: z.record(z.string(), z.boolean()),
});
export type StoryCapabilities = z.infer<typeof StoryCapabilitiesSchema>;
