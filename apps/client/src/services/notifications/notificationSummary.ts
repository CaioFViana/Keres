import type { NotificationMessageSummary, NotificationSummary } from '@keres/shared';
import type { ServerNotificationCheckpoint } from '@/src/state/ui/notificationCheckpointStore';
import type { NotificationSettings } from '@/src/utils/ui/notificationSettings';
import type { DigestLine } from './notificationCenter';

/**
 * Turns one server's summary answer into digest lines and message announcements (ADR-05).
 * Pure: the caller owns the checkpoint write that makes "never twice" true — a mark advances only
 * when the lines are actually shown, exactly like the center's `announcedAt` today. The
 * favourites gate is the caller's to apply (`notifyWorthyStoryIds`); this module only decides
 * shapes, the way `NotificationCenter` decides accumulation.
 */

export interface SummaryDigestContext {
  serverId: string;
  settings: NotificationSettings;
  /** Display titles by story id, for the per-story pending lines. */
  storyTitleById: ReadonlyMap<string, string>;
  /** Stories the favourites gate lets through (already resolved by the caller). */
  notifyWorthyStoryIds: ReadonlySet<string>;
  checkpoint: ServerNotificationCheckpoint;
}

export interface SummaryDigestResult {
  lines: DigestLine[];
  /** Message arrivals not yet announced for their conversation (peer reference, never a body). */
  messagesToAnnounce: NotificationMessageSummary[];
  /** Accessible stories this device does not hold yet. */
  newStories: string[];
  /** Stories the server no longer lists for this user (access lost). */
  missingStories: string[];
}

/**
 * Whether a synced story's updates may reach the person through the digest: they **participate**
 * in the story — they own it on that server, or they are a collaborator (reader, writer or
 * custom role, all recorded as permission rows). Participation, not favouriting: favourites
 * gate *showcase* surfaces (timeline posts, publications — `isNotifyWorthyWork`), while synced
 * work you take part in always announces. A story only reaches these callers with pendings when
 * it is a sync scope of the signed-in account, which participation mirrors locally.
 */
export function isSyncParticipant(
  accountUserId: string,
  ref: { storyId: string; ownerUserId?: string | null },
  collaboratorStoryIds: ReadonlySet<string>,
): boolean {
  if (ref.ownerUserId && ref.ownerUserId === accountUserId) return true;
  return collaboratorStoryIds.has(ref.storyId);
}

/** The checkpoint key for one conversation: the peer's id, or `admin` for the administrators. */
export function messagePeerKey(peerUserId: string | null): string {
  return peerUserId ?? 'admin';
}

export function digestFromSummary(
  summary: NotificationSummary,
  context: SummaryDigestContext,
): SummaryDigestResult {
  const { serverId, settings, checkpoint } = context;
  const lines: DigestLine[] = [];

  if (settings.stories && settings.unfocusedStories) {
    for (const { storyId, pending } of summary.stories) {
      if (pending <= 0 || !context.notifyWorthyStoryIds.has(storyId)) continue;
      const storyTitle = context.storyTitleById.get(storyId);
      if (!storyTitle) continue;
      lines.push({ category: 'stories', serverId, count: pending, storyId, storyTitle });
    }
  }

  const newsUnannounced =
    checkpoint.announcedNewsAt === null ||
    summary.news.newestAt === null ||
    summary.news.newestAt > checkpoint.announcedNewsAt;
  if (settings.news && summary.news.count > 0 && newsUnannounced) {
    lines.push({ category: 'news', serverId, count: summary.news.count });
  }
  const timelineUnannounced =
    checkpoint.announcedTimelineAt === null ||
    summary.timeline.newestAt === null ||
    summary.timeline.newestAt > checkpoint.announcedTimelineAt;
  if (settings.timeline && summary.timeline.count > 0 && timelineUnannounced) {
    lines.push({ category: 'timeline', serverId, count: summary.timeline.count });
  }

  const socialCount = summary.social.invitations.length + summary.social.friendships.length;
  if (settings.social && socialCount > 0) {
    lines.push({ category: 'social', serverId, count: socialCount });
  }

  const messagesToAnnounce = summary.messages.filter(
    (message) =>
      checkpoint.lastMessageIdByPeer[messagePeerKey(message.peerUserId)] !== message.lastMessageId,
  );

  return {
    lines,
    messagesToAnnounce,
    newStories: summary.newStories,
    missingStories: summary.missingStories,
  };
}
