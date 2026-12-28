import type { FavoriteBehavior, FavoriteEntityType } from '@keres/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { EntityChangeEvent } from '@/src/state/events/entityEvents';
import { favorites, stories } from '@/src/db/schema';
import { createULID } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import i18n from '@/src/utils/format/i18n';
import {
  recordLocalOperationSync,
  runLocalWrite,
  StoryReadOnlyError,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService';

const FAVORITE_ENTITY_EVENTS: Partial<Record<FavoriteEntityType, EntityChangeEvent>> = {
  Story: 'story_changed',
  Character: 'character_changed',
  Chapter: 'chapter_changed',
  Location: 'location_changed',
  Scene: 'scene_changed',
  Note: 'note_changed',
  WorldRule: 'worldrule_changed',
  Item: 'item_changed',
  Gallery: 'gallery_changed',
  Tag: 'tag_changed',
};

export interface FavoriteService {
  getBehavior(storyId: string): Promise<FavoriteBehavior>;
  resolveUserId(storyId: string, localUserId: string): Promise<string>;
  decorateEntities<T extends { id: string; isFavorite: boolean }>(
    storyId: string,
    entityType: FavoriteEntityType,
    localUserId: string,
    entities: T[],
  ): Promise<T[]>;
  isFavorite(
    storyId: string,
    entityId: string,
    entityType: FavoriteEntityType,
    localUserId: string,
    globalValue: boolean,
  ): Promise<boolean>;
  getFavoriterIds(
    storyId: string,
    entityId: string,
    entityType: FavoriteEntityType,
  ): Promise<string[]>;
  setFavorite(
    storyId: string,
    entityId: string,
    entityType: FavoriteEntityType,
    localUserId: string,
    value: boolean,
  ): Promise<void>;
  migrateUserIdentity(storyId: string, fromUserId: string, toUserId: string): Promise<void>;
}

export const createFavoriteService = (db: AppDrizzleClient): FavoriteService => {
  const serverService = createServerService(db);

  const getBehavior = async (storyId: string): Promise<FavoriteBehavior> => {
    const story = await db.query.stories.findFirst({
      where: eq(stories.id, storyId),
      columns: { favoriteBehavior: true },
    });
    return story?.favoriteBehavior ?? 'individual';
  };

  const resolveUserId = async (storyId: string, localUserId: string): Promise<string> => {
    const story = await db.query.stories.findFirst({
      where: eq(stories.id, storyId),
      columns: { serverId: true },
    });
    if (!story?.serverId) return localUserId;
    const server = await serverService.getServerById(story.serverId);
    return server?.idUser ?? localUserId;
  };

  return {
    getBehavior,
    resolveUserId,

    async decorateEntities(storyId, entityType, localUserId, entities) {
      if (entities.length === 0 || (await getBehavior(storyId)) === 'global') return entities;
      const userId = await resolveUserId(storyId, localUserId);
      const rows = await db
        .select({ entityId: favorites.entityId })
        .from(favorites)
        .where(
          and(
            eq(favorites.storyId, storyId),
            eq(favorites.entityType, entityType),
            eq(favorites.userId, userId),
            eq(favorites.isDeleted, false),
            inArray(
              favorites.entityId,
              entities.map((entity) => entity.id),
            ),
          ),
        )
        .all();
      const favoriteIds = new Set(rows.map((row) => row.entityId));
      return entities.map((entity) => ({ ...entity, isFavorite: favoriteIds.has(entity.id) }));
    },

    async isFavorite(storyId, entityId, entityType, localUserId, globalValue) {
      if ((await getBehavior(storyId)) === 'global') return globalValue;
      const userId = await resolveUserId(storyId, localUserId);
      const row = await db.query.favorites.findFirst({
        where: and(
          eq(favorites.storyId, storyId),
          eq(favorites.entityId, entityId),
          eq(favorites.entityType, entityType),
          eq(favorites.userId, userId),
          eq(favorites.isDeleted, false),
        ),
        columns: { id: true },
      });
      return !!row;
    },

    async getFavoriterIds(storyId, entityId, entityType) {
      if ((await getBehavior(storyId)) !== 'individual_public') return [];
      const rows = await db
        .select({ userId: favorites.userId })
        .from(favorites)
        .where(
          and(
            eq(favorites.storyId, storyId),
            eq(favorites.entityId, entityId),
            eq(favorites.entityType, entityType),
            eq(favorites.isDeleted, false),
          ),
        )
        .all();
      return rows.map((row) => row.userId);
    },

    async setFavorite(storyId, entityId, entityType, localUserId, value) {
      // Readers may write favourites (the server allows it), so the full
      // `assertStoryIsWritable` gate does not apply - but a linked story whose role has
      // not resolved yet still fails closed, like every other entity: queuing work while
      // access is unknown is how orphan rows and perpetual push failures start.
      const story = await db.query.stories.findFirst({
        where: eq(stories.id, storyId),
        columns: { serverId: true, myRole: true, capabilities: true },
      });
      if (story?.serverId && story.capabilities?.write?.Favorite === false) {
        throw new StoryReadOnlyError(i18n.t('story_read_only_error'));
      }
      if (story?.serverId && !story.myRole) {
        throw new StoryReadOnlyError(i18n.t('story_read_only_error'));
      }
      const userId = await resolveUserId(storyId, localUserId);
      // The row is read inside the unit: two quick toggles would otherwise both see "no
      // favourite yet" and insert twice, and the server refuses the second (user, entity) row.
      const changed = await runLocalWrite(db, storyId, () => {
        const existing = db
          .select()
          .from(favorites)
          .where(
            and(
              eq(favorites.storyId, storyId),
              eq(favorites.entityId, entityId),
              eq(favorites.entityType, entityType),
              eq(favorites.userId, userId),
            ),
          )
          .get();

        if (value) {
          if (existing && !existing.isDeleted) return false;
          if (existing) {
            const restored = db
              .update(favorites)
              .set({
                isDeleted: false,
                deletedAt: null,
                updatedAt: new Date(),
                version: sql`${favorites.version} + 1`,
              })
              .where(eq(favorites.id, existing.id))
              .returning({ version: favorites.version })
              .get();
            recordLocalOperationSync(db, storyId, userId, 'update', 'Favorite', existing.id, {
              isDeleted: false,
              deletedAt: null,
              version: restored?.version,
            });
          } else {
            const now = new Date();
            const inserted = {
              id: createULID(),
              storyId,
              entityId,
              entityType,
              userId,
              createdAt: now,
              updatedAt: now,
              version: 1,
              isDeleted: false,
              deletedAt: null,
            };
            db.insert(favorites).values(inserted).run();
            recordLocalOperationSync(
              db,
              storyId,
              userId,
              'create',
              'Favorite',
              inserted.id,
              inserted,
            );
          }
        } else {
          if (!existing || existing.isDeleted) return false;
          const removed = db
            .update(favorites)
            .set({
              isDeleted: true,
              deletedAt: new Date(),
              updatedAt: new Date(),
              version: sql`${favorites.version} + 1`,
            })
            .where(eq(favorites.id, existing.id))
            .returning({ version: favorites.version })
            .get();
          recordLocalOperationSync(db, storyId, userId, 'delete', 'Favorite', existing.id, {
            id: existing.id,
            version: removed?.version,
          });
        }
        return true;
      });
      if (!changed) return;

      entityEventEmitter.emit('favorite_changed', storyId, entityType, entityId, userId);
      const entityEvent = FAVORITE_ENTITY_EVENTS[entityType];
      if (entityEvent) entityEventEmitter.emit(entityEvent, storyId, entityId);
    },

    async migrateUserIdentity(storyId, fromUserId, toUserId) {
      if (fromUserId === toUserId) return;
      // One unit, like setFavorite: every row moved, revived or tombstoned in the same atomic
      // write as the operation that records it. The hard deletes this used to do left the server
      // holding rows this device had forgotten, to be pulled back as duplicates of the migrated
      // ones; a tombstone + 'delete' operation is what every other favorite removal already does.
      await runLocalWrite(db, storyId, () => {
        const tombstoneSource = (sourceId: string) => {
          const removed = db
            .update(favorites)
            .set({
              isDeleted: true,
              deletedAt: new Date(),
              updatedAt: new Date(),
              version: sql`${favorites.version} + 1`,
            })
            .where(eq(favorites.id, sourceId))
            .returning({ version: favorites.version })
            .get();
          recordLocalOperationSync(db, storyId, toUserId, 'delete', 'Favorite', sourceId, {
            id: sourceId,
            version: removed?.version,
          });
        };

        const sourceRows = db
          .select()
          .from(favorites)
          .where(and(eq(favorites.storyId, storyId), eq(favorites.userId, fromUserId)))
          .all();
        for (const source of sourceRows) {
          const target = db
            .select()
            .from(favorites)
            .where(
              and(
                eq(favorites.storyId, storyId),
                eq(favorites.entityId, source.entityId),
                eq(favorites.entityType, source.entityType),
                eq(favorites.userId, toUserId),
              ),
            )
            .get();
          if (!target) {
            const moved = db
              .update(favorites)
              .set({
                userId: toUserId,
                updatedAt: new Date(),
                version: sql`${favorites.version} + 1`,
              })
              .where(eq(favorites.id, source.id))
              .returning({ version: favorites.version })
              .get();
            recordLocalOperationSync(db, storyId, toUserId, 'update', 'Favorite', source.id, {
              userId: toUserId,
              version: moved?.version,
            });
          } else if (!source.isDeleted && target.isDeleted) {
            const restored = db
              .update(favorites)
              .set({
                isDeleted: false,
                deletedAt: null,
                updatedAt: new Date(),
                version: sql`${favorites.version} + 1`,
              })
              .where(eq(favorites.id, target.id))
              .returning({ version: favorites.version })
              .get();
            recordLocalOperationSync(db, storyId, toUserId, 'update', 'Favorite', target.id, {
              isDeleted: false,
              deletedAt: null,
              version: restored?.version,
            });
            tombstoneSource(source.id);
          } else {
            tombstoneSource(source.id);
          }
        }
      });
    },
  };
};
