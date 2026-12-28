import { cleanup, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import ShowcasePostScreen from '@/src/screens/showcase/ShowcasePostScreen';
import { useTimelineFavoritesStore } from '@/src/state/ui/timelineFavoritesStore';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockParentNavigate = jest.fn();
const mockHeader = jest.fn();
const mockGetServerById = jest.fn();
const mockGetPostDetail = jest.fn();
const mockGetConfig = jest.fn();
const mockRoute: { params: Record<string, unknown> } = { params: {} };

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
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: (...args: unknown[]) => mockNavigate(...args),
    goBack: (...args: unknown[]) => mockGoBack(...args),
    getParent: () => ({ navigate: (...args: unknown[]) => mockParentNavigate(...args) }),
  }),
  useRoute: () => mockRoute,
}));
jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  const mockColors = {
    primary: '#0000ff',
    onPrimary: '#ffffff',
    primaryContainer: '#e0e0ff',
    onPrimaryContainer: '#000088',
    secondary: '#00aa00',
    onSecondary: '#ffffff',
    text: '#111111',
    textSecondary: '#555555',
    background: '#ffffff',
    surface: '#f5f5f5',
    border: '#cccccc',
    error: '#ff0000',
    onError: '#ffffff',
    accent: '#ff8800',
    onAccent: '#000000',
    notification: '#00aaff',
    onNotification: '#000000',
    shadow: '#000000',
  };
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: jest.fn(), colors: mockColors }),
  };
});
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (options: unknown) => mockHeader(options),
}));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
jest.mock('@/src/components/features/media/MediaPlayer/ImageZoomViewer', () => ({
  __esModule: true,
  default: () => null,
}));
const mockDb = {};
jest.mock('@/src/db', () => ({ useDrizzle: () => mockDb }));
jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getServerById: (...args: unknown[]) => mockGetServerById(...args),
  }),
}));
jest.mock('@/src/services/api/apiClient', () => ({
  getServerAccessToken: () => null,
}));
jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseSourceUrl: (source: { kind: string; origin?: string; server?: { url: string } }) =>
    source.kind === 'server' ? source.server!.url : source.origin,
  showcasePostMediaUrl: (_source: unknown, postId: string, hash: string) =>
    `post://${postId}/${hash}`,
  showcaseApiService: {
    getPostDetail: (...args: unknown[]) => mockGetPostDetail(...args),
    getConfig: (...args: unknown[]) => mockGetConfig(...args),
    reactToPost: jest.fn(),
    fetchPostImageObjectUrl: async () => null,
  },
}));

const server = { id: 'srv-1', name: 'Main', url: 'https://keres.example' };

function post(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post-1',
    kind: 'user',
    title: 'Stars to Count',
    excerpt: 'A post about counting favourites.',
    body: 'The whole body, as written.',
    isNsfw: false,
    publishedAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    isEdited: false,
    cover: null,
    attachmentCount: 0,
    attachments: [],
    referencedStory: null,
    reactions: { counts: {}, total: 0, mine: null },
    author: {
      username: 'ana',
      tag: 'ana',
      avatarColor: '#6200ee',
      avatarIcon: 'book-outline',
      isAdmin: false,
    },
    ...overrides,
  };
}

describe('ShowcasePostScreen', () => {
  let openUrl: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    useTimelineFavoritesStore.getState().reset();
    mockRoute.params = { serverId: 'srv-1', kind: 'user', postId: 'post-1' };
    mockGetServerById.mockResolvedValue(server);
    mockGetPostDetail.mockResolvedValue(post());
    mockGetConfig.mockResolvedValue({ showcaseEnabled: true });
    openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    openUrl.mockRestore();
    await cleanup();
  });

  it("carries the post's own title in the header once it is read", async () => {
    const view = await render(<ShowcasePostScreen />);
    await waitFor(() => expect(view.getByText('Stars to Count')).toBeTruthy());

    expect(mockHeader.mock.calls.at(-1)![0].title).toBe('Stars to Count');
  });

  it("offers the timeline post's page in the browser, in the header only", async () => {
    const view = await render(<ShowcasePostScreen />);
    await waitFor(() => expect(view.getByText('Stars to Count')).toBeTruthy());

    const header = mockHeader.mock.calls.at(-1)![0];
    expect(header.actions[0]).toMatchObject({ id: 'open-in-browser', visible: true });
    header.actions[0].onPress();

    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith('https://keres.example/showcase/timeline/post-1');
    expect(view.queryByTestId('showcase-post-browser')).toBeNull();
  });

  it("offers an official post's page on the news route", async () => {
    mockRoute.params = { serverId: 'srv-1', kind: 'official', postId: 'post-1' };
    mockGetPostDetail.mockResolvedValue(post({ kind: 'official' }));
    const view = await render(<ShowcasePostScreen />);
    await waitFor(() => expect(view.getByText('Stars to Count')).toBeTruthy());

    mockHeader.mock.calls.at(-1)![0].actions[0].onPress();

    expect(openUrl).toHaveBeenCalledWith('https://keres.example/showcase/news/post-1');
  });

  it('hides the browser action while the server showcase is off', async () => {
    mockGetConfig.mockResolvedValue({ showcaseEnabled: false });
    const view = await render(<ShowcasePostScreen />);
    await waitFor(() => expect(view.getByText('Stars to Count')).toBeTruthy());
    await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());

    const header = mockHeader.mock.calls.at(-1)![0];
    expect(header.actions[0].visible).toBe(false);
    header.actions[0].onPress();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('offers nothing to open in the browser before it knows whose site this is', async () => {
    mockGetServerById.mockReturnValue(new Promise(() => {}));
    await render(<ShowcasePostScreen />);

    const action = mockHeader.mock.calls.at(-1)![0].actions[0];
    expect(action.visible).toBe(false);
    action.onPress();
    expect(openUrl).not.toHaveBeenCalled();
  });
});
