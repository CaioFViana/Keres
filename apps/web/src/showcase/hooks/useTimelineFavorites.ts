import { useCallback, useEffect, useState } from 'react';
import type {
  TimelineFavoriteAuthor,
  TimelineFavoritePost,
  TimelineFavoriteStory,
  TimelineFavorites,
} from '@keres/shared';
import {
  fetchTimelineFavorites,
  setTimelineFavoriteAuthor,
  setTimelineFavoritePost,
  setTimelineFavoriteStory,
} from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';

export interface TimelineFavoritesControls {
  /**
   * Whether the favourite UI may show: signed in, and the server's list read. Anonymous visitors
   * save no favourites on the web - there is no account to hold them - so no star is offered.
   */
  available: boolean;
  favorites: TimelineFavorites | null;
  isAuthorFavorite: (username: string) => boolean;
  isStoryFavorite: (storyId: string) => boolean;
  isPostFavorite: (postId: string) => boolean;
  /** Each toggle resolves whether the server holds the new state now (false when it rolled back). */
  toggleAuthor: (author: TimelineFavoriteAuthor) => Promise<boolean>;
  toggleStory: (story: TimelineFavoriteStory) => Promise<boolean>;
  togglePost: (post: TimelineFavoritePost) => Promise<boolean>;
}

const sameAuthor = (a: TimelineFavoriteAuthor, username: string) =>
  a.username.toLowerCase() === username.toLowerCase();

/**
 * The signed-in viewer's Timeline favourites, read from their account on this server and set
 * absolutely from the stars. Optimistic: the star flips at once and a failed write puts it back.
 * Signing out (or a server too old to hold favourites) leaves nothing offered.
 */
export function useTimelineFavorites(): TimelineFavoritesControls {
  const { viewer } = useShowcaseAuth();
  const [favorites, setFavorites] = useState<TimelineFavorites | null>(null);
  const viewerKey = viewer?.userId ?? null;

  useEffect(() => {
    if (!viewerKey) {
      setFavorites(null);
      return;
    }
    let alive = true;
    fetchTimelineFavorites()
      .then((loaded) => {
        if (alive) setFavorites(loaded);
      })
      .catch(() => {
        if (alive) setFavorites(null);
      });
    return () => {
      alive = false;
    };
  }, [viewerKey]);

  const isAuthorFavorite = useCallback(
    (username: string) =>
      favorites?.authors.some((author) => sameAuthor(author, username)) ?? false,
    [favorites],
  );
  const isStoryFavorite = useCallback(
    (storyId: string) => favorites?.stories.some((story) => story.storyId === storyId) ?? false,
    [favorites],
  );
  const isPostFavorite = useCallback(
    (postId: string) => favorites?.posts.some((post) => post.postId === postId) ?? false,
    [favorites],
  );

  const toggleAuthor = useCallback(
    async (author: TimelineFavoriteAuthor) => {
      if (!favorites) return false;
      const next = !favorites.authors.some((entry) => sameAuthor(entry, author.username));
      const previous = favorites;
      setFavorites({
        ...favorites,
        authors: next
          ? [author, ...favorites.authors]
          : favorites.authors.filter((entry) => !sameAuthor(entry, author.username)),
      });
      try {
        await setTimelineFavoriteAuthor(author.username, next);
        return true;
      } catch {
        setFavorites(previous);
        return false;
      }
    },
    [favorites],
  );

  const toggleStory = useCallback(
    async (story: TimelineFavoriteStory) => {
      if (!favorites) return false;
      const next = !favorites.stories.some((entry) => entry.storyId === story.storyId);
      const previous = favorites;
      setFavorites({
        ...favorites,
        stories: next
          ? [story, ...favorites.stories]
          : favorites.stories.filter((entry) => entry.storyId !== story.storyId),
      });
      try {
        await setTimelineFavoriteStory(story.storyId, next);
        return true;
      } catch {
        setFavorites(previous);
        return false;
      }
    },
    [favorites],
  );

  const togglePost = useCallback(
    async (post: TimelineFavoritePost) => {
      if (!favorites) return false;
      const next = !favorites.posts.some((entry) => entry.postId === post.postId);
      const previous = favorites;
      setFavorites({
        ...favorites,
        posts: next
          ? [post, ...favorites.posts]
          : favorites.posts.filter((entry) => entry.postId !== post.postId),
      });
      try {
        await setTimelineFavoritePost(post.postId, next);
        return true;
      } catch {
        setFavorites(previous);
        return false;
      }
    },
    [favorites],
  );

  return {
    available: viewer !== null && favorites !== null,
    favorites,
    isAuthorFavorite,
    isStoryFavorite,
    isPostFavorite,
    toggleAuthor,
    toggleStory,
    togglePost,
  };
}
