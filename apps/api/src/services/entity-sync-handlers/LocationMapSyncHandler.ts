import type { CreateStoryUpdate } from '@keres/shared';
import { CreateLocationMapDataSchema, PartialLocationMapSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

/**
 * Location maps arriving from a client.
 *
 * `content` is validated as a document. A map may reference a gallery image whose medium is not
 * on this device yet - the map stays valid and the image simply does not render until it is.
 */
export class LocationMapSyncHandler extends BaseSyncEntityHandler<
  typeof CreateLocationMapDataSchema,
  typeof PartialLocationMapSchema
> {
  entityName = 'LocationMap';

  constructor() {
    super('id', 'version', CreateLocationMapDataSchema, PartialLocationMapSchema, {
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
