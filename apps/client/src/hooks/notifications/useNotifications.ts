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
  digestNotificationTitle,
  pendingStoryUpdates,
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
import { syncEngine } from '@/src/services/sync/appSyncEngine';
import {
  emptyTimelineFilter,
  feedQueryForSource,
  type TimelineFilterState,
} from '@/src/screens/showcase/timelineFeedFilter';
import {
  reconcileTimelineFavorites,
  timelineSourceSignedIn,
} from '@/src/screens/showcase/timelineFavorites';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useStoryPendingStore } from '@/src/state/ui/storyPendingStore';
import {
  isNotifyWorthyWork,
  originFavoritesOf,
  useTimelineFavoritesStore,
  type OriginFavorites,
} from '@/src/state/ui/timelineFavoritesStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useStoryStore } from '@/src/state/story/storyStore';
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

/** The Timeline probe asks only for favourited authors' posts and posts marking favourited stories. */
const FAVORITES_ONLY_FILTER: TimelineFilterState = {
  ...emptyTimelineFilter(),
  onlyFavorites: true,
};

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
  favoritesByOrigin: Record<string, OriginFavorites> = {},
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
      let page: Awaited<ReturnType<typeof showcaseApiService.listNews>>;
      if (kind === 'news') {
        page = await showcaseApiService.listNews(source, { limit: 50, offset: 0 });
      } else {
        // Timeline only ever announces favourited authors and favourited stories (a teaser post
        // by a favourited author counts: it is their post marking their work). Official News is
        // the exception above — always announced.
        const query = feedQueryForSource(source, FAVORITES_ONLY_FILTER, favoritesByOrigin);
        // A guest with no favourites spells an empty query, which the server reads as unfiltered:
        // this source simply has nothing to announce.
        if (
          !timelineSourceSignedIn(source) &&
          !query.authors?.length &&
          !query.stories?.length &&
          !query.posts?.length
        ) {
          continue;
        }
        page = await showcaseApiService.listTimeline(source, { ...query, limit: 50, offset: 0 });
      }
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
  const storyInfoCache = useRef(
    new Map<string, { serverId: string | null; ownerUserId: string | null }>(),
  );
  const serverUrlCache = useRef(new Map<string, string | null>());
  /** Latest server operation version observed per story, from nudges and previews. */
  const latestStoryVersion = useRef(new Map<string, number>());
  const previewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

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

  /** A registered server's address by id — the origin its Timeline favourites are filed under. */
  const serverUrlOf = useCallback(
    async (serverId: string): Promise<string | null> => {
      const cached = serverUrlCache.current.get(serverId);
      if (cached !== undefined) return cached;
      const row = await db
        .select({ url: servers.url })
        .from(servers)
        .where(eq(servers.id, serverId))
        .get();
      const url = row?.url ?? null;
      serverUrlCache.current.set(serverId, url);
      return url;
    },
    [db],
  );

  /**
   * Whether updates of one work may reach the person at all: the work is favourited on its server,
   * or its owner is. Every story surface below asks this before feeding the digest center.
   */
  const workNotifyWorthy = useCallback(
    async (serverId: string, storyId: string, ownerUserId?: string | null): Promise<boolean> => {
      const url = await serverUrlOf(serverId);
      if (!url) return false;
      await useTimelineFavoritesStore.getState().hydrate();
      return isNotifyWorthyWork(
        originFavoritesOf(useTimelineFavoritesStore.getState().byOrigin, url),
        { storyId, ownerUserId },
      );
    },
    [serverUrlOf],
  );

  /**
   * One pending count, two readers with different rules: the story-list badge store always (it
   * mirrors sync state, it does not deliver anything), and the digest center only when the work
   * is favourited — an unfavourited observation clears whatever an earlier one tracked.
   */
  const recordPending = useCallback(
    (serverId: string, storyId: string, title: string, pending: number, notify = true) => {
      center.trackUnfocusedStory(serverId, storyId, title, notify ? pending : 0);
      useStoryPendingStore.getState().setPending(storyId, pending);
    },
    [center],
  );

  /**
   * One observation of a story's server version (a nudge or a preview): remembers the newest
   * version seen and retracks the story's pending count (server version minus the local pull
   * cursor) in the center. The open story is never tracked here — applied pulls own it — and
   * observing it clears any pending an earlier moment recorded.
   */
  const observeStoryVersion = useCallback(
    async (serverId: string, storyId: string, serverVersion: number): Promise<void> => {
      const version = Math.max(latestStoryVersion.current.get(storyId) ?? 0, serverVersion);
      latestStoryVersion.current.set(storyId, version);
      if (storyId === useStoryStore.getState().selectedStory?.id) {
        recordPending(serverId, storyId, '', 0);
        return;
      }
      const row = await db
        .select({
          title: stories.title,
          serverId: stories.serverId,
          userId: stories.userId,
          cursor: stories.lastServerSyncedLog,
        })
        .from(stories)
        .where(eq(stories.id, storyId))
        .get();
      if (!row?.serverId || row.serverId !== serverId) return;
      const pending = pendingStoryUpdates(version, row.cursor);
      const worthy = pending > 0 && (await workNotifyWorthy(serverId, storyId, row.userId));
      recordPending(serverId, storyId, row.title, pending, worthy);
    },
    [db, recordPending, workNotifyWorthy],
  );

  /** Reads one server's previews (its stories' versions) into the tracker; returns pending titles. */
  const observeServerPreviews = useCallback(
    async (serverId: string): Promise<string[]> => {
      const server = await db.select().from(servers).where(eq(servers.id, serverId)).get();
      if (!server) return [];
      const previews = (await syncEngine.fetchServerStoryPreviews(server)) ?? [];
      for (const preview of previews) {
        await observeStoryVersion(serverId, preview.storyId, preview.lastOperationVersion);
      }
      return center
        .pendingStoriesSnapshot()
        .filter((pending) => pending.serverId === serverId)
        .map((pending) => pending.title);
    },
    [center, db, observeStoryVersion],
  );

  // Startup backlog: stories already ahead of this device's cursor when the app opens are
  // summarized in ONE in-app notice (when looked at right now) instead of one per story. When
  // occluded they simply ride the next digest flush as per-story lines.
  useEffect(() => {
    const startupSettings = notificationSettingsOf();
    if (!startupSettings.unfocusedStories || !startupSettings.stories) return;
    let cancelled = false;
    void (async () => {
      const serverRows = await createServerService(db)
        .getAllServers()
        .catch(
          () => [] as Awaited<ReturnType<ReturnType<typeof createServerService>['getAllServers']>>,
        );
      const titles: string[] = [];
      for (const server of serverRows) {
        titles.push(...(await observeServerPreviews(server.id).catch(() => [] as string[])));
      }
      if (cancelled || titles.length === 0 || adapter.isOccluded()) return;
      const shown = titles.slice(0, 3).join(', ');
      const suffix = titles.length > 3 ? ` +${titles.length - 3}` : '';
      useNotificationStore
        .getState()
        .showNotification(t('notification_backlog_updates', { stories: shown + suffix }), 'info');
    })();
    return () => {
      cancelled = true;
    };
  }, [adapter, db, observeServerPreviews, t]);

  // The favourites gate reads the local set, so each signed-in server's account set is brought
  // here at the root — favourites made on another device must count before the feed is opened.
  // The reconcile itself is a no-op for sources without a session.
  useEffect(() => {
    void (async () => {
      const serverRows = await createServerService(db)
        .getAllServers()
        .catch(
          () => [] as Awaited<ReturnType<ReturnType<typeof createServerService>['getAllServers']>>,
        );
      for (const server of serverRows) {
        await reconcileTimelineFavorites({ kind: 'server', server });
      }
    })();
  }, [db]);

  // The title badge follows the unseen stores (gated by the category toggles).
  useEffect(() => {
    void useUnseenNewsStore.getState().hydrate();
    void useUnseenTimelineStore.getState().hydrate();
    void useTimelineFavoritesStore.getState().hydrate();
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
    const previewTimersMap = previewTimers.current;
    const onSyncApplied = (change: { storyId: string; source?: string }) => {
      if (change.source !== 'sync') return;
      // This device just applied the story's remote changes: its list badge has nothing pending.
      useStoryPendingStore.getState().setPending(change.storyId, 0);
      void (async () => {
        let info = storyInfoCache.current.get(change.storyId);
        if (!info) {
          const row = await db
            .select({ serverId: stories.serverId, userId: stories.userId })
            .from(stories)
            .where(eq(stories.id, change.storyId))
            .get();
          info = { serverId: row?.serverId ?? null, ownerUserId: row?.userId ?? null };
          storyInfoCache.current.set(change.storyId, info);
        }
        if (
          info.serverId &&
          (await workNotifyWorthy(info.serverId, change.storyId, info.ownerUserId))
        ) {
          center.accumulateStory(info.serverId, change.storyId);
        }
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
    const onRevoked = (storyId: string, storyTitle: string, serverId: string) => {
      const revoked = center.revoke(serverId, storyTitle);
      useStoryPendingStore.getState().setPending(storyId, 0);
      if (!revoked || !adapter.isOccluded()) return;
      void (async () => {
        const server = await serverNameOf(serverId);
        await adapter.notify({
          title: t('notification_revoked_title'),
          body: t('notification_revoked_body', { story: storyTitle, server }),
        });
      })();
    };
    // A server version observed for a story (a nudge, or the previews re-read on (re)connect):
    // retracked as that story's pending count — only when the person opted in (the center
    // re-checks the switch and the stories category). The open story keeps counting through
    // applied pulls alone. Which stack or screen is showing does not matter: the sockets and
    // this hook live at the root.
    const onRemoteStoryChanged = (
      storyId: string,
      serverId: string,
      maxOperationVersion?: number,
    ) => {
      if (typeof maxOperationVersion === 'number') {
        void observeStoryVersion(serverId, storyId, maxOperationVersion);
        return;
      }
      // An older server's nudge carries no version: read that server's previews instead,
      // debounced so a burst of nudges costs one request.
      const existing = previewTimersMap.get(serverId);
      if (existing) clearTimeout(existing);
      previewTimersMap.set(
        serverId,
        setTimeout(() => {
          previewTimersMap.delete(serverId);
          void observeServerPreviews(serverId);
        }, 2000),
      );
    };
    entityEventEmitter.on('story_data_changed', onSyncApplied);
    entityEventEmitter.on('story_remote_changed', onRemoteStoryChanged);
    entityEventEmitter.on(STORY_INVITATIONS_CHANGED, onInvitationsChanged);
    entityEventEmitter.on('friendship_changed', onFriendshipsChanged);
    entityEventEmitter.on('story_access_revoked', onRevoked);
    return () => {
      entityEventEmitter.off('story_data_changed', onSyncApplied);
      entityEventEmitter.off('story_remote_changed', onRemoteStoryChanged);
      entityEventEmitter.off(STORY_INVITATIONS_CHANGED, onInvitationsChanged);
      entityEventEmitter.off('friendship_changed', onFriendshipsChanged);
      entityEventEmitter.off('story_access_revoked', onRevoked);
      for (const timer of previewTimersMap.values()) clearTimeout(timer);
      previewTimersMap.clear();
    };
  }, [
    adapter,
    center,
    db,
    observeServerPreviews,
    observeStoryVersion,
    serverNameOf,
    t,
    workNotifyWorthy,
  ]);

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
      await useTimelineFavoritesStore.getState().hydrate();
      const threshold =
        [store.seenAt, center.getAnnouncedAt('timeline')].filter(Boolean).sort().at(-1) ?? null;
      const result = await probeKindCounts(
        db,
        'timeline',
        threshold,
        store.baselined,
        nameOf,
        useTimelineFavoritesStore.getState().byOrigin,
      );
      void store.observe(result.newestAt);
      if (result.lines.length > 0) center.noteAnnounced('timeline', result.newestAt);
      probed.push(...result.lines);
      for (const [key, name] of result.names) names.set(key, name);
    }
    // Unfocused pendings are recomputed against the CURRENT cursor: a story opened and synced
    // during the window reaches zero here and drops out instead of announcing stale debt.
    for (const tracked of center.pendingStoriesSnapshot()) {
      if (tracked.storyId === useStoryStore.getState().selectedStory?.id) {
        recordPending(tracked.serverId, tracked.storyId, tracked.title, 0);
        continue;
      }
      const version = latestStoryVersion.current.get(tracked.storyId);
      if (version === undefined) continue;
      const row = await db
        .select({
          title: stories.title,
          serverId: stories.serverId,
          userId: stories.userId,
          cursor: stories.lastServerSyncedLog,
        })
        .from(stories)
        .where(eq(stories.id, tracked.storyId))
        .get();
      if (!row?.serverId || row.serverId !== tracked.serverId) {
        recordPending(tracked.serverId, tracked.storyId, tracked.title, 0);
        continue;
      }
      const pending = pendingStoryUpdates(version, row.cursor);
      // Re-asked at flush: un-favouriting inside the window drops the line like a settings change.
      const worthy =
        pending > 0 && (await workNotifyWorthy(tracked.serverId, tracked.storyId, row.userId));
      recordPending(tracked.serverId, tracked.storyId, row.title, pending, worthy);
    }
    const lines = center.takeLines(probed);
    if (lines.length === 0 || !adapter.isOccluded()) return;
    for (const line of lines) {
      if (!names.has(line.serverId)) names.set(line.serverId, await serverNameOf(line.serverId));
    }
    const body = buildDigestBody(lines, t, (serverId) => names.get(serverId) ?? serverId);
    fireAndLog(
      adapter.notify({ title: digestNotificationTitle(lines, t), body }),
      'notification digest',
    );
  }, [adapter, center, db, recordPending, serverNameOf, t, workNotifyWorthy]);

  // The digest window is a setting; changing it re-arms the timer from now.
  useEffect(() => {
    const minutes = intervalMinutes ?? DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes;
    const timer = setInterval(() => void flush(), minutes * 60_000);
    return () => clearInterval(timer);
  }, [flush, intervalMinutes]);
}
