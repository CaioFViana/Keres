import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import ShowcaseBrowseScreen from '@/src/screens/showcase/ShowcaseBrowseScreen';

const mockNavigate = jest.fn();
const mockListStories = jest.fn();
const mockListAuthors = jest.fn();
const mockListPacks = jest.fn();
const mockGetFacets = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: (...args: unknown[]) => mockNavigate(...args),
    goBack: jest.fn(),
    getParent: () => ({ navigate: jest.fn() }),
  }),
  // The drawer opens the browse root with no params: they are genuinely absent, not empty.
  useRoute: () => ({}),
}));
jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  const mockColors = {
    primary: '#0000ff',
    onPrimary: '#ffffff',
    text: '#111111',
    textSecondary: '#555555',
    background: '#ffffff',
    surface: '#f5f5f5',
    border: '#cccccc',
    error: '#ff0000',
    card: '#eeeeee',
  };
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: jest.fn(), colors: mockColors }),
  };
});
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({ useScreenHeader: () => {} }));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
jest.mock('@/src/hooks/ui/useDebouncedValue', () => ({
  useDebouncedValue: (value: unknown) => value,
}));
jest.mock('@/src/components/common/inputs/MultiSelectPill/MultiSelectPill', () => {
  const { Text } = require('react-native');
  return {
    SingleSelectPill: (props: {
      placeholder?: string;
      options: { label: string; value: string }[];
      onValueChange: (value: string | null) => void;
      value: string | null;
    }) => (
      <Text
        testID={`pill-${props.placeholder}`}
        onPress={() => props.onValueChange(props.options[0]?.value ?? null)}
      >
        {props.placeholder}:{props.value ?? '-'}
      </Text>
    ),
  };
});
jest.mock('@/src/components/layout/ResponsiveModal/ResponsiveModal', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null,
}));

const serverA = { id: 'srv-1', name: 'Main', url: 'https://a.example' };
const serverB = { id: 'srv-2', name: 'Backup', url: 'https://b.example' };

jest.mock('@/src/screens/showcase/useShowcaseSources', () => ({
  useShowcaseSources: () => ({ servers: [serverA, serverB], guestServers: [] }),
  showcaseSourceKey: (source: { kind: string; server?: { id: string }; origin?: string }) =>
    source.kind === 'server' ? `server:${source.server!.id}` : `guest:${source.origin}`,
  showcaseSourcesOf: () => [
    { kind: 'server', server: serverA },
    { kind: 'server', server: serverB },
  ],
}));

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseCoverUrl: (_source: unknown, storyId: string) => `cover://${storyId}`,
  showcaseApiService: {
    listStories: (...args: unknown[]) => mockListStories(...args),
    listAuthors: (...args: unknown[]) => mockListAuthors(...args),
    listPacks: (...args: unknown[]) => mockListPacks(...args),
    getFacets: (...args: unknown[]) => mockGetFacets(...args),
  },
}));

const story = (storyId: string, title: string, updatedAt: string) => ({
  storyId,
  isNsfw: false,
  hasCover: false,
  snapshot: { title, genre: 'Fantasy', type: 'linear' },
  owner: { username: 'ana', tag: 'ana', avatarColor: null, avatarIcon: null },
  versionCount: 1,
  updatedAt,
});

const author = (username: string, updatedAt: string) => ({
  owner: { username, tag: username, avatarColor: null, avatarIcon: null },
  storyCount: 2,
  updatedAt,
});

const page = <T,>(items: T[]) => ({ items, total: items.length });
const urlOf = (source: { kind: string; origin?: string; server?: { url: string } }) =>
  source.kind === 'server' ? source.server!.url : source.origin;

beforeEach(() => {
  jest.clearAllMocks();
  mockListStories.mockImplementation(
    (source: Parameters<typeof urlOf>[0], query: { q?: string }) => {
      const all =
        urlOf(source) === 'https://a.example'
          ? [story('S1', 'Alpha', '2026-12-01T10:00:00Z')]
          : [story('S2', 'Beta', '2026-12-02T10:00:00Z')];
      const items = query.q
        ? all.filter((entry) => entry.snapshot.title.toLowerCase().includes(query.q!.toLowerCase()))
        : all;
      return Promise.resolve(page(items));
    },
  );
  mockListAuthors.mockImplementation((source: Parameters<typeof urlOf>[0]) =>
    Promise.resolve(
      page([
        author(
          urlOf(source) === 'https://a.example' ? 'ana' : 'bob',
          urlOf(source) === 'https://a.example' ? '2026-12-01T10:00:00Z' : '2026-12-02T10:00:00Z',
        ),
      ]),
    ),
  );
  mockListPacks.mockResolvedValue([]);
  mockGetFacets.mockResolvedValue({ genres: [], languages: [], mediums: [], types: [] });
});

afterEach(() => cleanup());

describe('ShowcaseBrowseScreen', () => {
  it('opens with no route params (the drawer’s way in) and merges every server’s stories newest first', async () => {
    const view = await render(<ShowcaseBrowseScreen />);
    await view.findByTestId('showcase-story-S2');
    await view.findByTestId('showcase-story-S1');

    const rows = view.getAllByTestId(/showcase-story-/).map((row) => row.props.testID);
    expect(rows).toEqual(['showcase-story-S2', 'showcase-story-S1']);
    expect(view.getByTestId('showcase-tab-stories').props.accessibilityState).toEqual({
      selected: true,
    });
  });

  it('opens a story on the server it came from', async () => {
    const view = await render(<ShowcaseBrowseScreen />);
    await fireEvent.press(await view.findByTestId('showcase-story-S2'));

    expect(mockNavigate).toHaveBeenCalledWith('ShowcaseStory', {
      serverId: 'srv-2',
      storyId: 'S2',
    });
  });

  it('searches across servers, and narrows to one by its chip', async () => {
    const view = await render(<ShowcaseBrowseScreen />);
    await view.findByTestId('showcase-story-S1');

    await fireEvent.changeText(view.getByTestId('showcase-search'), 'bet');
    await waitFor(() => expect(view.queryByTestId('showcase-story-S1')).toBeNull());
    expect(view.getByTestId('showcase-story-S2')).toBeTruthy();

    await fireEvent.changeText(view.getByTestId('showcase-search'), '');
    await waitFor(() => expect(view.getByTestId('showcase-story-S1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('showcase-server-filter-server:srv-1'));

    await waitFor(() => expect(view.queryByTestId('showcase-story-S1')).toBeNull());
    expect(view.getByTestId('showcase-story-S2')).toBeTruthy();
  });

  it('merges authors on their tab', async () => {
    const view = await render(<ShowcaseBrowseScreen />);
    await view.findByTestId('showcase-story-S1');

    await fireEvent.press(view.getByTestId('showcase-tab-authors'));

    expect(await view.findByText('bob')).toBeTruthy();
    expect(view.getByText('ana')).toBeTruthy();
    expect(mockListAuthors).toHaveBeenCalled();
  });

  it('says so plainly, and retries, when no server answers', async () => {
    mockListStories.mockRejectedValue(new Error('down'));
    const view = await render(<ShowcaseBrowseScreen />);

    expect(await view.findByTestId('showcase-retry')).toBeTruthy();
    expect(view.getByText('showcase_list_failed')).toBeTruthy();
  });
});
