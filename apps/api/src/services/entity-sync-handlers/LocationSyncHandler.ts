import type { CreateStoryUpdate } from '@keres/shared';
import { CreateLocationDataSchema, PartialLocationSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

export class LocationSyncHandler extends BaseSyncEntityHandler<
  typeof CreateLocationDataSchema,
  typeof PartialLocationSchema
> {
  entityName = 'Location';

  constructor() {
    super('id', 'version', CreateLocationDataSchema, PartialLocationSchema, {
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
