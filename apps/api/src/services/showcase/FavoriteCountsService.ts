import { count, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { timelineFavorites } from '@/db/schema';

/**
 * The totals behind the Timeline favourites: how many accounts favourited one post, one story or
 * one author. Counting only - who may *see* a total is the caller's decision (the owner always,
 * everyone else only when the host opened the counts up; see `ShowcaseSettingsService`), and a
 * caller asks here only for the ids this viewer may see totals of.
 */
export class FavoriteCountsService {
  /** Per post id, one grouped query however many posts. */
  async forPosts(postIds: string[]): Promise<Map<string, number>> {
    return this.totals(timelineFavorites.postId, postIds);
  }

  /** Per story id, one grouped query however many stories. */
  async forStories(storyIds: string[]): Promise<Map<string, number>> {
    return this.totals(timelineFavorites.storyId, storyIds);
  }

  /** Per author account id, one grouped query however many authors. */
  async forAuthors(authorUserIds: string[]): Promise<Map<string, number>> {
    return this.totals(timelineFavorites.authorUserId, authorUserIds);
  }

  private async totals(
    column:
      | typeof timelineFavorites.postId
      | typeof timelineFavorites.storyId
      | typeof timelineFavorites.authorUserId,
    ids: string[],
  ): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    for (const id of ids) {
      totals.set(id, 0);
    }
    if (ids.length === 0) {
      return totals;
    }
    const rows = await db
      .select({ id: column, total: count() })
      .from(timelineFavorites)
      .where(inArray(column, ids))
      .groupBy(column);
    for (const row of rows) {
      if (row.id) {
        totals.set(row.id, row.total);
      }
    }
    return totals;
  }
}

export const favoriteCountsService = new FavoriteCountsService();
