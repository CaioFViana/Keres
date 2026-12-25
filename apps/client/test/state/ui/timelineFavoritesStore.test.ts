import {
  applyAuthorChange,
  applyPostChange,
  applyStoryChange,
  emptyOriginFavorites,
  isFavoritedAuthor,
  isFavoritedStory,
  isNotifyWorthyWork,
  mergeFavorites,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';

const mockStorage = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStorage.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStorage.delete(key);
    },
  },
}));

const ORIGIN = 'https://a.example';
const store = () => useTimelineFavoritesStore.getState();
const origin = () => store().byOrigin['https://a.example'];

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  store().reset();
});

describe('applyAuthorChange / applyStoryChange', () => {
  it('adds, relabels case-insensitively and removes authors, remembering removals still owed', () => {
    const added = applyAuthorChange(emptyOriginFavorites(), { username: 'Ana', tag: 'ana1' }, true);
    expect(added.authors).toEqual([{ username: 'Ana', tag: 'ana1' }]);

    const relabelled = applyAuthorChange(added, { username: 'ana', tag: 'ana2' }, true);
    expect(relabelled.authors).toEqual([{ username: 'ana', tag: 'ana2' }]);

    const removed = applyAuthorChange(relabelled, { username: 'ANA', tag: null }, false);
    expect(removed.authors).toEqual([]);
    expect(removed.pendingAuthorRemovals).toEqual(['ANA']);

    const readded = applyAuthorChange(removed, { username: 'ana', tag: 'ana2' }, true);
    expect(readded.pendingAuthorRemovals).toEqual([]);
    expect(readded.authors).toEqual([{ username: 'ana', tag: 'ana2' }]);
  });

  it('tracks story removals by id', () => {
    const added = applyStoryChange(emptyOriginFavorites(), { storyId: 's1', title: 'One' }, true);
    const removed = applyStoryChange(added, { storyId: 's1', title: 'One' }, false);
    expect(removed.stories).toEqual([]);
    expect(removed.pendingStoryRemovals).toEqual(['s1']);
  });

  it('keeps the account id a server list provided when a surface relabels the author without one', () => {
    const withId = applyAuthorChange(
      emptyOriginFavorites(),
      { username: 'Ana', tag: 'ana1', userId: 'user-ana' },
      true,
    );
    const relabelled = applyAuthorChange(withId, { username: 'ana', tag: 'ana2' }, true);
    expect(relabelled.authors).toEqual([{ username: 'ana', tag: 'ana2', userId: 'user-ana' }]);
  });

  it('tracks one post favourite by id, like a story', () => {
    const added = applyPostChange(emptyOriginFavorites(), { postId: 'p1', title: 'One' }, true);
    expect(added.posts).toEqual([{ postId: 'p1', title: 'One' }]);
    const removed = applyPostChange(added, { postId: 'p1', title: 'One' }, false);
    expect(removed.posts).toEqual([]);
    expect(removed.pendingPostRemovals).toEqual(['p1']);
  });
});

describe('the notification favourites gate predicates', () => {
  const favorites = {
    ...emptyOriginFavorites(),
    authors: [
      { username: 'Ana', tag: 'ana1', userId: 'user-ana' },
      { username: 'guest', tag: null },
    ],
    stories: [{ storyId: 's1', title: 'One' }],
  };

  it('matches an author by account id, and by username case-insensitively when no id is known', () => {
    expect(isFavoritedAuthor(favorites, { userId: 'user-ana' })).toBe(true);
    expect(isFavoritedAuthor(favorites, { userId: 'user-other' })).toBe(false);
    expect(isFavoritedAuthor(favorites, { username: 'ANA' })).toBe(true);
    expect(isFavoritedAuthor(favorites, { username: 'Guest' })).toBe(true);
    expect(isFavoritedAuthor(favorites, {})).toBe(false);
    expect(isFavoritedAuthor(undefined, { username: 'Ana' })).toBe(false);
  });

  it('asks about a work once: the work favourited, or its owner', () => {
    expect(isFavoritedStory(favorites, 's1')).toBe(true);
    expect(isFavoritedStory(favorites, 's2')).toBe(false);
    expect(isNotifyWorthyWork(favorites, { storyId: 's1' })).toBe(true);
    expect(isNotifyWorthyWork(favorites, { storyId: 's2', ownerUserId: 'user-ana' })).toBe(true);
    expect(isNotifyWorthyWork(favorites, { storyId: 's2', ownerUsername: 'guest' })).toBe(true);
    expect(isNotifyWorthyWork(favorites, { storyId: 's2', ownerUserId: 'user-other' })).toBe(false);
    expect(isNotifyWorthyWork(undefined, { storyId: 's1' })).toBe(false);
  });
});

