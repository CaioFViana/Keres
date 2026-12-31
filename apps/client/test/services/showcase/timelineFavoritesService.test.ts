import {
  favoriteOriginKey,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  reconcileTimelineFavorites,
  setAuthorFavorite,
  setPostFavorite,
  setStoryFavorite,
  timelineSourceSignedIn,
  timelineSourceUrl,
} from '@/src/services/showcase/timelineFavoritesService';

const mockStorage = new Map<string, string>();
const mockToken = jest.fn<string | null, []>();
const mockSetAuthor = jest.fn();
const mockSetStory = jest.fn();
const mockSetPost = jest.fn();
const mockList = jest.fn();
const mockApi = {
  setTimelineFavoriteAuthor: mockSetAuthor,
  setTimelineFavoriteStory: mockSetStory,
  setTimelineFavoritePost: mockSetPost,
  listTimelineFavorites: mockList,
};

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
jest.mock('@/src/services/api/apiClient', () => ({
  getServerAccessToken: (...args: unknown[]) => mockToken(...(args as [])),
}));
jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: {
    setTimelineFavoriteAuthor: (...args: unknown[]) => mockSetAuthor(...args),
    setTimelineFavoriteStory: (...args: unknown[]) => mockSetStory(...args),
    setTimelineFavoritePost: (...args: unknown[]) => mockSetPost(...args),
    listTimelineFavorites: (...args: unknown[]) => mockList(...args),
  },
}));

const server = { id: 'srv', url: 'https://a.example' } as never;
const registered: ShowcaseSource = { kind: 'server', server };
const guest: ShowcaseSource = { kind: 'guest', origin: 'https://guest.example' };
const store = () => useTimelineFavoritesStore.getState();
const keyOf = (source: ShowcaseSource) => favoriteOriginKey(timelineSourceUrl(source));
const originOf = (source: ShowcaseSource) => store().byOrigin[keyOf(source)];

const author = { username: 'Ana', tag: 'ana1', userId: 'u1' };
const story = { storyId: 's1', title: 'One' };
const post = { postId: 'p1', title: 'Post' };

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  store().reset();
  mockToken.mockReturnValue(null);
});

describe('timeline sources', () => {
  it('files a source under its server address, or its guest origin', () => {
    expect(timelineSourceUrl(registered)).toBe('https://a.example');
    expect(timelineSourceUrl(guest)).toBe('https://guest.example');
  });

  it('is signed in only on a registered server holding a session token', () => {
    expect(timelineSourceSignedIn(guest)).toBe(false);
    expect(timelineSourceSignedIn(registered)).toBe(false);
    mockToken.mockReturnValue('token');
    expect(timelineSourceSignedIn(registered)).toBe(true);
    expect(mockToken).toHaveBeenCalledWith('srv');
  });
});

describe('favouriting from a post', () => {
  it('keeps a guest favourite on the device and tells no server', async () => {
    await expect(setAuthorFavorite(guest, author, true)).resolves.toBe(false);

    expect(originOf(guest)?.authors).toEqual([author]);
    expect(mockApi.setTimelineFavoriteAuthor).not.toHaveBeenCalled();
  });

  it('tells a signed-in server at once, and a landed removal clears its pending mark', async () => {
    mockToken.mockReturnValue('token');
    mockApi.setTimelineFavoriteAuthor.mockResolvedValue({ favorited: true });

    await expect(setAuthorFavorite(registered, author, true)).resolves.toBe(true);
    expect(mockApi.setTimelineFavoriteAuthor).toHaveBeenCalledWith(registered, 'Ana', true);

    await expect(setAuthorFavorite(registered, author, false)).resolves.toBe(true);
    expect(originOf(registered)?.authors).toEqual([]);
    expect(originOf(registered)?.pendingAuthorRemovals).toEqual([]);
  });

  it('leaves the local set standing when the server cannot be told', async () => {
    mockToken.mockReturnValue('token');
    mockApi.setTimelineFavoriteAuthor.mockRejectedValue(new Error('down'));

    await expect(setAuthorFavorite(registered, author, true)).resolves.toBe(false);
    expect(originOf(registered)?.authors).toEqual([author]);

    await expect(setAuthorFavorite(registered, author, false)).resolves.toBe(false);
    expect(originOf(registered)?.pendingAuthorRemovals).toEqual(['Ana']);
  });

  it('does the same for the marked story and for the post itself', async () => {
    mockToken.mockReturnValue('token');
    mockApi.setTimelineFavoriteStory.mockResolvedValue({ favorited: true });
    mockApi.setTimelineFavoritePost.mockRejectedValue(new Error('down'));

    await expect(setStoryFavorite(registered, story, true)).resolves.toBe(true);
    expect(mockApi.setTimelineFavoriteStory).toHaveBeenCalledWith(registered, 's1', true);

    await expect(setPostFavorite(registered, post, true)).resolves.toBe(false);
    expect(originOf(registered)?.posts).toEqual([post]);
    expect(mockApi.setTimelineFavoritePost).toHaveBeenCalledWith(registered, 'p1', true);
  });
});

