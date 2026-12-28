import type { ArcMedium, EffectiveStoryRole, FullStoryExportType } from '@keres/shared';
import { DEFAULT_ARC_MEDIUM, STORY_OWNER_ONLY_FIELDS } from '@keres/shared';
import { and, count, eq, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { StoryInsert, StorySelect } from '@/src/db/schema';
import type { ServerSelect } from '@/src/db/schemas/servers';
import {
  choices,
  comments,
  favorites,
  operationLogs,
  plots,
  servers,
  stories,
  storyPermissions,
  syncConflicts,
} from '@/src/db/schema';
import type { Create } from '@/src/utils/entity/entityUtils';
import { getChangedFields, prepareNewEntityData } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import i18n from '@/src/utils/format/i18n';
import {
  assertStoryIsOwned,
  assertStoryIsWritable,
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
  StoryOwnerOnlyError,
} from '@/src/services/sync/syncUtils';
import { createKeresAxiosInstance, isOfflineError } from '@/src/services/api/apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { mediaFileService } from '@/src/services/media/MediaFileService';
import { createServerService } from '@/src/services/servers/ServerService';
import { createChoiceService } from '@/src/services/storymanagement/choices-stats/ChoiceService';
import { createCommentService } from '@/src/services/storymanagement/notes-tags-comments/CommentService';
import { createFavoriteService } from '@/src/services/storymanagement/notes-tags-comments/FavoriteService';
import { createSceneService } from '@/src/services/storymanagement/scenes-chapters/SceneService';
import { SQLiteStoryPackageExporter } from '@/src/services/storymanagement/packs/story-packages/SQLiteStoryPackageExporter';
import { importSQLiteStoryPackage } from '@/src/services/storymanagement/packs/story-packages/SQLiteStoryPackageImporter';
import { createStoryArcService } from '@/src/services/storymanagement/scenes-chapters/StoryArcService';
import { purgeStoryLocally } from './storyLocalPurge';
import type { LinearCompatibilityResult } from './storyTypeConversion';
import {
  checkLinearCompatibility as checkLinearCompatibilityGraph,
  classifyEdges,
  computeChapterChainOrder,
  groupScenesByChapter,
  loadStoryGraph,
} from './storyTypeConversion';
import { logger } from '@/src/utils/logging/logger';

/**
 * Wipes a story and every entity that belongs to it from the local database. Story
 * deletion is the one entity in this app that's always permanent locally - unlike every
 * other entity, which soft-deletes so the change can sync - because a story is the sync
 * unit itself: once it's gone, there's nothing left to reconcile it against, and leaving
 * a tombstone around only lets its (often fixed, e.g. example-story) ID collide with a
 * future re-creation. See deleteStory for the server-notification step this follows.
 */
/**
 * Deletes every child-table row for a story, without touching the `stories` row itself.
 * Shared by `purgeStoryLocally` (real deletion, which deletes the story row right after this)
 * and `importFullStory` (defensive: a story ID about to be imported was just confirmed to have
 * no `stories` row, but earlier partial/failed imports or deletions - see the bug this fixed,
 * `locationRelations`/`attributeValues`/`storySchemaFields` were missing from this list until
 * now - could still have left orphaned child rows behind under the same ID).
 */
export interface StoryService {
  getAllStories(currentLocalUserId?: string): Promise<StorySelect[]>;
  getStoryById(storyId: string, currentLocalUserId?: string): Promise<StorySelect | undefined>;
  /** `options.arcMedium` is the form of the work the story's default Arc starts with. */
  createStory(
    currentUserId: string,
    storyData: Create<StoryInsert>,
    options?: { arcMedium?: ArcMedium },
  ): Promise<StorySelect>;
  updateStory(
    currentUserId: string,
    storyId: string,
    storyData: Partial<
      Omit<
        StoryInsert,
        'id' | 'userId' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
      >
    >,
  ): Promise<void>;
  updateStoryFavoriteStatus(
    currentUserId: string,
    storyId: string,
    isFavorite: boolean,
  ): Promise<void>;
  deleteStory(storyId: string): Promise<void>;
  checkLinearCompatibility(storyId: string): Promise<LinearCompatibilityResult>;
  /**
   * How many active Plots the story has. Plots only exist in linear stories, so the
   * settings screen consults this before offering the conversion to branching - the
   * same care `checkLinearCompatibility` takes in the opposite direction.
   */
  countActivePlots(storyId: string): Promise<number>;
  convertStoryType(
    currentUserId: string,
    storyId: string,
    targetType: 'linear' | 'branching',
  ): Promise<void>;
  unlinkFromServer(currentUserId: string, storyId: string): Promise<void>;
  /**
   * Detaches an owned story from its server WITHOUT any server call: the story stays on this device as a
   * local story, its unsent operations and conflicts are dropped so nothing pushes it later, and the server's
   * copy is left to the server's own rules. Used when the account itself is being deleted, where the session
   * may already be gone and a server-side delete would also take the story away from collaborators.
   */
  detachFromServerLocally(currentUserId: string, storyId: string): Promise<void>;
  /**
   * Removes this device's copy of a story somebody else owns, once the caller has left it on the server.
   * Refuses the owner's story and a story never linked to a server: those are deleted, not left.
   */
  discardCollaboratedCopy(storyId: string): Promise<void>;
  importFullStory(
    userId: string,
    fullStoryData: FullStoryExportType,
    queriedServerId: string | null,
    role?: EffectiveStoryRole | null,
    localMediaPaths?: Map<string, string>,
    localImportStoryId?: string,
  ): Promise<string>;
  exportFullStory(storyId: string): Promise<FullStoryExportType>;
}

/**
 * Asks a story's server to delete its copy and returns the conflict the server reported, if any. The
 * route answers 200 and reports each operation's outcome in the body, so a refusal is only seen here.
 */
async function requestServerStoryDelete(server: ServerSelect, storyId: string) {
  const client = createKeresAxiosInstance({ baseURL: server.url });
  client.setTokenProvider(authTokenManager);
  client.setActiveServer(server);
  const response = await client.post(`/sync/${storyId}`, [
    {
      entity: 'Story',
      id: storyId,
      type: 'delete',
    },
  ]);
  return (
    response.data?.conflicts as
      | { entity: string; entityId: string; message?: string; reason?: string }[]
      | undefined
  )?.find((c) => c.entity === 'Story' && c.entityId === storyId);
}

export const createStoryService = (db: AppDrizzleClient): StoryService => {
  const serverService = createServerService(db);
  const favoriteService = createFavoriteService(db);
  const commentService = createCommentService(db);
  const sceneService = createSceneService(db);
  const choiceService = createChoiceService(db);
  /** getUserIdForOperation's rule, for a story link that is not (yet) the stored row's. */
  const userIdForServer = async (serverId: string | null | undefined, currentUserId: string) => {
    const server = serverId ? await serverService.getServerById(serverId) : undefined;
    return server?.idUser || currentUserId;
  };
  /** The story with this user's favourite flag applied (a story is favourited under its own id). */
  const withFavoriteFlag = async (
    story: StorySelect,
    currentLocalUserId: string,
  ): Promise<StorySelect> => ({
    ...story,
    isFavorite: await favoriteService.isFavorite(
      story.id,
      story.id,
      'Story',
      currentLocalUserId,
      story.isFavorite,
    ),
  });
  return {
    async getAllStories(currentLocalUserId?: string): Promise<StorySelect[]> {
      const rows = await db.select().from(stories).where(eq(stories.isDeleted, false)).all();
      if (!currentLocalUserId) return rows;
      return Promise.all(rows.map((story) => withFavoriteFlag(story, currentLocalUserId)));
    },

    async getStoryById(
      storyId: string,
      currentLocalUserId?: string,
    ): Promise<StorySelect | undefined> {
      const story = await db
        .select()
        .from(stories)
        .where(and(eq(stories.id, storyId), eq(stories.isDeleted, false)))
        .get();
      if (!story || !currentLocalUserId) return story;
      return withFavoriteFlag(story, currentLocalUserId);
    },

    async createStory(
      currentUserId: string,
      storyData: Create<StoryInsert>,
      options?: { arcMedium?: ArcMedium },
    ): Promise<StorySelect> {
      const newStory = prepareNewEntityData<StoryInsert>({ ...storyData, userId: currentUserId });
      // The row getUserIdForOperation would read does not exist until the unit below commits.
      const userIdToLog = await userIdForServer(newStory.serverId, currentUserId);
      const result = await runLocalWrite(db, newStory.id, () => {
        const inserted = db.insert(stories).values(newStory).returning().get();
        recordLocalOperationSync(db, newStory.id, userIdToLog, 'create', 'Story', newStory.id, {
          ...newStory,
        }); // Pass serializable data
        return inserted;
      });

      // After the story's create: the default arc's operation points at it.
      await createStoryArcService(db).createArc(currentUserId, {
        storyId: newStory.id,
        title: 'Arc',
        description: null,
        sortOrder: 0,
        color: null,
        icon: null,
        themeOverride: null,
        medium: options?.arcMedium ?? DEFAULT_ARC_MEDIUM,
        vocabulary: null,
        author: null,
        coverGalleryId: null,
        isDefault: true,
      });

      return result;
    },

    async updateStory(
      currentUserId: string,
      storyId: string,
      storyData: Partial<
        Omit<
          StoryInsert,
          'id' | 'userId' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
        >
      >,
    ): Promise<void> {
      const originalStory = await this.getStoryById(storyId);

      if (!originalStory) {
        throw new Error(`Story with ID ${storyId} not found.`);
      }
      await assertStoryIsWritable(db, storyId, 'Story');

      const dataToPersist = { ...storyData };
      // The list is `@keres/shared`'s - the same one the server enforces on receiving the
      // synchronization (`SyncService`). A collaborator who resends the current value has the field
      // removed, so it does not become an operation in the log; whoever genuinely tries to change it gets an error, instead
      // of writing a policy the push would return forever.
      if (originalStory.serverId && originalStory.myRole !== 'owner') {
        const editable = dataToPersist as Record<string, unknown>;
        const original = originalStory as unknown as Record<string, unknown>;
        const attempted = STORY_OWNER_ONLY_FIELDS.filter(
          (field) => editable[field] !== undefined && editable[field] !== original[field],
        );
        if (attempted.length > 0) {
          throw new StoryOwnerOnlyError(i18n.t('story_owner_only_error'));
        }
        for (const field of STORY_OWNER_ONLY_FIELDS) {
          delete editable[field];
        }
      }

      const targetFavoriteBehavior =
        dataToPersist.favoriteBehavior ?? originalStory.favoriteBehavior;
      if (targetFavoriteBehavior !== 'global' && dataToPersist.isFavorite !== undefined) {
        await favoriteService.setFavorite(
          storyId,
          storyId,
          'Story',
          currentUserId,
          dataToPersist.isFavorite,
        );
        delete dataToPersist.isFavorite;
      }

      // Pre-check against a merged copy, not `storyData` alone - `storyData` is a bare partial,
      // so diffing it directly against `originalStory` would flag every field the caller didn't
      // include (id, userId, serverId, ...) as "removed" and never actually skip a no-op save.
      const potentialNewState = { ...originalStory, ...dataToPersist };
      const preCheckChanges = getChangedFields(originalStory, potentialNewState);
      delete preCheckChanges.version;
      delete preCheckChanges.updatedAt;

      if (Object.keys(preCheckChanges).length === 0) {
        logger.debug(
          `No significant changes detected for story ${storyId}. Skipping update and operation log.`,
        );
        return;
      }

      // Resolved against the link the row has AFTER this write, as getUserIdForOperation did when it
      // ran after the update: unlinking clears `serverId`, and that update is the local user's.
      const userIdToLog = await userIdForServer(
        dataToPersist.serverId !== undefined ? dataToPersist.serverId : originalStory.serverId,
        currentUserId,
      );
      await runLocalWrite(db, storyId, () => {
        const updatedStory = db
          .update(stories)
          .set({ ...dataToPersist, updatedAt: new Date(), version: sql`${stories.version} + 1` })
          .where(eq(stories.id, storyId))
          .returning()
          .get();

        if (!updatedStory) {
          throw new Error(`Failed to update story ${storyId} or story not found.`);
        }

        // Diffed against the actual persisted row, not the raw `storyData` input - logging the
        // input directly would record every field the form sends (title, description, genre...)
        // as "changed" even when only one of them actually was.
        const changes = getChangedFields(originalStory, updatedStory);
        delete changes.updatedAt;
        recordLocalOperationSync(db, storyId, userIdToLog, 'update', 'Story', storyId, changes);
      });
      entityEventEmitter.emit('story_changed', storyId, storyId);
    },

    async checkLinearCompatibility(storyId: string): Promise<LinearCompatibilityResult> {
      return checkLinearCompatibilityGraph(db, storyId);
    },

    async countActivePlots(storyId: string): Promise<number> {
      const row = await db
        .select({ count: count() })
        .from(plots)
        .where(and(eq(plots.storyId, storyId), eq(plots.isDeleted, false)))
        .get();
      return row?.count ?? 0;
    },

    async convertStoryType(
      currentUserId: string,
      storyId: string,
      targetType: 'linear' | 'branching',
    ): Promise<void> {
      const story = await this.getStoryById(storyId);
      if (!story) {
        throw new Error(`Story with ID ${storyId} not found.`);
      }
      await assertStoryIsWritable(db, storyId, 'Story');
      await assertStoryIsOwned(db, storyId);
      if (story.type === targetType) {
        return;
      }

      if (targetType === 'branching') {
        // Linear -> Branching: always allowed. Each pair of consecutive scenes (by index,
        // within the chapter) becomes an explicit Choice, including the bridge between the end of one
        // chapter and the start of the next - the same shape the validation below accepts on the way back,
        // so the round-trip conversion is stable.
        const { storyChapters, storyScenes } = await loadStoryGraph(db, storyId);
        const nonEmptyChapters = groupScenesByChapter(storyChapters, storyScenes);

        for (const { scenes: chapterScenes } of nonEmptyChapters) {
          for (let i = 0; i < chapterScenes.length - 1; i++) {
            await choiceService.createChoice(currentUserId, {
              storyId,
              sceneId: chapterScenes[i].id,
              nextSceneId: chapterScenes[i + 1].id,
              text: chapterScenes[i + 1].name,
            });
          }
        }
        for (let i = 0; i < nonEmptyChapters.length - 1; i++) {
          const lastSceneOfCurrent =
            nonEmptyChapters[i].scenes[nonEmptyChapters[i].scenes.length - 1];
          const firstSceneOfNext = nonEmptyChapters[i + 1].scenes[0];
          await choiceService.createChoice(currentUserId, {
            storyId,
            sceneId: lastSceneOfCurrent.id,
            nextSceneId: firstSceneOfNext.id,
            text: firstSceneOfNext.name,
          });
        }

        await this.updateStory(currentUserId, storyId, { type: 'branching' });
        return;
      }

      // Branching -> Linear: only when the graph is compatible - the UI should call
      // `checkLinearCompatibility` first and not even offer this conversion if it is not; the check
      // here is only the safety net against a race between the two calls.
      const compatibility = await checkLinearCompatibilityGraph(db, storyId);
      if (!compatibility.compatible) {
        throw new Error(
          `Story is not compatible with Linear conversion: ${compatibility.reasons.map((r) => `${r.chapterName} (${r.kind})`).join(', ')}`,
        );
      }

      const { storyChapters, storyScenes, storyChoices } = await loadStoryGraph(db, storyId);
      const nonEmptyChapters = groupScenesByChapter(storyChapters, storyScenes);
      const { intraEdgesByChapter } = classifyEdges(nonEmptyChapters, storyChoices);

      const orders: { chapterId: string; newOrder: { id: string; newIndex: number }[] }[] = [];
      for (const { chapter, scenes: chapterScenes } of nonEmptyChapters) {
        const intraEdges = intraEdgesByChapter.get(chapter.id) ?? [];
        const order = computeChapterChainOrder(chapterScenes, intraEdges);
        const sceneById = new Map(chapterScenes.map((s) => [s.id, s]));
        // 1..N within the chapter, like every scene: the conversion is precisely where the order
        // stops being given by the choices and starts being given by the index. Written as the
        // chapters' orders, the only thing that positions scenes in sync - all in one write.
        const newOrder = order.map((sceneId, position) => ({
          id: sceneId,
          newIndex: position + 1,
        }));
        if (newOrder.some((item) => sceneById.get(item.id)!.index !== item.newIndex)) {
          orders.push({ chapterId: chapter.id, newOrder });
        }
      }
      await sceneService.reorderScenesInChapters(currentUserId, storyId, orders);

      // Every choice disappears in the conversion to Linear - linear mode never stores per-Choice
      // navigation data, and a future reconversion to Branching generates new choices
      // from the scenes' order (see the branch above).
      const remainingChoices = await db
        .select({ id: choices.id })
        .from(choices)
        .where(and(eq(choices.storyId, storyId), eq(choices.isDeleted, false)))
        .all();
      for (const choice of remainingChoices) {
        await choiceService.deleteChoice(currentUserId, choice.id);
      }

      await this.updateStory(currentUserId, storyId, { type: 'linear' });
    },

    async updateStoryFavoriteStatus(
      currentUserId: string,
      storyId: string,
      isFavorite: boolean,
    ): Promise<void> {
      const originalStory = await this.getStoryById(storyId, currentUserId);

      if (!originalStory) {
        throw new Error(`Story with ID ${storyId} not found.`);
      }

      // If the favorite status hasn't actually changed, skip the update and logging
      if (originalStory.isFavorite === isFavorite) {
        logger.debug(
          `Story ${storyId} favorite status is already ${isFavorite}. Skipping update and operation log.`,
        );
        return;
      }
      if (originalStory.favoriteBehavior !== 'global') {
        await favoriteService.setFavorite(storyId, storyId, 'Story', currentUserId, isFavorite);
        return;
      }
      await assertStoryIsWritable(db, storyId, 'Story');

      const userIdToLog = await getUserIdForOperation(db, serverService, storyId, currentUserId);
      await runLocalWrite(db, storyId, () => {
        const updatedStory = db
          .update(stories)
          .set({ isFavorite, updatedAt: new Date(), version: sql`${stories.version} + 1` })
          .where(eq(stories.id, storyId))
          .returning({ isFavorite: stories.isFavorite, version: stories.version })
          .get();

        if (!updatedStory) {
          throw new Error(
            `Failed to update favorite status for story ${storyId} or story not found.`,
          );
        }

        recordLocalOperationSync(db, storyId, userIdToLog, 'update', 'Story', storyId, {
          isFavorite: updatedStory.isFavorite,
          version: updatedStory.version,
        });
      });
    },

    async deleteStory(storyId: string): Promise<void> {
      const storyToDelete = await db.query.stories.findFirst({
        where: eq(stories.id, storyId),
      });

      if (!storyToDelete) {
        logger.warn(`Attempted to delete non-existent story ${storyId}.`);
        return;
      }
      await assertStoryIsWritable(db, storyId, 'Story');
      await assertStoryIsOwned(db, storyId);

      // Story deletion is always permanent and always local-first (see purgeStoryLocally).
      // If the story is attached to a server, make a best-effort attempt to tell it first
      // - so its own copy gets soft-deleted there too and stays recoverable - but a
      // failed/offline attempt never blocks the local purge; deleting a story here is the
      // end of it on this device regardless of connectivity.
      if (storyToDelete.serverId) {
        const server = await db.query.servers.findFirst({
          where: eq(servers.id, storyToDelete.serverId),
        });
        if (server?.url) {
          try {
            // No `version`: the local `stories.version` was never in lockstep with the
            // server's, so sending the number from here would make OCC refuse the delete. The server
            // fills in the current version when the owner omits the base (for a Story delete only).
            // No `operationTime` either: the server refuses any time more than 1s
            // ahead of its own clock (`parseOperationTime`), and the
            // device/emulator clock has no guarantee whatsoever of being in sync with the
            // server's. Omitting it lets the server use its own `new Date()` - the only
            // clock that check can safely compare against.
            const conflict = await requestServerStoryDelete(server, storyId);
            if (conflict) {
              logger.warn(
                `Server rejected deletion for story ${storyId} (proceeding with local deletion regardless): ${conflict.message || conflict.reason}`,
              );
            }
          } catch (err) {
            if (!isOfflineError(err)) {
              logger.warn(
                `Failed to notify server of deletion for story ${storyId} (proceeding with local deletion regardless):`,
                (err as Error)?.message || err,
              );
            }
          }
        }
      }

      await purgeStoryLocally(db, storyId);

      // Safe to remove unconditionally: local media lives under a per-story directory
      // (see mediaFileService.storyMediaDirectory), never shared with any other story on
      // this device, so no other story can still be referencing a file in it.
      mediaFileService.deleteStoryMedia(storyId);
    },

    async discardCollaboratedCopy(storyId: string): Promise<void> {
      const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
      if (!story) return;
      if (!story.serverId || story.myRole === 'owner') {
        throw new Error('Only the copy of a story somebody else owns can be discarded this way.');
      }
      await purgeStoryLocally(db, storyId);
      // Per-story directory, never shared (see `deleteStory`).
      mediaFileService.deleteStoryMedia(storyId);
    },

    async unlinkFromServer(currentUserId: string, storyId: string): Promise<void> {
      const story = await this.getStoryById(storyId);
      if (!story) {
        throw new Error(`Story with ID ${storyId} not found.`);
      }
      if (!story.serverId) {
        return; // Already fully local.
      }
      await assertStoryIsWritable(db, storyId, 'Story');
      await assertStoryIsOwned(db, storyId);

      const server = await db.query.servers.findFirst({ where: eq(servers.id, story.serverId) });
      if (!server?.url) {
        // The server row itself is gone locally - nothing to notify, just drop the stale link.
        if (server?.idUser) {
          await favoriteService.migrateUserIdentity(storyId, server.idUser, currentUserId);
          await commentService.migrateAuthorIdentity(storyId, server.idUser, currentUserId);
        } else {
          // The downloaded story keeps only the account's own favourites. If the server
          // registration has vanished, those rows are the only remaining source for recovering the identity.
          const formerUserIds = await db
            .selectDistinct({ userId: favorites.userId })
            .from(favorites)
            .where(eq(favorites.storyId, storyId))
            .all();
          for (const { userId } of formerUserIds) {
            await favoriteService.migrateUserIdentity(storyId, userId, currentUserId);
          }
          const formerAuthorIds = await db
            .selectDistinct({ authorUserId: comments.authorUserId })
            .from(comments)
            .where(eq(comments.storyId, storyId))
            .all();
          for (const { authorUserId } of formerAuthorIds) {
            await commentService.migrateAuthorIdentity(storyId, authorUserId, currentUserId);
          }
        }
        await this.updateStory(currentUserId, storyId, {
          serverId: null,
          lastPublicFavoriteLog: 0,
        });
        return;
      }

      // Unlike deleteStory's best-effort notification (the local purge happens regardless of
      // connectivity), this one has to succeed - it's the only thing that actually removes the
      // story's data from the server, which is the whole point of taking it offline. The
      // caller (UI) is expected to have already confirmed ownership and zero collaborators
      // before offering this action at all.
      //
      // No `version` in the payload, same reasoning as deleteStory: local `stories.version`
      // was never kept in lockstep with the server's copy, so sending it would make OCC
      // reject this almost every time. The server fills in the live version when the owner
      // omits the base on a Story delete.
      //
      // No `operationTime` either: the server rejects any timestamp more than 1s ahead of
      // its own clock (`parseOperationTime`), and a device/emulator's clock has no guarantee
      // of being in sync with the server's. Omitting it lets the server fall back to its own
      // `new Date()` - the only clock this check can safely compare against.
      // The route always answers 200 and reports per-operation outcome in the body - a
      // rejected operation never throws, so this check is the only way to actually know
      // whether the server's copy is gone.
      const conflict = await requestServerStoryDelete(server, storyId);
      if (conflict) {
        throw new Error(
          `Server rejected the delete: ${conflict.message || conflict.reason || 'unknown reason'}`,
        );
      }

      await favoriteService.migrateUserIdentity(storyId, server.idUser, currentUserId);
      // Comments mirror favourites: without this the owner's own comments keep the server
      // identity after unlinking, and authorship checks stop recognising them as theirs.
      await commentService.migrateAuthorIdentity(storyId, server.idUser, currentUserId);
      await this.updateStory(currentUserId, storyId, { serverId: null, lastPublicFavoriteLog: 0 });
    },

    async detachFromServerLocally(currentUserId: string, storyId: string): Promise<void> {
      const story = await this.getStoryById(storyId);
      if (!story) {
        throw new Error(`Story with ID ${storyId} not found.`);
      }
      if (!story.serverId) {
        return; // Already fully local.
      }
      await assertStoryIsOwned(db, storyId);

      // Same identity move as unlinking: the owner's favourites and comments were filed under the
      // account's id on that server, which means nothing once the account is gone.
      const server = await db.query.servers.findFirst({ where: eq(servers.id, story.serverId) });
      if (server?.idUser) {
        await favoriteService.migrateUserIdentity(storyId, server.idUser, currentUserId);
        await commentService.migrateAuthorIdentity(storyId, server.idUser, currentUserId);
      }

      // One unit under the story's op-log lock: the link is cleared and nothing that could still
      // reach the server survives it - unsent operations, conflicts held for review, and the
      // story's permission cache (the server owns collaborators). No server call is made here.
      await runLocalWrite(db, storyId, () => {
        db.update(stories)
          .set({ serverId: null, lastPublicFavoriteLog: 0, updatedAt: new Date() })
          .where(eq(stories.id, storyId))
          .run();
        db.delete(operationLogs).where(eq(operationLogs.storyId, storyId)).run();
        db.delete(syncConflicts).where(eq(syncConflicts.storyId, storyId)).run();
        db.delete(storyPermissions).where(eq(storyPermissions.storyId, storyId)).run();
      });
      entityEventEmitter.emit('story_changed', storyId);
    },

    async exportFullStory(storyId: string): Promise<FullStoryExportType> {
      return new SQLiteStoryPackageExporter(db).exportStory(storyId);
    },

    async importFullStory(
      userId: string,
      fullStoryData: FullStoryExportType,
      queriedServerId: string | null,
      role: EffectiveStoryRole | null = null,
      localMediaPaths?: Map<string, string>,
      localImportStoryId?: string,
    ): Promise<string> {
      return importSQLiteStoryPackage(
        db,
        userId,
        fullStoryData,
        queriedServerId,
        role,
        localMediaPaths,
        localImportStoryId,
      );
    },
  };
};
