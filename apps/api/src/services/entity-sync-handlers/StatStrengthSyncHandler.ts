import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateStatStrengthDataSchema, PartialStatStrengthSchema } from '@keres/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { statStrengths, stats } from '@/db/schema';

export class StatStrengthSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStatStrengthDataSchema,
  typeof PartialStatStrengthSchema
> {
  entityName = 'StatStrength';

  constructor() {
    super('id', 'version', CreateStatStrengthDataSchema, PartialStatStrengthSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async assertStatExists(
    storyId: string,
    statId: string | null,
    database: CompatibleDb = db,
  ): Promise<void> {
    if (!statId) return; // The story's default ladder: it references no stat at all.

    const stat = await database.query.stats.findFirst({
      where: and(eq(stats.id, statId), eq(stats.storyId, storyId), eq(stats.isDeleted, false)),
    });
    if (!stat) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Stat with ID ${statId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  /**
   * Two rungs with the same floor make the ladder ambiguous: one of them would have a zero-width range
   * and no value would land in it. It is the case you asked the conflict system to flag, so it becomes a
   * `SyncConflictError` rather than a generic error - that way the client opens the resolution screen
   * and chooses which rung stays.
   */
  private async assertNoDuplicateFloor(
    storyId: string,
    statId: string | null,
    minValue: number,
    excludeId?: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const duplicate = await database.query.statStrengths.findFirst({
      where: and(
        eq(statStrengths.storyId, storyId),
        statId === null ? isNull(statStrengths.statId) : eq(statStrengths.statId, statId),
        eq(statStrengths.minValue, minValue),
        eq(statStrengths.isDeleted, false),
        ...(excludeId ? [ne(statStrengths.id, excludeId)] : []),
      ),
    });

    if (duplicate) {
      const ladder = statId ? `stat ${statId}` : `the story default ladder`;
      throw new SyncConflictError(
        'validation',
        `Validation Error: ${ladder} already has a tier starting at ${minValue}.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      duplicateFirst: true,
      validate: async (data, { storyId, database = db }) => {
        await this.assertStatExists(storyId, data.statId, database);
        await this.assertNoDuplicateFloor(storyId, data.statId, data.minValue, undefined, database);
      },
      values: (data) => ({
        storyId: ctx.storyId,
        statId: data.statId,
        label: data.label,
        minValue: data.minValue,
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
        const nextStatId = changes.statId !== undefined ? changes.statId : currentEntity.statId;
        const nextMinValue =
          changes.minValue !== undefined ? changes.minValue : currentEntity.minValue;

        if (changes.statId !== undefined || changes.minValue !== undefined) {
          await this.assertStatExists(storyId, nextStatId, database);
          await this.assertNoDuplicateFloor(
            storyId,
            nextStatId,
            nextMinValue,
            update.id!,
            database,
          );
        }
      },
    );
  }
}
