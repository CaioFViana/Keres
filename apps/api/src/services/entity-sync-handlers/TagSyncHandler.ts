import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateTagDataSchema, PartialTagSchema } from '@keres/shared';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { tags } from '@/db/schema';
import { BaseSyncEntityHandler, duplicateOf } from './BaseSyncEntityHandler';

export class TagSyncHandler extends BaseSyncEntityHandler<
  typeof CreateTagDataSchema,
  typeof PartialTagSchema
> {
  entityName = 'Tag';
  readonly naturalKey = ['name'] as const;

  constructor() {
    super('id', 'version', CreateTagDataSchema, PartialTagSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        const existing = await database.query.tags.findFirst({
          where: and(
            eq(tags.storyId, storyId),
            eq(tags.name, data.name),
            eq(tags.isDeleted, false),
          ),
        });
        if (existing) {
          throw duplicateOf(existing, `Conflict: Tag with name "${data.name}" already exists.`);
        }
      },
      duplicateIdCheck: false,
      values: (data) => ({ storyId: ctx.storyId, name: data.name }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedChanges = this.updateSchema.parse(update.changes);

    // If the name is being updated, check for uniqueness within the story
    if (validatedChanges.name && validatedChanges.name !== currentEntity.name) {
      const existingTag = await database.query.tags.findFirst({
        where: and(
          eq(tags.storyId, storyId),
          eq(tags.name, validatedChanges.name),
          eq(tags.isDeleted, false),
          ne(tags.id, update.id!), // Exclude the current tag from the check
        ),
      });

      if (existingTag) {
        throw duplicateOf(
          existingTag,
          `Conflict: Tag with name "${validatedChanges.name}" already exists in story ${storyId}.`,
        );
      }
    }

    // If color, isFavorite, or extraNotes are changed, ensure they are passed to the super.update
    await super.update(update, currentEntity, ctx);
  }
}
