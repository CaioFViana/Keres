import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import ServerReLoginListScreen from '@/src/screens/enter-stack/servers/ServerReLoginListScreen';
import { withSilencedConsole } from '@/test/helpers/silenceConsole';

const mockT = (key: string, params?: Record<string, string>) =>
  params ? `${key}:${params.name ?? ''}` : key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockNavigate = jest.fn();
const mockParentNavigate = jest.fn();
const mockNavigation = {
  navigate: (...args: unknown[]) => mockNavigate(...args),
  getParent: () => ({ navigate: (...args: unknown[]) => mockParentNavigate(...args) }),
};
const mockDrizzle = {};
const mockGetAllServers = jest.fn();
const mockSetTheme = jest.fn();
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
  card: '#eeeeee',
};

jest.mock('react-i18next', () => ({
  useTranslation: () => mockI18n,
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));

jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: mockSetTheme, colors: mockColors }),
  };
});

jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: () => {},
}));

jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  useBackButtonHandler: () => {},
}));

jest.mock('@/src/db', () => ({
  useDrizzle: () => mockDrizzle,
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
  }),
}));

const servers = [
  {
    id: 'srv-1',
    url: 'https://s.example',
    userName: 'alice',
    name: 'My Server',
    tag: 'alice',
  },
  {
    id: 'srv-2',
    url: 'https://other.example',
    userName: 'alice',
    name: 'Other Server',
    tag: null,
  },
];

describe('ServerReLoginListScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllServers.mockResolvedValue(servers);
  });

  afterEach(async () => {
    await cleanup();
  });

  it('lists the registered servers and opens the re-login of the tapped one', async () => {
    const view = await render(<ServerReLoginListScreen />);
    await view.findByTestId('server-relogin-row-srv-1');
    expect(view.getByTestId('server-relogin-row-srv-2')).toBeTruthy();
    expect(view.getByText('My Server')).toBeTruthy();

    await fireEvent.press(view.getByTestId('server-relogin-row-srv-2'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerReLogin', { serverId: 'srv-2' });
  });

  it('puts the default server first, with its section and badge, like server management', async () => {
    mockGetAllServers.mockResolvedValue([
      servers[1],
      {
        id: 'srv-0',
        url: 'https://keres.me/',
        userName: 'alice',
        name: 'https://keres.me',
        tag: 'alice',
      },
    ]);
    const view = await render(<ServerReLoginListScreen />);
    await view.findByTestId('server-relogin-row-srv-0');

    expect(view.getByText('default_server_title')).toBeTruthy();
    expect(view.getByText('default_server_badge')).toBeTruthy();
    expect(view.getByText('other_servers_title')).toBeTruthy();
    expect(view.queryByTestId('default-server-card')).toBeNull();
    const rows = view.getAllByTestId(/server-relogin-row-/).map((row) => row.props.testID);
    expect(rows).toEqual(['server-relogin-row-srv-0', 'server-relogin-row-srv-2']);

    await fireEvent.press(view.getByTestId('server-relogin-row-srv-0'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerReLogin', { serverId: 'srv-0' });
  });

  it('invites registering on the default server when no account is there, like server management', async () => {
    const view = await render(<ServerReLoginListScreen />);
    await view.findByTestId('server-relogin-row-srv-1');

    expect(view.getByTestId('default-server-card')).toBeTruthy();
    expect(view.getByText('https://keres.me')).toBeTruthy();

    await fireEvent.press(view.getByTestId('default-server-cta'));
    expect(mockParentNavigate).toHaveBeenCalledWith('ServerManagementDrawer', {
      screen: 'ServerRegistration',
      params: { address: 'https://keres.me' },
    });
  });

  it('says there is nothing to renew when no server is registered', async () => {
    mockGetAllServers.mockResolvedValue([]);
    const view = await render(<ServerReLoginListScreen />);
    await view.findByText('server_relogin_no_servers');
    expect(view.queryByTestId('server-relogin-row-srv-1')).toBeNull();
  });

  it('reports a load failure instead of an empty list', async () => {
    mockGetAllServers.mockRejectedValue(new Error('boom'));
    await withSilencedConsole(['error'], async () => {
      const view = await render(<ServerReLoginListScreen />);
      await waitFor(() => expect(view.getByText('failed_to_load_servers')).toBeTruthy());
      expect(view.queryByText('server_relogin_no_servers')).toBeNull();
    });
  });
});
