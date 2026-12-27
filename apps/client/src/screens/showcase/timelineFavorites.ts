import { getServerAccessToken } from '@/src/services/api/apiClient';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  emptyOriginFavorites,
  favoriteOriginKey,
  mergeFavorites,
  useTimelineFavoritesStore,
  type FavoriteAuthorEntry,
  type FavoritePostEntry,
  type FavoriteStoryEntry,
} from '@/src/state/ui/timelineFavoritesStore';
import { logger } from '@/src/utils/logging/logger';

/** The address a source is filed under for its favourites: its server's, guest or registered alike. */
export function timelineSourceUrl(source: ShowcaseSource): string {
  return source.kind === 'server' ? source.server.url : source.origin;
}

/** Whether this device may act on the account's favourites on that source: a registered server with a session. */
export function timelineSourceSignedIn(source: ShowcaseSource): boolean {
  return source.kind === 'server' && !!getServerAccessToken(source.server.id);
}

const originOf = (current: ReturnType<typeof useTimelineFavoritesStore.getState>, url: string) =>
  current.byOrigin[favoriteOriginKey(url)] ?? emptyOriginFavorites();

/**
 * Favourites an author from a post, on this device first. A signed-in server is told at once
 * (absolute, never a toggle); if that cannot reach it, the local set stands and the next
 * reconcile carries the change - an addition by being local-only, a removal by its pending mark.
 * Resolves whether the server holds it now, as `setPostFavorite` does.
 */
export async function setAuthorFavorite(
  source: ShowcaseSource,
  author: FavoriteAuthorEntry,
  favorite: boolean,
): Promise<boolean> {
  const url = timelineSourceUrl(source);
  useTimelineFavoritesStore.getState().setAuthorFavorite(url, author, favorite);
  if (!timelineSourceSignedIn(source)) return false;
  try {
    await showcaseApiService.setTimelineFavoriteAuthor(source, author.username, favorite);
    if (!favorite) {
      useTimelineFavoritesStore.getState().dropPendingRemovals(url, [author.username], [], []);
    }
    return true;
  } catch (error) {
    logger.debug('timelineFavorites: setting an author favorite failed.', error);
    return false;
  }
}

/** Favourites a marked story from a post, on this device first; the account is told when there is one. */
export async function setStoryFavorite(
  source: ShowcaseSource,
  story: FavoriteStoryEntry,
  favorite: boolean,
): Promise<boolean> {
  const url = timelineSourceUrl(source);
  useTimelineFavoritesStore.getState().setStoryFavorite(url, story, favorite);
  if (!timelineSourceSignedIn(source)) return false;
  try {
    await showcaseApiService.setTimelineFavoriteStory(source, story.storyId, favorite);
    if (!favorite) {
      useTimelineFavoritesStore.getState().dropPendingRemovals(url, [], [story.storyId], []);
    }
    return true;
  } catch (error) {
    logger.debug('timelineFavorites: setting a story favorite failed.', error);
    return false;
  }
}

/**
 * Favourites one post itself, on this device first; the account is told when there is one.
 * Resolves whether the server holds the change now: a guest's device favourite (and a write
 * the server never answered, expired session included) resolves false, however firmly the
 * local star stands - totals count server favourites only, so callers move them on false never.
 */
export async function setPostFavorite(
  source: ShowcaseSource,
  post: FavoritePostEntry,
  favorite: boolean,
): Promise<boolean> {
  const url = timelineSourceUrl(source);
  useTimelineFavoritesStore.getState().setPostFavorite(url, post, favorite);
  if (!timelineSourceSignedIn(source)) return false;
  try {
    await showcaseApiService.setTimelineFavoritePost(source, post.postId, favorite);
    if (!favorite) {
      useTimelineFavoritesStore.getState().dropPendingRemovals(url, [], [], [post.postId]);
    }
    return true;
  } catch (error) {
    logger.debug('timelineFavorites: setting a post favorite failed.', error);
    return false;
  }
}

const inFlight = new Map<string, Promise<void>>();

