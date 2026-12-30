import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { ChoiceCheckGroupType, CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateChoiceCheckGroupDataSchema, PartialChoiceCheckGroupSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { choices } from '@/db/schema';

export class ChoiceCheckGroupSyncHandler extends BaseSyncEntityHandler<
  typeof CreateChoiceCheckGroupDataSchema,
  typeof PartialChoiceCheckGroupSchema
> {
  entityName = 'ChoiceCheckGroup';

  constructor() {
    super('id', 'version', CreateChoiceCheckGroupDataSchema, PartialChoiceCheckGroupSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    choiceId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const choiceExists = await database.query.choices.findFirst({
      where: and(
        eq(choices.id, choiceId),
        eq(choices.storyId, storyId),
        eq(choices.isDeleted, false),
      ),
    });
    if (!choiceExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Choice with ID ${choiceId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateRelatedEntities(storyId, data.choiceId, database);
      },
      values: (data) => ({
        storyId: ctx.storyId,
        choiceId: data.choiceId,
        combinator: data.combinator,
        order: data.order,
      }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedChanges = this.updateSchema.parse(update.changes);

    if (validatedChanges.choiceId !== undefined) {
      const newChoiceId: ChoiceCheckGroupType['choiceId'] =
        validatedChanges.choiceId ?? currentEntity.choiceId;
      await this.validateRelatedEntities(storyId, newChoiceId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
