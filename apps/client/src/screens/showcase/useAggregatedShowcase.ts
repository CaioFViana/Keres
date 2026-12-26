import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShowcasePage, ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { SHOWCASE_PAGE_SIZE } from '@/src/utils/format/showcaseFilters';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';
import { showcaseSourceKey } from './useShowcaseSources';

/** One item of an aggregated listing, with the server it came from still attached. */
export interface AggregatedShowcaseItem<T> {
  item: T;
  source: ShowcaseSource;
}

interface SourcePages<T> {
  items: T[];
  total: number | null;
  failed: boolean;
}

export interface AggregatedShowcase<T> {
  items: AggregatedShowcaseItem<T>[];
  loading: boolean;
  failedAll: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

interface ReadState<T> {
  signature: string;
  pages: Record<string, SourcePages<T>>;
  loadingMore: boolean;
}

function sourceHasMore<T>(pages: SourcePages<T>): boolean {
  if (pages.failed) return false;
  return pages.total !== null
    ? pages.items.length < pages.total
    : pages.items.length > 0 && pages.items.length % SHOWCASE_PAGE_SIZE === 0;
}

/**
 * Every source's listing as one list, the catalogue's twin of the aggregated news feed: each
 * server is read a page at a time on its own (or whole, for the packs, which have no pages), its
 * pages kept apart so "more" grows every server together, and everything merged with the caller's
 * order. The signature names the read (tab, search, filters): changing it starts over. A source
 * that does not answer is left out; the list fails outright only when none of them answered.
 */
export function useAggregatedShowcase<T>(
  sources: ShowcaseSource[],
  signatureExtra: string,
  fetchPage: (source: ShowcaseSource, offset: number, limit: number) => Promise<ShowcasePage<T>>,
  compare: (a: AggregatedShowcaseItem<T>, b: AggregatedShowcaseItem<T>) => number,
  options?: { enabled?: boolean; whole?: boolean },
): AggregatedShowcase<T> {
  const enabled = options?.enabled ?? true;
  const whole = options?.whole ?? false;
  const sourcesRef = useRef(sources);
  useEffect(() => {
    sourcesRef.current = sources;
  }, [sources]);

  const [reloadTick, setReloadTick] = useState(0);
  const signature = useMemo(
    () =>
      `${enabled ? 'on' : 'off'}|${signatureExtra}|${reloadTick}|${sources
        .map(showcaseSourceKey)
        .sort()
        .join('|')}`,
    [enabled, signatureExtra, reloadTick, sources],
  );
  const [read, setRead] = useState<ReadState<T>>({
    signature: '',
    pages: {},
    loadingMore: false,
  });
  const current = read.signature === signature ? read : null;
  const pagesByKey = useMemo(() => current?.pages ?? {}, [current]);
  const loading = enabled && current === null;
  const loadingMore = current?.loadingMore ?? false;

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    fireAndLog(
      (async () => {
        const settled = await Promise.all(
          sourcesRef.current.map(async (source) => {
            const key = showcaseSourceKey(source);
            try {
              const page = await fetchPage(source, 0, SHOWCASE_PAGE_SIZE);
              return [key, { items: page.items, total: page.total, failed: false }] as const;
            } catch (error) {
              logger.debug('useAggregatedShowcase: a source did not answer.', error);
              return [key, { items: [], total: null, failed: true }] as const;
            }
          }),
        );
        if (cancelled) return;
        setRead({ signature, pages: Object.fromEntries(settled), loadingMore: false });
      })(),
      'useAggregatedShowcase',
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, fetchPage, signature]);

  const loadMore = useCallback(() => {
    if (!enabled || loading || loadingMore || whole) return;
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
              const page = await fetchPage(source, offset, SHOWCASE_PAGE_SIZE);
              return [key, page] as const;
            } catch (error) {
              logger.debug('useAggregatedShowcase: a source did not answer for more.', error);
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
      'useAggregatedShowcase.loadMore',
    );
  }, [enabled, fetchPage, loading, loadingMore, pagesByKey, signature, whole]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const items = useMemo<AggregatedShowcaseItem<T>[]>(() => {
    if (!enabled) return [];
    const merged: AggregatedShowcaseItem<T>[] = [];
    for (const source of sources) {
      const pages = pagesByKey[showcaseSourceKey(source)];
      if (!pages) continue;
      for (const item of pages.items) merged.push({ item, source });
    }
    return merged.sort(compare);
    // The comparator is rebuilt with the read's inputs (the sort choice), which the signature names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, sources, pagesByKey, signature]);

  const failedAll =
    enabled &&
    !loading &&
    sources.length > 0 &&
    sources.every((source) => pagesByKey[showcaseSourceKey(source)]?.failed);

  const hasMore =
    enabled &&
    !whole &&
    sources.some((source) => {
      const pages = pagesByKey[showcaseSourceKey(source)];
      return pages ? sourceHasMore(pages) : false;
    });

  return { items, loading, failedAll, loadingMore, hasMore, loadMore, reload };
}
