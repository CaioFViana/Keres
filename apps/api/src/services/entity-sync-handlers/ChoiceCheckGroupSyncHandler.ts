import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { duplicateOf, BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type {
  ChoiceCheckGroupType,
  CreateStoryUpdate,
  DeleteStoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import { CreateChoiceCheckGroupDataSchema, PartialChoiceCheckGroupSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { choiceCheckGroups, choices } from '@/db/schema';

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
    const { storyId, database = db } = ctx;
    const validatedData = this.createSchema.parse(update.data);

    await this.validateRelatedEntities(storyId, validatedData.choiceId, database);

    const currentGroup = await this.findById(update.id!, database);
    if (currentGroup) {
      throw duplicateOf(
        currentGroup,
        `Conflict: ChoiceCheckGroup with ID ${update.id} already exists.`,
      );
    }

    await database.insert(choiceCheckGroups).values({
      id: update.id!,
      storyId: storyId,
      choiceId: validatedData.choiceId,
      combinator: validatedData.combinator,
      order: validatedData.order,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      isDeleted: false,
      deletedAt: null,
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

  async delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await super.delete(update, currentEntity, ctx);
  }
}
