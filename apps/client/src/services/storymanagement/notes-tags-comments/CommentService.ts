import type { CommentEntityType } from '@keres/shared';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AppDrizzleClient, CommentSelect } from '@/src/db';
import { comments } from '@/src/db';
import { createULID } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import i18n from '@/src/utils/format/i18n';
import {
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
  StoryReadOnlyError,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService';

export type CommentTarget =
  | { fieldKey: string; fieldId?: never }
  | { fieldId: string; fieldKey?: never };

export interface CreateCommentInput {
  contentSnapshot: string | null;
  excerptText: string | null;
  commentText: string;
  criticality: number;
}

export interface CommentService {
  getCommentsForEntity(
    storyId: string,
    entityType: CommentEntityType,
    entityId: string,
  ): Promise<CommentSelect[]>;
  getCommentsForEntities(
    storyId: string,
    entityType: CommentEntityType,
    entityIds: string[],
  ): Promise<CommentSelect[]>;
  getAllCommentsForStory(
    storyId: string,
    opts: { page: number; pageSize: number },
  ): Promise<{ items: CommentSelect[]; total: number }>;
  createComment(
    currentUserId: string,
    storyId: string,
    entityType: CommentEntityType,
    entityId: string,
    target: CommentTarget,
    input: CreateCommentInput,
  ): Promise<CommentSelect>;
  updateComment(
    currentUserId: string,
    commentId: string,
    changes: { commentText?: string; excerptText?: string | null; criticality?: number },
  ): Promise<CommentSelect>;
  deleteComment(currentUserId: string, commentId: string, isStoryOwner: boolean): Promise<boolean>;
  migrateAuthorIdentity(storyId: string, fromUserId: string, toUserId: string): Promise<void>;
}

export const createCommentService = (db: AppDrizzleClient): CommentService => {
  const serverService = createServerService(db);

  /**
   * The same "fail fast before the sync reload" check as `assertStoryIsWritable`, but with
   * the `allowReaderComments` exception: a reader may write Comments if the story (only
   * relevant when linked to a server) allows it. `assertStoryIsWritable` is no good here
   * because it is fixed on owner/writer, without that per-entity exception (the same reason
   * FavoriteService does not use it either).
   */
  const assertCanWriteComment = async (storyId: string): Promise<void> => {
    const story = await db.query.stories.findFirst({
      where: (stories, { eq }) => eq(stories.id, storyId),
      columns: { myRole: true, serverId: true, allowReaderComments: true, capabilities: true },
    });
    if (!story?.serverId) return;
    // A capability snapshot decides Comment writing directly (the server resolved the
    // reader-comments flag into it); absent a grant, the legacy rule below stands.
    const grant = story.capabilities?.write?.Comment;
    if (grant === true) return;
    if (grant === false) {
      throw new StoryReadOnlyError(i18n.t('story_read_only_error'));
    }
    if (
      story.myRole !== 'owner' &&
      story.myRole !== 'writer' &&
      !(story.myRole === 'reader' && story.allowReaderComments)
    ) {
      throw new StoryReadOnlyError(i18n.t('story_read_only_error'));
    }
  };

  return {
    async getCommentsForEntity(storyId, entityType, entityId) {
      return db
        .select()
        .from(comments)
        .where(
          and(
            eq(comments.storyId, storyId),
            eq(comments.entityType, entityType),
            eq(comments.entityId, entityId),
            eq(comments.isDeleted, false),
          ),
        )
        .all();
    },

    // One query for a whole reading surface (the manuscript's scenes): the per-entity
    // reader would cost a query per row. Writes still go through the same
    // create/update/delete as every other surface - only the read is bulk.
    async getCommentsForEntities(storyId, entityType, entityIds) {
      if (entityIds.length === 0) return [];
      return db
        .select()
        .from(comments)
        .where(
          and(
            eq(comments.storyId, storyId),
            eq(comments.entityType, entityType),
            inArray(comments.entityId, entityIds),
            eq(comments.isDeleted, false),
          ),
        )
        .all();
    },

    async getAllCommentsForStory(storyId, { page, pageSize }) {
      const where = and(eq(comments.storyId, storyId), eq(comments.isDeleted, false));
      const [{ value: total }] = await db.select({ value: count() }).from(comments).where(where);
      const items = await db
        .select()
        .from(comments)
        .where(where)
        .orderBy(desc(comments.createdAt))
        .limit(pageSize)
        .offset(page * pageSize)
        .all();
      return { items, total };
    },

    async createComment(currentUserId, storyId, entityType, entityId, target, input) {
      await assertCanWriteComment(storyId);

      const userIdToLog = await getUserIdForOperation(db, serverService, storyId, currentUserId);
      const now = new Date();
      const inserted = {
        id: createULID(),
        storyId,
        entityType,
        entityId,
        fieldId: target.fieldId ?? null,
        fieldKey: target.fieldKey ?? null,
        contentSnapshot: input.contentSnapshot,
        excerptText: input.excerptText,
        authorUserId: userIdToLog,
        commentText: input.commentText,
        criticality: input.criticality,
        createdAt: now,
        updatedAt: now,
        version: 1,
        isDeleted: false,
        deletedAt: null,
      };
      await runLocalWrite(db, storyId, () => {
        db.insert(comments).values(inserted).run();
        recordLocalOperationSync(
          db,
          storyId,
          userIdToLog,
          'create',
          'Comment',
          inserted.id,
          inserted,
        );
      });
      entityEventEmitter.emit('comment_changed', storyId, entityType, entityId);
      return inserted;
    },

    async updateComment(currentUserId, commentId, changes) {
      const existing = await db.query.comments.findFirst({ where: eq(comments.id, commentId) });
      if (!existing || existing.isDeleted) {
        throw new Error('Comment not found.');
      }
      await assertCanWriteComment(existing.storyId);

      const userIdToLog = await getUserIdForOperation(
        db,
        serverService,
        existing.storyId,
        currentUserId,
      );
      if (existing.authorUserId !== userIdToLog) {
        throw new Error('Only the comment author can edit it.');
      }

      const updated = await runLocalWrite(db, existing.storyId, () => {
        const row = db
          .update(comments)
          .set({ ...changes, updatedAt: new Date(), version: sql`${comments.version} + 1` })
          .where(eq(comments.id, commentId))
          .returning()
          .get();
        if (!row) {
          throw new Error('Comment not found.');
        }
        recordLocalOperationSync(
          db,
          existing.storyId,
          userIdToLog,
          'update',
          'Comment',
          commentId,
          {
            ...changes,
            version: row.version,
          },
        );
        return row;
      });
      entityEventEmitter.emit(
        'comment_changed',
        existing.storyId,
        existing.entityType,
        existing.entityId,
      );
      return updated;
    },

    async deleteComment(currentUserId, commentId, isStoryOwner) {
      const existing = await db.query.comments.findFirst({ where: eq(comments.id, commentId) });
      if (!existing || existing.isDeleted) {
        return false;
      }
      await assertCanWriteComment(existing.storyId);

      const userIdToLog = await getUserIdForOperation(
        db,
        serverService,
        existing.storyId,
        currentUserId,
      );
      // The story's owner may delete any comment (moderation); a writer/reader only their
      // own - the same rule applied on the server (see SyncService.ts/processAndRecordUpdates).
      if (!isStoryOwner && existing.authorUserId !== userIdToLog) {
        throw new Error('Only the comment author or the story owner can delete this comment.');
      }

      await runLocalWrite(db, existing.storyId, () => {
        const removed = db
          .update(comments)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            updatedAt: new Date(),
            version: sql`${comments.version} + 1`,
          })
          .where(eq(comments.id, commentId))
          .returning({ id: comments.id, version: comments.version })
          .get();

        if (!removed) {
          throw new Error(`Failed to delete Comment ${commentId}.`);
        }

        recordLocalOperationSync(
          db,
          existing.storyId,
          userIdToLog,
          'delete',
          'Comment',
          commentId,
          {
            id: commentId,
            isDeleted: true,
            version: removed.version,
          },
        );
      });
      entityEventEmitter.emit(
        'comment_changed',
        existing.storyId,
        existing.entityType,
        existing.entityId,
      );
      return true;
    },

    async migrateAuthorIdentity(storyId, fromUserId, toUserId) {
      if (fromUserId === toUserId) return;
      await db
        .update(comments)
        .set({ authorUserId: toUserId })
        .where(and(eq(comments.storyId, storyId), eq(comments.authorUserId, fromUserId)))
        .run();
    },
  };
};
