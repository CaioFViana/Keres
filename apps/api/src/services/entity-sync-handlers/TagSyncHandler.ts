import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateTagDataSchema, PartialTagSchema } from '@keres/shared';
import { db } from '@/db';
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
        const existing = await this.findLiveTwin(
          storyId,
          { id: update.id!, version: 1, name: data.name },
          database,
        );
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
    await this.updateWithReferenceCheck(
      update,
      currentEntity,
      ctx,
      async (changes, { storyId, database = db }) => {
        // If the name is being updated, check for uniqueness within the story
        if (changes.name && changes.name !== currentEntity.name) {
          const existingTag = await this.findLiveTwin(
            storyId,
            { id: update.id!, version: 1, name: changes.name },
            database,
          );
          if (existingTag) {
            throw duplicateOf(
              existingTag,
              `Conflict: Tag with name "${changes.name}" already exists in story ${storyId}.`,
            );
          }
        }
      },
    );
  }
}
