import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type {
  CreateGalleryRelationDataType,
  CreateStoryUpdate,
  GalleryOwnerEntity,
  UpdateStoryUpdate,
} from '@keres/shared';
import { CreateGalleryRelationDataSchema, PartialGalleryRelationSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import {
  characters,
  galleries,
  galleryRelations,
  items,
  locations,
  notes,
  scenes,
  songs,
  worldRules,
} from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError, duplicateOf } from './BaseSyncEntityHandler';

/**
 * Synchronizes the link between a media file and an entity of the story.
 *
 * The same shape as `TagRelationSyncHandler`: the owner is polymorphic, so its existence is checked
 * here instead of by a foreign key.
 */
export class GalleryRelationSyncHandler extends BaseSyncEntityHandler<
  typeof CreateGalleryRelationDataSchema,
  typeof PartialGalleryRelationSchema
> {
  entityName = 'GalleryRelation';
  readonly naturalKey = ['galleryId', 'ownerId', 'ownerType'] as const;

  constructor() {
    super('id', 'version', CreateGalleryRelationDataSchema, PartialGalleryRelationSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelation(
    storyId: string,
    galleryId: string,
    ownerId: string,
    ownerType: GalleryOwnerEntity,
    database: CompatibleDb = db,
  ): Promise<void> {
    const galleryExists = await database.query.galleries.findFirst({
      where: and(
        eq(galleries.id, galleryId),
        eq(galleries.storyId, storyId),
        eq(galleries.isDeleted, false),
      ),
    });
    if (!galleryExists) {
      // A create-then-link pair (Gallery, then this relation) can arrive with the relation
      // ahead of its gallery if the client's push batch ever reorders them - report this as
      // a diagnosable 'not_found' conflict rather than an opaque 'unknown' one.
      throw new SyncConflictError(
        'not_found',
        `Gallery with ID ${galleryId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }

    let ownerExists = false;
    switch (ownerType) {
      case 'Character': {
        const character = await database.query.characters.findFirst({
          where: and(
            eq(characters.id, ownerId),
            eq(characters.storyId, storyId),
            eq(characters.isDeleted, false),
          ),
        });
        ownerExists = !!character;
        break;
      }
      case 'Location': {
        const location = await database.query.locations.findFirst({
          where: and(
            eq(locations.id, ownerId),
            eq(locations.storyId, storyId),
            eq(locations.isDeleted, false),
          ),
        });
        ownerExists = !!location;
        break;
      }
      case 'Note': {
        const note = await database.query.notes.findFirst({
          where: and(eq(notes.id, ownerId), eq(notes.storyId, storyId), eq(notes.isDeleted, false)),
        });
        ownerExists = !!note;
        break;
      }
      case 'Scene': {
        const scene = await database.query.scenes.findFirst({
          where: and(
            eq(scenes.id, ownerId),
            eq(scenes.storyId, storyId),
            eq(scenes.isDeleted, false),
          ),
        });
        ownerExists = !!scene;
        break;
      }
      case 'Item': {
        const item = await database.query.items.findFirst({
          where: and(eq(items.id, ownerId), eq(items.storyId, storyId), eq(items.isDeleted, false)),
        });
        ownerExists = !!item;
        break;
      }
      case 'WorldRule': {
        const worldRule = await database.query.worldRules.findFirst({
          where: and(
            eq(worldRules.id, ownerId),
            eq(worldRules.storyId, storyId),
            eq(worldRules.isDeleted, false),
          ),
        });
        ownerExists = !!worldRule;
        break;
      }
      case 'Song': {
        const song = await database.query.songs.findFirst({
          where: and(eq(songs.id, ownerId), eq(songs.storyId, storyId), eq(songs.isDeleted, false)),
        });
        ownerExists = !!song;
        break;
      }
      default:
        throw new SyncConflictError(
          'validation',
          `Validation Error: Unknown gallery ownerType "${ownerType}".`,
        );
    }

    if (!ownerExists) {
      // Same reasoning as the gallery-existence check above: a diagnosable 'not_found'
      // conflict instead of an opaque 'unknown' one.
      throw new SyncConflictError(
        'not_found',
        `${ownerType} with ID ${ownerId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  /** The (media, owner) pair is unique while it is active; the tombstone does not count. */
  private async findActiveDuplicate(
    storyId: string,
    galleryId: string,
    ownerId: string,
    ownerType: string,
    database: CompatibleDb = db,
  ) {
    return database.query.galleryRelations.findFirst({
      where: and(
        eq(galleryRelations.storyId, storyId),
        eq(galleryRelations.galleryId, galleryId),
        eq(galleryRelations.ownerId, ownerId),
        eq(galleryRelations.ownerType, ownerType),
        eq(galleryRelations.isDeleted, false),
      ),
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    const { storyId, database = db } = ctx;
    const validatedData: CreateGalleryRelationDataType = this.createSchema.parse(update.data);

    const current = await this.findById(update.id!, database);
    if (current) {
      throw duplicateOf(current, `Conflict: GalleryRelation with ID ${update.id} already exists.`);
    }

    await this.validateRelation(
      storyId,
      validatedData.galleryId,
      validatedData.ownerId,
      validatedData.ownerType,
      database,
    );

    const duplicate = await this.findActiveDuplicate(
      storyId,
      validatedData.galleryId,
      validatedData.ownerId,
      validatedData.ownerType,
      database,
    );
    if (duplicate) {
      throw duplicateOf(
        duplicate,
        `Conflict: Gallery ${validatedData.galleryId} is already linked to ${validatedData.ownerType} ${validatedData.ownerId} in story ${storyId}.`,
      );
    }

    await database.insert(galleryRelations).values({
      id: update.id!,
      storyId: storyId,
      galleryId: validatedData.galleryId,
      ownerId: validatedData.ownerId,
      ownerType: validatedData.ownerType,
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

    const retargeted =
      validatedChanges.galleryId !== undefined ||
      validatedChanges.ownerId !== undefined ||
      validatedChanges.ownerType !== undefined;

    if (retargeted) {
      const newGalleryId = validatedChanges.galleryId ?? currentEntity.galleryId;
      const newOwnerId = validatedChanges.ownerId ?? currentEntity.ownerId;
      const newOwnerType = validatedChanges.ownerType ?? currentEntity.ownerType;

      await this.validateRelation(storyId, newGalleryId, newOwnerId, newOwnerType, database);

      const duplicate = await this.findActiveDuplicate(
        storyId,
        newGalleryId,
        newOwnerId,
        newOwnerType,
        database,
      );
      if (duplicate && duplicate.id !== update.id) {
        throw duplicateOf(
          duplicate,
          `Conflict: Gallery ${newGalleryId} is already linked to ${newOwnerType} ${newOwnerId} in story ${storyId}.`,
        );
      }
    }

    await super.update(update, currentEntity, ctx);
  }
}
