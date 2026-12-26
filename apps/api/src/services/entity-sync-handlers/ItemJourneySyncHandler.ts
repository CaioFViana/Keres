import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { duplicateOf, BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type {
  CreateItemJourneyDataType,
  CreateStoryUpdate,
  DeleteStoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import { CreateItemJourneyDataSchema, PartialItemJourneySchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters, itemJourneys, items, scenes } from '@/db/schema';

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
    const { storyId, database = db } = ctx;
    const validatedData: CreateItemJourneyDataType = this.createSchema.parse(update.data);

    await this.validateRelatedEntities(
      storyId,
      validatedData.itemId,
      validatedData.sceneId,
      validatedData.newCharacterOwnerId,
      database,
    );

    const currentItemJourney = await this.findById(update.id!, database);
    if (currentItemJourney) {
      throw duplicateOf(
        currentItemJourney,
        `Conflict: ItemJourney with ID ${update.id} already exists.`,
      );
    }

    await database.insert(itemJourneys).values({
      id: update.id!,
      storyId: storyId,
      itemId: validatedData.itemId,
      sceneId: validatedData.sceneId,
      newCharacterOwnerId: validatedData.newCharacterOwnerId,
      newState: validatedData.newState,
      extraNotes: validatedData.extraNotes,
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

    const newItemId = validatedChanges.itemId ?? currentEntity.itemId;
    const newSceneId = validatedChanges.sceneId ?? currentEntity.sceneId;
    const newCharacterOwnerId =
      validatedChanges.newCharacterOwnerId ?? currentEntity.newCharacterOwnerId;

    // Validate related entities if any foreign key is being updated
    if (
      validatedChanges.itemId !== undefined ||
      validatedChanges.sceneId !== undefined ||
      validatedChanges.newCharacterOwnerId !== undefined
    ) {
      await this.validateRelatedEntities(
        storyId,
        newItemId,
        newSceneId,
        newCharacterOwnerId,
        database,
      );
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
