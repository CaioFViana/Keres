import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type {
  CreateGalleryDataType,
  CreateStoryUpdate,
  DeleteStoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import {
  CreateGalleryDataSchema,
  isSupportedMediaMimeType,
  mediaTypeForMimeType,
  PartialGallerySchema,
} from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { galleries } from '@/db/schema';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { BaseSyncEntityHandler, duplicateOf, SyncConflictError } from './BaseSyncEntityHandler';

/**
 * Synchronizes a media file's *metadata*. The bytes do not go through here: they are uploaded and
 * downloaded through the `/media` routes, addressed by the `hash` this row carries.
 *
 * There is no owner validation because media has no owner - the link to characters, locations, notes,
 * scenes and items lives in `GalleryRelationSyncHandler`.
 */
export class GallerySyncHandler extends BaseSyncEntityHandler<
  typeof CreateGalleryDataSchema,
  typeof PartialGallerySchema
> {
  entityName = 'Gallery';

  constructor() {
    super('id', 'version', CreateGalleryDataSchema, PartialGallerySchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  /**
   * Refuses formats the application could not display and a `mediaType` inconsistent with the
   * `mimeType`. Letting them through would produce media that synchronizes and then fails to open.
   */
  private assertSupportedMedia(mimeType: string, mediaType: string): void {
    if (!isSupportedMediaMimeType(mimeType)) {
      throw new SyncConflictError(
        'validation',
        `Validation Error: unsupported media MIME type "${mimeType}".`,
      );
    }
    const expected = mediaTypeForMimeType(mimeType);
    if (expected !== mediaType) {
      throw new SyncConflictError(
        'validation',
        `Validation Error: mediaType "${mediaType}" does not match MIME type "${mimeType}" (expected "${expected}").`,
      );
    }
  }

  /**
   * A hash known to global storage can only be linked to this story if the story already references it
   * (via a tombstone included). A hash that does not exist yet is new media whose upload will come
   * later. Without this, whoever knows the MD5 of somebody else's blob creates a Gallery here and
   * downloads the file through the media route.
   */
  private async assertHashBindableToStory(
    storyId: string,
    hash: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const blobExists = await mediaStorageService.has(hash);
    if (!blobExists) return;

    const referencedHere = await database.query.galleries.findFirst({
      where: and(eq(galleries.storyId, storyId), eq(galleries.hash, hash)),
      columns: { id: true },
    });
    if (!referencedHere) {
      throw new SyncConflictError(
        'unauthorized',
        'Cannot bind a media hash that is not already part of this story.',
      );
    }
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    const { storyId, database = db } = ctx;
    // Validate incoming data against the create schema
    const validatedData: CreateGalleryDataType = this.createSchema.parse(update.data);

    const currentGallery = await this.findById(update.id!, database);
    if (currentGallery) {
      throw duplicateOf(currentGallery, `Conflict: Gallery with ID ${update.id} already exists.`);
    }

    this.assertSupportedMedia(validatedData.mimeType, validatedData.mediaType);
    await this.assertHashBindableToStory(storyId, validatedData.hash, database);

    await database.insert(galleries).values({
      id: update.id!,
      storyId: storyId,
      ...validatedData,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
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

    if (validatedChanges.mimeType !== undefined || validatedChanges.mediaType !== undefined) {
      this.assertSupportedMedia(
        validatedChanges.mimeType ?? currentEntity.mimeType,
        validatedChanges.mediaType ?? currentEntity.mediaType,
      );
    }

    if (validatedChanges.hash && validatedChanges.hash !== currentEntity.hash) {
      await this.assertHashBindableToStory(storyId, validatedChanges.hash, database);
    }

    // Delegated to the base class instead of a raw version-matched UPDATE reimplemented here:
    // that reimplementation had no `checkVersionConflict`, no `deleted_on_server` check, and
    // used server time instead of the client's `operationTime` - a concurrent edit landed here
    // with no error and no conflict reported, just silently dropped (same bug already found
    // and fixed in NoteSyncHandler/WorldRuleSyncHandler, just never cleaned up in this sibling).
    await super.update(update, currentEntity, ctx);
  }

  async delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await super.delete(update, currentEntity, ctx);
    // No blob collection here: it runs in the push coordinator after the commit (see
    // `collectPushMediaGarbage`). Inside this transaction the check would read stale state - and
    // bytes deleted first would stay deleted if the transaction then rolled back.
  }
}
