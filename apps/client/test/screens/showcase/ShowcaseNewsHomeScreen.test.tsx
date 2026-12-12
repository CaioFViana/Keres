import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Linking } from 'react-native';
import ShowcaseNewsHomeScreen from '@/src/screens/showcase/ShowcaseNewsHomeScreen';

const mockNavigate = jest.fn();
const mockGetAllServers = jest.fn();
const mockGetConfig = jest.fn();
const mockHeader = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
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
jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args) }),
    useFocusEffect: (callback: () => void | (() => void)) => {
      React.useEffect(() => {
        const cleanup = callback();
        return typeof cleanup === 'function' ? cleanup : undefined;
      }, [callback]);
    },
  };
});
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (options: unknown) => mockHeader(options),
}));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
const mockDb = {};
jest.mock('@/src/db', () => ({ useDrizzle: () => mockDb }));
jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
  }),
}));
jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: { getConfig: (...args: unknown[]) => mockGetConfig(...args) },
}));

const registered = { id: 'srv-1', name: 'Main', url: 'https://keres.example' };

async function typeLink(view: Awaited<ReturnType<typeof render>>, text: string) {
  await fireEvent.changeText(view.getByTestId('showcase-link-input'), text);
}

describe('ShowcaseNewsHomeScreen', () => {
  let openUrl: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllServers.mockResolvedValue([registered]);
    mockGetConfig.mockResolvedValue({ showcaseEnabled: true });
    (Clipboard.getStringAsync as jest.Mock).mockResolvedValue('');
    openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    openUrl.mockRestore();
    await cleanup();
  });

  it('asks for a link, like the showcase home, and lists the servers', async () => {
    const view = await render(<ShowcaseNewsHomeScreen />);

    expect(mockHeader).toHaveBeenCalledWith(expect.objectContaining({ title: 'news_title' }));
    expect(view.getByText('news_home_description')).toBeTruthy();
    expect(view.getByTestId('showcase-link-input')).toBeTruthy();
    await waitFor(() => expect(view.getByTestId('news-server-srv-1')).toBeTruthy());
    expect(view.getByTestId('news-default-server')).toBeTruthy();
  });

  it('opens a registered server’s News from its link', async () => {
    const view = await render(<ShowcaseNewsHomeScreen />);

    await typeLink(view, 'https://keres.example/showcase/story/S1');
    await waitFor(() => expect(view.getByText('showcase_link_registered')).toBeTruthy());
    await fireEvent.press(view.getByTestId('showcase-link-open'));

    expect(mockNavigate).toHaveBeenCalledWith('NewsBrowse', { serverId: 'srv-1' });
  });

  it('opens any other server’s News as a guest, after asking whether it has a public site', async () => {
    const view = await render(<ShowcaseNewsHomeScreen />);

    await typeLink(view, 'https://other.example/showcase/story/S9');
    expect(view.getByText('showcase_link_guest')).toBeTruthy();
    await fireEvent.press(view.getByTestId('showcase-link-open'));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('NewsBrowse', {
        guestOrigin: 'https://other.example',
      }),
    );
    expect(mockGetConfig).toHaveBeenCalledWith({ kind: 'guest', origin: 'https://other.example' });
  });

  it('says when the other server cannot be reached, and does not open its News', async () => {
    const view = await render(<ShowcaseNewsHomeScreen />);
    await typeLink(view, 'https://other.example/showcase');

    mockGetConfig.mockResolvedValueOnce(null);
    await fireEvent.press(view.getByTestId('showcase-link-open'));
    await waitFor(() => expect(view.getByText('showcase_link_unreachable')).toBeTruthy());
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
