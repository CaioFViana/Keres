import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { normalizeServerUrl } from '@/src/utils/auth/serverUrl';
import { logger } from '@/src/utils/logging/logger';

const STORAGE_KEY = '@keres/timeline-favorites';

/**
 * One favourited author, as the device remembers them: the unique username, the tag when known, and
 * the account id when a server list provided it (absent for guest-gathered entries). The id is what
 * matches the author's works — publications and synced stories name their owner by id.
 */
export interface FavoriteAuthorEntry {
  username: string;
  tag: string | null;
  userId?: string;
}

/** One favourited story, as the device remembers it: its id, and its title when known. */
export interface FavoriteStoryEntry {
  storyId: string;
  title: string | null;
}

/** One favourited post, as the device remembers it: its id, and its title when known. */
export interface FavoritePostEntry {
  postId: string;
  title: string | null;
}

/**
 * One server's favourites on this device, keyed by the server's normalized address - stable across
 * the visit becoming a registered account, which is exactly the upgrade that ports them.
 * `pendingRemovals` are unfavourites the server has not acknowledged yet: without them a later
 * merge would resurrect what the person already removed here.
 */
export interface OriginFavorites {
  authors: FavoriteAuthorEntry[];
  stories: FavoriteStoryEntry[];
  posts: FavoritePostEntry[];
  pendingAuthorRemovals: string[];
  pendingStoryRemovals: string[];
  pendingPostRemovals: string[];
}

interface Persisted {
  version: 1;
  byOrigin: Record<string, OriginFavorites>;
}

export const emptyOriginFavorites = (): OriginFavorites => ({
  authors: [],
  stories: [],
  posts: [],
  pendingAuthorRemovals: [],
  pendingStoryRemovals: [],
  pendingPostRemovals: [],
});

/** The key every origin is filed under: its normalized address, for guest and registered alike. */
export function favoriteOriginKey(serverUrl: string): string {
  return normalizeServerUrl(serverUrl);
}

const sameUsername = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One origin's set, as every reader of the store addresses it. */
export function originFavoritesOf(
  byOrigin: Record<string, OriginFavorites>,
  originUrl: string,
): OriginFavorites | undefined {
  return byOrigin[favoriteOriginKey(originUrl)];
}

/** Whether an author is favourited, by account id when both sides know it, else by unique username. */
export function isFavoritedAuthor(
  favorites: OriginFavorites | undefined | null,
  ref: { userId?: string | null; username?: string | null },
): boolean {
  if (!favorites) return false;
  return favorites.authors.some(
    (author) =>
      (ref.userId != null && author.userId != null && author.userId === ref.userId) ||
      (ref.username != null && sameUsername(author.username, ref.username)),
  );
}

/** Whether a story (work) is favourited on this origin, by its id. */
export function isFavoritedStory(
  favorites: OriginFavorites | undefined | null,
  storyId: string,
): boolean {
  return favorites?.stories.some((story) => story.storyId === storyId) ?? false;
}

/**
 * Whether activity on one showcase work may notify the person: the work itself is favourited,
 * or its owner is. Showcase surfaces (timeline posts, new publications) ask this predicate;
 * synced stories ask participation instead (`isSyncParticipant` in notificationSummary.ts) —
 * favouriting gates discovery, participation gates your own work.
 */
export function isNotifyWorthyWork(
  favorites: OriginFavorites | undefined | null,
  ref: { storyId: string; ownerUserId?: string | null; ownerUsername?: string | null },
): boolean {
  return (
    isFavoritedStory(favorites, ref.storyId) ||
    isFavoritedAuthor(favorites, { userId: ref.ownerUserId, username: ref.ownerUsername })
  );
}

/** Applies one author favourite change to an origin's set, tracking a removal the server still owes. */
export function applyAuthorChange(
  current: OriginFavorites,
  author: FavoriteAuthorEntry,
  favorite: boolean,
): OriginFavorites {
  const key = author.username.toLowerCase();
  if (favorite) {
    const known = current.authors.some((entry) => sameUsername(entry.username, author.username));
    return {
      ...current,
      authors: known
        ? current.authors.map((entry) =>
            // A relabel from a surface that does not know the account id must not drop the one a
            // server list already provided.
            sameUsername(entry.username, author.username)
              ? { ...author, userId: author.userId ?? entry.userId }
              : entry,
          )
        : [...current.authors, author],
      pendingAuthorRemovals: current.pendingAuthorRemovals.filter(
        (entry) => entry.toLowerCase() !== key,
      ),
    };
  }
  return {
    ...current,
    authors: current.authors.filter((entry) => !sameUsername(entry.username, author.username)),
    pendingAuthorRemovals: current.pendingAuthorRemovals.some((entry) =>
      sameUsername(entry, author.username),
    )
      ? current.pendingAuthorRemovals
      : [...current.pendingAuthorRemovals, author.username],
  };
}

