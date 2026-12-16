import {
  buildPublicationLabel,
  CURRENT_STORY_FORMAT_VERSION,
  FORMAT_META,
  type FullStoryExportType,
  type ManuscriptOptionsInput,
  type PublicationLabelMode,
  type ReaderOptionsInput,
  type ShowcaseVisibility,
  type StoryArcRowType,
  type StoryPublicationSnapshot,
} from '@keres/shared';
import { buildStoryZipBytes } from '@keres/shared/utils/storyZip';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { ulid } from 'ulid';
import { hashPassword } from '@/config/bcrypt';
import { db } from '@/db';
import { stories, storyPermissions, storyPublications, storyShowcaseEntries } from '@/db/schema';
import { emitUserEvent } from '@/modules/web-socket/webSocket.route';
import { AppError } from '@/utils/errors';
import { createExclusiveGate } from '@/utils/exclusive';
import { publicationStorageService } from './PublicationStorageService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { storyNsfwService } from '@/services/stories/StoryNsfwService';
import {
  assertArcBelongs,
  compileDocument,
  compileManuscript,
  compileReader,
  ownerHandleOf,
  parseManuscriptOptions,
  parseReaderOptions,
  readStoredMedia,
  validateUploadedDocument,
  validateUploadedManuscript,
  validateUploadedReader,
} from './publicationCompile';
import {
  TierLimitExceededError,
  tierEnforcementService,
} from '@/services/tiers/TierEnforcementService';
import { StoryExportImportService } from '@/services/stories/StoryExportImportService';
/** One manuscript or reader is compiled at a time: the memory a book costs is not worth multiplying. */
const compileGate = createExclusiveGate();

/**
 * How many versions of a story the server keeps. Publishing the sixth deletes the oldest, package
 * included - the full history belongs to the author, in the app; here it is only the showcase.
 */
export const MAX_PUBLICATIONS_PER_STORY = 5;

/** One client-compiled file of a multipart publication: the bytes plus what the sender called them. */
export interface PublishUploadedFile {
  bytes: Uint8Array;
  filename?: string | null;
  mimeType?: string | null;
}

/**
 * The client-compiled artifacts of a multipart publication, per artifact. A present file selects
 * the pre-compiled path for that artifact (validated, never compiled); an absent one compiles on
 * the server from the options as before. Either, both, or neither may be present.
 */
export interface PublishUploadedArtifacts {
  manuscript?: PublishUploadedFile;
  reader?: PublishUploadedFile;
  document?: PublishUploadedFile;
}

export class StoryPublicationService {
  constructor(private readonly exportImportService = new StoryExportImportService()) {}

  private async assertShowcaseEnabled(): Promise<void> {
    if (!(await showcaseSettingsService.isEnabled())) {
      throw new AppError(403, 'The showcase is disabled on this server.');
    }
  }

  /**
   * Only the owner publishes. A `writer` permission is not enough: publishing exposes the story to the
   * world, and that is the owner's decision - the same line `SyncService` draws for editing/deleting the
   * Story entity itself.
   */
  private async assertOwnership(userId: string, storyId: string) {
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    if (!story || story.isDeleted) {
      throw new AppError(404, 'Story not found.');
    }
    if (story.userId !== userId) {
      throw new AppError(403, 'Only the owner of a story can publish it.');
    }
    return story;
  }

  private snapshotOf(
    story: typeof stories.$inferSelect,
    arc: StoryArcRowType | undefined,
  ): StoryPublicationSnapshot {
    return {
      ...(arc
        ? {
            arc: {
              id: arc.id,
              title: arc.title,
              description: arc.description,
              author: arc.author,
              medium: arc.medium,
            },
          }
        : {}),
      title: story.title,
      description: story.description,
      genre: story.genre,
      language: story.language,
      author: story.author,
      type: story.type,
      theme: story.theme,
      isNsfw: story.isNsfw,
    };
  }

