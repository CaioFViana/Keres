import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateChapterDataSchema, PartialChapterSchema } from '@keres/shared/';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { storyArcs } from '@/db/schema';

export class ChapterSyncHandler extends BaseSyncEntityHandler<
  typeof CreateChapterDataSchema,
  typeof PartialChapterSchema
> {
  entityName = 'Chapter';

  constructor() {
    super('id', 'version', CreateChapterDataSchema, PartialChapterSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        if (data.arcId) {
          await this.assertArcInStory(data.arcId, storyId, database);
        }
      },
      values: (data) => ({ storyId: ctx.storyId, ...data }),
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
        // Moving a chapter to another arc is held to the same check as creating it in one.
        const arcId = changes.arcId;
        if (typeof arcId === 'string' && arcId.length > 0) {
          await this.assertArcInStory(arcId, storyId, database);
        }
      },
    );
  }

  private async assertArcInStory(
    arcId: string,
    storyId: string,
    database: CompatibleDb,
  ): Promise<void> {
    const arc = await database.query.storyArcs.findFirst({
      where: and(
        eq(storyArcs.id, arcId),
        eq(storyArcs.storyId, storyId),
        eq(storyArcs.isDeleted, false),
      ),
    });
    if (!arc) {
      // A missing arc is a reference, like any other: it may be deleted, or still on its way.
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Arc with ID ${arcId} does not belong to story ${storyId}.`,
      );
    }
  }
}
