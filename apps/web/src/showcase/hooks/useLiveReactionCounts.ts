import { useEffect, useRef } from 'react';
import type { PostReaction } from '@keres/shared';

/** A reaction change as the public stream carries it: counts only, never whose it was. */
export interface LiveReactionCounts {
  postId: string;
  counts: Record<PostReaction, number>;
  total: number;
}

function isCounts(value: unknown): value is Record<PostReaction, number> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((count) => typeof count === 'number')
  );
}

function parseLiveReactionCounts(raw: string): LiveReactionCounts | null {
  try {
    const data = JSON.parse(raw) as {
      type?: unknown;
      postId?: unknown;
      counts?: unknown;
      total?: unknown;
    };
    if (
      data.type !== 'news.reaction-changed' ||
      typeof data.postId !== 'string' ||
      typeof data.total !== 'number' ||
      !isCounts(data.counts)
    ) {
      return null;
    }
    return { postId: data.postId, counts: data.counts, total: data.total };
  } catch {
    return null;
  }
}

/**
 * Subscribes to the server's public reaction stream while the caller is mounted: somebody else's
 * reaction - from the app, say - patches the counts of the one post it names, with no re-read of
 * the feed. A frame that does not parse (a heartbeat, another event) changes nothing, and where
 * `EventSource` does not exist the page simply stays as it was.
 */
export function useLiveReactionCounts(onCounts: (change: LiveReactionCounts) => void): void {
  const handlerRef = useRef(onCounts);
  handlerRef.current = onCounts;

  useEffect(() => {
    if (typeof EventSource === 'undefined') return undefined;
    const source = new EventSource('/api/public/news-events');
    source.onmessage = (event) => {
      const change = parseLiveReactionCounts(event.data);
      if (change) handlerRef.current(change);
    };
    return () => source.close();
  }, []);
}