  /**
   * The owner + everybody with a live permission on the story.
   *
   * The owner is included because the event also serves for *their other* devices to refresh the version
   * list - not only to notify somebody. Whether that becomes an on-screen notice is the client's call,
   * and it silences stories the person owns: they have just published, they do not need to be told (see
   * `PublicationService.performPublicationSync`).
   */
  private async audienceFor(storyId: string, ownerUserId: string): Promise<string[]> {
    const collaborators = await db
      .select({ userId: storyPermissions.userId })
      .from(storyPermissions)
      .where(and(eq(storyPermissions.storyId, storyId), eq(storyPermissions.isDeleted, false)));
    return [...new Set([ownerUserId, ...collaborators.map((row) => row.userId)])];
  }

  private async notifyAudience(storyId: string, ownerUserId: string): Promise<void> {
    for (const userId of await this.audienceFor(storyId, ownerUserId)) {
      emitUserEvent(userId, { type: 'story.published', storyId });
    }
  }

  /**
   * Runs the publication transaction, removing the already-written package if it does not go through.
   *
   * The .zip is written before the transaction on purpose (see `publish`), so the error path has to undo
   * that explicitly - otherwise a refused publication, because of a repeated version name for instance,
   * would leave a file no row references.
   */
  private async runPublishTransaction<T>(
    work: Parameters<typeof db.transaction<T>>[0],
    onFailure: () => Promise<void>,
  ): Promise<T> {
    try {
      return await db.transaction(work);
    } catch (error) {
      await onFailure().catch(() => undefined);
      throw error;
    }
  }

  /** Removes a version's blobs: the .zip and, when they were published, the manuscript and reader siblings. */
  private async deleteVersionBlobs(
    storyId: string,
    publicationId: string,
    published: {
      manuscriptFormat: string | null;
      readerByteSize: number | null;
      documentByteSize?: number | null;
    },
  ): Promise<void> {
    await publicationStorageService.delete(storyId, publicationId).catch(() => undefined);
    if (published.manuscriptFormat) {
      const extension =
        (FORMAT_META as Record<string, { extension: string }>)[published.manuscriptFormat]
          ?.extension ?? published.manuscriptFormat;
      await publicationStorageService
        .deleteManuscript(storyId, publicationId, extension)
        .catch(() => undefined);
    }
    if (published.readerByteSize != null) {
      await publicationStorageService.deleteReader(storyId, publicationId).catch(() => undefined);
    }
    if (published.documentByteSize != null) {
      await publicationStorageService.deleteDocument(storyId, publicationId).catch(() => undefined);
    }
  }

