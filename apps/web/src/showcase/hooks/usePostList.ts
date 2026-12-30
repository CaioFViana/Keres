import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NewsPostReactionSummary, NewsPostSummary, PostReaction } from '@keres/shared';
import { type PostPageResult, reactToPost } from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { useLiveReactionCounts } from '@/showcase/hooks/useLiveReactionCounts';

/** How many posts one page of a feed holds; "show more" asks for the next page. */
export const POST_PAGE_SIZE = 20;

export interface PostList {
  posts: NewsPostSummary[] | null;
  total: number | null;
  error: string | null;
  hasMore: boolean;
  showMore: () => void;
  /** Applies a reaction's fresh aggregate to the card in hand, without refetching the feed. */
  applyReaction: (postId: string, summary: NewsPostReactionSummary) => void;
  react: (postId: string, reaction: PostReaction) => Promise<void>;
}

/**
 * A post feed (News, the global Timeline, one author's timeline): pages appended in order, asked
 * again when the viewer class changes, because what an entitled viewer may see is a different feed.
 * Reaction counts follow the server's public stream and patch in place; a new post is a deliberate
 * act of the reader, picked up on the next read rather than pushed.
 */
export function usePostList(
  key: string,
  fetchPage: (offset: number, limit: number) => Promise<PostPageResult>,
): PostList {
  const { t } = useTranslation('showcase');
  const { status: authStatus, viewer } = useShowcaseAuth();
  const [posts, setPosts] = useState<NewsPostSummary[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const askedRef = useRef('');

  useEffect(() => {
    askedRef.current = key;
    setPosts(null);
    setTotal(null);
    setError(null);
    setPages(1);
  }, [key, authStatus]);

  useEffect(() => {
    if (authStatus === 'loading') return;
    let alive = true;
    const asked = askedRef.current;
    (async () => {
      try {
        const merged: NewsPostSummary[] = [];
        const seen = new Set<string>();
        let count = 0;
        for (let page = 0; page < pages; page += 1) {
          const result = await fetchRef.current(page * POST_PAGE_SIZE, POST_PAGE_SIZE);
          count = result.total;
          for (const item of result.items) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          if (!alive || asked !== askedRef.current) return;
        }
        if (!alive || asked !== askedRef.current) return;
        setPosts(merged);
        setTotal(count);
        setError(null);
      } catch (caught) {
        if (alive && asked === askedRef.current) {
          setError(caught instanceof Error ? caught.message : t('post.load_failed'));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, pages, authStatus, t]);

  const showMore = useCallback(() => setPages((current) => current + 1), []);

  // Somebody else's reaction patches that one post's counts; this viewer's own `mine` survives.
  useLiveReactionCounts(
    useCallback((change) => {
      setPosts((current) =>
        current
          ? current.map((post) =>
              post.id === change.postId
                ? {
                    ...post,
                    reactions: {
                      counts: change.counts,
                      total: change.total,
                      mine: post.reactions.mine,
                    },
                  }
                : post,
            )
          : current,
      );
    }, []),
  );

  const applyReaction = useCallback((postId: string, summary: NewsPostReactionSummary) => {
    setPosts((current) =>
      current
        ? current.map((post) => (post.id === postId ? { ...post, reactions: summary } : post))
        : current,
    );
  }, []);

  const react = useCallback(
    async (postId: string, reaction: PostReaction) => {
      if (!viewer) return;
      const summary = await reactToPost(postId, reaction);
      applyReaction(postId, summary);
    },
    [viewer, applyReaction],
  );

  return {
    posts,
    total,
    error,
    hasMore: posts !== null && total !== null && posts.length < total,
    showMore,
    applyReaction,
    react,
  };
}
