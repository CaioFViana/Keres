import type {
  NewsPostAttachment,
  NewsPostDetail,
  NewsPostKind,
  NewsPostPageQuery,
  NewsPostReactionSummary,
  NewsPostReference,
  NewsPostStatus,
  NewsPostSummary,
  ShowcaseAuthorCard,
  ShowcaseAuthorPage,
} from '@keres/shared';
import { and, asc, count, desc, eq, gt, inArray, max, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  newsPostAttachments,
  newsPosts,
  postReactions,
  stories,
  storyShowcaseEntries,
  timelineFavorites,
  users,
} from '@/db/schema';
import { ACTIVE_ACCOUNT } from '@/services/accounts/UserService';
import { favoriteCountsService } from '@/services/showcase/FavoriteCountsService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import {
  effectiveNewsPostNsfw,
  emptyReactionSummary,
  isNewsPostEdited,
  newsPostAttachmentOf,
  newsPostAuthorOf,
  newsPostExcerpt,
} from './newsPostShapes';

const EMPTY = new Map<string, NewsPostAttachment[]>();

/** One row of the shared select; kept explicit so the mapper cannot drift from it. */
interface PostRow {
  id: string;
  kind: NewsPostKind;
  title: string;
  body: string;
  manualNsfw: boolean;
  status: NewsPostStatus;
  isHidden: boolean;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  referencedStoryId: string | null;
  authorUserId: string;
  username: string;
  tag: string;
  avatarColor: string | null;
  avatarIcon: string | null;
  isAdmin: boolean;
  storyTitle: string | null;
  storyDeleted: boolean | null;
  storyNsfw: boolean | null;
  storyVisibility: 'public' | 'password' | null;
}

/**
 * Every read of an official or user post, for the landing, the showcase and the app.
 *
 * Nothing here is author-only: the queries carry the same visibility family as the story catalog
 * (published, not hidden or deleted, active non-deleted author) and, unless the viewer is entitled
 * to adults-only content, the effective NSFW flag - the referenced story's live flag while it
 * exists, the post's manual one otherwise.
 */
export class NewsPostReadService {
  /** The select every feed shares, so the joins and their aliases cannot diverge. */
  private select() {
    return db
      .select({
        id: newsPosts.id,
        kind: newsPosts.kind,
        title: newsPosts.title,
        body: newsPosts.body,
        manualNsfw: newsPosts.isNsfw,
        status: newsPosts.status,
        isHidden: newsPosts.isHidden,
        publishedAt: newsPosts.publishedAt,
        createdAt: newsPosts.createdAt,
        updatedAt: newsPosts.updatedAt,
        referencedStoryId: newsPosts.referencedStoryId,
        authorUserId: users.id,
        username: users.username,
        tag: users.tag,
        avatarColor: users.avatarColor,
        avatarIcon: users.avatarIcon,
        isAdmin: users.isAdmin,
        storyTitle: stories.title,
        storyDeleted: stories.isDeleted,
        storyNsfw: stories.isNsfw,
        storyVisibility: storyShowcaseEntries.visibility,
      })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .leftJoin(storyShowcaseEntries, eq(storyShowcaseEntries.storyId, stories.id));
  }

  private visible(includeNsfw: boolean) {
    return and(
      eq(newsPosts.status, 'published'),
      eq(newsPosts.isDeleted, false),
      eq(newsPosts.isHidden, false),
      eq(users.isDeleted, false),
      ACTIVE_ACCOUNT,
      includeNsfw ? undefined : sql`${effectiveNewsPostNsfw} = false`,
    );
  }

  /** Official posts, newest published first. */
  async listOfficial(
    includeNsfw: boolean,
    query: NewsPostPageQuery,
    viewerId: string | null,
  ): Promise<{ items: NewsPostSummary[]; total: number }> {
    return this.list(and(this.visible(includeNsfw), eq(newsPosts.kind, 'official')), query, {
      includeNsfw,
      viewerId,
    });
  }

  /** The global user feed: every author's published user posts, newest first. */
  async listTimeline(
    includeNsfw: boolean,
    query: NewsPostPageQuery,
    viewerId: string | null,
  ): Promise<{ items: NewsPostSummary[]; total: number }> {
    return this.list(and(this.visible(includeNsfw), eq(newsPosts.kind, 'user')), query, {
      includeNsfw,
      viewerId,
    });
  }

