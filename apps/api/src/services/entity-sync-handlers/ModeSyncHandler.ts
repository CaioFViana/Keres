import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { duplicateOf, BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateModeDataType, CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateModeDataSchema, PartialModeSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters, modes } from '@/db/schema';

export class ModeSyncHandler extends BaseSyncEntityHandler<
  typeof CreateModeDataSchema,
  typeof PartialModeSchema
> {
  entityName = 'Mode';

  constructor() {
    super('id', 'version', CreateModeDataSchema, PartialModeSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async assertCharacterExists(
    storyId: string,
    characterId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const character = await database.query.characters.findFirst({
      where: and(
        eq(characters.id, characterId),
        eq(characters.storyId, storyId),
        eq(characters.isDeleted, false),
      ),
    });
    if (!character) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Character with ID ${characterId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedData: CreateModeDataType = this.createSchema.parse(update.data);

    const existing = await this.findById(update.id!, database);
    if (existing) {
      throw duplicateOf(existing, `Conflict: Mode with ID ${update.id} already exists.`);
    }

    await this.assertCharacterExists(storyId, validatedData.characterId, database);

    await database.insert(modes).values({
      id: update.id!,
      storyId,
      characterId: validatedData.characterId,
      name: validatedData.name,
      modeChanges: validatedData.modeChanges,
      order: validatedData.order,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 1,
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

    if (validatedChanges.characterId !== undefined) {
      await this.assertCharacterExists(storyId, validatedChanges.characterId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