/** Applies one story favourite change to an origin's set, tracking a removal the server still owes. */
export function applyStoryChange(
  current: OriginFavorites,
  story: FavoriteStoryEntry,
  favorite: boolean,
): OriginFavorites {
  if (favorite) {
    const known = current.stories.some((entry) => entry.storyId === story.storyId);
    return {
      ...current,
      stories: known
        ? current.stories.map((entry) => (entry.storyId === story.storyId ? story : entry))
        : [...current.stories, story],
      pendingStoryRemovals: current.pendingStoryRemovals.filter((entry) => entry !== story.storyId),
    };
  }
  return {
    ...current,
    stories: current.stories.filter((entry) => entry.storyId !== story.storyId),
    pendingStoryRemovals: current.pendingStoryRemovals.includes(story.storyId)
      ? current.pendingStoryRemovals
      : [...current.pendingStoryRemovals, story.storyId],
  };
}

/** Applies one post favourite change to an origin's set, tracking a removal the server still owes. */
export function applyPostChange(
  current: OriginFavorites,
  post: FavoritePostEntry,
  favorite: boolean,
): OriginFavorites {
  if (favorite) {
    const known = current.posts.some((entry) => entry.postId === post.postId);
    return {
      ...current,
      posts: known
        ? current.posts.map((entry) => (entry.postId === post.postId ? post : entry))
        : [...current.posts, post],
      pendingPostRemovals: current.pendingPostRemovals.filter((entry) => entry !== post.postId),
    };
  }
  return {
    ...current,
    posts: current.posts.filter((entry) => entry.postId !== post.postId),
    pendingPostRemovals: current.pendingPostRemovals.includes(post.postId)
      ? current.pendingPostRemovals
      : [...current.pendingPostRemovals, post.postId],
  };
}

export interface MergedFavorites {
  authors: FavoriteAuthorEntry[];
  stories: FavoriteStoryEntry[];
  posts: FavoritePostEntry[];
  /** Local entries the server does not hold yet: the port on sign-in pushes exactly these. */
  pushAuthors: FavoriteAuthorEntry[];
  pushStories: FavoriteStoryEntry[];
  pushPosts: FavoritePostEntry[];
}

/**
 * Unions the device set with the account's server set - this is what an upgrade from guest to
 * signed-in carries over. The server's labels win where both know an entry; anything only one
 * side holds survives, and the local-only ones are what the caller still has to push.
 */
export function mergeFavorites(
  local: OriginFavorites,
  server: {
    authors: FavoriteAuthorEntry[];
    stories: FavoriteStoryEntry[];
    posts: FavoritePostEntry[];
  },
): MergedFavorites {
  const serverAuthors = new Map(
    server.authors.map((entry) => [entry.username.toLowerCase(), entry]),
  );
  const pushAuthors: FavoriteAuthorEntry[] = [];
  const authors: FavoriteAuthorEntry[] = [];
  for (const entry of local.authors) {
    const fromServer = serverAuthors.get(entry.username.toLowerCase());
    if (fromServer) {
      authors.push(fromServer);
      serverAuthors.delete(entry.username.toLowerCase());
    } else {
      authors.push(entry);
      pushAuthors.push(entry);
    }
  }
  for (const entry of serverAuthors.values()) authors.push(entry);

  const serverStories = new Map(server.stories.map((entry) => [entry.storyId, entry]));
  const pushStories: FavoriteStoryEntry[] = [];
  const stories: FavoriteStoryEntry[] = [];
  for (const entry of local.stories) {
    const fromServer = serverStories.get(entry.storyId);
    if (fromServer) {
      stories.push(fromServer);
      serverStories.delete(entry.storyId);
    } else {
      stories.push(entry);
      pushStories.push(entry);
    }
  }
  for (const entry of serverStories.values()) stories.push(entry);

  const serverPosts = new Map(server.posts.map((entry) => [entry.postId, entry]));
  const pushPosts: FavoritePostEntry[] = [];
  const posts: FavoritePostEntry[] = [];
  for (const entry of local.posts) {
    const fromServer = serverPosts.get(entry.postId);
    if (fromServer) {
      posts.push(fromServer);
      serverPosts.delete(entry.postId);
    } else {
      posts.push(entry);
      pushPosts.push(entry);
    }
  }
  for (const entry of serverPosts.values()) posts.push(entry);

  return { authors, stories, posts, pushAuthors, pushStories, pushPosts };
}

