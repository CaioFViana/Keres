import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateCharacterSceneDataSchema, PartialCharacterSceneSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters, characterScenes, scenes } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError, duplicateOf } from './BaseSyncEntityHandler';

export class CharacterSceneSyncHandler extends BaseSyncEntityHandler<
  typeof CreateCharacterSceneDataSchema,
  typeof PartialCharacterSceneSchema
> {
  entityName = 'CharacterScene';
  readonly naturalKey = ['characterId', 'sceneId'] as const;

  constructor() {
    super('id', 'version', CreateCharacterSceneDataSchema, PartialCharacterSceneSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    characterId: string,
    sceneId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const characterExists = await database.query.characters.findFirst({
      where: and(
        eq(characters.id, characterId),
        eq(characters.storyId, storyId),
        eq(characters.isDeleted, false),
      ),
    });

    if (!characterExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Character with ID ${characterId} not found, is deleted, or does not belong to story ${storyId}.`,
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
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateRelatedEntities(storyId, data.characterId, data.sceneId, database);

        // Check for uniqueness based on characterId and sceneId
        const existingCharacterScene = await database.query.characterScenes.findFirst({
          where: and(
            eq(characterScenes.characterId, data.characterId),
            eq(characterScenes.sceneId, data.sceneId),
            eq(characterScenes.storyId, storyId),
            eq(characterScenes.isDeleted, false),
          ),
        });
        if (existingCharacterScene) {
          throw duplicateOf(
            existingCharacterScene,
            `Conflict: CharacterScene for Character ID ${data.characterId} and Scene ID ${data.sceneId} already exists and is not deleted.`,
          );
        }
      },
      duplicateIdCheck: false,
      values: (data) => ({
        characterId: data.characterId,
        sceneId: data.sceneId,
        storyId: ctx.storyId,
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

    // If characterId or sceneId are being updated, validate them
    if (validatedChanges.characterId || validatedChanges.sceneId) {
      const newCharacterId = validatedChanges.characterId || currentEntity.characterId;
      const newSceneId = validatedChanges.sceneId || currentEntity.sceneId;
      await this.validateRelatedEntities(storyId, newCharacterId, newSceneId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
