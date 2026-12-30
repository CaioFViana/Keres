import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateSuggestionDataSchema, PartialSuggestionSchema } from '@keres/shared';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { suggestions } from '@/db/schema';
import { BaseSyncEntityHandler, duplicateOf } from './BaseSyncEntityHandler';

export class SuggestionSyncHandler extends BaseSyncEntityHandler<
  typeof CreateSuggestionDataSchema,
  typeof PartialSuggestionSchema
> {
  entityName = 'Suggestion';
  readonly naturalKey = ['type', 'value'] as const;

  constructor() {
    super('id', 'version', CreateSuggestionDataSchema, PartialSuggestionSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        const existing = await database.query.suggestions.findFirst({
          where: and(
            eq(suggestions.storyId, storyId),
            eq(suggestions.value, data.value),
            eq(suggestions.isDeleted, false),
          ),
        });
        if (existing) {
          throw duplicateOf(
            existing,
            `Conflict: Suggestion with value "${data.value}" already exists.`,
          );
        }
      },
      duplicateIdCheck: false,
      values: (data) => ({ storyId: ctx.storyId, ...data }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedChanges = this.updateSchema.parse(update.changes);

    // If type or value are being updated, check for uniqueness within the story
    if (
      (validatedChanges.type && validatedChanges.type !== currentEntity.type) ||
      (validatedChanges.value && validatedChanges.value !== currentEntity.value)
    ) {
      const newType = validatedChanges.type || currentEntity.type;
      const newValue = validatedChanges.value || currentEntity.value;

      const existingSuggestion = await database.query.suggestions.findFirst({
        where: and(
          eq(suggestions.storyId, storyId),
          eq(suggestions.type, newType),
          eq(suggestions.value, newValue),
          eq(suggestions.isDeleted, false),
          ne(suggestions.id, update.id!), // Exclude the current suggestion from the check
        ),
      });

      if (existingSuggestion) {
        throw duplicateOf(
          existingSuggestion,
          `Conflict: Suggestion with type "${newType}" and value "${newValue}" already exists in story ${storyId}.`,
        );
      }
    }

    await super.update(update, currentEntity, ctx);
  }
}