interface TimelineFavoritesState extends Persisted {
  hydrate: () => Promise<void>;
  setAuthorFavorite: (originUrl: string, author: FavoriteAuthorEntry, favorite: boolean) => void;
  setStoryFavorite: (originUrl: string, story: FavoriteStoryEntry, favorite: boolean) => void;
  setPostFavorite: (originUrl: string, post: FavoritePostEntry, favorite: boolean) => void;
  /** Replaces one origin's set wholesale - what a completed server merge leaves behind. */
  replaceOrigin: (originUrl: string, next: OriginFavorites) => void;
  /** Drops removals the server has now acknowledged, so a merge no longer owes them. */
  dropPendingRemovals: (
    originUrl: string,
    authors: string[],
    stories: string[],
    posts: string[],
  ) => void;
  reset: () => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function sanitizeOrigin(value: unknown): OriginFavorites {
  if (!isRecord(value)) return emptyOriginFavorites();
  const authors: FavoriteAuthorEntry[] = [];
  if (Array.isArray(value.authors)) {
    for (const entry of value.authors) {
      if (isRecord(entry) && typeof entry.username === 'string' && entry.username) {
        authors.push({
          username: entry.username,
          tag: typeof entry.tag === 'string' ? entry.tag : null,
          ...(typeof entry.userId === 'string' && entry.userId ? { userId: entry.userId } : {}),
        });
      }
    }
  }
  const stories: FavoriteStoryEntry[] = [];
  if (Array.isArray(value.stories)) {
    for (const entry of value.stories) {
      if (isRecord(entry) && typeof entry.storyId === 'string' && entry.storyId) {
        stories.push({
          storyId: entry.storyId,
          title: typeof entry.title === 'string' ? entry.title : null,
        });
      }
    }
  }
  const posts: FavoritePostEntry[] = [];
  if (Array.isArray(value.posts)) {
    for (const entry of value.posts) {
      if (isRecord(entry) && typeof entry.postId === 'string' && entry.postId) {
        posts.push({
          postId: entry.postId,
          title: typeof entry.title === 'string' ? entry.title : null,
        });
      }
    }
  }
  const names = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : [];
  return {
    authors,
    stories,
    posts,
    pendingAuthorRemovals: names(value.pendingAuthorRemovals),
    pendingStoryRemovals: names(value.pendingStoryRemovals),
    pendingPostRemovals: names(value.pendingPostRemovals),
  };
}

let hydration: Promise<void> | null = null;

const persist = (state: Persisted) => {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch((error) =>
    logger.debug('Saving the timeline favorites failed.', error),
  );
};

/**
 * The Timeline favourites gathered on this device, per server - kept on this device only, the same
 * arrangement as the unseen-news mark, because a guest visit has no account to hold them. Signed-in
 * servers mirror them to the account (and an upgrade to signed-in ports them there); the mirror is
 * reconciled where the feed reads and at the app root, where the notification gates read them.
 */
export const useTimelineFavoritesStore = create<TimelineFavoritesState>((set, get) => {
  const updateOrigin = (
    originUrl: string,
    change: (current: OriginFavorites) => OriginFavorites,
  ) => {
    const key = favoriteOriginKey(originUrl);
    const current = get().byOrigin[key] ?? emptyOriginFavorites();
    const next = { ...get().byOrigin, [key]: change(current) };
    set({ byOrigin: next });
    persist({ version: 1, byOrigin: next });
  };

  return {
    version: 1,
    byOrigin: {},

    hydrate: () => {
      hydration ??= (async () => {
        try {
          const raw = await AsyncStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw) as Partial<Persisted>;
          if (!isRecord(parsed.byOrigin)) return;
          const byOrigin: Record<string, OriginFavorites> = {};
          for (const [key, value] of Object.entries(parsed.byOrigin)) {
            byOrigin[key] = sanitizeOrigin(value);
          }
          set({ byOrigin });
        } catch {
          // A corrupt entry reads as empty.
        }
      })();
      return hydration;
    },

    setAuthorFavorite: (originUrl, author, favorite) =>
      updateOrigin(originUrl, (current) => applyAuthorChange(current, author, favorite)),

    setStoryFavorite: (originUrl, story, favorite) =>
      updateOrigin(originUrl, (current) => applyStoryChange(current, story, favorite)),

    setPostFavorite: (originUrl, post, favorite) =>
      updateOrigin(originUrl, (current) => applyPostChange(current, post, favorite)),

    replaceOrigin: (originUrl, next) => updateOrigin(originUrl, () => next),

    dropPendingRemovals: (originUrl, authors, stories, posts) =>
      updateOrigin(originUrl, (current) => ({
        ...current,
        pendingAuthorRemovals: current.pendingAuthorRemovals.filter(
          (entry) => !authors.some((removed) => sameUsername(removed, entry)),
        ),
        pendingStoryRemovals: current.pendingStoryRemovals.filter(
          (entry) => !stories.includes(entry),
        ),
        pendingPostRemovals: current.pendingPostRemovals.filter((entry) => !posts.includes(entry)),
      })),

    reset: () => {
      hydration = null;
      set({ byOrigin: {} });
      AsyncStorage.removeItem(STORAGE_KEY).catch((error) =>
        logger.debug('Clearing the timeline favorites failed.', error),
      );
    },
  };
});