  async publish(
    userId: string,
    storyId: string,
    clientOperationVersion: number,
    labelMode: PublicationLabelMode,
    visibility: ShowcaseVisibility = 'public',
    password?: string,
    manuscript?: ManuscriptOptionsInput,
    reader?: ReaderOptionsInput,
    includePackage = true,
    arcId?: string,
    uploaded?: PublishUploadedArtifacts,
    document?: ReaderOptionsInput,
  ) {
    await this.assertShowcaseEnabled();
    const story = await this.assertOwnership(userId, storyId);

    // An adults-only story goes out only where the server allows mature content, and from a verified adult.
    const refusal = story.isNsfw ? await storyNsfwService.nsfwFlagRefusal(userId) : null;
    if (refusal) throw new AppError(403, refusal);

    // A release of one work carries its manuscript and/or the online reader, never the package: the
    // package is the whole story, and publishing Book I must not hand over Book II.
    if (arcId !== undefined) {
      if (includePackage) {
        throw new AppError(
          400,
          'A release of one work carries a manuscript and/or the online reader, never the story package.',
        );
      }
      for (const options of [manuscript, reader, document]) {
        if (options?.arcId !== undefined && options.arcId !== arcId) {
          throw new AppError(
            400,
            'The manuscript, the reader and the document must be of the work being released.',
          );
        }
      }
    }

    // The client also blocks the button, but the server decides: publishing a story with a pending local
    // change would produce a package matching what exists nowhere - not on the device, not here.
    if (clientOperationVersion !== story.lastOperationVersion) {
      throw new AppError(
        409,
        `This story is not in sync with the server (server is at ${story.lastOperationVersion}, you are at ${clientOperationVersion}). Sync it first, then publish.`,
      );
    }

    if (visibility === 'password' && !password) {
      throw new AppError(400, 'A password is required for password-protected stories.');
    }

    // A version with nothing to offer is no version: the package may be left out only when a
    // manuscript, the online reader or the story document is there instead.
    if (
      !includePackage &&
      manuscript === undefined &&
      reader === undefined &&
      document === undefined
    ) {
      throw new AppError(
        400,
        'Select at least one of the story package, the manuscript, the online reader and the story document.',
      );
    }

    // Before any packaging or compiling: a refused publication costs nothing. 429, not 403 - the
    // client already reads 403 as "the showcase is off".
    try {
      await tierEnforcementService.assertCanPublish(userId);
      if (arcId !== undefined) {
        await tierEnforcementService.assertCanPublishArc(userId, storyId, arcId);
      }
    } catch (error) {
      if (error instanceof TierLimitExceededError) {
        throw new AppError(429, error.message);
      }
      throw error;
    }

    // How many versions of a work (or of the whole story) the owner's plan keeps: `null` keeps
    // them all, and without a tier the long-standing five stay. Zero refuses upfront instead of
    // publishing a version only to delete it in the trim below.
    const tier = await tierEnforcementService.getEffectiveTier(userId);
    const versionsKept = tier ? tier.maxPublicationsPerStory : MAX_PUBLICATIONS_PER_STORY;
    if (versionsKept === 0) {
      throw new AppError(429, 'Your plan keeps no published versions of a story.');
    }

    // An upload without its options names no format, no work and no labels: the service could not
    // even pick the file extension. Refused before any packaging or compiling, like the rest.
    if (uploaded?.manuscript && manuscript === undefined) {
      throw new AppError(400, 'An uploaded manuscript needs its manuscript options.');
    }
    if (uploaded?.reader && reader === undefined) {
      throw new AppError(400, 'An uploaded reader needs its reader options.');
    }
    if (uploaded?.document && document === undefined) {
      throw new AppError(400, 'An uploaded story document needs its document options.');
    }

    let storyExport: FullStoryExportType | null = await this.exportImportService.exportStory(
      storyId,
      userId,
    );
    const publicationId = ulid();
    // Left out when the publisher asked for a manuscript and/or the reader only: no packaging cost.
    let zip = includePackage
      ? await buildStoryZipBytes(storyExport, (item) => readStoredMedia(item.hash))
      : null;

    // Validated and compiled before any blob is written, so a refused manuscript leaves no litter -
    // the same guarantee the .zip gets from the rollback below. `includeLooseScenes` needs no
    // branching branch here: the route compiler ignores it by construction.
    if (arcId !== undefined) assertArcBelongs(storyExport, arcId);
    const arcRow = arcId
      ? (storyExport.storyArcs ?? []).find((row) => row.id === arcId)
      : undefined;
    const ownerHandle = await ownerHandleOf(userId);
    const manuscriptOptions =
      manuscript === undefined
        ? null
        : parseManuscriptOptions(storyExport, { ...manuscript, ...(arcId ? { arcId } : {}) });
    const readerOptions =
      reader === undefined
        ? null
        : parseReaderOptions(storyExport, { ...reader, ...(arcId ? { arcId } : {}) });
    const documentOptions =
      document === undefined
        ? null
        : parseReaderOptions(storyExport, { ...document, ...(arcId ? { arcId } : {}) });
    // A file part selects the pre-compiled path for its artifact: the bytes are validated (cap,
    // extension/MIME, magic bytes) but never compiled - the device already did. Either artifact may
    // be pre-compiled while the other still compiles here.
    let compiledManuscript = manuscriptOptions
      ? uploaded?.manuscript
        ? validateUploadedManuscript(
            uploaded.manuscript.bytes,
            manuscriptOptions.format,
            uploaded.manuscript.filename,
            uploaded.manuscript.mimeType,
          )
        : await compileGate(() => compileManuscript(storyExport!, manuscriptOptions, ownerHandle))
      : null;
    let compiledReader = readerOptions
      ? uploaded?.reader
        ? validateUploadedReader(
            uploaded.reader.bytes,
            uploaded.reader.filename,
            uploaded.reader.mimeType,
          )
        : await compileGate(() => compileReader(storyExport!, readerOptions, ownerHandle))
      : null;
    let compiledDocument = documentOptions
      ? uploaded?.document
        ? await validateUploadedDocument(
            uploaded.document.bytes,
            uploaded.document.filename,
            uploaded.document.mimeType,
          )
        : await compileGate(() => compileDocument(storyExport!, documentOptions, ownerHandle))
      : null;
    // Explicit release between stages: the export fed every compile above and nothing below reads
    // it, so drop it now instead of carrying a whole book beside its compiled outputs.
    storyExport = null;

    // Uploaded bytes are checked only against the publication cap at validation time, never
    // against the gallery/storage ceilings: like server-compiled outputs, they are publication
    // artifacts, not gallery media.
    // Bytes before the row: a row with no blob is a broken download exposed on the site, while a blob with
    // no row is invisible. If the transaction below fails, the files are removed in the `catch` - without
    // that, every refused publication would leave an orphaned .zip taking up disk.
    if (zip) await publicationStorageService.store(storyId, publicationId, zip.bytes);
    if (compiledManuscript) {
      await publicationStorageService.storeManuscript(
        storyId,
        publicationId,
        compiledManuscript.bytes,
        compiledManuscript.format,
      );
    }
    if (compiledReader) {
      await publicationStorageService.storeReader(storyId, publicationId, compiledReader.bytes);
    }
    if (compiledDocument) {
      await publicationStorageService.storeDocument(storyId, publicationId, compiledDocument.bytes);
    }
    // The row below only needs scalars: release every staged byte blob now so a
    // package + manuscript + reader never sit side by side any longer than storage needs.
    const packageByteSize = zip ? zip.bytes.byteLength : 0;
    const packageMediaIncluded = zip ? zip.includedCount : 0;
    const packageMediaTotal = zip ? zip.totalCount : 0;
    const packageIncluded = zip !== null;
    const manuscriptFormat = compiledManuscript?.format ?? null;
    const manuscriptByteSize = compiledManuscript ? compiledManuscript.bytes.byteLength : null;
    const readerByteSize = compiledReader ? compiledReader.bytes.byteLength : null;
    const documentByteSize = compiledDocument ? compiledDocument.bytes.byteLength : null;
    zip = null;
    compiledManuscript = null;
    compiledReader = null;
    compiledDocument = null;

    const passwordHash = visibility === 'password' ? await hashPassword(password!) : null;

    const pruned = await this.runPublishTransaction(
      async (tx) => {
        const existing = await tx
          .select({ label: storyPublications.label })
          .from(storyPublications)
          .where(eq(storyPublications.storyId, storyId));

        // Visibility is written on every publication, not only when it changes: it is part of what the person
        // chose for *this* publication. Without rewriting it, publishing with the padlock off would silently
        // leave a story that was already protected as it was - the action would seem to have no effect at all.
        await tx
          .insert(storyShowcaseEntries)
          .values({ storyId, ownerUserId: userId, labelMode, visibility, passwordHash })
          .onConflictDoUpdate({
            target: storyShowcaseEntries.storyId,
            set: { labelMode, visibility, passwordHash, updatedAt: new Date() },
          });

        await tierEnforcementService.recordPublication(tx, userId, storyId);

        await tx.insert(storyPublications).values({
          id: publicationId,
          storyId,
          arcId: arcId ?? null,
          ownerUserId: userId,
          label: buildPublicationLabel(
            labelMode,
            story.lastOperationVersion,
            new Date(),
            existing.map((row) => row.label),
          ),
          operationVersion: story.lastOperationVersion,
          formatVersion: CURRENT_STORY_FORMAT_VERSION,
          byteSize: packageByteSize,
          mediaIncluded: packageMediaIncluded,
          mediaTotal: packageMediaTotal,
          packageIncluded,
          manuscriptFormat,
          manuscriptByteSize,
          readerByteSize,
          documentByteSize,
          snapshot: this.snapshotOf(story, arcRow),
        });

        // The trimming is done here rather than in SQL because `OFFSET` without `LIMIT` is invalid on SQLite.
        // `versionsKept` is never 0 here (refused above); `null` keeps everything, so no surplus.
        const existingIds = (
          await tx
            .select({
              id: storyPublications.id,
              arcId: storyPublications.arcId,
              manuscriptFormat: storyPublications.manuscriptFormat,
              readerByteSize: storyPublications.readerByteSize,
              documentByteSize: storyPublications.documentByteSize,
            })
            .from(storyPublications)
            .where(eq(storyPublications.storyId, storyId))
            .orderBy(desc(storyPublications.createdAt), desc(storyPublications.id))
        )
          // Each work keeps its own versions; the universe's versions are a group of their own.
          .filter((row) => (row.arcId ?? null) === (arcId ?? null));
        const surplus = versionsKept === null ? [] : existingIds.slice(versionsKept);

        if (surplus.length > 0) {
          const ids = surplus.map((row) => row.id);
          await tx.delete(storyPublications).where(inArray(storyPublications.id, ids));
          return surplus;
        }
        return [];
      },
      // Rollback reads the captured scalars, not the released blobs above: by the time this runs,
      // `zip`/`compiledManuscript`/`compiledReader` are already null, but storage still holds the bytes.
      async () => {
        if (packageIncluded) await publicationStorageService.delete(storyId, publicationId);
        if (manuscriptFormat) {
          const extension = FORMAT_META[manuscriptFormat].extension;
          await publicationStorageService.deleteManuscript(storyId, publicationId, extension);
        }
        if (readerByteSize !== null) {
          await publicationStorageService.deleteReader(storyId, publicationId);
        }
        if (documentByteSize !== null) {
          await publicationStorageService.deleteDocument(storyId, publicationId);
        }
      },
    );

    // After the commit: if a blob delete fails, the worst case is an orphaned file, not a version listed
    // on the site whose download no longer exists.
    for (const row of pruned) {
      await this.deleteVersionBlobs(storyId, row.id, row);
    }

    await this.notifyAudience(storyId, userId);
    return this.getPublication(storyId, publicationId);
  }

