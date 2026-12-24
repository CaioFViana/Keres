import type { NotificationSettings } from '@/src/utils/ui/notificationSettings';
import type { NotificationCategory } from './notificationPort';

/** One category's worth of pending activity, with the server it belongs to. */
export interface DigestLine {
  category: NotificationCategory;
  serverId: string;
  count: number;
}

/**
 * The decision half of notifications: what accumulated while the person was
 * not looking, and whether any of it may be shown. Pure of platform and
 * transport — the hook that owns it feeds it events (sync pulls applied,
 * social diffs, probe results for News/Timeline) and a settings reading, and
 * delivers whatever the flush returns through the adapter.
 *
 * Two rules the UI cannot break from outside:
 * - a flush while focused **discards** the pending digest instead of showing
 *   it later: the person is looking at the app, and the dots already spoke;
 * - a revocation **cancels** the pending digest outright and is the only
 *   notification that survives it, because a digest mentioning the lost
 *   story would be a lie by the time it is read.
 */
export class NotificationCenter {
  private readonly storyIdsByServer = new Map<string, Set<string>>();
  private readonly socialByServer = new Map<string, number>();
  private announcedAt: Record<'news' | 'timeline', string | null> = {
    news: null,
    timeline: null,
  };

  constructor(private readonly settings: () => NotificationSettings) {}

  /** Notes a story changed by a remote pull; the same story counts once per window. */
  accumulateStory(serverId: string, storyId: string): void {
    if (!this.settings().stories) return;
    let stories = this.storyIdsByServer.get(serverId);
    if (!stories) {
      stories = new Set();
      this.storyIdsByServer.set(serverId, stories);
    }
    stories.add(storyId);
  }

  /** Notes `amount` new social items (invitations, friendships) on one server. */
  accumulateSocial(serverId: string, amount = 1): void {
    if (!this.settings().social || amount <= 0) return;
    this.socialByServer.set(serverId, (this.socialByServer.get(serverId) ?? 0) + amount);
  }

  /** The newest post timestamp already included in a digest, per probed kind. */
  getAnnouncedAt(kind: 'news' | 'timeline'): string | null {
    return this.announcedAt[kind];
  }

  /** Marks every post up to `at` as already announced, so the next digest does not repeat them. */
  noteAnnounced(kind: 'news' | 'timeline', at: string | null): void {
    if (at && (this.announcedAt[kind] === null || at > this.announcedAt[kind]!)) {
      this.announcedAt[kind] = at;
    }
  }

  /** Drops everything pending without showing it (the person came back to look). */
  discardPending(): void {
    this.storyIdsByServer.clear();
    this.socialByServer.clear();
  }

  /**
   * The accumulated lines plus any probed lines (News/Timeline counts the
   * caller fetched), cleared for the next window. Disabled categories are
   * filtered here again, so a mid-window settings change still wins.
   */
  takeLines(probed: readonly DigestLine[] = []): DigestLine[] {
    const settings = this.settings();
    const lines: DigestLine[] = [];
    for (const [serverId, storyIds] of this.storyIdsByServer) {
      if (settings.stories && storyIds.size > 0) {
        lines.push({ category: 'stories', serverId, count: storyIds.size });
      }
    }
    for (const [serverId, count] of this.socialByServer) {
      if (settings.social && count > 0) {
        lines.push({ category: 'social', serverId, count });
      }
    }
    for (const line of probed) {
      if (settings[line.category] && line.count > 0) lines.push(line);
    }
    this.discardPending();
    return lines;
  }

  /**
   * A revocation arrived: the pending digest is cancelled (all of it, not
   * just the lost story's line) and only the revocation itself may notify.
   * Returns its payload when Social is on, else `null` — either way the
   * pending digest does not survive.
   */
  revoke(serverId: string, storyTitle: string): { serverId: string; storyTitle: string } | null {
    this.discardPending();
    if (!this.settings().social) return null;
    return { serverId, storyTitle };
  }
}

/** The `(N)` in the tab title: unseen conversations, plus one per unseen category the settings allow. */
export function unseenBadgeCount(
  messagesUnseen: number,
  newsUnseen: boolean,
  timelineUnseen: boolean,
  settings: NotificationSettings,
): number {
  return (
    messagesUnseen +
    (settings.news && newsUnseen ? 1 : 0) +
    (settings.timeline && timelineUnseen ? 1 : 0)
  );
}

/** The digest body: one line per category/server group, in a stable category order. */
export function buildDigestBody(
  lines: readonly DigestLine[],
  t: (key: string) => string,
  serverName: (serverId: string) => string,
): string {
  const order: NotificationCategory[] = ['stories', 'news', 'timeline', 'social'];
  const byCategory = new Map<NotificationCategory, DigestLine[]>();
  for (const line of lines) {
    const group = byCategory.get(line.category) ?? [];
    group.push(line);
    byCategory.set(line.category, group);
  }
  const parts: string[] = [];
  for (const category of order) {
    for (const line of byCategory.get(category) ?? []) {
      parts.push(
        `${serverName(line.serverId)} · ${t(`notification_category_${category}`)}: ${line.count}`,
      );
    }
  }
  return parts.join('\n');
}
