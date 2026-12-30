import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type {
  CreatePlotSceneDataType,
  CreateStoryUpdate,
  DeleteStoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import { CreatePlotSceneDataSchema, PartialPlotSceneSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { plots, plotScenes, scenes, stories } from '@/db/schema';
import { BaseSyncEntityHandler, duplicateOf, SyncConflictError } from './BaseSyncEntityHandler';

export class PlotSceneSyncHandler extends BaseSyncEntityHandler<
  typeof CreatePlotSceneDataSchema,
  typeof PartialPlotSceneSchema
> {
  entityName = 'PlotScene';
  readonly naturalKey = ['plotId', 'sceneId'] as const;
  constructor() {
    super('id', 'version', CreatePlotSceneDataSchema, PartialPlotSceneSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }
  private async validate(
    storyId: string,
    plotId: string,
    sceneId: string,
    database: CompatibleDb = db,
  ) {
    const [story, plot, scene] = await Promise.all([
      database.query.stories.findFirst({
        where: and(eq(stories.id, storyId), eq(stories.isDeleted, false)),
      }),
      database.query.plots.findFirst({
        where: and(eq(plots.id, plotId), eq(plots.storyId, storyId), eq(plots.isDeleted, false)),
      }),
      database.query.scenes.findFirst({
        where: and(
          eq(scenes.id, sceneId),
          eq(scenes.storyId, storyId),
          eq(scenes.isDeleted, false),
        ),
      }),
    ]);
    if (!story)
      throw new SyncConflictError('referenced_entity_deleted', 'Story is no longer active.');
    if (story.type !== 'linear')
      throw new SyncConflictError('validation', 'Plots are only available for linear stories.');
    if (!plot || !scene)
      throw new SyncConflictError(
        'referenced_entity_deleted',
        'Plot and scene must belong to the active story.',
      );
  }
  async create(
    update: CreateStoryUpdate,
    { storyId, database = db }: SyncWriteContext,
  ): Promise<void> {
    const data: CreatePlotSceneDataType = this.createSchema.parse(update.data);
    await this.validate(storyId, data.plotId, data.sceneId, database);
    const duplicate = await database.query.plotScenes.findFirst({
      where: and(
        eq(plotScenes.storyId, storyId),
        eq(plotScenes.plotId, data.plotId),
        eq(plotScenes.sceneId, data.sceneId),
        eq(plotScenes.isDeleted, false),
      ),
    });
    if (duplicate)
      throw duplicateOf(duplicate, 'Conflict: this scene is already part of the plot.');
    const existing = await this.findById(update.id!, database);
    if (existing) {
      throw duplicateOf(existing, `Conflict: PlotScene with ID ${update.id} already exists.`);
    }
    await database.insert(plotScenes).values({
      id: update.id!,
      storyId,
      plotId: data.plotId,
      sceneId: data.sceneId,
      note: data.note,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      isDeleted: false,
      deletedAt: null,
    });
  }
  async update(
    update: UpdateStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.updateWithReferenceCheck(
      update,
      current,
      ctx,
      async (changes, { storyId, database = db }) => {
        await this.validate(
          storyId,
          changes.plotId ?? current.plotId,
          changes.sceneId ?? current.sceneId,
          database,
        );
      },
    );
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
        await this.validate(storyId, current.plotId, current.sceneId, database);
      },
    );
  }
}
