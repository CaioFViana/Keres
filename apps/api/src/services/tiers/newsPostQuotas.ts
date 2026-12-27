import { and, count, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import { db } from '@/db';
import { mediaBlobs, newsPostAttachments, newsPostLog, newsPosts, type tiers } from '@/db/schema';
import { NewsBlobNotReferencedError, TierLimitExceededError } from './tierErrors';

type TierRow = typeof tiers.$inferSelect;

/**
 * The plan ceilings of News and Timeline, kept apart from the story-side service that delegates to
 * them. Every function takes the account's effective tier, resolved by the caller, so nothing here
 * decides what a plan is - only whether a write fits inside it.
 *
 * `null` is unlimited and `0` forbids, the same convention as every other ceiling. The daily count is
 * a rolling 24-hour window over `news_post_log`, which deleting a post does not touch, and the
 * storage total counts the true blob size once stored and the declared size before.
 */

/** The live post images of one account, at the blob's true size once stored and the declared size before. */
export async function newsStorageUsed(userId: string, excludingPostId?: string): Promise<number> {
  const size = sql<
    string | number
  >`coalesce(sum(coalesce(${mediaBlobs.sizeBytes}, ${newsPostAttachments.sizeBytes})), 0)`;
  const [row] = await db
    .select({ used: size })
    .from(newsPostAttachments)
    .innerJoin(newsPosts, eq(newsPostAttachments.postId, newsPosts.id))
    .leftJoin(mediaBlobs, eq(mediaBlobs.hash, newsPostAttachments.hash))
    .where(
      and(
        eq(newsPosts.authorUserId, userId),
        eq(newsPosts.isDeleted, false),
        excludingPostId ? sql`${newsPosts.id} <> ${excludingPostId}` : undefined,
      ),
    );
  return Number(row?.used ?? 0);
}

/** Posts this account published in the last 24 hours, counted from `news_post_log`. */
export async function countNewsPostsPublishedToday(
  userId: string,
  now = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [{ total }] = await db
    .select({ total: count() })
    .from(newsPostLog)
    .where(and(eq(newsPostLog.userId, userId), gte(newsPostLog.createdAt, since)));
  return total;
}

/**
 * Refuses one more publication once the account has published its plan's number of posts in the
 * last 24 hours.
 */
export async function assertCanPublishNewsPost(
  tier: TierRow | null,
  userId: string,
  now = new Date(),
): Promise<void> {
  if (!tier || tier.maxNewsPostsPerDay === null) {
    return;
  }
  const total = await countNewsPostsPublishedToday(userId, now);
  if (total >= tier.maxNewsPostsPerDay) {
    throw new TierLimitExceededError(
      `Post limit reached for your plan (${tier.maxNewsPostsPerDay} per day). Try again later.`,
    );
  }
}

/** Notes a user post publication for the daily count and drops entries too old to matter. */
export async function recordNewsPostPublication(
  runner: Pick<typeof db, 'insert' | 'delete'>,
  userId: string,
  postId: string,
  now = new Date(),
): Promise<void> {
  await runner.insert(newsPostLog).values({ id: ulid(), userId, postId, createdAt: now });
  await runner
    .delete(newsPostLog)
    .where(lt(newsPostLog.createdAt, new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000)));
}

/** The true size of each stored blob among these hashes; absent entries use the declared size. */
async function storedSizes(hashes: string[]): Promise<Map<string, number>> {
  if (hashes.length === 0) return new Map();
  const rows = await db
    .select({ hash: mediaBlobs.hash, sizeBytes: mediaBlobs.sizeBytes })
    .from(mediaBlobs)
    .where(inArray(mediaBlobs.hash, hashes));
  return new Map(rows.map((row) => [row.hash, row.sizeBytes]));
}

/**
 * Judges the whole image set of a draft before it is saved: images per post, bytes per post and the
 * account's total post storage. `postId` is the draft being edited (its current images are excluded
 * from the total, since the incoming set replaces them) or null for a new draft.
 */
export async function assertCanSaveNewsAttachments(
  tier: TierRow | null,
  userId: string,
  postId: string | null,
  attachments: readonly { hash: string; sizeBytes: number }[],
): Promise<void> {
  if (!tier) return;
  const limitsImages = tier.maxNewsImagesPerPost !== null;
  const limitsPerPost = tier.maxNewsMediaBytesPerPost !== null;
  const limitsTotal = tier.maxNewsStorageBytesTotal !== null;
  if (!limitsImages && !limitsPerPost && !limitsTotal) return;

  const stored = await storedSizes(attachments.map((attachment) => attachment.hash));
  const bytes = attachments.reduce(
    (sum, attachment) => sum + (stored.get(attachment.hash) ?? attachment.sizeBytes),
    0,
  );

  if (limitsImages && attachments.length > tier.maxNewsImagesPerPost!) {
    throw new TierLimitExceededError(
      `Image limit reached for your plan (${tier.maxNewsImagesPerPost} per post).`,
    );
  }
  if (limitsPerPost && bytes > tier.maxNewsMediaBytesPerPost!) {
    throw new TierLimitExceededError(
      `Media limit reached for your plan (${tier.maxNewsMediaBytesPerPost} bytes per post).`,
    );
  }
  if (limitsTotal) {
    const used = await newsStorageUsed(userId, postId ?? undefined);
    if (used + bytes > tier.maxNewsStorageBytesTotal!) {
      throw new TierLimitExceededError(
        `Total post storage limit reached for your plan (${tier.maxNewsStorageBytesTotal} bytes).`,
      );
    }
  }
}

/**
 * The upload of a post image's bytes: only for a hash one attachment of this post declares, and
 * charged at the uploaded size in place of the declared one. Re-judges the post's whole set, so a
 * declared-zero file cannot smuggle the plan's storage.
 */
export async function assertCanStoreNewsBlob(
  tier: TierRow | null,
  userId: string,
  postId: string,
  hash: string,
  sizeBytes: number,
): Promise<void> {
  const rows = await db
    .select({
      hash: newsPostAttachments.hash,
      sizeBytes: newsPostAttachments.sizeBytes,
    })
    .from(newsPostAttachments)
    .where(eq(newsPostAttachments.postId, postId));
  if (!rows.some((row) => row.hash === hash)) {
    throw new NewsBlobNotReferencedError(hash);
  }
  const stored = await db.query.mediaBlobs.findFirst({
    where: eq(mediaBlobs.hash, hash),
    columns: { hash: true },
  });
  // Already stored: the ledger counts its true size already.
  if (stored) return;
  await assertCanSaveNewsAttachments(
    tier,
    userId,
    postId,
    rows.map((row) => ({
      hash: row.hash,
      sizeBytes: row.hash === hash ? sizeBytes : row.sizeBytes,
    })),
  );
}
