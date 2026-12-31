import type { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import type { DigestLine } from '@/src/services/notifications/notificationCenter';
import { createGuestServerService } from '@/src/services/servers/GuestServerService';
import { createServerService } from '@/src/services/servers/ServerService';
import {
  emptyTimelineFilter,
  feedQueryForSource,
  type TimelineFilterState,
} from '@/src/screens/showcase/timelineFeedFilter';
import { timelineSourceSignedIn } from '@/src/services/showcase/timelineFavoritesService';
import type { OriginFavorites } from '@/src/state/ui/timelineFavoritesStore';
import { defaultServerUrl, isDefaultServerUrl } from '@/src/utils/auth/defaultServer';
import { normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { logger } from '@/src/utils/logging/logger';

export type ProbeKind = 'news' | 'timeline';

/** The Timeline probe asks only for favourited authors' posts and posts marking favourited stories. */
const FAVORITES_ONLY_FILTER: TimelineFilterState = {
  ...emptyTimelineFilter(),
  onlyFavorites: true,
};

/**
 * What the probe needs from the world, injected so the counting itself is testable without a
 * database or a network: the sources on this device, the showcase reads, and the sign-in gate.
 * `createProbeDeps` wires the real ones; tests pass fakes.
 */
export interface ProbeKindCountsDeps {
  listSources: () => Promise<ShowcaseSource[]>;
  getConfig: (source: ShowcaseSource) => ReturnType<typeof showcaseApiService.getConfig>;
  listNews: (
    source: ShowcaseSource,
    query: { limit: number; offset: number },
  ) => ReturnType<typeof showcaseApiService.listNews>;
  listTimeline: (
    source: ShowcaseSource,
    query: Parameters<typeof showcaseApiService.listTimeline>[1] & {
      limit: number;
      offset: number;
    },
  ) => ReturnType<typeof showcaseApiService.listTimeline>;
  signedIn: (source: ShowcaseSource) => boolean;
}

/**
 * Every source worth probing: the registered servers, the guest-visited addresses that are
 * neither the default server nor a registered one (already covered), and - when none of those
 * is the default server - the default server itself as a guest, so official posts announce
 * even before the person has ever visited it.
 */
export function assembleProbeSources(
  registered: readonly ServerSelect[],
  visited: readonly { url: string }[],
): ShowcaseSource[] {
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
  return sources;
}

/** The probe's real dependencies, built from the app's database. */
export function createProbeDeps(db: ReturnType<typeof useDrizzle>): ProbeKindCountsDeps {
  return {
    listSources: async () => {
      const [registered, visited] = await Promise.all([
        createServerService(db).getAllServers(),
        createGuestServerService(db).getAllGuestServers(),
      ]);
      return assembleProbeSources(registered, visited);
    },
    getConfig: (source) => showcaseApiService.getConfig(source),
    listNews: (source, query) => showcaseApiService.listNews(source, query),
    listTimeline: (source, query) => showcaseApiService.listTimeline(source, query),
    signedIn: timelineSourceSignedIn,
  };
}

function sourceKeyOf(source: ShowcaseSource): string {
  return source.kind === 'server'
    ? `server:${source.server.id}`
    : `guest:${normalizeServerUrl(source.origin)}`;
}

/**
 * How many posts of one kind are newer than the threshold, per readable server, plus the newest
 * post seen anywhere. The same light probe the unseen-News hook runs (config gate, login gate,
 * `limit=1`'s bigger sibling): at flush time, and only then. A source that does not answer is
 * logged and skipped - one dead server never silences the others.
 */
export async function probeKindCounts(
  deps: ProbeKindCountsDeps,
  kind: ProbeKind,
  threshold: string | null,
  baselined: boolean,
  serverName: (source: ShowcaseSource) => string,
  favoritesByOrigin: Record<string, OriginFavorites> = {},
): Promise<{ lines: DigestLine[]; newestAt: string | null; names: Map<string, string> }> {
  const sources = await deps.listSources();
  const shownFrom = baselined ? threshold : null;
  const lines: DigestLine[] = [];
  const names = new Map<string, string>();
  let newestAt: string | null = null;
  for (const source of sources) {
    try {
      const config = await deps.getConfig(source);
      if (!config?.newsPosts) continue;
      if (config.newsTimelineLoginRequired && !deps.signedIn(source)) continue;
      let page: Awaited<ReturnType<typeof showcaseApiService.listNews>>;
      if (kind === 'news') {
        page = await deps.listNews(source, { limit: 50, offset: 0 });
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
        page = await deps.listTimeline(source, { ...query, limit: 50, offset: 0 });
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
