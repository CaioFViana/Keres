import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import {
  AttributeType,
  CreateStorySchemaFieldDataSchema,
  PartialStorySchemaFieldSchema,
} from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { storySchemaFields } from '@/db/schema';
import { BaseSyncEntityHandler, duplicateOf, SyncConflictError } from './BaseSyncEntityHandler';

export class StorySchemaFieldSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStorySchemaFieldDataSchema,
  typeof PartialStorySchemaFieldSchema
> {
  entityName = 'StorySchemaField';
  readonly naturalKey = ['entityType', 'key'] as const;

  constructor() {
    super('id', 'version', CreateStorySchemaFieldDataSchema, PartialStorySchemaFieldSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        const existing = await database.query.storySchemaFields.findFirst({
          where: and(
            eq(storySchemaFields.storyId, storyId),
            eq(storySchemaFields.entityType, data.entityType),
            eq(storySchemaFields.key, data.key),
            eq(storySchemaFields.isDeleted, false),
          ),
        });
        if (existing) {
          throw duplicateOf(
            existing,
            `Conflict: Attribute with key "${data.key}" already exists for ${data.entityType} in story ${storyId}.`,
          );
        }
        if (data.type === AttributeType.ENTITY && !data.targetEntityType) {
          throw new SyncConflictError(
            'validation',
            'Entity attributes require a target entity type.',
          );
        }
      },
      duplicateIdCheck: false,
      values: (data) => ({
        storyId: ctx.storyId,
        entityType: data.entityType,
        name: data.name,
        key: data.key,
        description: data.description,
        type: data.type,
        targetEntityType: data.targetEntityType,
        isRequired: data.isRequired,
        defaultValue: data.defaultValue,
        order: data.order,
        // Always set by the push (normalizeArrangedUpdate); empty would take its order's legacy rank.
        rank: data.rank ?? '',
      }),
    });
  }

  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    // entityType and key are immutable after creation: AttributeValue references the field by fieldId (not
    // by key), so nothing would technically break, but changing the entity type or the key underneath
    // already-saved values would leave them with an inconsistent label/type and no warning at all - the
    // management UI never offers that option, and the server does not rely on that alone: it ignores those
    // two keys right here even if an old/tampered-with client sends them.
    const changes = { ...update.changes };
    delete changes.entityType;
    delete changes.key;
    delete changes.type;
    delete changes.targetEntityType;

    await super.update({ ...update, changes }, currentEntity, ctx);
  }
}
