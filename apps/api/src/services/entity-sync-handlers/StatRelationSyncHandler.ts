import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateStatRelationDataSchema, PartialStatRelationSchema } from '@keres/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters, modes, statRelations, stats } from '@/db/schema';

export class StatRelationSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStatRelationDataSchema,
  typeof PartialStatRelationSchema
> {
  entityName = 'StatRelation';

  constructor() {
    super('id', 'version', CreateStatRelationDataSchema, PartialStatRelationSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateReferences(
    storyId: string,
    characterId: string,
    modeId: string | null,
    statId: string,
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

    const stat = await database.query.stats.findFirst({
      where: and(eq(stats.id, statId), eq(stats.storyId, storyId), eq(stats.isDeleted, false)),
    });
    if (!stat) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Stat with ID ${statId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    if (modeId) {
      const mode = await database.query.modes.findFirst({
        where: and(eq(modes.id, modeId), eq(modes.storyId, storyId), eq(modes.isDeleted, false)),
      });
      if (!mode) {
        throw new SyncConflictError(
          'referenced_entity_deleted',
          `Validation Error: Mode with ID ${modeId} not found, is deleted, or does not belong to story ${storyId}.`,
        );
      }
      // A mode belongs to a character; a value cannot cross the two.
      if (mode.characterId !== characterId) {
        throw new SyncConflictError(
          'validation',
          `Validation Error: Mode ${modeId} does not belong to character ${characterId}.`,
        );
      }
    }
  }

  /** Two values for the same (character, mode, stat) would make reads order-dependent. */
  private async assertNoDuplicateValue(
    storyId: string,
    characterId: string,
    modeId: string | null,
    statId: string,
    excludeId?: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const duplicate = await database.query.statRelations.findFirst({
      where: and(
        eq(statRelations.storyId, storyId),
        eq(statRelations.characterId, characterId),
        modeId === null ? isNull(statRelations.modeId) : eq(statRelations.modeId, modeId),
        eq(statRelations.statId, statId),
        eq(statRelations.isDeleted, false),
        ...(excludeId ? [ne(statRelations.id, excludeId)] : []),
      ),
    });

    if (duplicate) {
      throw new SyncConflictError(
        'validation',
        `Validation Error: character ${characterId} already has a value for stat ${statId} in this mode.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      duplicateFirst: true,
      validate: async (data, { storyId, database = db }) => {
        await this.validateReferences(
          storyId,
          data.characterId,
          data.modeId,
          data.statId,
          database,
        );
        await this.assertNoDuplicateValue(
          storyId,
          data.characterId,
          data.modeId,
          data.statId,
          undefined,
          database,
        );
      },
      values: (data) => ({
        storyId: ctx.storyId,
        characterId: data.characterId,
        modeId: data.modeId,
        statId: data.statId,
        value: data.value,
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
        const touchesKey =
          changes.characterId !== undefined ||
          changes.modeId !== undefined ||
          changes.statId !== undefined;

        if (touchesKey) {
          const characterId = changes.characterId ?? currentEntity.characterId;
          const modeId = changes.modeId !== undefined ? changes.modeId : currentEntity.modeId;
          const statId = changes.statId ?? currentEntity.statId;

          await this.validateReferences(storyId, characterId, modeId, statId, database);
          await this.assertNoDuplicateValue(
            storyId,
            characterId,
            modeId,
            statId,
            update.id!,
            database,
          );
        }
      },
    );
  }
}
