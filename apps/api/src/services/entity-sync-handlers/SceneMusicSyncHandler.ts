import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateSceneMusicDataSchema, PartialSceneMusicSchema } from '@keres/shared';
import { db } from '@/db';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class SceneMusicSyncHandler extends BaseSyncEntityHandler<
  typeof CreateSceneMusicDataSchema,
  typeof PartialSceneMusicSchema
> {
  entityName = 'SceneMusic';

  constructor() {
    super('id', 'version', CreateSceneMusicDataSchema, PartialSceneMusicSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.assertSceneAlive(storyId, data.sceneId, database, 'music');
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
          songId: 'songId' in changes ? changes.songId : current.songId,
          galleryId: 'galleryId' in changes ? changes.galleryId : current.galleryId,
        };
        if ('sceneId' in changes) {
          await this.assertSceneAlive(storyId, String(next.sceneId), database, 'music');
        }
        // Pointing the link at something else sets one target and clears the other in the same change;
        // both at once is ambiguous. Neither is fine: that is a link whose target is gone.
        if (next.songId && next.galleryId) {
          throw new SyncConflictError(
            'validation',
            'Music is a song or a gallery medium, not both.',
          );
        }
      },
    );
  }
}
