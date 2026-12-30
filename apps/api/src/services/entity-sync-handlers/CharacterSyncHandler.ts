import type { CreateStoryUpdate } from '@keres/shared';
import { CreateCharacterDataSchema, PartialCharacterSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

export class CharacterSyncHandler extends BaseSyncEntityHandler<
  typeof CreateCharacterDataSchema,
  typeof PartialCharacterSchema
> {
  entityName = 'Character';

  constructor() {
    super('id', 'version', CreateCharacterDataSchema, PartialCharacterSchema, {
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
