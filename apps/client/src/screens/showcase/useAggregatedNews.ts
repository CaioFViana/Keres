import type { NewsPostReactionSummary, NewsPostSummary } from '@keres/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  showcaseApiService,
  type ShowcasePage,
  type ShowcaseSource,
  type TimelineFeedQuery,
} from '@/src/services/api/ShowcaseApiService';
import { timelineSourceSignedIn } from '@/src/services/showcase/timelineFavoritesService';
import { SHOWCASE_PAGE_SIZE } from '@/src/utils/format/showcaseFilters';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';
import { showcaseSourceKey } from './useShowcaseSources';

export type AggregatedNewsTab = 'timeline' | 'news';

/** One post in the merged feed, with the server it came from still attached. */
export interface AggregatedNewsItem {
  post: NewsPostSummary;
  source: ShowcaseSource;
}

interface SourcePages {
  items: NewsPostSummary[];
  total: number | null;
  failed: boolean;
  /** The server requires a sign-in this device does not have: its posts were never asked for. */
  gated?: boolean;
}

export interface AggregatedNews {
  items: AggregatedNewsItem[];
  loading: boolean;
  /** Every source failed: there is nothing to read, and retrying is the only way forward. */
  failedAll: boolean;
  /** Every source requires a sign-in this device does not have. */
  gatedAll: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
  /**
   * Patches one post's reaction counts in the pages already read - the counts change, nothing else
   * refetches or redraws. The incoming summary carries no `mine` (it is not this viewer's), so the
   * post's own `mine` is kept.
   */
  patchReactions: (serverId: string, postId: string, summary: NewsPostReactionSummary) => void;
}

function byNewestFirst(a: AggregatedNewsItem, b: AggregatedNewsItem): number {
  if (a.post.publishedAt !== b.post.publishedAt) {
    return a.post.publishedAt < b.post.publishedAt ? 1 : -1;
  }
  return a.post.id < b.post.id ? 1 : -1;
}

function sourceHasMore(pages: SourcePages): boolean {
  if (pages.failed) return false;
  return pages.total !== null
    ? pages.items.length < pages.total
    : pages.items.length > 0 && pages.items.length % SHOWCASE_PAGE_SIZE === 0;
}

/**
 * One read of the feed: which sources and tab it belongs to (its signature changing starts a new
 * read), the pages read so far, and whether more are on their way.
 */
interface ReadState {
  signature: string;
  pages: Record<string, SourcePages>;
  loadingMore: boolean;
}

/**
 * Every source's posts as one newest-first feed: each server is read a page at a time on its own
 * (its pages kept apart, so "more" grows every server by one page together), and the pages are
 * merged here, newest first. A source that does not answer is left out - the feed fails outright
 * only when none of them answered. The tab is part of the read's identity: switching it starts
 * over on that collection.
 */
