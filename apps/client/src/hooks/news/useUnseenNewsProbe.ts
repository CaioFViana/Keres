import { useEffect, useRef } from 'react';
import { showcaseApiService } from '@/src/services/api/ShowcaseApiService';
import { useShowcaseSources, showcaseSourcesOf } from '@/src/screens/showcase/useShowcaseSources';
import { timelineSourceSignedIn } from '@/src/services/showcase/timelineFavoritesService';
import { useUnseenNewsStore } from '@/src/state/ui/unseenNewsStore';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';

/**
 * Asks every readable server that advertises News for its newest official post, once per set of
 * sources, and tells the unseen-news store - the drawer dot's only net-bound step, kept out of the
 * menu component so the menu itself stays a pure read of the store. A server that does not answer,
 * or an older one that does not serve posts, simply says nothing; the newest answered post is the
 * observation.
 */
export function useUnseenNewsProbe(): void {
  const { servers, guestServers } = useShowcaseSources();
  const observe = useUnseenNewsStore((state) => state.observe);
  const probedFor = useRef<string>('');

  useEffect(() => {
    const sources = showcaseSourcesOf(servers, guestServers);
    const signature = sources
      .map((source) => (source.kind === 'server' ? source.server.url : source.origin))
      .sort()
      .join('|');
    if (!signature || probedFor.current === signature) return;
    probedFor.current = signature;
    fireAndLog(
      (async () => {
        const pages = await Promise.all(
          sources.map(async (source) => {
            try {
              const config = await showcaseApiService.getConfig(source);
              if (!config?.newsPosts) return null;
              // A gated server's posts are not ours to probe without a sign-in on it.
              if (config.newsTimelineLoginRequired && !timelineSourceSignedIn(source)) return null;
              const page = await showcaseApiService.listNews(source, { limit: 1, offset: 0 });
              return page.items[0]?.publishedAt ?? null;
            } catch (error) {
              logger.debug('useUnseenNewsProbe: a server did not answer.', error);
              return null;
            }
          }),
        );
        const latest = pages.filter(Boolean).sort().at(-1) ?? null;
        await observe(latest);
      })(),
      'useUnseenNewsProbe',
    );
  }, [servers, guestServers, observe]);
}
