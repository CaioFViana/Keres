import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import { duplicateOf, BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';
import type { CreateStatDataType, CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateStatDataSchema, MAX_PRIMARY_STATS, PartialStatSchema } from '@keres/shared';
import { and, count, eq, ne } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { stats } from '@/db/schema';

export class StatSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStatDataSchema,
  typeof PartialStatSchema
> {
  entityName = 'Stat';

  constructor() {
    super('id', 'version', CreateStatDataSchema, PartialStatSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  /**
   * The radar does not survive more than 12 axes, so the ceiling is a data invariant and not merely a
   * UI one: an old (or tampered-with) client must not be able to push the 13th primary through
   * synchronization.
   */
  private async assertPrimaryLimit(
    storyId: string,
    excludeId?: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const [row] = await database
      .select({ total: count() })
      .from(stats)
      .where(
        and(
          eq(stats.storyId, storyId),
          eq(stats.isPrimary, true),
          eq(stats.isDeleted, false),
          ...(excludeId ? [ne(stats.id, excludeId)] : []),
        ),
      );

    if ((row?.total ?? 0) >= MAX_PRIMARY_STATS) {
      throw new SyncConflictError(
        'validation',
        `Validation Error: story ${storyId} already has the maximum of ${MAX_PRIMARY_STATS} primary stats.`,
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedData: CreateStatDataType = this.createSchema.parse(update.data);

    const existing = await this.findById(update.id!, database);
    if (existing) {
      throw duplicateOf(existing, `Conflict: Stat with ID ${update.id} already exists.`);
    }
    if (validatedData.isPrimary) await this.assertPrimaryLimit(storyId, undefined, database);

    await database.insert(stats).values({
      id: update.id!,
      storyId,
      name: validatedData.name,
      isPrimary: validatedData.isPrimary,
      order: validatedData.order,
      // Always set by the push (normalizeArrangedUpdate); empty would take its order's legacy rank.
      rank: validatedData.rank ?? '',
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

    // It only costs a count when the secondary is being promoted.
    if (validatedChanges.isPrimary === true && currentEntity.isPrimary === false) {
      await this.assertPrimaryLimit(storyId, update.id!, database);
    }

    await super.update(update, currentEntity, ctx);
  }
}
