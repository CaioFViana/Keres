import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateModeDataSchema, PartialModeSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters } from '@/db/schema';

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
    await this.insertCreatedRow(update, ctx, {
      duplicateFirst: true,
      validate: async (data, { storyId, database = db }) => {
        await this.assertCharacterExists(storyId, data.characterId, database);
      },
      values: (data) => ({
        storyId: ctx.storyId,
        characterId: data.characterId,
        name: data.name,
        modeChanges: data.modeChanges,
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

    if (validatedChanges.characterId !== undefined) {
      await this.assertCharacterExists(storyId, validatedChanges.characterId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
