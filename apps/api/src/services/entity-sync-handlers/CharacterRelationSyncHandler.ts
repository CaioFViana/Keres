import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import {
  CreateCharacterRelationDataSchema,
  PartialCharacterRelationSchema,
  sortIdPair,
} from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { characters } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError, duplicateOf } from './BaseSyncEntityHandler';

export class CharacterRelationSyncHandler extends BaseSyncEntityHandler<
  typeof CreateCharacterRelationDataSchema,
  typeof PartialCharacterRelationSchema
> {
  entityName = 'CharacterRelation';
  readonly naturalKey = ['character1Id', 'character2Id'] as const;

  constructor() {
    super('id', 'version', CreateCharacterRelationDataSchema, PartialCharacterRelationSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(
    storyId: string,
    character1Id: string,
    character2Id: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    if (character1Id === character2Id) {
      throw new SyncConflictError(
        'validation',
        'Validation Error: character1Id and character2Id cannot be identical.',
      );
    }

    const char1Exists = await database.query.characters.findFirst({
      where: and(
        eq(characters.id, character1Id),
        eq(characters.storyId, storyId),
        eq(characters.isDeleted, false),
      ),
    });
    if (!char1Exists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Character 1 with ID ${character1Id} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    const char2Exists = await database.query.characters.findFirst({
      where: and(
        eq(characters.id, character2Id),
        eq(characters.storyId, storyId),
        eq(characters.isDeleted, false),
      ),
    });
    if (!char2Exists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Character 2 with ID ${character2Id} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        // Sort character IDs to ensure consistent storage and uniqueness checks
        const [sortedChar1Id, sortedChar2Id] = sortIdPair(data.character1Id, data.character2Id);
        await this.validateRelatedEntities(storyId, sortedChar1Id, sortedChar2Id, database);
        const existingRelation = await this.findLiveTwin(
          storyId,
          { id: update.id!, version: 1, character1Id: sortedChar1Id, character2Id: sortedChar2Id },
          database,
        );
        if (existingRelation) {
          throw duplicateOf(
            existingRelation,
            `Conflict: CharacterRelation between ${sortedChar1Id} and ${sortedChar2Id} already exists and is not deleted.`,
          );
        }
      },
      duplicateIdCheck: false,
      values: (data) => {
        const [character1Id, character2Id] = sortIdPair(data.character1Id, data.character2Id);
        return {
          storyId: ctx.storyId,
          character1Id,
          character2Id,
          relationType: data.relationType,
        };
      },
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    // The pair is stored sorted, as on create: one relation, one way of writing it. Sorting
    // the effective pair here (both fields, when either changes) makes the stored row
    // canonical, so the validation below queries the pair exactly as it will be read back.
    const rawChanges = update.changes as { character1Id?: string; character2Id?: string };
    let effectiveUpdate = update;
    if (rawChanges.character1Id !== undefined || rawChanges.character2Id !== undefined) {
      const [character1Id, character2Id] = sortIdPair(
        rawChanges.character1Id ?? currentEntity.character1Id,
        rawChanges.character2Id ?? currentEntity.character2Id,
      );
      effectiveUpdate = {
        ...update,
        changes: { ...update.changes, character1Id, character2Id },
      };
    }

    await this.updateWithReferenceCheck(
      effectiveUpdate,
      currentEntity,
      ctx,
      async (changes, { storyId, database = db }) => {
        if (changes.character1Id || changes.character2Id) {
          const newChar1Id = changes.character1Id ?? currentEntity.character1Id;
          const newChar2Id = changes.character2Id ?? currentEntity.character2Id;
          await this.validateRelatedEntities(storyId, newChar1Id, newChar2Id, database);

          // Check for uniqueness of the new relation (if character IDs were changed);
          // findLiveTwin already excludes the row being updated (its id rides along).
          const existingRelation = await this.findLiveTwin(
            storyId,
            { id: update.id!, version: 1, character1Id: newChar1Id, character2Id: newChar2Id },
            database,
          );
          if (existingRelation) {
            throw duplicateOf(
              existingRelation,
              `Conflict: CharacterRelation between ${newChar1Id} and ${newChar2Id} already exists and is not deleted.`,
            );
          }
        }
      },
    );
  }
}
