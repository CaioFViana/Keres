import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateRouteDataSchema, PartialRouteSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { stories } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class RouteSyncHandler extends BaseSyncEntityHandler<
  typeof CreateRouteDataSchema,
  typeof PartialRouteSchema
> {
  entityName = 'Route';
  constructor() {
    super('id', 'version', CreateRouteDataSchema, PartialRouteSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }
  private async assertBranching(storyId: string, database: CompatibleDb = db) {
    const story = await database.query.stories.findFirst({
      where: and(eq(stories.id, storyId), eq(stories.isDeleted, false)),
    });
    if (!story || story.type !== 'branching')
      throw new SyncConflictError('validation', 'Routes are only available for branching stories.');
  }
  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (_data, { storyId, database = db }) => {
        await this.assertBranching(storyId, database);
      },
      values: (data) => ({ storyId: ctx.storyId, name: data.name, details: data.details }),
    });
  }
  async update(
    update: UpdateStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ) {
    const { storyId, database = db } = ctx;
    await this.assertBranching(storyId, database);
    await super.update(update, current, ctx);
  }
  async delete(
    update: DeleteStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.deleteWithReferenceCheck(
      update,
      current,
      ctx,
      async ({ storyId, database = db }) => {
        await this.assertBranching(storyId, database);
      },
    );
  }
}
