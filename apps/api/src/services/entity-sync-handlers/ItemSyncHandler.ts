import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateItemDataSchema, PartialItemSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class ItemSyncHandler extends BaseSyncEntityHandler<
  typeof CreateItemDataSchema,
  typeof PartialItemSchema
> {
  entityName = 'Item';

  constructor() {
    super('id', 'version', CreateItemDataSchema, PartialItemSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateCharacterOwner(
    storyId: string,
    characterOwnerId: string | null,
    database: CompatibleDb = db,
  ): Promise<void> {
    if (characterOwnerId) {
      const characterExists = await database.query.characters.findFirst({
        where: and(
          eq(characters.id, characterOwnerId),
          eq(characters.storyId, storyId),
          eq(characters.isDeleted, false),
        ),
      });
      if (!characterExists) {
        throw new SyncConflictError(
          'referenced_entity_deleted',
          `Validation Error: Character with ID ${characterOwnerId} not found, is deleted, or does not belong to story ${storyId}.`,
        );
      }
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validateCharacterOwner(storyId, data.characterOwnerId, database);
      },
      duplicateIdCheck: false,
      values: (data) => ({
        storyId: ctx.storyId,
        characterOwnerId: data.characterOwnerId,
        name: data.name,
        category: data.category,
        description: data.description,
        initialState: data.initialState,
        isFavorite: data.isFavorite,
        extraNotes: data.extraNotes,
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

    // Validate characterOwnerId if it's being updated
    if (validatedChanges.characterOwnerId !== undefined) {
      await this.validateCharacterOwner(storyId, validatedChanges.characterOwnerId, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
