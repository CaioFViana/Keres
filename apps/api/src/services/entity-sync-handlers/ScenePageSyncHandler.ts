import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateScenePageDataSchema, PartialScenePageSchema } from '@keres/shared';
import { db } from '@/db';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class ScenePageSyncHandler extends BaseSyncEntityHandler<
  typeof CreateScenePageDataSchema,
  typeof PartialScenePageSchema
> {
  entityName = 'ScenePage';

  constructor() {
    super('id', 'version', CreateScenePageDataSchema, PartialScenePageSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.assertSceneAlive(storyId, data.sceneId, database, 'page');
      },
      values: (data) => ({ storyId: ctx.storyId, ...data }),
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
        const next = {
          sceneId: 'sceneId' in changes ? changes.sceneId : current.sceneId,
          sketchId: 'sketchId' in changes ? changes.sketchId : current.sketchId,
          galleryId: 'galleryId' in changes ? changes.galleryId : current.galleryId,
        };
        if ('sceneId' in changes) {
          await this.assertSceneAlive(storyId, String(next.sceneId), database, 'page');
        }
        // Replacing the image sets one and clears the other in the same change; both at once is
        // ambiguous. Neither is fine: that is a page whose image is gone.
        if (next.sketchId && next.galleryId) {
          throw new SyncConflictError(
            'validation',
            'A page shows a sketch or a gallery medium, not both.',
          );
        }
      },
    );
  }
}