  async getPublication(storyId: string, publicationId: string) {
    return db.query.storyPublications.findFirst({
      where: and(eq(storyPublications.id, publicationId), eq(storyPublications.storyId, storyId)),
    });
  }

  async listForStory(userId: string, storyId: string) {
    await this.assertOwnership(userId, storyId);
    const entry = await db.query.storyShowcaseEntries.findFirst({
      where: eq(storyShowcaseEntries.storyId, storyId),
    });
    const publications = await db
      .select()
      .from(storyPublications)
      .where(eq(storyPublications.storyId, storyId))
      .orderBy(desc(storyPublications.createdAt));

    return {
      visibility: (entry?.visibility ?? 'public') as ShowcaseVisibility,
      labelMode: (entry?.labelMode ?? 'both') as PublicationLabelMode,
      // Only whether a password exists, never which one - the app needs that to say "password protected" and
      // to offer changing it, and nothing beyond that.
      hasPassword: !!entry?.passwordHash,
      isPublished: !!entry,
      publications,
    };
  }

  /**
   * Every publication of the stories the person can read - their own and the ones shared with them. It
   * is what the app uses to find out, on reconnection, what was published while it was away: the event
   * bus is in memory and resends nothing.
   */
  async listVisibleTo(userId: string) {
    const owned = await db
      .select({ storyId: stories.id })
      .from(stories)
      .where(and(eq(stories.userId, userId), eq(stories.isDeleted, false)));
    const shared = await db
      .select({ storyId: storyPermissions.storyId })
      .from(storyPermissions)
      .where(and(eq(storyPermissions.userId, userId), eq(storyPermissions.isDeleted, false)));

    const storyIds = [...new Set([...owned, ...shared].map((row) => row.storyId))];
    if (storyIds.length === 0) {
      return [];
    }

    return db
      .select()
      .from(storyPublications)
      .where(inArray(storyPublications.storyId, storyIds))
      .orderBy(desc(storyPublications.createdAt));
  }

