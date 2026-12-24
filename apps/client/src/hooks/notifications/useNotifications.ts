import { eq } from 'drizzle-orm';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';
import { useDrizzle } from '@/src/db';
import { friendships, servers, stories } from '@/src/db/schema';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import {
  NotificationCenter,
  buildDigestBody,
  unseenBadgeCount,
  type DigestLine,
} from '@/src/services/notifications/notificationCenter';
import { getNotificationAdapter } from '@/src/services/notifications/notificationAdapters';
import { createGuestServerService } from '@/src/services/servers/GuestServerService';
import { createServerService } from '@/src/services/servers/ServerService';
import {
  createStoryInvitationService,
  STORY_INVITATIONS_CHANGED,
} from '@/src/services/social/StoryInvitationService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { useUnseenMessagesStore } from '@/src/state/ui/unseenMessagesStore';
import { useUnseenNewsStore } from '@/src/state/ui/unseenNewsStore';
import { useUnseenTimelineStore } from '@/src/state/ui/unseenTimelineStore';
import { setTitleBadge } from '@/src/utils/nav/documentTitle';
import {
  defaultServerUrl,
  isDefaultServerUrl,
  serverDisplayName,
} from '@/src/utils/auth/defaultServer';
import { normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@/src/utils/ui/notificationSettings';

type ProbeKind = 'news' | 'timeline';

/**
 * The stored preferences, completed with the defaults: a store that has not
 * been hydrated (or an older persisted shape) must never read as a crash.
 */
function notificationSettingsOf(): NotificationSettings {
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...useUserSettingsStore.getState().notificationSettings,
  };
}

function sourceSignedIn(source: ShowcaseSource): boolean {
  return source.kind === 'server' && Boolean(getServerAccessToken(source.server.id));
}

function sourceKeyOf(source: ShowcaseSource): string {
  return source.kind === 'server'
    ? `server:${source.server.id}`
    : `guest:${normalizeServerUrl(source.origin)}`;
}

/**
 * How many posts of one kind are newer than the threshold, per readable server, plus the newest
 * post seen anywhere. The same light probe the unseen-News hook runs (config gate, login gate,
 * `limit=1`'s bigger sibling): at flush time, and only then.
 */
async function probeKindCounts(
  db: ReturnType<typeof useDrizzle>,
  kind: ProbeKind,
  threshold: string | null,
  baselined: boolean,
  serverName: (source: ShowcaseSource) => string,
): Promise<{ lines: DigestLine[]; newestAt: string | null; names: Map<string, string> }> {
  const [registered, visited] = await Promise.all([
    createServerService(db).getAllServers(),
    createGuestServerService(db).getAllGuestServers(),
  ]);
  const sources: ShowcaseSource[] = registered.map((server) => ({ kind: 'server', server }));
  for (const guest of visited) {
    const known =
      isDefaultServerUrl(guest.url) ||
      registered.some((server) => normalizeServerUrl(server.url) === normalizeServerUrl(guest.url));
    if (!known) sources.push({ kind: 'guest', origin: guest.url });
  }
  const hasDefault = sources.some((source) =>
    isDefaultServerUrl(source.kind === 'server' ? source.server.url : source.origin),
  );
  if (!hasDefault) sources.unshift({ kind: 'guest', origin: defaultServerUrl() });

  const shownFrom = baselined ? threshold : null;
  const lines: DigestLine[] = [];
  const names = new Map<string, string>();
  let newestAt: string | null = null;
  for (const source of sources) {
    try {
      const config = await showcaseApiService.getConfig(source);
      if (!config?.newsPosts) continue;
      if (config.newsTimelineLoginRequired && !sourceSignedIn(source)) continue;
      const page =
        kind === 'news'
          ? await showcaseApiService.listNews(source, { limit: 50, offset: 0 })
          : await showcaseApiService.listTimeline(source, { limit: 50, offset: 0 });
      const key = sourceKeyOf(source);
      names.set(key, serverName(source));
      const newest = page.items[0]?.publishedAt ?? null;
      if (newest && (newestAt === null || newest > newestAt)) newestAt = newest;
      if (!baselined) continue;
      const fresh = page.items.filter((item) => shownFrom === null || item.publishedAt > shownFrom);
      if (fresh.length > 0) lines.push({ category: kind, serverId: key, count: fresh.length });
    } catch (error) {
      logger.debug('useNotifications: a probe source did not answer.', error);
    }
  }
  return { lines, newestAt, names };
}

