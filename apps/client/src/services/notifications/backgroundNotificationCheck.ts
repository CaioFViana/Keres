import type {
  NotificationSummary,
  NotificationSummaryRequest,
  StorySyncManifestEntry,
} from '@keres/shared';
import type { ServerSelect } from '@/src/db/schema';
import type { ServerNotificationCheckpoint } from '@/src/state/ui/notificationCheckpointStore';
import type { NotificationSettings } from '@/src/utils/ui/notificationSettings';
import { logger } from '@/src/utils/logging/logger';
import type { TFunction } from 'i18next';
import { buildDigestBody, digestNotificationTitle, type DigestLine } from './notificationCenter';
import { digestFromSummary, messagePeerKey } from './notificationSummary';
import type { OutgoingNotification } from './notificationPort';

/**
 * One background wake (ADR-01/05): for every signed-in server, either one summary call (when the
 * server advertises it) or the 1.11 fallback — previews against the local manifest, stories
 * only. Everything is injected so the headless Expo wiring stays a thin composition of the real
 * stores/services, and the decision logic is testable without a device.
 *
 * Presentation splits per category on Android: one notification per category present, tagged
 * `category+server` so the next wake replaces it, and one per message conversation — the control
 * is the persisted checkpoint store, advanced only for what was actually shown.
 */
export interface BackgroundCheckDeps {
  servers: () => Promise<ServerSelect[]>;
  manifestForServer: (serverId: string) => Promise<StorySyncManifestEntry[]>;
  /** Story titles this device knows, for the per-story pending lines. */
  storyTitleById: (serverId: string, storyIds: string[]) => Promise<Map<string, string>>;
  /** The favourites gate resolved against this device (stories it lets through). */
  notifyWorthyStoryIds: (server: ServerSelect, storyIds: string[]) => Promise<Set<string>>;
  settings: () => NotificationSettings;
  checkpointOf: (serverId: string) => ServerNotificationCheckpoint;
  advanceCheckpoint: (
    serverId: string,
    marks: {
      watermark?: string | null;
      newsAt?: string | null;
      timelineAt?: string | null;
      messageIdByPeer?: Record<string, string>;
    },
  ) => Promise<void>;
  advertisesSummary: (server: ServerSelect) => Promise<boolean>;
  fetchSummary: (
    server: ServerSelect,
    request: NotificationSummaryRequest,
  ) => Promise<NotificationSummary | null>;
  /** 1.11 fallback: previews (storyId → server version) for servers without the summary route. */
  fetchPreviews: (server: ServerSelect) => Promise<Map<string, number>>;
  peerName: (serverId: string, peerUserId: string | null) => Promise<string>;
  present: (notification: OutgoingNotification) => Promise<boolean>;
  serverName: (server: ServerSelect) => string;
  t: TFunction;
}

export interface BackgroundCheckOutcome {
  serversChecked: number;
  /** Servers answered by the summary route; the rest ran the previews fallback. */
  serversViaSummary: number;
  notificationsPosted: number;
}

export async function runBackgroundNotificationCheck(
  deps: BackgroundCheckDeps,
): Promise<BackgroundCheckOutcome> {
  const settings = deps.settings();
  const servers = await deps.servers();
  let viaSummary = 0;
  let posted = 0;

  for (const server of servers) {
    try {
      const checkpoint = deps.checkpointOf(server.id);
      const manifest = await deps.manifestForServer(server.id);
      const outcome = await checkOneServer(deps, server, settings, checkpoint, manifest);
      posted += outcome.posted;
      if (outcome.viaSummary) viaSummary++;
    } catch (error) {
      logger.debug('Background notification check failed for one server.', error);
    }
  }
  return {
    serversChecked: servers.length,
    serversViaSummary: viaSummary,
    notificationsPosted: posted,
  };
}