describe('reconcileTimelineFavorites', () => {
  it('does nothing for a guest source', async () => {
    await reconcileTimelineFavorites(guest);
    expect(mockApi.listTimelineFavorites).not.toHaveBeenCalled();
  });

  it('runs once at a time per source', async () => {
    mockToken.mockReturnValue('token');
    mockApi.listTimelineFavorites.mockResolvedValue({ authors: [], stories: [], posts: [] });

    const first = reconcileTimelineFavorites(registered);
    const second = reconcileTimelineFavorites(registered);

    expect(second).toBe(first);
    await first;
  });

  it('pushes removals still owed, then ports what only this device holds', async () => {
    mockToken.mockReturnValue('token');
    store().setAuthorFavorite(timelineSourceUrl(registered), author, true);
    store().setAuthorFavorite(timelineSourceUrl(registered), author, false);
    store().setStoryFavorite(timelineSourceUrl(registered), story, true);
    mockApi.setTimelineFavoriteAuthor.mockResolvedValue({ favorited: false });
    mockApi.setTimelineFavoriteStory.mockResolvedValue({ favorited: true });
    mockApi.listTimelineFavorites.mockResolvedValue({ authors: [], stories: [], posts: [] });

    await reconcileTimelineFavorites(registered);

    expect(mockApi.setTimelineFavoriteAuthor).toHaveBeenCalledWith(registered, 'Ana', false);
    expect(mockApi.setTimelineFavoriteStory).toHaveBeenCalledWith(registered, 's1', true);
    expect(originOf(registered)?.pendingAuthorRemovals).toEqual([]);
    expect(originOf(registered)?.stories).toEqual([story]);
  });

  it('keeps a removal pending when its push fails, without resurrecting it', async () => {
    mockToken.mockReturnValue('token');
    store().setAuthorFavorite(timelineSourceUrl(registered), author, true);
    store().setAuthorFavorite(timelineSourceUrl(registered), author, false);
    mockApi.setTimelineFavoriteAuthor.mockRejectedValue(new Error('down'));
    mockApi.listTimelineFavorites.mockResolvedValue({
      authors: [{ username: 'Ana', tag: 'ana1', userId: 'u1' }],
      stories: [],
      posts: [],
    });

    await reconcileTimelineFavorites(registered);

    expect(originOf(registered)?.pendingAuthorRemovals).toEqual(['Ana']);
    expect(originOf(registered)?.authors).toEqual([]);
  });

  it('leaves the device set standing when the account cannot be read', async () => {
    mockToken.mockReturnValue('token');
    store().setAuthorFavorite(timelineSourceUrl(guest), author, true);
    store().replaceOrigin(timelineSourceUrl(registered), originOf(guest)!);
    mockApi.listTimelineFavorites.mockRejectedValue(new Error('old server'));

    await expect(reconcileTimelineFavorites(registered)).resolves.toBeUndefined();
    expect(originOf(registered)?.authors).toEqual([author]);
  });
});
