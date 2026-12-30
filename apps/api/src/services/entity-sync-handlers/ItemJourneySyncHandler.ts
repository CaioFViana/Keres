import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateItemJourneyDataSchema, PartialItemJourneySchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters, items, scenes } from '@/db/schema';

export class ItemJourneySyncHandler extends BaseSyncEntityHandler<
  typeof CreateItemJourneyDataSchema,
  typeof PartialItemJourneySchema
> {
  entityName = 'ItemJourney';

  constructor() {
    super('id', 'version', CreateItemJourneyDataSchema, PartialItemJourneySchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    itemId: string,
    sceneId: string,
    newCharacterOwnerId: string | null,
    database: CompatibleDb = db,
  ): Promise<void> {
    const itemExists = await database.query.items.findFirst({
      where: and(eq(items.id, itemId), eq(items.storyId, storyId), eq(items.isDeleted, false)),
    });
    if (!itemExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Item with ID ${itemId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    const sceneExists = await database.query.scenes.findFirst({
      where: and(eq(scenes.id, sceneId), eq(scenes.storyId, storyId), eq(scenes.isDeleted, false)),
    });
    if (!sceneExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Scene with ID ${sceneId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    if (newCharacterOwnerId) {
      const characterExists = await database.query.characters.findFirst({
        where: and(
          eq(characters.id, newCharacterOwnerId),
          eq(characters.storyId, storyId),
          eq(characters.isDeleted, false),
        ),
      });
      if (!characterExists) {
        throw new SyncConflictError(
          'referenced_entity_deleted',
          `Validation Error: Character with ID ${newCharacterOwnerId} not found, is deleted, or does not belong to story ${storyId}.`,
        );
      }
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateRelatedEntities(
          storyId,
          data.itemId,
          data.sceneId,
          data.newCharacterOwnerId,
          database,
        );
      },
      values: (data) => ({
        storyId: ctx.storyId,
        itemId: data.itemId,
        sceneId: data.sceneId,
        newCharacterOwnerId: data.newCharacterOwnerId,
        newState: data.newState,
        extraNotes: data.extraNotes,
      }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.updateWithReferenceCheck(
      update,
      currentEntity,
      ctx,
      async (changes, { storyId, database = db }) => {
        const newItemId = changes.itemId ?? currentEntity.itemId;
        const newSceneId = changes.sceneId ?? currentEntity.sceneId;
        const newCharacterOwnerId =
          changes.newCharacterOwnerId ?? currentEntity.newCharacterOwnerId;

        // Validate related entities if any foreign key is being updated
        if (
          changes.itemId !== undefined ||
          changes.sceneId !== undefined ||
          changes.newCharacterOwnerId !== undefined
        ) {
          await this.validateRelatedEntities(
            storyId,
            newItemId,
            newSceneId,
            newCharacterOwnerId,
            database,
          );
        }
      },
    );
  }
}
