import type {
  AdminNewsPost,
  AdminNewsPostListQuery,
  NewsPostAttachment,
  NewsPostPageQuery,
  NewsPostWriteInput,
  OwnNewsPost,
} from '@keres/shared';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import { db } from '@/db';
import { newsPostAttachments, newsPosts, stories, users } from '@/db/schema';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import {
  tierEnforcementService,
  TierLimitExceededError,
} from '@/services/tiers/TierEnforcementService';
import { AppError } from '@/utils/errors';
import { isNewsPostEdited, newsPostAttachmentOf, newsPostAuthorOf } from './newsPostShapes';

interface WriteRow {
  id: string;
  kind: OwnNewsPost['kind'];
  status: OwnNewsPost['status'];
  title: string;
  body: string;
  isNsfw: boolean;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  isDeleted: boolean;
  isHidden: boolean;
  referencedStoryId: string | null;
  authorUserId: string;
  username: string;
  tag: string;
  avatarColor: string | null;
  avatarIcon: string | null;
  isAdmin: boolean;
  storyTitle: string | null;
  storyDeleted: boolean | null;
}

const EMPTY_ATTACHMENTS = new Map<string, NewsPostAttachment[]>();

/**
 * The writing side of News and Timeline. The panel calls the `official` methods, the app the
 * `own` ones; `kind` is always fixed here, never read from the body. Plan quotas exist only for
 * user posts - the administrator writes as the operator of the server - but the per-file ceiling
 * always applies, in the media route.
 *
 * A post is created as a draft. Publication is an explicit step that stamps `publishedAt` once;
 * editing never moves it. A draft can be edited freely and deleted; a published post can still be
 * edited and deleted, but never unpublished.
 */
