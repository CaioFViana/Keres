import { relations } from 'drizzle-orm';
import { boolean, integer, table, text, timestamp, timestampNow } from '@/db/schema/columns';
import { stories } from './stories';
import { storyRoles } from './storyRoles';
import { users } from './users';
import { storyPermissionTypeEnum } from '@/db/schema/enums';

export const storyPermissions = table('story_permissions', {
  id: text('id').primaryKey(),
  storyId: text('story_id')
    .notNull()
    .references(() => stories.id),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  permissionType: storyPermissionTypeEnum('permission_type').notNull(),
  // The per-story custom role governing this grant, when the owner assigned one. The tier
  // above stays the legacy degradation for surfaces that only know reader/writer.
  roleId: text('role_id').references(() => storyRoles.id),
  version: integer('version').notNull().default(1),
  createdAt: timestampNow('created_at'),
  updatedAt: timestampNow('updated_at'),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: timestamp('deleted_at'),
});

export const storyPermissionsRelations = relations(storyPermissions, ({ one }) => ({
  story: one(stories, {
    fields: [storyPermissions.storyId],
    references: [stories.id],
  }),
  user: one(users, {
    fields: [storyPermissions.userId],
    references: [users.id],
  }),
}));