describe('mergeFavorites - the guest-to-account port', () => {
  it('unions both sets, prefers the server labels and reports only the local-only entries to push', () => {
    const local = {
      ...emptyOriginFavorites(),
      authors: [
        { username: 'ana', tag: 'stale' },
        { username: 'guest-only', tag: null },
      ],
      stories: [{ storyId: 's-local', title: 'Local' }],
      posts: [{ postId: 'p-local', title: 'Local post' }],
    };
    const merged = mergeFavorites(local, {
      authors: [
        { username: 'Ana', tag: 'fresh' },
        { username: 'server-only', tag: 'srv' },
      ],
      stories: [{ storyId: 's-server', title: 'Server' }],
      posts: [{ postId: 'p-server', title: 'Server post' }],
    });

    expect(merged.authors).toEqual([
      { username: 'Ana', tag: 'fresh' },
      { username: 'guest-only', tag: null },
      { username: 'server-only', tag: 'srv' },
    ]);
    expect(merged.pushAuthors).toEqual([{ username: 'guest-only', tag: null }]);
    expect(merged.stories).toEqual([
      { storyId: 's-local', title: 'Local' },
      { storyId: 's-server', title: 'Server' },
    ]);
    expect(merged.pushStories).toEqual([{ storyId: 's-local', title: 'Local' }]);
    expect(merged.posts).toEqual([
      { postId: 'p-local', title: 'Local post' },
      { postId: 'p-server', title: 'Server post' },
    ]);
    expect(merged.pushPosts).toEqual([{ postId: 'p-local', title: 'Local post' }]);
  });
});

describe('timelineFavoritesStore', () => {
  it('files favourites by normalized origin and persists them', async () => {
    store().setAuthorFavorite('https://A.example/', { username: 'ana', tag: 'ana1' }, true);
    store().setStoryFavorite(ORIGIN, { storyId: 's1', title: 'One' }, true);

    expect(origin()?.authors).toEqual([{ username: 'ana', tag: 'ana1' }]);
    expect(origin()?.stories).toEqual([{ storyId: 's1', title: 'One' }]);

    const persisted = JSON.parse(mockStorage.get('@keres/timeline-favorites') ?? '{}');
    expect(persisted.byOrigin['https://a.example'].authors).toHaveLength(1);

    store().setAuthorFavorite(ORIGIN, { username: 'ana', tag: 'ana1' }, false);
    expect(origin()?.authors).toEqual([]);
    expect(origin()?.pendingAuthorRemovals).toEqual(['ana']);
    store().dropPendingRemovals(ORIGIN, ['ana'], [], []);
    expect(origin()?.pendingAuthorRemovals).toEqual([]);
  });

  it('hydrates what a previous session persisted and reads garbage as empty', async () => {
    mockStorage.set(
      '@keres/timeline-favorites',
      JSON.stringify({
        version: 1,
        byOrigin: {
          'https://a.example': {
            authors: [{ username: 'ana', tag: 'x' }, { nope: true }],
            stories: 'junk',
            pendingAuthorRemovals: ['bob', 3],
          },
          junk: 42,
        },
      }),
    );
    await store().hydrate();
    expect(origin()?.authors).toEqual([{ username: 'ana', tag: 'x' }]);
    expect(origin()?.stories).toEqual([]);
    expect(origin()?.pendingAuthorRemovals).toEqual(['bob']);
    expect(store().byOrigin.junk).toEqual({
      authors: [],
      stories: [],
      posts: [],
      pendingAuthorRemovals: [],
      pendingStoryRemovals: [],
      pendingPostRemovals: [],
    });
  });
});
