import type { NewsPostSummary } from '@keres/shared';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import ShowcaseNewsBrowseScreen from '@/src/screens/showcase/ShowcaseNewsBrowseScreen';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { useTimelineFavoritesStore } from '@/src/state/ui/timelineFavoritesStore';

const mockNavigate = jest.fn();
const mockListTimeline = jest.fn();
const mockListNews = jest.fn();
const mockMarkSeen = jest.fn();
const mockUseScreenHeader = jest.fn();
const mockGetServerAccessToken = jest.fn((): string | null => null);
const mockListTimelineFavorites = jest.fn();
const mockSetTimelineFavoriteAuthor = jest.fn();
const mockSetTimelineFavoriteStory = jest.fn();
const mockSetTimelineFavoritePost = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => {
  const storage = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (key: string) => storage.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: async (key: string) => {
        storage.delete(key);
      },
    },
  };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
const mockNavigateParent = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: (...args: unknown[]) => mockNavigate(...args),
    getParent: () => ({ navigate: (...args: unknown[]) => mockNavigateParent(...args) }),
  }),
  useFocusEffect: (effect: () => void) => {
    effect();
  },
}));
jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  const mockColors = {
    primary: '#0000ff',
    primaryContainer: '#ddddff',
    shadow: '#000000',
    onPrimary: '#ffffff',
    text: '#111111',
    textSecondary: '#555555',
    background: '#ffffff',
    surface: '#f5f5f5',
    border: '#cccccc',
    error: '#ff0000',
  };
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: jest.fn(), colors: mockColors }),
  };
});
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (options: unknown) => mockUseScreenHeader(options),
}));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
jest.mock('@/src/hooks/ui/useDebouncedValue', () => ({
  useDebouncedValue: (value: unknown) => value,
}));
jest.mock('@/src/hooks/news/useUnseenNewsProbe', () => ({ useUnseenNewsProbe: () => {} }));
jest.mock('@/src/components/layout/ResponsiveModal/ResponsiveModal', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null,
}));
jest.mock('@/src/components/common/inputs/MultiSelectPill/MultiSelectPill', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: (props: {
      options: { label: string; value: string }[];
      selectedValues: string[];
      onSelectionChange: (values: string[]) => void;
    }) =>
      props.options.map((option) => (
        <Text
          key={option.value}
          testID={`news-server-option-${option.value}`}
          onPress={() =>
            props.onSelectionChange(
              props.selectedValues.includes(option.value)
                ? props.selectedValues.filter((value) => value !== option.value)
                : [...props.selectedValues, option.value],
            )
          }
        >
          {option.label}
        </Text>
      )),
  };
});
jest.mock('@/src/state/ui/unseenNewsStore', () => ({
  useUnseenNewsStore: (selector: (state: { markSeen: typeof mockMarkSeen }) => unknown) =>
    selector({ markSeen: mockMarkSeen }),
  useHasUnseenNews: () => false,
}));
jest.mock('@/src/services/api/apiClient', () => ({
  getServerAccessToken: (...args: unknown[]) => mockGetServerAccessToken(...(args as [])),
  isOfflineError: () => false,
}));
const mockCoverUrl = jest.fn((..._args: unknown[]): string | null => null);
jest.mock('@/src/screens/showcase/useNewsPostCoverUrl', () => ({
  useNewsPostCoverUrl: (...args: unknown[]) => mockCoverUrl(...args),
}));
jest.mock('@/src/components/features/media/MediaPlayer/ImageZoomViewer', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, uri }: { visible: boolean; uri: string }) =>
      visible ? <View testID="image-zoom-viewer" accessibilityLabel={uri} /> : null,
  };
});

const serverA = { id: 'srv-1', name: 'Main', url: 'https://a.example' };
const serverB = { id: 'srv-2', name: 'Backup', url: 'https://b.example' };

jest.mock('@/src/screens/showcase/useShowcaseSources', () => ({
  useShowcaseSources: () => ({ servers: [serverA, serverB], guestServers: [] }),
  showcaseSourceKey: (source: { kind: string; server?: { id: string }; origin?: string }) =>
    source.kind === 'server' ? `server:${source.server!.id}` : `guest:${source.origin}`,
  showcaseSourcesOf: () => [
    { kind: 'server', server: serverA },
    { kind: 'server', server: serverB },
    { kind: 'guest', origin: 'https://keres.me' },
  ],
}));

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: {
    listTimeline: (...args: unknown[]) => mockListTimeline(...args),
    listNews: (...args: unknown[]) => mockListNews(...args),
    reactToPost: jest.fn(),
    listTimelineFavorites: (...args: unknown[]) => mockListTimelineFavorites(...args),
    setTimelineFavoriteAuthor: (...args: unknown[]) => mockSetTimelineFavoriteAuthor(...args),
    setTimelineFavoriteStory: (...args: unknown[]) => mockSetTimelineFavoriteStory(...args),
    setTimelineFavoritePost: (...args: unknown[]) => mockSetTimelineFavoritePost(...args),
  },
}));