export function useAggregatedNews(
  sources: ShowcaseSource[],
  tab: AggregatedNewsTab,
  /** The Timeline narrowing per source key; the News tab reads unfiltered. Part of the read's identity. */
  filtersBySource: Record<string, TimelineFeedQuery> = {},
): AggregatedNews {
  const sourcesRef = useRef(sources);
  useEffect(() => {
    sourcesRef.current = sources;
  }, [sources]);

  const [reloadTick, setReloadTick] = useState(0);
  const filterSignature = useMemo(
    () =>
      sources
        .map((source) => {
          const filter = filtersBySource[showcaseSourceKey(source)];
          return filter
            ? `${showcaseSourceKey(source)}=${[...(filter.authors ?? [])].sort().join(',')}#${[...(filter.stories ?? [])].sort().join(',')}#${[...(filter.posts ?? [])].sort().join(',')}#${filter.favoritesOnly ? '1' : '0'}`
            : '';
        })
        .join('|'),
    [filtersBySource, sources],
  );
  const signature = useMemo(
    () =>
      `${tab}|${reloadTick}|${filterSignature}|${sources.map(showcaseSourceKey).sort().join('|')}`,
    [tab, reloadTick, filterSignature, sources],
  );
  const signatureRef = useRef(signature);
  useEffect(() => {
    signatureRef.current = signature;
  }, [signature]);
  const [read, setRead] = useState<ReadState>({ signature: '', pages: {}, loadingMore: false });
  const current = read.signature === signature ? read : null;
  const pagesByKey = useMemo(() => current?.pages ?? {}, [current]);
  const loading = current === null;
  const loadingMore = current?.loadingMore ?? false;

  // The filters ride a ref like the sources: their identity changes with every re-render that
  // recomputes them, and a fresh fetchPage would re-read page zero over the same signature.
  const filtersRef = useRef(filtersBySource);
  useEffect(() => {
    filtersRef.current = filtersBySource;
  }, [filtersBySource]);

  const fetchPage = useCallback(
    (source: ShowcaseSource, offset: number): Promise<ShowcasePage<NewsPostSummary>> =>
      tab === 'news'
        ? showcaseApiService.listNews(source, { offset, limit: SHOWCASE_PAGE_SIZE })
        : showcaseApiService.listTimeline(source, {
            offset,
            limit: SHOWCASE_PAGE_SIZE,
            ...filtersRef.current[showcaseSourceKey(source)],
          }),
    [tab],
  );

  useEffect(() => {
    let cancelled = false;
    fireAndLog(
      (async () => {
        const settled = await Promise.all(
          sourcesRef.current.map(async (source) => {
            const key = showcaseSourceKey(source);
            try {
              // A server that requires sign-in for its posts is not asked at all: the answer
              // could only be 401, and the screen would rather say why it is empty.
              if (!timelineSourceSignedIn(source)) {
                const config = await Promise.resolve()
                  .then(() => showcaseApiService.getConfig(source))
                  .catch(() => null);
                if (config?.newsTimelineLoginRequired === true) {
                  return [key, { items: [], total: null, failed: false, gated: true }] as const;
                }
              }
              const page = await fetchPage(source, 0);
              return [key, { items: page.items, total: page.total, failed: false }] as const;
            } catch (error) {
              logger.debug('useAggregatedNews: a source did not answer.', error);
              return [key, { items: [], total: null, failed: true }] as const;
            }
          }),
        );
        if (cancelled) return;
        setRead({ signature, pages: Object.fromEntries(settled), loadingMore: false });
      })(),
      'useAggregatedNews',
    );
    return () => {
      cancelled = true;
    };
  }, [fetchPage, signature]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore) return;
    const more = sourcesRef.current.filter((source) => {
      const pages = pagesByKey[showcaseSourceKey(source)];
      return pages ? sourceHasMore(pages) : false;
    });
    if (more.length === 0) return;
    setRead((previous) =>
      previous.signature === signature ? { ...previous, loadingMore: true } : previous,
    );
    fireAndLog(
      (async () => {
        const settled = await Promise.all(
          more.map(async (source) => {
            const key = showcaseSourceKey(source);
            const offset = pagesByKey[key]?.items.length ?? 0;
            try {
              const page = await fetchPage(source, offset);
              return [key, page] as const;
            } catch (error) {
              logger.debug('useAggregatedNews: a source did not answer for more.', error);
              return [key, null] as const;
            }
          }),
        );
        setRead((previous) => {
          if (previous.signature !== signature) return previous;
          const next = { ...previous.pages };
          for (const [key, page] of settled) {
            const existing = next[key];
            if (!existing) continue;
            next[key] = page
              ? { items: [...existing.items, ...page.items], total: page.total, failed: false }
              : { ...existing, failed: true };
          }
          return { ...previous, pages: next, loadingMore: false };
        });
      })(),
      'useAggregatedNews.loadMore',
    );
  }, [fetchPage, loading, loadingMore, pagesByKey, signature]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const patchReactions = useCallback(
    (serverId: string, postId: string, summary: NewsPostReactionSummary) => {
      const source = sourcesRef.current.find(
        (candidate) => candidate.kind === 'server' && candidate.server.id === serverId,
      );
      if (!source) return;
      const key = showcaseSourceKey(source);
      setRead((previous) => {
        if (previous.signature !== signatureRef.current) return previous;
        const pages = previous.pages[key];
        if (!pages?.items.some((post) => post.id === postId)) return previous;
        const items = pages.items.map((post) =>
          post.id === postId
            ? { ...post, reactions: { ...summary, mine: summary.mine ?? post.reactions.mine } }
            : post,
        );
        return { ...previous, pages: { ...previous.pages, [key]: { ...pages, items } } };
      });
    },
    [],
  );

  const items = useMemo<AggregatedNewsItem[]>(() => {
    const merged: AggregatedNewsItem[] = [];
    for (const source of sources) {
      const pages = pagesByKey[showcaseSourceKey(source)];
      if (!pages) continue;
      for (const post of pages.items) merged.push({ post, source });
    }
    return merged.sort(byNewestFirst);
  }, [sources, pagesByKey]);

  const failedAll =
    !loading &&
    sources.length > 0 &&
    sources.every((source) => pagesByKey[showcaseSourceKey(source)]?.failed);

  const gatedAll =
    !loading &&
    sources.length > 0 &&
    sources.every((source) => pagesByKey[showcaseSourceKey(source)]?.gated);

  const hasMore = sources.some((source) => {
    const pages = pagesByKey[showcaseSourceKey(source)];
    return pages ? sourceHasMore(pages) : false;
  });

  return {
    items,
    loading,
    failedAll,
    gatedAll,
    loadingMore,
    hasMore,
    loadMore,
    reload,
    patchReactions,
  };
}