/**
 * Wires the notification center into the running app, once, from
 * `SyncInitializer`: the adapter (web/desktop/mobile stub by build), the
 * category accumulator fed by sync/social events, the unseen-title badge, and
 * the digest timer (its window is a setting: 5–60 minutes). Messages are
 * deliberately not routed here — they keep their immediate in-app
 * announcement, unchanged. A revocation cancels any pending digest and is
 * the only notification that may jump the window.
 */
export function useNotifications(): void {
  const db = useDrizzle();
  const { t } = useTranslation();
  const intervalMinutes = useUserSettingsStore(
    (state) => state.notificationSettings?.intervalMinutes,
  );
  const [wiring] = useState(() => ({
    adapter: getNotificationAdapter(),
    center: new NotificationCenter(notificationSettingsOf),
  }));
  const { adapter, center } = wiring;
  const knownInvitations = useRef<Set<string> | null>(null);
  const knownFriendships = useRef<Set<string> | null>(null);
  const storyServerCache = useRef(new Map<string, string | null>());

  const serverNameOf = useCallback(
    async (serverId: string): Promise<string> => {
      const row = await db
        .select({ name: servers.name, url: servers.url })
        .from(servers)
        .where(eq(servers.id, serverId))
        .get();
      return row ? serverDisplayName(row, t) : serverId;
    },
    [db, t],
  );

  // The title badge follows the unseen stores (gated by the category toggles).
  useEffect(() => {
    void useUnseenNewsStore.getState().hydrate();
    void useUnseenTimelineStore.getState().hydrate();
    void useUnseenMessagesStore.getState().hydrate();
    const update = () => {
      const news = useUnseenNewsStore.getState();
      const timeline = useUnseenTimelineStore.getState();
      setTitleBadge(
        unseenBadgeCount(
          Object.keys(useUnseenMessagesStore.getState().unseen).length,
          news.latestAt !== null && (news.seenAt === null || news.latestAt > news.seenAt),
          timeline.latestAt !== null &&
            (timeline.seenAt === null || timeline.latestAt > timeline.seenAt),
          notificationSettingsOf(),
        ),
      );
    };
    update();
    const unsubscribes = [
      useUnseenNewsStore.subscribe(update),
      useUnseenTimelineStore.subscribe(update),
      useUnseenMessagesStore.subscribe(update),
      useUserSettingsStore.subscribe(update),
    ];
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
      setTitleBadge(0);
    };
  }, []);

  // Accumulate while occluded; coming back discards the pending digest silently.
  useEffect(() => {
    const becameFocused = () => {
      if (!adapter.isOccluded()) center.discardPending();
    };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) center.discardPending();
    };
    const onFocus = () => becameFocused();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('focus', onFocus);
    }
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') center.discardPending();
    });
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('focus', onFocus);
      }
      appState.remove();
    };
  }, [adapter, center]);

  // Event sources: applied remote sync changes, social diffs, revocations.
  useEffect(() => {
    const onSyncApplied = (change: { storyId: string; source?: string }) => {
      if (change.source !== 'sync') return;
      void (async () => {
        let serverId = storyServerCache.current.get(change.storyId);
        if (serverId === undefined) {
          const row = await db
            .select({ serverId: stories.serverId })
            .from(stories)
            .where(eq(stories.id, change.storyId))
            .get();
          serverId = row?.serverId ?? null;
          storyServerCache.current.set(change.storyId, serverId);
        }
        if (serverId) center.accumulateStory(serverId, change.storyId);
      })();
    };
    const onInvitationsChanged = () => {
      void (async () => {
        const invitations = await createStoryInvitationService(db).getAll();
        const known = knownInvitations.current;
        knownInvitations.current = new Set(invitations.map((invitation) => invitation.id));
        if (!known) return;
        const fresh = invitations.filter((invitation) => !known.has(invitation.id));
        const perServer = new Map<string, number>();
        for (const invitation of fresh) {
          perServer.set(invitation.serverId, (perServer.get(invitation.serverId) ?? 0) + 1);
        }
        for (const [serverId, count] of perServer) center.accumulateSocial(serverId, count);
      })();
    };
    const onFriendshipsChanged = () => {
      void (async () => {
        const rows = await db
          .select({ id: friendships.id, serverId: friendships.serverId })
          .from(friendships);
        const known = knownFriendships.current;
        knownFriendships.current = new Set(rows.map((row) => row.id));
        if (!known) return;
        const perServer = new Map<string, number>();
        for (const row of rows) {
          if (known.has(row.id)) continue;
          perServer.set(row.serverId, (perServer.get(row.serverId) ?? 0) + 1);
        }
        for (const [serverId, count] of perServer) center.accumulateSocial(serverId, count);
      })();
    };
    const onRevoked = (_storyId: string, storyTitle: string, serverId: string) => {
      const revoked = center.revoke(serverId, storyTitle);
      if (!revoked || !adapter.isOccluded()) return;
      void (async () => {
        const server = await serverNameOf(serverId);
        await adapter.notify({
          title: t('notification_revoked_title'),
          body: t('notification_revoked_body', { story: storyTitle, server }),
        });
      })();
    };
    entityEventEmitter.on('story_data_changed', onSyncApplied);
    entityEventEmitter.on(STORY_INVITATIONS_CHANGED, onInvitationsChanged);
    entityEventEmitter.on('friendship_changed', onFriendshipsChanged);
    entityEventEmitter.on('story_access_revoked', onRevoked);
    return () => {
      entityEventEmitter.off('story_data_changed', onSyncApplied);
      entityEventEmitter.off(STORY_INVITATIONS_CHANGED, onInvitationsChanged);
      entityEventEmitter.off('friendship_changed', onFriendshipsChanged);
      entityEventEmitter.off('story_access_revoked', onRevoked);
    };
  }, [adapter, center, db, serverNameOf, t]);

  const flush = useCallback(async () => {
    if (!adapter.isOccluded()) {
      center.discardPending();
      return;
    }
    const settings = notificationSettingsOf();
    if (!settings.stories && !settings.news && !settings.timeline && !settings.social) return;
    const names = new Map<string, string>();
    const nameOf = (source: ShowcaseSource): string =>
      source.kind === 'server' ? serverDisplayName(source.server, t) : source.origin;
    const probed: DigestLine[] = [];
    if (settings.news) {
      const store = useUnseenNewsStore.getState();
      await store.hydrate();
      const threshold =
        [store.seenAt, center.getAnnouncedAt('news')].filter(Boolean).sort().at(-1) ?? null;
      const result = await probeKindCounts(db, 'news', threshold, store.baselined, nameOf);
      void store.observe(result.newestAt);
      if (result.lines.length > 0) center.noteAnnounced('news', result.newestAt);
      probed.push(...result.lines);
      for (const [key, name] of result.names) names.set(key, name);
    }
    if (settings.timeline) {
      const store = useUnseenTimelineStore.getState();
      await store.hydrate();
      const threshold =
        [store.seenAt, center.getAnnouncedAt('timeline')].filter(Boolean).sort().at(-1) ?? null;
      const result = await probeKindCounts(db, 'timeline', threshold, store.baselined, nameOf);
      void store.observe(result.newestAt);
      if (result.lines.length > 0) center.noteAnnounced('timeline', result.newestAt);
      probed.push(...result.lines);
      for (const [key, name] of result.names) names.set(key, name);
    }
    const lines = center.takeLines(probed);
    if (lines.length === 0 || !adapter.isOccluded()) return;
    for (const line of lines) {
      if (!names.has(line.serverId)) names.set(line.serverId, await serverNameOf(line.serverId));
    }
    const body = buildDigestBody(lines, t, (serverId) => names.get(serverId) ?? serverId);
    fireAndLog(
      adapter.notify({ title: t('notification_digest_title'), body }),
      'notification digest',
    );
  }, [adapter, center, db, serverNameOf, t]);

  // The digest window is a setting; changing it re-arms the timer from now.
  useEffect(() => {
    const minutes = intervalMinutes ?? DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes;
    const timer = setInterval(() => void flush(), minutes * 60_000);
    return () => clearInterval(timer);
  }, [flush, intervalMinutes]);
}