const post = (
  id: string,
  username: string,
  publishedAt: string,
  kind: NewsPostSummary['kind'] = 'user',
): NewsPostSummary => ({
  id,
  kind,
  title: `Post ${id}`,
  excerpt: 'Excerpt.',
  isNsfw: false,
  publishedAt,
  updatedAt: publishedAt,
  isEdited: false,
  author: { username, tag: username, avatarColor: null, avatarIcon: null, isAdmin: false },
  cover: null,
  attachmentCount: 0,
  referencedStory: null,
  reactions: {
    counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
    total: 0,
    mine: null,
  },
});

const page = (items: ReturnType<typeof post>[]) => ({ items, total: items.length });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetServerAccessToken.mockReturnValue(null);
  useTimelineFavoritesStore.getState().reset();
  mockListTimelineFavorites.mockResolvedValue({ authors: [], stories: [], posts: [] });
  mockSetTimelineFavoriteAuthor.mockResolvedValue({ favorited: true });
  mockSetTimelineFavoriteStory.mockResolvedValue({ favorited: true });
  mockSetTimelineFavoritePost.mockResolvedValue({ favorited: true });
  mockCoverUrl.mockReturnValue(null);
  mockListTimeline.mockImplementation(
    (source: { kind: string; origin?: string; server?: { url: string } }) => {
      const url = source.kind === 'server' ? source.server!.url : source.origin;
      if (url === 'https://a.example') {
        return Promise.resolve(page([post('p-a', 'ana', '2026-12-01T10:00:00Z')]));
      }
      if (url === 'https://b.example') {
        return Promise.resolve(page([post('p-b', 'bob', '2026-12-02T10:00:00Z')]));
      }
      return Promise.resolve(page([]));
    },
  );
  mockListNews.mockResolvedValue(page([]));
});

afterEach(() => cleanup());

