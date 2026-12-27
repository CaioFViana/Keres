import type { NewsPostAttachment, NewsPostAuthor, NewsPostReactionSummary } from '@keres/shared';
import { NEWS_POST_EXCERPT_MAX_LENGTH, POST_REACTIONS } from '@keres/shared/metadata/NewsPosts';
import { sql } from 'drizzle-orm';
import { newsPosts, stories } from '@/db/schema';

/**
 * A write stamps `updatedAt` and a publication stamps `publishedAt` milliseconds apart; without a
 * tolerance every freshly published post would already wear the edited badge. Two seconds covers
 * that without hiding a real edit.
 */
export const NEWS_POST_EDIT_TOLERANCE_MS = 2_000;

export function isNewsPostEdited(publishedAt: Date | null, updatedAt: Date): boolean {
  return (
    publishedAt !== null &&
    updatedAt.getTime() - publishedAt.getTime() > NEWS_POST_EDIT_TOLERANCE_MS
  );
}

/** The opening of the body on one line, cut at a word boundary. */
export function newsPostExcerpt(body: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text.length <= NEWS_POST_EXCERPT_MAX_LENGTH) {
    return text;
  }
  const cut = text.slice(0, NEWS_POST_EXCERPT_MAX_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}\u2026`;
}

export function newsPostAuthorOf(row: {
  username: string;
  tag: string;
  avatarColor: string | null;
  avatarIcon: string | null;
  isAdmin: boolean;
}): NewsPostAuthor {
  return {
    username: row.username,
    tag: row.tag,
    avatarColor: row.avatarColor,
    avatarIcon: row.avatarIcon,
    isAdmin: row.isAdmin,
  };
}

export function newsPostAttachmentOf(row: {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder: number;
  caption: string | null;
}): NewsPostAttachment {
  return {
    hash: row.hash,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sortOrder: row.sortOrder,
    caption: row.caption,
  };
}

/** The zeroed aggregate a post with no reactions yet reports. */
export function emptyReactionSummary(mine: NewsPostReactionSummary['mine'] = null) {
  const counts = Object.fromEntries(
    POST_REACTIONS.map((reaction) => [reaction, 0]),
  ) as NewsPostReactionSummary['counts'];
  return { counts, total: 0, mine };
}

/**
 * The NSFW flag a post really carries: the referenced story's live flag while it exists, the
 * post's own manual flag otherwise. Written as SQL so a feed can filter with it before paginating
 * instead of pruning a page after the fact.
 */
export const effectiveNewsPostNsfw = sql<boolean>`case
  when ${stories.id} is not null and ${stories.isDeleted} = false then ${stories.isNsfw}
  else ${newsPosts.isNsfw}
end`;
