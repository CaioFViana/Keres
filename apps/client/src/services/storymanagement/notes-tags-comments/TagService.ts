import type { SQL } from 'drizzle-orm';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { TagInsert, TagSelect } from '@/src/db/schema';
import { tags } from '@/src/db/schema'; // Import TagInsert and stories
import type { AdvancedSearchCriteria, FavoriteFilterState } from '@/src/types/entityFilters';
import type { Create } from '@/src/utils/entity/entityUtils';
import { getChangedFields, prepareNewEntityData } from '@/src/utils/entity/entityUtils'; // Import Create and prepareNewEntityData
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import {
  assertStoryIsWritable,
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService'; // Import ServerService and createServerService
import { buildNativeAdvancedSearchConditions } from '@/src/services/storymanagement/story-lifecycle/advancedSearchConditions';
import { countActiveStoryEntities } from '@/src/services/storymanagement/story-lifecycle/storyEntityCount';
import {
  applyKeyedListSort,
  storyEntityConditions,
} from '@/src/services/storymanagement/story-lifecycle/storyEntityListQuery';
import {
  decorateFavorite,
  normalizeFavoriteCreate,
  normalizeFavoriteUpdate,
  persistInitialFavorite,
} from './favoriteBehaviorUtils';
import { softDeleteRowSync } from '@/src/db/softDelete';
import { logger } from '@/src/utils/logging/logger';

export type { FavoriteFilterState };

export interface TagService {
  getTagsByStoryId(
    storyId: string,
    searchTerm?: string,
    activeFilterTags?: string[],
    sortBy?: string | null,
    sortDirection?: 'asc' | 'desc',
    favoriteFilterState?: FavoriteFilterState,
    advancedSearchCriteria?: AdvancedSearchCriteria,
  ): Promise<TagSelect[]>;
  getTagCount(storyId?: string): Promise<number>;
  getById(tagId: string): Promise<TagSelect | undefined>;
  createTag(currentUserId: string, tagData: Create<TagInsert>): Promise<TagSelect>;
  updateTag(
    currentUserId: string,
    tagId: string,
    tagData: Partial<
      Omit<
        TagInsert,
        'id' | 'storyId' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
      >
    >,
  ): Promise<void>;
  deleteTag(currentUserId: string, tagId: string): Promise<void>;
}

export const createTagService = (db: AppDrizzleClient): TagService => {
  const serverService = createServerService(db); // Create serverService once
  return {
    async getTagCount(storyId?: string): Promise<number> {
      return countActiveStoryEntities(db, tags, storyId);
    },

    async getTagsByStoryId(
      storyId,
      searchTerm,
      activeFilterTags,
      sortBy,
      sortDirection,
      favoriteFilterState,
      advancedSearchCriteria,
    ): Promise<TagSelect[]> {
      const conditions: SQL<boolean>[] = storyEntityConditions(tags, storyId, {
        searchColumn: tags.name,
        searchTerm,
        favoriteFilterState,
      });

      if (activeFilterTags && activeFilterTags.length > 0) {
        conditions.push(inArray(tags.id, activeFilterTags) as SQL<boolean>);
      }

      conditions.push(...buildNativeAdvancedSearchConditions('Tag', tags, advancedSearchCriteria));

      const query = db
        .select()
        .from(tags)
        .where(and(...conditions))
        .$dynamic();

      const sorted = applyKeyedListSort(
        query,
        sortBy,
        sortDirection,
        { name: tags.name, createdAt: tags.createdAt, updatedAt: tags.updatedAt },
        tags.name,
      );

      const result = await sorted.all();
      return result;
    },

    async getById(tagId: string): Promise<TagSelect | undefined> {
      const tag = await db.query.tags.findFirst({
        where: and(eq(tags.id, tagId), eq(tags.isDeleted, false)),
      });
      return decorateFavorite(db, 'Tag', tag);
    },

    async createTag(currentUserId: string, tagData: Create<TagInsert>): Promise<TagSelect> {
      await assertStoryIsWritable(db, tagData.storyId, 'Tag');
      let newTag = prepareNewEntityData<TagInsert>(tagData);
      const favorite = await normalizeFavoriteCreate(db, newTag.storyId, newTag);
      newTag = favorite.data;
      const userIdToLog = await getUserIdForOperation(
        db,
        serverService,
        newTag.storyId,
        currentUserId,
      );
      const result = await runLocalWrite(db, newTag.storyId, () => {
        const inserted = db.insert(tags).values(newTag).returning().get();
        recordLocalOperationSync(db, newTag.storyId, userIdToLog, 'create', 'Tag', newTag.id, {
          ...inserted,
        });
        return inserted;
      });
      // After the create, so its operation is never pushed ahead of the entity it points at.
      await persistInitialFavorite(
        db,
        newTag.storyId,
        newTag.id,
        'Tag',
        currentUserId,
        favorite.individualFavorite,
      );
      entityEventEmitter.emit('tag_changed', newTag.storyId, newTag.id); // Emit event after create

      return result;
    },

    async updateTag(
      currentUserId: string,
      tagId: string,
      tagData: Partial<
        Omit<
          TagInsert,
          'id' | 'storyId' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
        >
      >,
    ): Promise<void> {
      const originalTag = await db.query.tags.findFirst({ where: eq(tags.id, tagId) });
      if (!originalTag) {
        throw new Error(`Tag with ID ${tagId} not found for update.`);
      }
      await assertStoryIsWritable(db, originalTag.storyId, 'Tag');
      tagData = await normalizeFavoriteUpdate(
        db,
        originalTag.storyId,
        tagId,
        'Tag',
        currentUserId,
        tagData,
      );

      const potentialNewState = { ...originalTag, ...tagData };

      const changes = getChangedFields(originalTag, potentialNewState);
      delete changes.version;
      delete changes.updatedAt;

      if (Object.keys(changes).length === 0) {
        logger.debug(
          `No significant changes detected for tag ${tagId}. Skipping update and operation log.`,
        );
        return;
      }

      const userIdToLog = await getUserIdForOperation(
        db,
        serverService,
        originalTag.storyId,
        currentUserId,
      );
      const updatedTag = await runLocalWrite(db, originalTag.storyId, () => {
        const updated = db
          .update(tags)
          .set({ ...tagData, updatedAt: new Date(), version: sql`${tags.version} + 1` })
          .where(eq(tags.id, tagId))
          .returning({ id: tags.id, storyId: tags.storyId, version: tags.version }) // Return relevant fields
          .get();

        if (!updated) {
          throw new Error(`Failed to update tag ${tagId} or tag not found.`);
        }

        // Log the diff already computed above, not the raw `tagData` input - the input has
        // every field the form sends, changed or not.
        recordLocalOperationSync(db, updated.storyId, userIdToLog, 'update', 'Tag', tagId, {
          ...changes,
          version: updated.version,
        });
        return updated;
      });
      entityEventEmitter.emit('tag_changed', updatedTag.storyId, updatedTag.id); // Emit event after update
    },

    async deleteTag(currentUserId: string, tagId: string): Promise<void> {
      const tagToDelete = await db.query.tags.findFirst({ where: eq(tags.id, tagId) });
      if (!tagToDelete) {
        logger.warn(`Attempted to delete non-existent tag ${tagId}.`);
        return;
      }
      await assertStoryIsWritable(db, tagToDelete.storyId, 'Tag');

      const userIdToLog = await getUserIdForOperation(
        db,
        serverService,
        tagToDelete.storyId,
        currentUserId,
      );
      const updatedTag = await runLocalWrite(db, tagToDelete.storyId, () => {
        const deleted = softDeleteRowSync(db, tags, 'Tag', tagId, userIdToLog);
        return deleted;
      });
      entityEventEmitter.emit('tag_changed', updatedTag.storyId, updatedTag.id); // Emit event after delete
    },
  };
};
