import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateEffectDataSchema, PartialEffectSchema } from '@keres/shared';
import { db, type CompatibleDb } from '@/db';

export class EffectSyncHandler extends BaseSyncEntityHandler<
  typeof CreateEffectDataSchema,
  typeof PartialEffectSchema
> {
  entityName = 'Effect';

  constructor() {
    super('id', 'version', CreateEffectDataSchema, PartialEffectSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    itemId: string | null,
    database: CompatibleDb = db,
  ): Promise<void> {
    if (itemId) {
      await this.assertItemInStory(storyId, itemId, database);
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateRelatedEntities(storyId, data.itemId, database);
        // Polymorphic (Scene or Choice), so no foreign key holds it to this story.
        await this.assertEntityInStory(data.entityType, data.entityId, storyId, database);
      },
      values: (data) => ({
        storyId: ctx.storyId,
        entityType: data.entityType,
        entityId: data.entityId,
        effectType: data.effectType,
        itemId: data.itemId,
        triggerName: data.triggerName,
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

    if (validatedChanges.itemId !== undefined) {
      await this.validateRelatedEntities(storyId, validatedChanges.itemId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
