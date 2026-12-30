import type { CreateStoryUpdate } from '@keres/shared';
import { CreateStoryCalendarDataSchema, PartialStoryCalendarSchema } from '@keres/shared';
import { BaseSyncEntityHandler, type SyncWriteContext } from './BaseSyncEntityHandler';

/**
 * A story's calendars.
 *
 * There is nothing to validate against other rows: a calendar references no other entity, and two
 * of them are two ways of reading the same time rather than a disagreement. Even `isPrimary` is not
 * enforced here - the reader picks deterministically when a merge leaves two, which is the only
 * behaviour that cannot lose an edit.
 */
export class StoryCalendarSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStoryCalendarDataSchema,
  typeof PartialStoryCalendarSchema
> {
  entityName = 'StoryCalendar';

  constructor() {
    super('id', 'version', CreateStoryCalendarDataSchema, PartialStoryCalendarSchema, {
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