describe('ShowcaseNewsBrowseScreen', () => {
  it('merges every server’s timeline newest first, each post naming its server', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-b');
    await view.findByTestId('news-post-p-a');

    const rows = view.getAllByTestId(/news-post-/).map((row) => row.props.testID);
    expect(rows).toEqual(['news-post-p-b', 'news-post-p-a']);
    expect(view.getByText(/Backup/)).toBeTruthy();
    expect(view.getByText(/Main/)).toBeTruthy();
    // Timeline is the first tab; News is behind its own.
    expect(view.getByTestId('showcase-tab-timeline').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(mockMarkSeen).toHaveBeenCalled();
  });

  it('names the header after the tab and offers a new post only on the Timeline, signed in', async () => {
    mockGetServerAccessToken.mockReturnValue('token');
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    const headerOf = () =>
      mockUseScreenHeader.mock.calls.at(-1)?.[0] as {
        title: string;
        actions: { icon: string; visible?: boolean; onPress: () => void }[];
      };
    expect(headerOf().title).toBe('timeline_title');
    expect(headerOf().actions[0]).toMatchObject({ icon: 'add', visible: true });

    await fireEvent.press(view.getByTestId('showcase-tab-news'));
    await view.findByTestId('news-empty');
    expect(headerOf().title).toBe('news_title');
    expect(headerOf().actions[0].visible).toBe(false);

    await fireEvent.press(view.getByTestId('showcase-tab-timeline'));
    await view.findByTestId('news-post-p-a');
    headerOf().actions[0].onPress();
    // Two signed-in servers: the composer opens with none pre-picked, to be chosen there.
    expect(mockNavigate).toHaveBeenCalledWith('TimelinePostCreate', undefined);
  });

  it('offers no new post while signed in nowhere', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    const header = mockUseScreenHeader.mock.calls.at(-1)?.[0] as {
      actions: { visible?: boolean }[];
    };
    expect(header.actions[0].visible).toBe(false);
  });

  it('opens a post on the server it came from', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await fireEvent.press(await view.findByTestId('news-post-p-a'));

    expect(mockNavigate).toHaveBeenCalledWith('ShowcasePostDetail', {
      serverId: 'srv-1',
      kind: 'user',
      postId: 'p-a',
    });
  });

  it('filters by who posted, and by server', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    await fireEvent.changeText(view.getByTestId('news-author-filter'), 'bob');
    await waitFor(() => expect(view.queryByTestId('news-post-p-a')).toBeNull());
    expect(view.getByTestId('news-post-p-b')).toBeTruthy();

    await fireEvent.changeText(view.getByTestId('news-author-filter'), '');
    await waitFor(() => expect(view.getByTestId('news-post-p-a')).toBeTruthy());

    // The filters live behind the lists' Filters button, in the showcase filters' own modal.
    await fireEvent.press(view.getByTestId('list-filters-button'));
    await fireEvent.press(view.getByTestId('news-server-option-server:srv-1'));
    await fireEvent.press(view.getByTestId('news-filters-done'));

    await waitFor(() => expect(view.queryByTestId('news-post-p-a')).toBeNull());
    expect(view.getByTestId('news-post-p-b')).toBeTruthy();
    expect(view.getByTestId('list-filters-count')).toBeTruthy();

    // The included server stays as a chip under the search; pressing it leaves nothing.
    await fireEvent.press(view.getByTestId('news-active-server-filter-server:srv-2'));
    await waitFor(() => expect(view.queryByTestId('news-post-p-b')).toBeNull());
    expect(view.getByTestId('news-empty')).toBeTruthy();
  });

  it('keeps the failed body inside the list’s padded container, header included', async () => {
    const { StyleSheet } = require('react-native');
    mockListTimeline.mockRejectedValue(new Error('down'));
    const view = await render(<ShowcaseNewsBrowseScreen />);

    const failed = await view.findByTestId('news-failed-state');
    const flat = StyleSheet.flatten(failed.props.style);
    expect(flat.padding ?? flat.paddingHorizontal).toBe(20);
  });

  it('reads the official News on its own tab', async () => {
    mockListNews.mockImplementation(
      (source: { kind: string; origin?: string; server?: { url: string } }) => {
        const url = source.kind === 'server' ? source.server!.url : source.origin;
        return Promise.resolve(
          page(
            url === 'https://a.example'
              ? [post('n-a', 'root', '2026-12-03T10:00:00Z', 'official')]
              : [],
          ),
        );
      },
    );
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    await fireEvent.press(view.getByTestId('showcase-tab-news'));

    expect(await view.findByTestId('news-post-n-a')).toBeTruthy();
    expect(mockListNews).toHaveBeenCalled();
  });

  it('re-reads the feed when its server reports news changed, and only then', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');
    const settled = mockListTimeline.mock.calls.length;

    // A server outside the feed: ignored, nothing refetches in the background.
    await act(async () => {
      entityEventEmitter.emit('news_changed', 'srv-elsewhere');
    });
    expect(mockListTimeline.mock.calls.length).toBe(settled);

    // The server's own nudge (a publication, say) re-reads the open feed.
    await act(async () => {
      entityEventEmitter.emit('news_changed', 'srv-1');
    });
    await waitFor(() => {
      expect(mockListTimeline.mock.calls.length).toBeGreaterThan(settled);
    });
  });

  it('patches only the reacted post’s counts, re-reading nothing', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    const row = await view.findByTestId('news-post-p-a');
    const settled = mockListTimeline.mock.calls.length;

    const summary = {
      counts: { like: 3, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
      total: 3,
      mine: null,
    } as never;
    await act(async () => {
      entityEventEmitter.emit('news_reaction_changed', 'srv-1', 'p-a', summary);
    });

    // The counts landed on that one post, and the feed was not asked again.
    expect(within(row).getByText(/3/)).toBeTruthy();
    expect(mockListTimeline.mock.calls.length).toBe(settled);
  });

  it('opens the tapped cover in the full-screen viewer instead of the post', async () => {
    mockCoverUrl.mockReturnValue('https://a.example/api/public/news-posts/p-a/media/h1');
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');
    expect(view.queryByTestId('image-zoom-viewer')).toBeNull();

    await fireEvent.press(view.getByTestId('news-cover-press-p-a'));

    const viewer = view.getByTestId('image-zoom-viewer');
    expect(viewer.props.accessibilityLabel).toBe(
      'https://a.example/api/public/news-posts/p-a/media/h1',
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('opens a linkable marked story in the showcase, on the server it came from', async () => {
    mockListTimeline.mockImplementation(
      (source: { kind: string; origin?: string; server?: { url: string } }) =>
        Promise.resolve(
          page(
            source.kind === 'server' && source.server!.url === 'https://a.example'
              ? [
                  {
                    ...post('p-a', 'ana', '2026-12-01T10:00:00Z'),
                    referencedStory: { storyId: 'story-1', title: 'The Valley', linkable: true },
                  },
                ]
              : [],
          ),
        ),
    );
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    await fireEvent.press(view.getByTestId('news-story-press-p-a'));

    expect(mockNavigateParent).toHaveBeenCalledWith('ShowcaseDrawer', {
      screen: 'ShowcaseStory',
      params: { serverId: 'srv-1', storyId: 'story-1' },
      initial: false,
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('opens the author’s page when their name is pressed on a row', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    await fireEvent.press(view.getByTestId('news-author-p-a'));

    expect(mockNavigateParent).toHaveBeenCalledWith('ShowcaseDrawer', {
      screen: 'ShowcaseAuthor',
      params: { serverId: 'srv-1', username: 'ana' },
      initial: false,
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('offers only the post’s own favourite star on Timeline rows', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    // Each thing is favourited from its own page: a feed row carries only its post's star -
    // neither the author's (their page) nor a marked story's (the story's page).
    expect(view.queryByTestId('news-favorite-author-p-a')).toBeNull();
    expect(view.queryByTestId('news-favorite-story-p-a')).toBeNull();
    expect(view.getByTestId('news-favorite-post-p-a')).toBeTruthy();
  });

  it('filters the Timeline by a picked author and by favorites only, through the server query', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    await fireEvent.press(view.getByTestId('list-filters-button'));
    await fireEvent.press(view.getByTestId('news-server-option-server:srv-1|ana'));
    await fireEvent.press(view.getByTestId('news-filters-done'));

    await waitFor(() =>
      expect(mockListTimeline).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'server',
          server: expect.objectContaining({ id: 'srv-1' }),
        }),
        expect.objectContaining({ authors: ['ana'] }),
      ),
    );
    expect(view.getByTestId('news-active-timeline-filters')).toBeTruthy();

    // Bob is a device favourite on his own server (starred from his author page); favorites-only
    // spells his device favourite out. Seeded into the store: the star press itself is covered
    // by the author screen's test.
    await act(async () => {
      useTimelineFavoritesStore.setState((state) => ({
        byOrigin: {
          ...state.byOrigin,
          'https://b.example': {
            authors: [{ username: 'bob', tag: 'bob' }],
            stories: [],
            posts: [],
            pendingAuthorRemovals: [],
            pendingStoryRemovals: [],
            pendingPostRemovals: [],
          },
        },
      }));
    });
    await fireEvent.press(view.getByTestId('list-filters-button'));
    await fireEvent.press(view.getByTestId('news-filter-favorites-only'));
    await fireEvent.press(view.getByTestId('news-filters-done'));

    await waitFor(() =>
      expect(mockListTimeline).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'server',
          server: expect.objectContaining({ id: 'srv-2' }),
        }),
        expect.objectContaining({ authors: ['bob'] }),
      ),
    );
    expect(mockListTimeline).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'server', server: expect.objectContaining({ id: 'srv-1' }) }),
      expect.objectContaining({ authors: ['ana'] }),
    );
  });

  it('spells a favourited post into favorites-only for a sessionless server', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');

    // The post is a device favourite (starred from its detail page; that press is the detail
    // screen's own). As a guest the switch spells favourited posts out by id.
    await act(async () => {
      useTimelineFavoritesStore.setState((state) => ({
        byOrigin: {
          ...state.byOrigin,
          'https://a.example': {
            authors: [],
            stories: [],
            posts: [{ postId: 'p-a', title: 'Post p-a' }],
            pendingAuthorRemovals: [],
            pendingStoryRemovals: [],
            pendingPostRemovals: [],
          },
        },
      }));
    });

    await fireEvent.press(view.getByTestId('list-filters-button'));
    await fireEvent.press(view.getByTestId('news-filter-favorites-only'));
    await fireEvent.press(view.getByTestId('news-filters-done'));

    await waitFor(() =>
      expect(mockListTimeline).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'server',
          server: expect.objectContaining({ id: 'srv-1' }),
        }),
        expect.objectContaining({ posts: ['p-a'] }),
      ),
    );
  });

  it('offers the post star only on the Timeline tab, never on News', async () => {
    const view = await render(<ShowcaseNewsBrowseScreen />);
    await view.findByTestId('news-post-p-a');
    expect(view.queryByTestId('news-favorite-author-p-a')).toBeNull();
    expect(view.queryByTestId('news-favorite-story-p-a')).toBeNull();
    expect(view.getByTestId('news-favorite-post-p-a')).toBeTruthy();

    await fireEvent.press(view.getByTestId('showcase-tab-news'));
    await waitFor(() => expect(view.queryByTestId('news-post-p-a')).toBeNull());
    expect(view.queryByTestId('news-favorite-author-p-a')).toBeNull();
    expect(view.queryByTestId('news-favorite-post-p-a')).toBeNull();
  });
});
