import type {
  NotificationMessageSummary,
  NotificationSummary,
  NotificationSummaryRequest,
} from '@keres/shared';
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { friendships, messages, storyInvitations } from '@/db/schema';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { syncService } from '@/services/sync/SyncService';

/**
 * The per-server summary a background wake asks for (`POST /notifications/summary`, ADR-05):
 * everything that changed since the device's server-issued watermark, computed on read from the
 * authoritative tables. The server keeps no per-device delivery registry — the watermark and the
 * seen-state stay on the device, exactly as the story pull cursor does today. References and
 * counts only: no bodies, no rendered text, so a push service or a stolen response learns nothing.
 */

/** Upper bound on message rows scanned per summary; dedup keeps the newest per conversation. */
const MESSAGE_SCAN_LIMIT = 500;

export class NotificationSummaryService {
  async summarize(
    userId: string,
    request: NotificationSummaryRequest,
    now: Date = new Date(),
  ): Promise<NotificationSummary> {
    const since = request.since ? new Date(request.since) : null;
    const includeNsfw = await showcaseService.viewerIncludesNsfw({ userId });

    // Stories ride their own watermark (per-story operation version): the manifest's local
    // versions are the cursors, so pending needs no `since` at all. New/missing are the same
    // set diff `SyncInitializer` runs foreground against the previews list.
    const previews = await syncService.getStoriesWithLastOperationVersionForUser(userId);
    const serverVersionByStory = new Map(previews.map((p) => [p.storyId, p.lastOperationVersion]));
    const manifestIds = new Set(request.stories.map((entry) => entry.storyId));
    const stories = request.stories.flatMap((entry) => {
      const serverVersion = serverVersionByStory.get(entry.storyId);
      if (serverVersion === undefined) return [];
      const pending = serverVersion - entry.localVersion;
      return pending > 0 ? [{ storyId: entry.storyId, pending }] : [];
    });
    const newStories = previews
      .map((preview) => preview.storyId)
      .filter((storyId) => !manifestIds.has(storyId));
    const missingStories = request.stories
      .map((entry) => entry.storyId)
      .filter((storyId) => !serverVersionByStory.has(storyId));

    const [news, timeline] = since
      ? await Promise.all([
          newsPostReadService.countSince('official', includeNsfw, userId, since, false),
          newsPostReadService.countSince('user', includeNsfw, userId, since, true),
        ])
      : [
          { count: 0, newestAt: null },
          { count: 0, newestAt: null },
        ];

    const [invitations, friendshipRows, messageRows] = since
      ? await Promise.all([
          db
            .select({ id: storyInvitations.id, fromUserId: storyInvitations.inviterId })
            .from(storyInvitations)
            .where(
              and(eq(storyInvitations.inviteeId, userId), gt(storyInvitations.createdAt, since)),
            ),
          db
            .select({
              id: friendships.id,
              senderId: friendships.senderId,
              receiverId: friendships.receiverId,
              status: friendships.status,
            })
            .from(friendships)
            .where(
              and(
                or(eq(friendships.senderId, userId), eq(friendships.receiverId, userId)),
                gt(friendships.updatedAt, since),
              ),
            ),
          // Arrivals only: direct messages addressed to me, and admin replies (no sender).
          // My own sends never count — a wake about my own message would be noise.
          db
            .select({
              id: messages.id,
              senderId: messages.senderId,
              recipientId: messages.recipientId,
              createdAt: messages.createdAt,
            })
            .from(messages)
            .where(
              and(
                gt(messages.createdAt, since),
                isNull(messages.recipientDeletedAt),
                or(
                  and(eq(messages.channel, 'direct'), eq(messages.recipientId, userId)),
                  and(
                    eq(messages.channel, 'admin'),
                    eq(messages.recipientId, userId),
                    isNull(messages.senderId),
                  ),
                ),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(MESSAGE_SCAN_LIMIT),
        ])
      : [[], [], []];

    // Newest first from the query: the first row met per peer is that conversation's last message.
    const messageByPeer = new Map<string, NotificationMessageSummary>();
    for (const row of messageRows) {
      const peerUserId = row.senderId; // null for administrators — the reference the client expects
      const key = peerUserId ?? 'admin';
      if (messageByPeer.has(key)) continue;
      messageByPeer.set(key, {
        peerUserId,
        lastMessageId: row.id,
        at: row.createdAt.toISOString(),
      });
    }

    return {
      serverNow: now.toISOString(),
      stories,
      newStories,
      missingStories,
      news,
      timeline,
      social: {
        invitations,
        friendships: friendshipRows.map((row) => ({
          id: row.id,
          fromUserId: row.senderId === userId ? row.receiverId : row.senderId,
          status: row.status,
        })),
      },
      messages: [...messageByPeer.values()],
    };
  }
}

export const notificationSummaryService = new NotificationSummaryService();