async function reconcile(source: ShowcaseSource): Promise<void> {
  const url = timelineSourceUrl(source);
  const store = useTimelineFavoritesStore.getState();
  await store.hydrate();
  let local = originOf(useTimelineFavoritesStore.getState(), url);

  // Removals the server has not acknowledged go first, or the merge below would resurrect them.
  const doneAuthors: string[] = [];
  for (const username of local.pendingAuthorRemovals) {
    try {
      await showcaseApiService.setTimelineFavoriteAuthor(source, username, false);
      doneAuthors.push(username);
    } catch {
      // Stays pending; the merge keeps it out of the local set either way.
    }
  }
  const doneStories: string[] = [];
  for (const storyId of local.pendingStoryRemovals) {
    try {
      await showcaseApiService.setTimelineFavoriteStory(source, storyId, false);
      doneStories.push(storyId);
    } catch {
      // Stays pending, as above.
    }
  }
  const donePosts: string[] = [];
  for (const postId of local.pendingPostRemovals) {
    try {
      await showcaseApiService.setTimelineFavoritePost(source, postId, false);
      donePosts.push(postId);
    } catch {
      // Stays pending, as above.
    }
  }
  if (doneAuthors.length > 0 || doneStories.length > 0 || donePosts.length > 0) {
    store.dropPendingRemovals(url, doneAuthors, doneStories, donePosts);
    local = originOf(useTimelineFavoritesStore.getState(), url);
  }

  let server;
  try {
    server = await showcaseApiService.listTimelineFavorites(source);
  } catch (error) {
    // An older server without favourites, or one that cannot be reached: the device set stands.
    logger.debug('timelineFavorites: reading the account favorites failed.', error);
    return;
  }

  // The port: everything gathered on this device as a guest that the account does not hold yet.
  // A removal still owed stays out of the union even when its push just failed above.
  const pendingAuthors = new Set(local.pendingAuthorRemovals.map((name) => name.toLowerCase()));
  const pendingStories = new Set(local.pendingStoryRemovals);
  const pendingPosts = new Set(local.pendingPostRemovals);
  const merged = mergeFavorites(local, {
    authors: server.authors
      .filter((author) => !pendingAuthors.has(author.username.toLowerCase()))
      .map((author) => ({ username: author.username, tag: author.tag, userId: author.userId })),
    stories: server.stories
      .filter((story) => !pendingStories.has(story.storyId))
      .map((story) => ({ storyId: story.storyId, title: story.title })),
    posts: server.posts
      .filter((post) => !pendingPosts.has(post.postId))
      .map((post) => ({ postId: post.postId, title: post.title })),
  });
  for (const author of merged.pushAuthors) {
    try {
      await showcaseApiService.setTimelineFavoriteAuthor(source, author.username, true);
    } catch {
      // Still local-only; the next reconcile offers it again.
    }
  }
  for (const story of merged.pushStories) {
    try {
      await showcaseApiService.setTimelineFavoriteStory(source, story.storyId, true);
    } catch {
      // Still local-only, as above.
    }
  }
  for (const post of merged.pushPosts) {
    try {
      await showcaseApiService.setTimelineFavoritePost(source, post.postId, true);
    } catch {
      // Still local-only, as above (the post may have left the feed since).
    }
  }

  const after = originOf(useTimelineFavoritesStore.getState(), url);
  store.replaceOrigin(url, {
    authors: merged.authors,
    stories: merged.stories,
    posts: merged.posts,
    pendingAuthorRemovals: after.pendingAuthorRemovals,
    pendingStoryRemovals: after.pendingStoryRemovals,
    pendingPostRemovals: after.pendingPostRemovals,
  });
}

/**
 * Brings one signed-in server's account and this device into one set: pushes the removals still
 * owed, ports the guest-gathered favourites up, and files the union locally. This is the upgrade
 * path - a person who favourited as a guest and then signs in finds their favourites on the
 * account, and on their other devices from there. Guests have no account to reconcile with.
 */
export function reconcileTimelineFavorites(source: ShowcaseSource): Promise<void> {
  if (!timelineSourceSignedIn(source)) return Promise.resolve();
  const key = favoriteOriginKey(timelineSourceUrl(source));
  const running = inFlight.get(key);
  if (running) return running;
  const promise = reconcile(source)
    .catch((error) => logger.debug('timelineFavorites: reconciling failed.', error))
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}