export class NewsPostWriteService {
  private select() {
    return db
      .select({
        id: newsPosts.id,
        kind: newsPosts.kind,
        status: newsPosts.status,
        title: newsPosts.title,
        body: newsPosts.body,
        isNsfw: newsPosts.isNsfw,
        createdAt: newsPosts.createdAt,
        updatedAt: newsPosts.updatedAt,
        publishedAt: newsPosts.publishedAt,
        isDeleted: newsPosts.isDeleted,
        isHidden: newsPosts.isHidden,
        referencedStoryId: newsPosts.referencedStoryId,
        authorUserId: users.id,
        username: users.username,
        tag: users.tag,
        avatarColor: users.avatarColor,
        avatarIcon: users.avatarIcon,
        isAdmin: users.isAdmin,
        storyTitle: stories.title,
        storyDeleted: stories.isDeleted,
      })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId));
  }

  /** The author's own posts: drafts and published alike, newest first, deleted ones out. */
  async listOwn(
    userId: string,
    query: NewsPostPageQuery,
  ): Promise<{ items: OwnNewsPost[]; total: number }> {
    return this.listMine(
      and(eq(newsPosts.authorUserId, userId), eq(newsPosts.isDeleted, false)),
      query,
    );
  }

  private async listMine(
    where: ReturnType<typeof and>,
    query: NewsPostPageQuery,
  ): Promise<{ items: OwnNewsPost[]; total: number }> {
    const [{ total }] = await db
      .select({ total: count() })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(where);
    const rows = await this.select()
      .where(where)
      .orderBy(desc(newsPosts.createdAt), desc(newsPosts.id))
      .limit(query.limit ?? 50)
      .offset(query.offset);
    return { items: await this.toOwnMany(rows), total };
  }

  async getOwn(userId: string, id: string): Promise<OwnNewsPost> {
    const row = await this.select()
      .where(
        and(
          eq(newsPosts.id, id),
          eq(newsPosts.authorUserId, userId),
          eq(newsPosts.isDeleted, false),
        ),
      )
      .limit(1);
    const found = row[0];
    if (!found) {
      throw new AppError(404, 'Post not found.');
    }
    return (await this.toOwnMany([found]))[0];
  }

  /** Creates a draft for the app's author; `kind` is `user`, always. */
  async createOwn(userId: string, input: NewsPostWriteInput): Promise<OwnNewsPost> {
    return this.create(userId, 'user', input);
  }

  /** Creates a draft for the panel; `kind` is `official`, always. */
  async createOfficial(adminId: string, input: NewsPostWriteInput): Promise<OwnNewsPost> {
    return this.create(adminId, 'official', input);
  }

  private async create(
    authorUserId: string,
    kind: OwnNewsPost['kind'],
    input: NewsPostWriteInput,
  ): Promise<OwnNewsPost> {
    const referencedStoryId = await this.validateReference(
      authorUserId,
      input.referencedStoryId,
      kind === 'official',
    );
    await this.assertPlan(authorUserId, kind, null, input.attachments);
    const id = ulid();
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.insert(newsPosts).values({
        id,
        authorUserId,
        kind,
        title: input.title,
        body: input.body,
        referencedStoryId,
        isNsfw: input.isNsfw,
        status: 'draft',
        publishedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await this.replaceAttachments(tx, id, input.attachments, now);
    });
    return this.getOwn(authorUserId, id);
  }

  /** Edits a draft or a published post; publication's `publishedAt` is never touched. */
  async updateOwn(userId: string, id: string, input: NewsPostWriteInput): Promise<OwnNewsPost> {
    return this.updateOwned(userId, id, input, false);
  }

  /** The panel edits an official post only; a user's text is never editable by an administrator. */
  async updateOfficial(
    adminId: string,
    id: string,
    input: NewsPostWriteInput,
  ): Promise<OwnNewsPost> {
    return this.updateOwned(adminId, id, input, true);
  }

  private async updateOwned(
    actingUserId: string,
    id: string,
    input: NewsPostWriteInput,
    officialOnly: boolean,
  ): Promise<OwnNewsPost> {
    const existing = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, id) });
    if (!existing || existing.isDeleted) {
      throw new AppError(404, 'Post not found.');
    }
    if (officialOnly) {
      if (existing.kind !== 'official') {
        throw new AppError(403, "An administrator cannot edit another author's post.");
      }
    } else if (existing.authorUserId !== actingUserId) {
      throw new AppError(404, 'Post not found.');
    }
    const referencedStoryId = await this.validateReference(
      existing.authorUserId,
      input.referencedStoryId,
      existing.kind === 'official',
    );
    await this.assertPlan(existing.authorUserId, existing.kind, id, input.attachments);
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(newsPosts)
        .set({
          title: input.title,
          body: input.body,
          referencedStoryId,
          isNsfw: input.isNsfw,
          updatedAt: now,
        })
        .where(eq(newsPosts.id, id));
      await this.replaceAttachments(tx, id, input.attachments, now);
    });
    return this.getOwn(existing.authorUserId, id);
  }

  /**
   * Draft -> published, once. The showcase is what makes a user post reachable, so with it off
   * the server refuses the publication (the app's composer warns the same way). The daily window
   * counts publications only; an edit consumes nothing.
   */
  async publishOwn(userId: string, id: string): Promise<OwnNewsPost> {
    const existing = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, id) });
    if (!existing || existing.isDeleted || existing.authorUserId !== userId) {
      throw new AppError(404, 'Post not found.');
    }
    if (existing.status === 'published') {
      return this.getOwn(userId, id);
    }
    this.assertPublishable(existing.title, existing.body);
    if (!(await showcaseSettingsService.isEnabled())) {
      throw new AppError(
        409,
        'This server does not have its showcase turned on, so posts cannot be published.',
      );
    }
    try {
      await tierEnforcementService.assertCanPublishNewsPost(userId);
    } catch (error) {
      if (error instanceof TierLimitExceededError) {
        throw new AppError(403, error.message);
      }
      throw error;
    }
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(newsPosts)
        .set({ status: 'published', publishedAt: now, updatedAt: now })
        .where(eq(newsPosts.id, id));
      await tierEnforcementService.recordNewsPostPublication(tx, userId, id, now);
    });
    return this.getOwn(userId, id);
  }

  /** The panel publishes an official post; official publications have no plan quota. */
  async publishOfficial(id: string): Promise<AdminNewsPost> {
    const existing = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, id) });
    if (!existing || existing.isDeleted) {
      throw new AppError(404, 'Post not found.');
    }
    if (existing.kind !== 'official') {
      throw new AppError(403, 'Only an official post can be published from the panel.');
    }
    if (existing.status === 'published') {
      return this.getAdmin(id);
    }
    this.assertPublishable(existing.title, existing.body);
    const now = new Date();
    await db
      .update(newsPosts)
      .set({ status: 'published', publishedAt: now, updatedAt: now })
      .where(eq(newsPosts.id, id));
    return this.getAdmin(id);
  }

  private assertPublishable(title: string, body: string): void {
    if (title.trim().length === 0) {
      throw new AppError(400, 'A post needs a title before it can be published.');
    }
    if (body.trim().length === 0) {
      throw new AppError(400, 'A post needs a body before it can be published.');
    }
  }

  /** A soft delete, by its author or by a moderator; the row leaves every feed. */
  async remove(id: string, actingUserId: string, options: { any: boolean }): Promise<void> {
    const existing = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, id) });
    if (!existing || existing.isDeleted) {
      throw new AppError(404, 'Post not found.');
    }
    if (!options.any && existing.authorUserId !== actingUserId) {
      throw new AppError(404, 'Post not found.');
    }
    await db
      .update(newsPosts)
      .set({ isDeleted: true, deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(newsPosts.id, id));
    // The tombstone holds no bytes: the images start their seven-day grace clock now.
    await mediaStorageService.releasePostBlobs(id);
  }

  /** The moderator's switch for user content; an official post is managed by its own author. */
  async setHidden(id: string, hidden: boolean): Promise<AdminNewsPost> {
    const existing = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, id) });
    if (!existing || existing.isDeleted) {
      throw new AppError(404, 'Post not found.');
    }
    if (existing.kind !== 'user') {
      throw new AppError(403, 'Only a user post is moderated from the panel.');
    }
    await db
      .update(newsPosts)
      .set({ isHidden: hidden, updatedAt: new Date() })
      .where(eq(newsPosts.id, id));
    return this.getAdmin(id);
  }

  async getAdmin(id: string): Promise<AdminNewsPost> {
    const rows = await this.select().where(eq(newsPosts.id, id)).limit(1);
    const found = rows[0];
    if (!found) {
      throw new AppError(404, 'Post not found.');
    }
    return (await this.toAdminMany([found]))[0];
  }

  /** The panel's list over both collections, with drafts and (optionally) deleted rows. */
  async listAdmin(
    query: AdminNewsPostListQuery,
  ): Promise<{ items: AdminNewsPost[]; total: number }> {
    const filters = [
      query.kind ? eq(newsPosts.kind, query.kind) : undefined,
      query.status ? eq(newsPosts.status, query.status) : undefined,
      query.includeDeleted === 'true' ? undefined : eq(newsPosts.isDeleted, false),
      query.q
        ? sql`(lower(${newsPosts.title}) like ${`%${query.q.toLowerCase()}%`} or lower(${newsPosts.body}) like ${`%${query.q.toLowerCase()}%`})`
        : undefined,
    ];
    const where = and(...filters);
    const [{ total }] = await db
      .select({ total: count() })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(where);
    const rows = await this.select()
      .where(where)
      .orderBy(desc(newsPosts.createdAt), desc(newsPosts.id))
      .limit(query.limit ?? 25)
      .offset(query.offset);
    return { items: await this.toAdminMany(rows), total };
  }

  /** The hashes of a post's attachments the server may already have, scoped to what the post declared. */
  async declaredAttachments(postId: string, hashes: string[]): Promise<string[]> {
    if (hashes.length === 0) return [];
    const rows = await db
      .select({ hash: newsPostAttachments.hash })
      .from(newsPostAttachments)
      .where(
        and(eq(newsPostAttachments.postId, postId), inArray(newsPostAttachments.hash, hashes)),
      );
    return rows.map((row) => row.hash);
  }

  /** Records the true size and mime type of an uploaded attachment. */
  async confirmAttachment(postId: string, hash: string, mimeType: string, sizeBytes: number) {
    await db
      .update(newsPostAttachments)
      .set({ mimeType, sizeBytes })
      .where(and(eq(newsPostAttachments.postId, postId), eq(newsPostAttachments.hash, hash)));
  }

  private async validateReference(
    authorUserId: string,
    referencedStoryId: string | null | undefined,
    // An official post may shout out anybody's story; a timeline post only ever marks its own.
    allowAnyOwner: boolean,
  ): Promise<string | null> {
    if (!referencedStoryId) {
      return null;
    }
    const story = await db.query.stories.findFirst({
      where: and(eq(stories.id, referencedStoryId), eq(stories.isDeleted, false)),
      columns: { userId: true },
    });
    if (!story) {
      throw new AppError(400, 'Referenced story does not exist.');
    }
    if (!allowAnyOwner && story.userId !== authorUserId) {
      throw new AppError(400, 'A post can only reference a story of its own author.');
    }
    return referencedStoryId;
  }

  private async assertPlan(
    authorUserId: string,
    kind: OwnNewsPost['kind'],
    postId: string | null,
    attachments: readonly { hash: string; sizeBytes: number }[],
  ): Promise<void> {
    if (kind === 'official') {
      return;
    }
    try {
      await tierEnforcementService.assertCanSaveNewsAttachments(authorUserId, postId, attachments);
    } catch (error) {
      if (error instanceof TierLimitExceededError) {
        throw new AppError(403, error.message);
      }
      throw error;
    }
  }

  private async replaceAttachments(
    runner: Pick<typeof db, 'delete' | 'insert'>,
    postId: string,
    attachments: readonly NewsPostWriteInput['attachments'][number][],
    now: Date,
  ): Promise<void> {
    await runner.delete(newsPostAttachments).where(eq(newsPostAttachments.postId, postId));
    if (attachments.length === 0) return;
    const seen = new Set<string>();
    const rows = [...attachments]
      .filter((attachment) => {
        if (seen.has(attachment.hash)) return false;
        seen.add(attachment.hash);
        return true;
      })
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map((attachment) => ({
        id: ulid(),
        postId,
        hash: attachment.hash,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        sortOrder: attachment.sortOrder,
        caption: attachment.caption ?? null,
        createdAt: now,
      }));
    if (rows.length === 0) return;
    await runner.insert(newsPostAttachments).values(rows);
  }

  private async attachmentsFor(postIds: string[]): Promise<Map<string, NewsPostAttachment[]>> {
    if (postIds.length === 0) return EMPTY_ATTACHMENTS;
    const rows = await db
      .select()
      .from(newsPostAttachments)
      .where(inArray(newsPostAttachments.postId, postIds))
      .orderBy(newsPostAttachments.sortOrder);
    const byPost = new Map<string, NewsPostAttachment[]>();
    for (const row of rows) {
      const list = byPost.get(row.postId) ?? [];
      list.push(newsPostAttachmentOf(row));
      byPost.set(row.postId, list);
    }
    return byPost;
  }

  private async toOwnMany(rows: WriteRow[]): Promise<OwnNewsPost[]> {
    const attachments = await this.attachmentsFor(rows.map((row) => row.id));
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      status: row.status,
      title: row.title,
      body: row.body,
      isNsfw: row.isNsfw,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      publishedAt: row.publishedAt?.toISOString() ?? null,
      isEdited: isNewsPostEdited(row.publishedAt, row.updatedAt),
      isDeleted: row.isDeleted,
      isHidden: row.isHidden,
      referencedStoryId: row.referencedStoryId,
      referencedStoryTitle: row.storyDeleted ? null : (row.storyTitle ?? null),
      attachments: attachments.get(row.id) ?? [],
    }));
  }

  private async toAdminMany(rows: WriteRow[]): Promise<AdminNewsPost[]> {
    const own = await this.toOwnMany(rows);
    return own.map((post, index) => ({
      ...post,
      author: newsPostAuthorOf(rows[index]),
    }));
  }
}

export const newsPostWriteService = new NewsPostWriteService();
