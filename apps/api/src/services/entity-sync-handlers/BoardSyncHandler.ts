import type { CreateStoryUpdate } from '@keres/shared';
import { CreateBoardDataSchema, PartialBoardSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

/**
 * Boards arriving from a client.
 *
 * `content` is validated as a document. Pins may point at deleted entities (ghosts); that is
 * allowed on purpose so deleting a character cannot corrupt a drawing.
 */
export class BoardSyncHandler extends BaseSyncEntityHandler<
  typeof CreateBoardDataSchema,
  typeof PartialBoardSchema
> {
  entityName = 'Board';

  constructor() {
    super('id', 'version', CreateBoardDataSchema, PartialBoardSchema, {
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
