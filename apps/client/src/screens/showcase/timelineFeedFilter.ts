import type { ShowcaseSource, TimelineFeedQuery } from '@/src/services/api/ShowcaseApiService';
import { favoriteOriginKey, type OriginFavorites } from '@/src/state/ui/timelineFavoritesStore';
import type { AggregatedNewsItem } from './useAggregatedNews';
import { showcaseSourceKey } from './useShowcaseSources';
import { timelineSourceSignedIn, timelineSourceUrl } from './timelineFavorites';

/** The Timeline narrowing the person picked: favourites only, and/or named authors and stories. */
export interface TimelineFilterState {
  onlyFavorites: boolean;
  /** Qualified picks (`sourceKey|username`), so the same name on two servers stays two picks. */
  pickedAuthors: string[];
  /** Qualified picks (`sourceKey|storyId`). */
  pickedStories: string[];
  /** Qualified picks (`sourceKey|postId`). */
  pickedPosts: string[];
}

export const emptyTimelineFilter = (): TimelineFilterState => ({
  onlyFavorites: false,
  pickedAuthors: [],
  pickedStories: [],
  pickedPosts: [],
});

/** Whether the narrowing hides anything: the favourites switch on, or any author/story/post picked. */
export function timelineFilterActive(filter: TimelineFilterState): boolean {
  return (
    filter.onlyFavorites ||
    filter.pickedAuthors.length > 0 ||
    filter.pickedStories.length > 0 ||
    filter.pickedPosts.length > 0
  );
}

export const authorPickKey = (source: ShowcaseSource, username: string): string =>
  `${showcaseSourceKey(source)}|${username.toLowerCase()}`;

export const storyPickKey = (source: ShowcaseSource, storyId: string): string =>
  `${showcaseSourceKey(source)}|${storyId}`;

export const postPickKey = (source: ShowcaseSource, postId: string): string =>
  `${showcaseSourceKey(source)}|${postId}`;

const picksFor = (picks: string[], source: ShowcaseSource): string[] => {
  const prefix = `${showcaseSourceKey(source)}|`;
  return picks.filter((pick) => pick.startsWith(prefix)).map((pick) => pick.slice(prefix.length));
};

const union = (...lists: string[][]): string[] => [...new Set(lists.flat())];

/**
 * What one source is asked for. Signed in, the server knows the account's favourites, so the
 * switch travels as `favoritesOnly`. As a guest there is no account to ask: the device's own
 * favourites for that origin are spelled out as named authors and stories instead.
 */
export function feedQueryForSource(
  source: ShowcaseSource,
  filter: TimelineFilterState,
  byOrigin: Record<string, OriginFavorites>,
): TimelineFeedQuery {
  const pickedAuthors = picksFor(filter.pickedAuthors, source);
  const pickedStories = picksFor(filter.pickedStories, source);
  const pickedPosts = picksFor(filter.pickedPosts, source);
  if (timelineSourceSignedIn(source)) {
    return {
      authors: pickedAuthors,
      stories: pickedStories,
      posts: pickedPosts,
      favoritesOnly: filter.onlyFavorites,
    };
  }
  const origin = byOrigin[favoriteOriginKey(timelineSourceUrl(source))];
  return {
    authors: union(
      pickedAuthors,
      filter.onlyFavorites
        ? (origin?.authors.map((author) => author.username.toLowerCase()) ?? [])
        : [],
    ),
    stories: union(
      pickedStories,
      filter.onlyFavorites ? (origin?.stories.map((story) => story.storyId) ?? []) : [],
    ),
    posts: union(
      pickedPosts,
      filter.onlyFavorites ? (origin?.posts.map((post) => post.postId) ?? []) : [],
    ),
    favoritesOnly: false,
  };
}

/** One author or story the filter modal can pick, labelled for its server and starred when favourited. */
export interface TimelinePickOption {
  value: string;
  label: string;
  favorited: boolean;
}

const byFavoriteThenLabel = (a: TimelinePickOption, b: TimelinePickOption): number =>
  Number(b.favorited) - Number(a.favorited) || a.label.localeCompare(b.label);

/**
 * The picker options: every author and marked story in what the feed has loaded, plus everything
 * favourited on this device even if no loaded post names it - favourites first, so the people and
 * stories being followed are the first thing the filter offers.
 */
export function buildTimelinePickOptions(
  sources: ShowcaseSource[],
  items: AggregatedNewsItem[],
  byOrigin: Record<string, OriginFavorites>,
  labelOfSource: (source: ShowcaseSource) => string,
): { authors: TimelinePickOption[]; stories: TimelinePickOption[]; posts: TimelinePickOption[] } {
  const authors = new Map<string, TimelinePickOption>();
  const stories = new Map<string, TimelinePickOption>();
  const posts = new Map<string, TimelinePickOption>();
  const originOf = (source: ShowcaseSource) =>
    byOrigin[favoriteOriginKey(timelineSourceUrl(source))];

  for (const item of items) {
    if (item.post.kind !== 'user') continue;
    const origin = originOf(item.source);
    const authorValue = authorPickKey(item.source, item.post.author.username);
    if (!authors.has(authorValue)) {
      authors.set(authorValue, {
        value: authorValue,
        label: `@${item.post.author.username}#${item.post.author.tag} · ${labelOfSource(item.source)}`,
        favorited:
          origin?.authors.some(
            (author) => author.username.toLowerCase() === item.post.author.username.toLowerCase(),
          ) ?? false,
      });
    }
    const postValue = postPickKey(item.source, item.post.id);
    if (!posts.has(postValue)) {
      posts.set(postValue, {
        value: postValue,
        label: `${item.post.title} · ${labelOfSource(item.source)}`,
        favorited: origin?.posts.some((entry) => entry.postId === item.post.id) ?? false,
      });
    }
    const story = item.post.referencedStory;
    if (story) {
      const storyValue = storyPickKey(item.source, story.storyId);
      if (!stories.has(storyValue)) {
        stories.set(storyValue, {
          value: storyValue,
          label: `${story.title} · ${labelOfSource(item.source)}`,
          favorited: origin?.stories.some((entry) => entry.storyId === story.storyId) ?? false,
        });
      }
    }
  }

  for (const source of sources) {
    const origin = originOf(source);
    if (!origin) continue;
    for (const author of origin.authors) {
      const value = authorPickKey(source, author.username);
      if (!authors.has(value)) {
        authors.set(value, {
          value,
          label: author.tag
            ? `@${author.username}#${author.tag} · ${labelOfSource(source)}`
            : `@${author.username} · ${labelOfSource(source)}`,
          favorited: true,
        });
      }
    }
    for (const story of origin.stories) {
      const value = storyPickKey(source, story.storyId);
      if (!stories.has(value)) {
        stories.set(value, {
          value,
          label: `${story.title ?? story.storyId} · ${labelOfSource(source)}`,
          favorited: true,
        });
      }
    }
    for (const post of origin.posts) {
      const value = postPickKey(source, post.postId);
      if (!posts.has(value)) {
        posts.set(value, {
          value,
          label: `${post.title ?? post.postId} · ${labelOfSource(source)}`,
          favorited: true,
        });
      }
    }
  }

  return {
    authors: [...authors.values()].sort(byFavoriteThenLabel),
    stories: [...stories.values()].sort(byFavoriteThenLabel),
    posts: [...posts.values()].sort(byFavoriteThenLabel),
  };
}
