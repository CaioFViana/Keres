import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateChoiceCheckDataSchema, PartialChoiceCheckSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { choiceCheckGroups, scenes } from '@/db/schema';

export class ChoiceCheckSyncHandler extends BaseSyncEntityHandler<
  typeof CreateChoiceCheckDataSchema,
  typeof PartialChoiceCheckSchema
> {
  entityName = 'ChoiceCheck';

  constructor() {
    super('id', 'version', CreateChoiceCheckDataSchema, PartialChoiceCheckSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    groupId: string,
    sceneId: string | null,
    itemId: string | null,
    database: CompatibleDb = db,
  ): Promise<void> {
    const groupExists = await database.query.choiceCheckGroups.findFirst({
      where: and(
        eq(choiceCheckGroups.id, groupId),
        eq(choiceCheckGroups.storyId, storyId),
        eq(choiceCheckGroups.isDeleted, false),
      ),
    });
    if (!groupExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: ChoiceCheckGroup with ID ${groupId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    if (sceneId) {
      const sceneExists = await database.query.scenes.findFirst({
        where: and(
          eq(scenes.id, sceneId),
          eq(scenes.storyId, storyId),
          eq(scenes.isDeleted, false),
        ),
      });
      if (!sceneExists) {
        throw new SyncConflictError(
          'referenced_entity_deleted',
          `Validation Error: Scene with ID ${sceneId} not found, is deleted, or does not belong to story ${storyId}.`,
        );
      }
    }

    if (itemId) {
      await this.assertItemInStory(storyId, itemId, database);
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateRelatedEntities(
          storyId,
          data.groupId,
          data.sceneId,
          data.itemId,
          database,
        );
      },
      values: (data) => ({
        storyId: ctx.storyId,
        groupId: data.groupId,
        mode: data.mode,
        type: data.type,
        order: data.order,
        sceneId: data.sceneId,
        minVisits: data.minVisits,
        itemId: data.itemId,
        itemPresence: data.itemPresence,
        triggerName: data.triggerName,
        triggerState: data.triggerState,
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

    const newGroupId = validatedChanges.groupId ?? currentEntity.groupId;
    const newSceneId =
      validatedChanges.sceneId !== undefined ? validatedChanges.sceneId : currentEntity.sceneId;
    const newItemId =
      validatedChanges.itemId !== undefined ? validatedChanges.itemId : currentEntity.itemId;

    if (
      validatedChanges.groupId !== undefined ||
      validatedChanges.sceneId !== undefined ||
      validatedChanges.itemId !== undefined
    ) {
      await this.validateRelatedEntities(storyId, newGroupId, newSceneId, newItemId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