  /**
   * How many posts of one kind were published strictly after `since` (all of them when `since` is
   * `null`), under the same visibility gates as the feeds — the counting half of the notification
   * summary. With `favoritesOnly`, only posts by the viewer's favourited authors or marking their
   * favourited stories count, the Timeline gate the digest applies client-side today.
   */
  async countSince(
    kind: NewsPostKind,
    includeNsfw: boolean,
    viewerId: string,
    since: Date | null,
    favoritesOnly: boolean,
  ): Promise<{ count: number; newestAt: string | null }> {
    const groups = favoritesOnly
      ? this.filterGroups({ offset: 0, favoritesOnly: true }, viewerId)
      : undefined;
    const where = and(
      this.visible(includeNsfw),
      eq(newsPosts.kind, kind),
      groups,
      since ? gt(newsPosts.publishedAt, since) : undefined,
    );
    const [row] = await db
      .select({ total: count(), newestAt: max(newsPosts.publishedAt) })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(where);
    return { count: row?.total ?? 0, newestAt: row?.newestAt?.toISOString() ?? null };
  }

  /** One author's timeline: the same feed narrowed by the account's username. */
  async listAuthorPosts(
    username: string,
    includeNsfw: boolean,
    query: NewsPostPageQuery,
    viewerId: string | null,
  ): Promise<{ items: NewsPostSummary[]; total: number }> {
    return this.list(
      and(
        this.visible(includeNsfw),
        eq(newsPosts.kind, 'user'),
        sql`lower(${users.username}) = ${username.toLowerCase()}`,
      ),
      query,
      { includeNsfw, viewerId },
    );
  }

  /**
   * The Timeline's narrowing, one OR over every group the query carries: a post matches when its
   * author is named, or the story it marks is named, or - the viewer's own favourites - its
   * author or its story is favourited. Asked for anonymously, favourites match nothing: there is
   * no account whose list it could be.
   */
  private filterGroups(query: NewsPostPageQuery, viewerId: string | null): ReturnType<typeof or> {
    const groups = [];
    if (query.authors && query.authors.length > 0) {
      groups.push(
        inArray(
          sql`lower(${users.username})`,
          query.authors.map((a) => a.toLowerCase()),
        ),
      );
    }
    if (query.stories && query.stories.length > 0) {
      groups.push(inArray(newsPosts.referencedStoryId, query.stories));
    }
    if (query.posts && query.posts.length > 0) {
      groups.push(inArray(newsPosts.id, query.posts));
    }
    if (query.favoritesOnly) {
      groups.push(
        viewerId
          ? or(
              sql`exists (select 1 from ${timelineFavorites} where ${timelineFavorites.userId} = ${viewerId} and ${timelineFavorites.authorUserId} = ${newsPosts.authorUserId})`,
              sql`exists (select 1 from ${timelineFavorites} where ${timelineFavorites.userId} = ${viewerId} and ${timelineFavorites.storyId} = ${newsPosts.referencedStoryId})`,
              sql`exists (select 1 from ${timelineFavorites} where ${timelineFavorites.userId} = ${viewerId} and ${timelineFavorites.postId} = ${newsPosts.id})`,
            )
          : sql`false`,
      );
    }
    return groups.length > 0 ? or(...groups) : undefined;
  }

  private async list(
    where: ReturnType<NewsPostReadService['visible']>,
    query: NewsPostPageQuery,
    viewer: { includeNsfw: boolean; viewerId: string | null },
  ): Promise<{ items: NewsPostSummary[]; total: number }> {
    const groups = this.filterGroups(query, viewer.viewerId);
    const narrowed = groups ? and(where, groups) : where;
    const [{ total }] = await db
      .select({ total: count() })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(narrowed);
    const rows = await this.select()
      .where(narrowed)
      .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
      .limit(query.limit ?? 20)
      .offset(query.offset);
    return {
      items: await this.summariesOf(rows, viewer.includeNsfw, viewer.viewerId),
      total,
    };
  }

  /** Whether a published post is for this viewer at all: the gate before reacting. */
  async isVisible(id: string, includeNsfw: boolean): Promise<boolean> {
    const [row] = await this.select()
      .where(and(this.visible(includeNsfw), eq(newsPosts.id, id)))
      .limit(1);
    return !!row;
  }

