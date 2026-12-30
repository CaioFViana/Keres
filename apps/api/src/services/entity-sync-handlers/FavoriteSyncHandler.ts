import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateFavoriteDataSchema, PartialFavoriteSchema } from '@keres/shared';
import { and, count, eq } from 'drizzle-orm';
import { db } from '@/db';
import { favorites } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

/** Live favorites one user may keep in one story (see the create). */
export const MAX_FAVORITES_PER_USER_PER_STORY = 5000;

/**
 * Sync handler for per-user favourites. Favourites are personal metadata: readers may synchronize
 * their own rows and the entity does not consume a story-content quota, while all mutations remain
 * restricted to the row's owner.
 */
export class FavoriteSyncHandler extends BaseSyncEntityHandler<
  typeof CreateFavoriteDataSchema,
  typeof PartialFavoriteSchema
> {
  entityName = 'Favorite';
  readonly naturalKey = ['entityId', 'entityType', 'userId'] as const;
  tierLimitScope = 'none' as const;

  allowsReaderWrite(): boolean {
    return true;
  }

  protected payloadForLog(
    parsed: Record<string, unknown>,
    actingUserId: string,
  ): Record<string, unknown> {
    return { ...super.payloadForLog(parsed, actingUserId), userId: actingUserId };
  }

  constructor() {
    super('id', 'version', CreateFavoriteDataSchema, PartialFavoriteSchema, {
      storyIdColumnName: 'storyId',
      userIdColumnName: 'userId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        if (data.userId !== ctx.userId) {
          throw new SyncConflictError(
            'unauthorized',
            'A user can only create their own favorites.',
          );
        }
        // Readers may write favorites and the target is not required to exist yet (an older client
        // pushes an initial favorite before its entity's create), so a ceiling is what keeps a reader
        // from filling the table - and every collaborator's public-favorites snapshot - with rows.
        const [{ live }] = await database
          .select({ live: count() })
          .from(favorites)
          .where(
            and(
              eq(favorites.storyId, storyId),
              eq(favorites.userId, ctx.userId),
              eq(favorites.isDeleted, false),
            ),
          );
        if (live >= MAX_FAVORITES_PER_USER_PER_STORY) {
          throw new SyncConflictError(
            'limit_exceeded',
            `A user can keep at most ${MAX_FAVORITES_PER_USER_PER_STORY} favorites in a story.`,
          );
        }
      },
      duplicateIdCheck: false,
      stampFromOperationTime: true,
      values: (data) => ({
        storyId: ctx.storyId,
        entityId: data.entityId,
        entityType: data.entityType,
        userId: ctx.userId,
      }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { userId } = ctx;
    if (currentEntity.userId !== userId) {
      throw new SyncConflictError('unauthorized', 'A user can only update their own favorites.');
    }
    const changes = { ...update.changes };
    delete changes.userId;
    delete changes.storyId;
    delete changes.entityId;
    delete changes.entityType;
    await super.update({ ...update, changes }, currentEntity, ctx);
  }

  async delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.deleteWithReferenceCheck(update, currentEntity, ctx, async () => {
      if (currentEntity.userId !== ctx.userId) {
        throw new SyncConflictError('unauthorized', 'A user can only remove their own favorites.');
      }
    });
  }
}
