import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreatePlotDataSchema, PartialPlotSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { stories } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class PlotSyncHandler extends BaseSyncEntityHandler<
  typeof CreatePlotDataSchema,
  typeof PartialPlotSchema
> {
  entityName = 'Plot';
  constructor() {
    super('id', 'version', CreatePlotDataSchema, PartialPlotSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }
  /** Plots are a linear-story feature; stale offline writes must not recreate them after conversion. */
  private async assertLinear(storyId: string, database: CompatibleDb = db): Promise<void> {
    const story = await database.query.stories.findFirst({
      where: and(eq(stories.id, storyId), eq(stories.isDeleted, false)),
      columns: { type: true },
    });
    if (!story || story.type !== 'linear') {
      throw new SyncConflictError('validation', 'Plots are only available for linear stories.');
    }
  }
  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (_data, { storyId, database = db }) => {
        await this.assertLinear(storyId, database);
      },
      values: (data) => ({ storyId: ctx.storyId, name: data.name, details: data.details }),
    });
  }
  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { storyId, database = db } = ctx;
    await this.assertLinear(storyId, database);
    await super.update(update, currentEntity, ctx);
  }
  async delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.deleteWithReferenceCheck(
      update,
      currentEntity,
      ctx,
      async ({ storyId, database = db }) => {
        await this.assertLinear(storyId, database);
      },
    );
  }
}
