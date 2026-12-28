import { relations } from 'drizzle-orm';
import type { StoryRoleGrants } from '@keres/shared';
import {
  boolean,
  index,
  integer,
  json,
  table,
  text,
  timestamp,
  timestampNow,
} from '@/db/schema/columns';
import { stories } from './stories';

/**
 * A per-story custom role: entity-type grants an owner defines once and assigns to
 * collaborators through `story_permissions.roleId` (or an invitation). Grants are data, not
 * code — keys are sync entity types, values are `none|read|write`, validated against the sync
 * registry at write time. Soft-deleted like permissions: rows referenced by a live permission
 * cannot be deleted (the service refuses), and a tombstone never resolves to grants.
 */
export const storyRoles = table(
  'story_roles',
  {
    id: text('id').primaryKey(),
    storyId: text('story_id')
      .notNull()
      .references(() => stories.id),
    name: text('name').notNull(),
    grants: json('grants').$type<StoryRoleGrants>().notNull(),
    version: integer('version').notNull().default(1),
    isDeleted: boolean('is_deleted').notNull().default(false),
    createdAt: timestampNow('created_at'),
    updatedAt: timestampNow('updated_at'),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => ({
    storyIdx: index('story_roles_story_idx').on(table.storyId),
  }),
);

export const storyRolesRelations = relations(storyRoles, ({ one }) => ({
  story: one(stories, { fields: [storyRoles.storyId], references: [stories.id] }),
}));