async function checkOneServer(
  deps: BackgroundCheckDeps,
  server: ServerSelect,
  settings: NotificationSettings,
  checkpoint: ServerNotificationCheckpoint,
  manifest: StorySyncManifestEntry[],
): Promise<{ posted: number; viaSummary: boolean }> {
  let posted = 0;
  const summary = (await deps.advertisesSummary(server))
    ? await deps.fetchSummary(server, { since: checkpoint.watermark, stories: manifest })
    : null;

  const lines: DigestLine[] = [];
  let messages: { peerUserId: string | null; lastMessageId: string }[] = [];
  let newStories: string[] = [];

  if (summary) {
    const pendingIds = summary.stories.map((entry) => entry.storyId);
    const [titles, worthy] = await Promise.all([
      deps.storyTitleById(server.id, pendingIds),
      deps.notifyWorthyStoryIds(server, pendingIds),
    ]);
    const result = digestFromSummary(summary, {
      serverId: server.id,
      settings,
      storyTitleById: titles,
      notifyWorthyStoryIds: worthy,
      checkpoint,
    });
    lines.push(...result.lines);
    messages = result.messagesToAnnounce;
    newStories = result.newStories;
  } else {
    // 1.11 fallback: pendings from previews against the manifest — stories only, as today.
    if (settings.stories && settings.unfocusedStories) {
      const previews = await deps.fetchPreviews(server);
      const localByStory = new Map(manifest.map((entry) => [entry.storyId, entry.localVersion]));
      const pendingIds = [...previews.entries()]
        .filter(([storyId, version]) => version > (localByStory.get(storyId) ?? 0))
        .map(([storyId]) => storyId);
      const [titles, worthy] = await Promise.all([
        deps.storyTitleById(server.id, pendingIds),
        deps.notifyWorthyStoryIds(server, pendingIds),
      ]);
      for (const storyId of pendingIds) {
        const title = titles.get(storyId);
        if (!title || !worthy.has(storyId)) continue;
        lines.push({
          category: 'stories',
          serverId: server.id,
          count: (previews.get(storyId) ?? 0) - (localByStory.get(storyId) ?? 0),
          storyId,
          storyTitle: title,
        });
      }
    }
  }

  // One notification per category present on this server (tag replaces the previous wake's).
  const byCategory = new Map<string, DigestLine[]>();
  for (const line of lines) {
    const group = byCategory.get(line.category) ?? [];
    group.push(line);
    byCategory.set(line.category, group);
  }
  for (const [category, group] of byCategory) {
    const shown = await deps.present({
      title: digestNotificationTitle(group, deps.t),
      body: buildDigestBody(group, deps.t, () => deps.serverName(server)),
      tag: `${category}-${server.id}`,
      channelId: category as DigestLine['category'],
    });
    if (shown) posted++;
  }

  if (settings.stories && newStories.length > 0) {
    const shown = await deps.present({
      title: deps.t('notification_category_stories'),
      body: deps.t('notification_new_stories', { count: newStories.length }),
      tag: `stories-new-${server.id}`,
      channelId: 'stories',
    });
    if (shown) posted++;
  }

  const announcedMessages: Record<string, string> = {};
  for (const message of messages) {
    const name = await deps.peerName(server.id, message.peerUserId);
    const shown = await deps.present({
      title: deps.t('message_received', { name }),
      body: deps.serverName(server),
      tag: `messages-${server.id}-${messagePeerKey(message.peerUserId)}`,
      channelId: 'messages',
    });
    if (shown) {
      posted++;
      announcedMessages[messagePeerKey(message.peerUserId)] = message.lastMessageId;
    }
  }

  // Marks advance only for what was shown; the watermark always moves once an answer was read,
  // so a category the person turned off never re-announces the same window.
  await deps.advanceCheckpoint(server.id, {
    watermark: summary?.serverNow ?? checkpoint.watermark,
    newsAt: lines.some((line) => line.category === 'news') ? summary?.news.newestAt : null,
    timelineAt: lines.some((line) => line.category === 'timeline')
      ? summary?.timeline.newestAt
      : null,
    messageIdByPeer: announcedMessages,
  });
  return { posted, viaSummary: summary !== null };
}
