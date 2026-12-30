import type { CreateStoryUpdate } from '@keres/shared';
import { CreateSketchDataSchema, PartialSketchSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

/**
 * Sketches arriving from a client.
 *
 * `content` is validated as a document. The cover gallery link may point at a deleted
 * gallery row; that is allowed on purpose so deleting a snapshot cannot corrupt a drawing.
 */
export class SketchSyncHandler extends BaseSyncEntityHandler<
  typeof CreateSketchDataSchema,
  typeof PartialSketchSchema
> {
  entityName = 'Sketch';

  constructor() {
    super('id', 'version', CreateSketchDataSchema, PartialSketchSchema, {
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
