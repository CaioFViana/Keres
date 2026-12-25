import type { TimelineFavorites } from '@keres/shared';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import { db } from '@/db';
import { newsPosts, stories, timelineFavorites, users } from '@/db/schema';
import { AppError } from '@/utils/errors';
import { newsPostReadService } from './NewsPostReadService';

/**
 * One account's Timeline favorites, set absolutely: favouriting again changes nothing, and
 * unfavouriting what is not there is a quiet no-op. Absolute (never a toggle) because the app
 * ports the favorites gathered on the device - as a guest - to the account on sign-in, and a
 * toggle would undo the ones the server already holds. A target that does not exist (or is
 * deleted) can only be removed, never added.
 */
export class NewsPostFavoriteService {
  /** The account's favorites, most recently favorited first, with the names to label them by. */
  async list(userId: string): Promise<TimelineFavorites> {
    const [authorRows, storyRows, postRows] = await Promise.all([
      db
        .select({ username: users.username, tag: users.tag, userId: users.id })
        .from(timelineFavorites)
        .innerJoin(users, eq(users.id, timelineFavorites.authorUserId))
        .where(
          and(
            eq(timelineFavorites.userId, userId),
            isNotNull(timelineFavorites.authorUserId),
            eq(users.isDeleted, false),
          ),
        )
        .orderBy(desc(timelineFavorites.createdAt)),
      db
        .select({
          storyId: timelineFavorites.storyId,
          title: stories.title,
          deleted: stories.isDeleted,
        })
        .from(timelineFavorites)
        .leftJoin(stories, eq(stories.id, timelineFavorites.storyId))
        .where(and(eq(timelineFavorites.userId, userId), isNotNull(timelineFavorites.storyId)))
        .orderBy(desc(timelineFavorites.createdAt)),
      db
        .select({
          postId: timelineFavorites.postId,
          title: newsPosts.title,
          deleted: newsPosts.isDeleted,
          kind: newsPosts.kind,
        })
        .from(timelineFavorites)
        .leftJoin(newsPosts, eq(newsPosts.id, timelineFavorites.postId))
        .where(and(eq(timelineFavorites.userId, userId), isNotNull(timelineFavorites.postId)))
        .orderBy(desc(timelineFavorites.createdAt)),
    ]);
    return {
      authors: authorRows,
      stories: storyRows.flatMap(({ storyId, title, deleted }) =>
        storyId ? [{ storyId, title: deleted === true ? null : (title ?? null) }] : [],
      ),
      // Official News posts carry no favourites (see setPost): a row naming one, made before
      // that rule, is not listed - unfavouriting it is how it goes away for good.
      posts: postRows.flatMap(({ postId, title, deleted, kind }) =>
        postId && kind !== 'official'
          ? [{ postId, title: deleted === true ? null : (title ?? null) }]
          : [],
      ),
    };
  }

  /** favorites (or not) an author, named by their unique username. Answers whether they are favorited now. */
  async setAuthor(
    userId: string,
    username: string,
    favorite: boolean,
  ): Promise<{ favorited: boolean }> {
    const author = await db.query.users.findFirst({
      where: and(
        sql`lower(${users.username}) = ${username.toLowerCase()}`,
        eq(users.isDeleted, false),
      ),
      columns: { id: true },
    });
    if (!author) {
      if (favorite) throw new AppError(404, 'Author not found.');
      return { favorited: false };
    }
    await this.setRow(userId, { authorUserId: author.id }, favorite);
    return { favorited: favorite };
  }

  /** favorites (or not) a story, by its id. Answers whether it is favorited now. */
  async setStory(
    userId: string,
    storyId: string,
    favorite: boolean,
  ): Promise<{ favorited: boolean }> {
    const story = await db.query.stories.findFirst({
      where: and(eq(stories.id, storyId), eq(stories.isDeleted, false)),
      columns: { id: true },
    });
    if (!story) {
      if (favorite) throw new AppError(404, 'Story not found.');
      return { favorited: false };
    }
    await this.setRow(userId, { storyId: story.id }, favorite);
    return { favorited: favorite };
  }

  /**
   * favorites (or not) one Timeline post, by its id. Only a user post published and visible to
   * this viewer can be added. Official News posts are never favourited - no surface offers a
   * star for them, by design - so adding one answers like a missing post; removing one always
   * works, which is also how a row made before this rule is cleaned up.
   */
  async setPost(
    userId: string,
    postId: string,
    favorite: boolean,
    includeNsfw: boolean,
  ): Promise<{ favorited: boolean }> {
    const visible = await newsPostReadService.isVisible(postId, includeNsfw);
    if (favorite) {
      const post = visible
        ? await db.query.newsPosts.findFirst({
            where: eq(newsPosts.id, postId),
            columns: { kind: true },
          })
        : null;
      if (!visible || !post || post.kind !== 'user') {
        throw new AppError(404, 'Post not found.');
      }
    } else if (!visible) {
      return { favorited: false };
    }
    await this.setRow(userId, { postId }, favorite);
    return { favorited: favorite };
  }

  private async setRow(
    userId: string,
    target: { authorUserId: string } | { storyId: string } | { postId: string },
    favorite: boolean,
  ): Promise<void> {
    const targetWhere =
      'authorUserId' in target
        ? eq(timelineFavorites.authorUserId, target.authorUserId)
        : 'storyId' in target
          ? eq(timelineFavorites.storyId, target.storyId)
          : eq(timelineFavorites.postId, target.postId);
    const existing = await db.query.timelineFavorites.findFirst({
      where: and(eq(timelineFavorites.userId, userId), targetWhere),
    });
    if (favorite) {
      if (!existing) {
        await db.insert(timelineFavorites).values({
          id: ulid(),
          userId,
          authorUserId: 'authorUserId' in target ? target.authorUserId : null,
          storyId: 'storyId' in target ? target.storyId : null,
          postId: 'postId' in target ? target.postId : null,
          createdAt: new Date(),
        });
      }
    } else if (existing) {
      await db
        .delete(timelineFavorites)
        .where(and(eq(timelineFavorites.userId, userId), targetWhere));
    }
  }
}

export const newsPostFavoriteService = new NewsPostFavoriteService();