  /** The kind of a visible post, or null: the media route uses it to apply the surface gate. */
  async kindOf(id: string, includeNsfw: boolean): Promise<NewsPostKind | null> {
    const [row] = await db
      .select({ kind: newsPosts.kind })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(and(this.visible(includeNsfw), eq(newsPosts.id, id)))
      .limit(1);
    return row?.kind ?? null;
  }

  /** A published post's page, or null when it does not exist or is not for this viewer. */
  async getDetail(
    id: string,
    includeNsfw: boolean,
    viewerId: string | null,
    kind?: NewsPostKind,
  ): Promise<NewsPostDetail | null> {
    const [row] = await this.select()
      .where(
        and(
          this.visible(includeNsfw),
          eq(newsPosts.id, id),
          kind ? eq(newsPosts.kind, kind) : undefined,
        ),
      )
      .limit(1);
    if (!row) {
      return null;
    }
    const [summary] = await this.summariesOf([row], includeNsfw, viewerId);
    const attachments = (await this.attachmentsFor([row.id])).get(row.id) ?? [];
    return { ...summary, body: row.body, attachments };
  }

  /** Whether bytes belong to a post this viewer may see: the media route's authorization. */
  async isAttachmentVisible(postId: string, hash: string, includeNsfw: boolean): Promise<boolean> {
    if ((await this.kindOf(postId, includeNsfw)) === null) {
      return false;
    }
    const attachment = await db.query.newsPostAttachments.findFirst({
      where: and(eq(newsPostAttachments.postId, postId), eq(newsPostAttachments.hash, hash)),
      columns: { id: true },
    });
    return !!attachment;
  }

  /**
   * The accounts with at least one visible user post, most recently active first: the directory's
   * post-bearing half, each beside its account id so the caller can attach the favourites total
   * this viewer may see. Their story count is filled in by the caller, which already has the catalog.
   */
  async listAuthorCards(
    includeNsfw: boolean,
  ): Promise<Array<{ authorUserId: string; card: ShowcaseAuthorCard }>> {
    const rows = await db
      .select({
        authorUserId: users.id,
        username: users.username,
        tag: users.tag,
        avatarColor: users.avatarColor,
        avatarIcon: users.avatarIcon,
        updatedAt: sql<Date>`max(${newsPosts.updatedAt})`,
      })
      .from(newsPosts)
      .innerJoin(users, eq(users.id, newsPosts.authorUserId))
      .leftJoin(stories, eq(stories.id, newsPosts.referencedStoryId))
      .where(and(this.visible(includeNsfw), eq(newsPosts.kind, 'user')))
      .groupBy(users.id, users.username, users.tag, users.avatarColor, users.avatarIcon);
    return rows.map((row) => ({
      authorUserId: row.authorUserId,
      card: {
        owner: {
          username: row.username,
          tag: row.tag,
          avatarColor: row.avatarColor,
          avatarIcon: row.avatarIcon,
        },
        storyCount: 0,
        updatedAt: (row.updatedAt instanceof Date
          ? row.updatedAt
          : new Date(row.updatedAt)
        ).toISOString(),
      },
    }));
  }

