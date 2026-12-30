import type { CreateStoryUpdate } from '@keres/shared';
import { CreateSongDataSchema, PartialSongSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

/**
 * Songs arriving from a client. The text fields are validated against the limits real songs fit in;
 * a change names the fields it touches, so lyrics and melody edited on two devices do not collide.
 */
export class SongSyncHandler extends BaseSyncEntityHandler<
  typeof CreateSongDataSchema,
  typeof PartialSongSchema
> {
  entityName = 'Song';

  constructor() {
    super('id', 'version', CreateSongDataSchema, PartialSongSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      values: (data) => ({ storyId: ctx.storyId, ...data }),
    });
  }
}
