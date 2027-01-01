import type { TagRelation, TagRelationEntities } from '@keres/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AppDrizzleClient, TagRelationInsert, TagSelect } from '@/src/db';
import { tagRelations, tags } from '@/src/db';
import { prepareNewEntityData } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import {
  assertStoryIsWritable,
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService';
import { logger } from '@/src/utils/logging/logger';

export interface TagRelationService {
  getTagsForEntity(
    storyId: string,
    entityId: string,
    entityType: TagRelationEntities,
  ): Promise<TagSelect[]>;
  /**
   * The tags of many entities in two queries, grouped by entity id (every requested id is a key,
   * with an empty list when it has none). List screens read the tags of every row they show; one
   * `getTagsForEntity` per row is two queries per row against the synchronous SQLite driver,
   * which blocks the JS thread — and freezes the screen — for the whole batch.
   */
  getTagsForEntities(
    storyId: string,
    entityIds: string[],
    entityType: TagRelationEntities,
  ): Promise<Map<string, TagSelect[]>>;
  getRelationsForTag(storyId: string, tagId: string): Promise<TagRelation[]>;
  addTagToEntity(
    currentUserId: string,
    storyId: string,
    entityId: string,
    entityType: TagRelationEntities,
    tagId: string,
  ): Promise<void>;
  removeTagFromEntity(
    currentUserId: string,
    storyId: string,
    entityId: string,
    entityType: TagRelationEntities,
    tagId: string,
  ): Promise<void>;
  updateTagsForEntity(
    currentUserId: string,
    storyId: string,
    entityId: string,
    entityType: TagRelationEntities,
    newTagIds: string[],
  ): Promise<void>;
}

export const createTagRelationService = (db: AppDrizzleClient): TagRelationService => {
  const serverService = createServerService(db);
  return {
    async getTagsForEntity(storyId, entityId, entityType): Promise<TagSelect[]> {
      return (await this.getTagsForEntities(storyId, [entityId], entityType)).get(entityId) ?? [];
    },

    async getTagsForEntities(storyId, entityIds, entityType): Promise<Map<string, TagSelect[]>> {
      const grouped = new Map<string, TagSelect[]>(entityIds.map((id) => [id, []]));
      if (entityIds.length === 0) {
        return grouped;
      }

      // One relations read for the whole batch (chunked under SQLite's bound-parameter limit),
      // then one tags read for every referenced tag: two queries however many rows the list shows.
      const relations: { relationId: string; tagId: string }[] = [];
      for (let start = 0; start < entityIds.length; start += 500) {
        relations.push(
          ...(await db
            .select({ relationId: tagRelations.relationId, tagId: tagRelations.tagId })
            .from(tagRelations)
            .where(
              and(
                eq(tagRelations.storyId, storyId),
                inArray(tagRelations.relationId, entityIds.slice(start, start + 500)),
                eq(tagRelations.relationType, entityType),
                eq(tagRelations.isDeleted, false),
              ),
            )
            .execute()),
        );
      }

      const tagIds = [...new Set(relations.map((r) => r.tagId))];
      if (tagIds.length === 0) {
        return grouped;
      }

      const fetchedTags = await db
        .select()
        .from(tags)
        .where(and(inArray(tags.id, tagIds), eq(tags.isDeleted, false)))
        .execute();
      const tagById = new Map(fetchedTags.map((tag) => [tag.id, tag]));

      for (const relation of relations) {
        const tag = tagById.get(relation.tagId);
        const owned = grouped.get(relation.relationId);
        if (tag && owned && !owned.some((candidate) => candidate.id === tag.id)) {
          owned.push(tag);
        }
      }
      return grouped;
    },

    async getRelationsForTag(storyId, tagId): Promise<TagRelation[]> {
      const relations = await db.query.tagRelations.findMany({
        where: and(
          eq(tagRelations.storyId, storyId),
          eq(tagRelations.tagId, tagId),
          eq(tagRelations.isDeleted, false),
        ),
      });
      return relations;
    },

    async addTagToEntity(currentUserId, storyId, relationId, relationType, tagId): Promise<void> {
      await assertStoryIsWritable(db, storyId, 'TagRelation');
      // Check if the relation already exists and is not deleted
      const existingRelation = await db.query.tagRelations.findFirst({
        where: and(
          eq(tagRelations.storyId, storyId),
          eq(tagRelations.relationId, relationId),
          eq(tagRelations.relationType, relationType),
          eq(tagRelations.tagId, tagId),
          eq(tagRelations.isDeleted, false),
        ),
      });

      if (existingRelation) {
        logger.debug(
          `Tag relation already exists and is active for entity ${relationId} with tag ${tagId}.`,
        );
        return;
      }

      // Check if a deleted relation exists to reactivate it
      const deletedRelation = await db.query.tagRelations.findFirst({
        where: and(
          eq(tagRelations.storyId, storyId),
          eq(tagRelations.relationId, relationId),
          eq(tagRelations.relationType, relationType),
          eq(tagRelations.tagId, tagId),
          eq(tagRelations.isDeleted, true),
        ),
      });

      const userIdToLog = await getUserIdForOperation(db, serverService, storyId, currentUserId);

      if (deletedRelation) {
        // Reactivate the deleted relation
        await runLocalWrite(db, storyId, () => {
          const updatedRelation = db
            .update(tagRelations)
            .set({
              isDeleted: false,
              deletedAt: null,
              updatedAt: new Date(),
              version: sql`${tagRelations.version} + 1`,
            })
            .where(eq(tagRelations.id, deletedRelation.id))
            .returning()
            .get();

          if (!updatedRelation) {
            throw new Error(`Failed to reactivate tag relation ${deletedRelation.id}.`);
          }

          recordLocalOperationSync(
            db,
            storyId,
            userIdToLog,
            'update',
            'TagRelation',
            updatedRelation.id,
            { isDeleted: false, version: updatedRelation.version },
          );
        });
        entityEventEmitter.emit('tag_relation_changed', storyId, relationId);
        return;
      }

      // Create new relation
      const newRelation = prepareNewEntityData<TagRelationInsert>({
        storyId,
        relationId,
        relationType,
        tagId,
      });

      await runLocalWrite(db, storyId, () => {
        const result = db.insert(tagRelations).values(newRelation).returning().get();
        recordLocalOperationSync(db, storyId, userIdToLog, 'create', 'TagRelation', result.id, {
          ...result,
        });
      });
      entityEventEmitter.emit('tag_relation_changed', storyId, relationId);
    },

    async removeTagFromEntity(currentUserId, storyId, entityId, entityType, tagId): Promise<void> {
      await assertStoryIsWritable(db, storyId, 'TagRelation');
      const relationToDelete = await db.query.tagRelations.findFirst({
        where: and(
          eq(tagRelations.storyId, storyId),
          eq(tagRelations.relationId, entityId),
          eq(tagRelations.relationType, entityType),
          eq(tagRelations.tagId, tagId),
          eq(tagRelations.isDeleted, false),
        ),
      });

      if (!relationToDelete) {
        logger.warn(
          `Tag relation for entity ${entityId} with tag ${tagId} not found or already deleted.`,
        );
        return;
      }

      const userIdToLog = await getUserIdForOperation(db, serverService, storyId, currentUserId);
      await runLocalWrite(db, storyId, () => {
        const updatedRelation = db
          .update(tagRelations)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            updatedAt: new Date(),
            version: sql`${tagRelations.version} + 1`,
          })
          .where(eq(tagRelations.id, relationToDelete.id))
          .returning()
          .get();

        if (!updatedRelation) {
          throw new Error(`Failed to delete tag relation ${relationToDelete.id}.`);
        }

        recordLocalOperationSync(
          db,
          storyId,
          userIdToLog,
          'delete',
          'TagRelation',
          updatedRelation.id,
          { isDeleted: true, version: updatedRelation.version },
        );
      });
      entityEventEmitter.emit('tag_relation_changed', storyId, entityId);
    },

    async updateTagsForEntity(
      currentUserId,
      storyId,
      entityId,
      entityType,
      newTagIds,
    ): Promise<void> {
      const existingTags = await this.getTagsForEntity(storyId, entityId, entityType);
      const existingTagIds = existingTags.map((tag) => tag.id);

      const tagsToAdd = newTagIds.filter((tagId) => !existingTagIds.includes(tagId));
      const tagsToRemove = existingTagIds.filter((tagId) => !newTagIds.includes(tagId));

      for (const tagId of tagsToAdd) {
        await this.addTagToEntity(currentUserId, storyId, entityId, entityType, tagId);
      }

      for (const tagId of tagsToRemove) {
        await this.removeTagFromEntity(currentUserId, storyId, entityId, entityType, tagId);
      }
    },
  };
};
