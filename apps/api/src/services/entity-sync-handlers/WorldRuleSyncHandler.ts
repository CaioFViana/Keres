import type { CreateStoryUpdate } from '@keres/shared';
import { CreateWorldRuleDataSchema, PartialWorldRuleSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

export class WorldRuleSyncHandler extends BaseSyncEntityHandler<
  typeof CreateWorldRuleDataSchema,
  typeof PartialWorldRuleSchema
> {
  entityName = 'WorldRule';

  constructor() {
    super('id', 'version', CreateWorldRuleDataSchema, PartialWorldRuleSchema, {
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

  // `update` and `delete` come from the base class on purpose. There used to be an override here that
  // only repeated what the base does, but without `checkVersionConflict`, without the
  // `deleted_on_server` check and without honouring the client's `operationTime` - the result was that a
  // concurrent edit on this entity produced no conflict at all and, when the `where version = ...` clause
  // did not match, the user's edit vanished with no error and no warning.
}