  async setVisibility(
    userId: string,
    storyId: string,
    visibility: ShowcaseVisibility,
    password?: string,
  ) {
    await this.assertShowcaseEnabled();
    await this.assertOwnership(userId, storyId);

    const entry = await db.query.storyShowcaseEntries.findFirst({
      where: eq(storyShowcaseEntries.storyId, storyId),
    });
    if (!entry) {
      throw new AppError(404, 'This story is not published.');
    }
    if (visibility === 'password' && !password) {
      throw new AppError(400, 'A password is required for password-protected stories.');
    }

    const [updated] = await db
      .update(storyShowcaseEntries)
      .set({
        visibility,
        passwordHash: visibility === 'password' ? await hashPassword(password!) : null,
        updatedAt: new Date(),
      })
      .where(eq(storyShowcaseEntries.storyId, storyId))
      .returning();

    // The hash does not come back even for the owner: it has no use outside, and what does not leave here
    // cannot end up in a log or an open network tab.
    return {
      storyId: updated.storyId,
      ownerUserId: updated.ownerUserId,
      visibility: updated.visibility,
      labelMode: updated.labelMode,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      hasPassword: visibility === 'password',
    };
  }

  async deletePublication(userId: string, storyId: string, publicationId: string): Promise<void> {
    await this.assertOwnership(userId, storyId);
    const publication = await this.getPublication(storyId, publicationId);
    if (!publication) {
      throw new AppError(404, 'Publication not found.');
    }

    await db.transaction(async (tx) => {
      await tx.delete(storyPublications).where(eq(storyPublications.id, publicationId));
      const left = await tx
        .select({ id: storyPublications.id })
        .from(storyPublications)
        .where(eq(storyPublications.storyId, storyId));
      // With no version left there is nothing to show: the story leaves the showcase along with it.
      if (left.length === 0) {
        await tx.delete(storyShowcaseEntries).where(eq(storyShowcaseEntries.storyId, storyId));
      } else {
        await tx
          .update(storyShowcaseEntries)
          .set({ updatedAt: new Date() })
          .where(eq(storyShowcaseEntries.storyId, storyId));
      }
    });

    await this.deleteVersionBlobs(storyId, publicationId, publication);
    await this.notifyAudience(storyId, userId);
  }

  async unpublish(userId: string, storyId: string): Promise<void> {
    await this.assertOwnership(userId, storyId);

    const removed = await db.transaction(async (tx) => {
      const publications = await tx
        .select({
          id: storyPublications.id,
          manuscriptFormat: storyPublications.manuscriptFormat,
          readerByteSize: storyPublications.readerByteSize,
          documentByteSize: storyPublications.documentByteSize,
        })
        .from(storyPublications)
        .where(eq(storyPublications.storyId, storyId));
      await tx.delete(storyPublications).where(eq(storyPublications.storyId, storyId));
      await tx.delete(storyShowcaseEntries).where(eq(storyShowcaseEntries.storyId, storyId));
      return publications;
    });

    for (const row of removed) {
      await this.deleteVersionBlobs(storyId, row.id, row);
    }
    await this.notifyAudience(storyId, userId);
  }
}

export const storyPublicationService = new StoryPublicationService();