  /**
   * A public author page for an account that has no visible story but does have a visible user
   * post. The story-bearing path keeps `ShowcaseAuthorService`'s own answer.
   */
  async authorPageFor(
    username: string,
    includeNsfw: boolean,
    viewerId: string | null = null,
  ): Promise<ShowcaseAuthorPage | null> {
    const [row] = await this.select()
      .where(
        and(
          this.visible(includeNsfw),
          eq(newsPosts.kind, 'user'),
          sql`lower(${users.username}) = ${username.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (!row) {
      return null;
    }
    const profile = await db.query.users.findFirst({
      where: eq(users.id, row.authorUserId),
      columns: { profileBiography: true, profileLinks: true, profileTheme: true },
    });
    const maySeeCount = await showcaseSettingsService.canViewFavoriteCount(
      viewerId,
      row.authorUserId,
    );
    const favorites = maySeeCount
      ? await favoriteCountsService.forAuthors([row.authorUserId])
      : new Map<string, number>();
    return {
      owner: newsPostAuthorOf(row),
      biography: profile?.profileBiography ?? null,
      links: profile?.profileLinks ?? [],
      theme: profile?.profileTheme ?? null,
      ...(favorites.has(row.authorUserId)
        ? { favoritesCount: favorites.get(row.authorUserId) }
        : {}),
      stories: [],
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** The reaction aggregate of each post in a feed, one grouped query however many posts. */
  async reactionSummaries(
    postIds: string[],
    viewerId: string | null,
  ): Promise<Map<string, NewsPostReactionSummary>> {
    const summaries = new Map<string, NewsPostReactionSummary>();
    for (const postId of postIds) {
      summaries.set(postId, emptyReactionSummary());
    }
    if (postIds.length === 0) {
      return summaries;
    }
    const grouped = await db
      .select({
        postId: postReactions.postId,
        reaction: postReactions.reaction,
        total: count(),
      })
      .from(postReactions)
      .where(inArray(postReactions.postId, postIds))
      .groupBy(postReactions.postId, postReactions.reaction);
    for (const { postId, reaction, total } of grouped) {
      const summary = summaries.get(postId) ?? emptyReactionSummary();
      summary.counts[reaction] += total;
      summary.total += total;
      summaries.set(postId, summary);
    }
    if (viewerId) {
      const mine = await db
        .select({ postId: postReactions.postId, reaction: postReactions.reaction })
        .from(postReactions)
        .where(and(inArray(postReactions.postId, postIds), eq(postReactions.userId, viewerId)));
      for (const row of mine) {
        const summary = summaries.get(row.postId);
        if (summary) summary.mine = row.reaction;
      }
    }
    return summaries;
  }

  private async attachmentsFor(postIds: string[]): Promise<Map<string, NewsPostAttachment[]>> {
    if (postIds.length === 0) return EMPTY;
    const rows = await db
      .select()
      .from(newsPostAttachments)
      .where(inArray(newsPostAttachments.postId, postIds))
      .orderBy(asc(newsPostAttachments.sortOrder), asc(newsPostAttachments.id));
    const byPost = new Map<string, NewsPostAttachment[]>();
    for (const row of rows) {
      const list = byPost.get(row.postId) ?? [];
      list.push(newsPostAttachmentOf(row));
      byPost.set(row.postId, list);
    }
    return byPost;
  }

  private async summariesOf(
    rows: PostRow[],
    includeNsfw: boolean,
    viewerId: string | null,
  ): Promise<NewsPostSummary[]> {
    const ids = rows.map((row) => row.id);
    const [attachments, reactions] = await Promise.all([
      this.attachmentsFor(ids),
      this.reactionSummaries(ids, viewerId),
    ]);
    // Totals are the author's to see (or everyone's, when the host opened them up): counted only
    // for the posts this viewer may see a total of, and attached only there - absent elsewhere.
    // Official News posts are never favourited (by design, see NewsPostFavoriteService.setPost),
    // so they carry no total either - not even a zero.
    const countsPublic = (await showcaseSettingsService.getOrCreate()).isFavoriteCountsPublic;
    const countable = rows
      .filter((row) => row.kind === 'user' && (countsPublic || viewerId === row.authorUserId))
      .map((row) => row.id);
    const favorites = await favoriteCountsService.forPosts(countable);
    return rows.map((row) => {
      const files = attachments.get(row.id) ?? [];
      const storyExists = row.storyTitle !== null && row.storyDeleted !== true;
      const effectiveNsfw = storyExists ? row.storyNsfw === true : row.manualNsfw;
      const referencedStory: NewsPostReference | null =
        storyExists && row.referencedStoryId
          ? {
              storyId: row.referencedStoryId,
              title: row.storyTitle!,
              // A password-protected story is 'password', not 'public': not linkable without its unlock.
              linkable: row.storyVisibility === 'public' && (includeNsfw || row.storyNsfw !== true),
            }
          : null;
      return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        excerpt: newsPostExcerpt(row.body),
        isNsfw: effectiveNsfw,
        publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        isEdited: isNewsPostEdited(row.publishedAt, row.updatedAt),
        author: newsPostAuthorOf(row),
        cover: files[0] ?? null,
        attachmentCount: files.length,
        referencedStory,
        reactions: reactions.get(row.id) ?? emptyReactionSummary(),
        ...(favorites.has(row.id) ? { favoritesCount: favorites.get(row.id) } : {}),
      };
    });
  }
}

export const newsPostReadService = new NewsPostReadService();
