import type { NewsPostReactionSummary, PostReaction } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import { db } from '@/db';
import { postReactions } from '@/db/schema';
import { emitNewsChanged } from '@/modules/web-socket/webSocket.route';
import { AppError } from '@/utils/errors';
import { emptyReactionSummary } from './newsPostShapes';
import { newsPostReadService } from './NewsPostReadService';

/**
 * The fixed-enum reactions. One per account per post: sending the same value again removes it,
 * another value replaces it. There are no plan limits here, by decision - reacting is not
 * posting. Only a published post visible to the viewer can be reacted to or counted for them.
 */
export class NewsPostReactionService {
  async react(
    postId: string,
    userId: string,
    reaction: PostReaction,
    includeNsfw: boolean,
  ): Promise<NewsPostReactionSummary> {
    if (!(await newsPostReadService.isVisible(postId, includeNsfw))) {
      throw new AppError(404, 'Post not found.');
    }
    const existing = await db.query.postReactions.findFirst({
      where: and(eq(postReactions.postId, postId), eq(postReactions.userId, userId)),
    });
    if (existing?.reaction === reaction) {
      await db
        .delete(postReactions)
        .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, userId)));
    } else if (existing) {
      await db
        .update(postReactions)
        .set({ reaction, updatedAt: new Date() })
        .where(eq(postReactions.id, existing.id));
    } else {
      await db.insert(postReactions).values({
        id: ulid(),
        postId,
        userId,
        reaction,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    const summary =
      (await newsPostReadService.reactionSummaries([postId], userId)).get(postId) ??
      emptyReactionSummary();
    // Whoever is watching the feed re-reads it; a client that is not looking ignores the nudge.
    emitNewsChanged();
    return summary;
  }
}

export const newsPostReactionService = new NewsPostReactionService();
