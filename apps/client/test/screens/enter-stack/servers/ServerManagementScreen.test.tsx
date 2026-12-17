import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  GuestServerUrlAlreadySavedError,
  ServerUrlNotSecureError,
} from '@/src/services/servers/GuestServerService';
import ServerManagementScreen from '@/src/screens/enter-stack/servers/ServerManagementScreen';
import { withSilencedConsole } from '@/test/helpers/silenceConsole';

const mockT = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockNavigate = jest.fn();
const mockNavigation = { navigate: (...args: unknown[]) => mockNavigate(...args) };
const mockUseScreenHeader = jest.fn();
const mockDrizzle = {};
const mockGetAllServers = jest.fn();
const mockGetServerByUrl = jest.fn();
const mockGetAllGuests = jest.fn<Promise<{ id: string; url: string; createdAt?: Date }[]>, []>(() =>
  Promise.resolve([]),
);
const mockGetGuestByUrl = jest.fn();
const mockCreateGuest = jest.fn();
const mockDeleteGuest = jest.fn();
const mockGetConfig = jest.fn();
const mockAppAlert = jest.fn();
const mockApiGet = jest.fn();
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
  card: '#fafafa',
  border: '#cccccc',
  error: '#ff0000',
  onError: '#ffffff',
  accent: '#ff8800',
  onAccent: '#000000',
  notification: '#00aaff',
  onNotification: '#000000',
  shadow: '#000000',
};

jest.mock('react-i18next', () => ({
  useTranslation: () => mockI18n,
}));

jest.mock('@expo/vector-icons', () => {
  const { Text } = require('react-native');
  return {
    Ionicons: ({ name, size }: { name: string; size: number }) => (
      <Text testID={`icon-${name}-${size}`}>{`${name}-${size}`}</Text>
    ),
  };
});

const mockIsFocused = { value: true };

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => mockNavigation,
    useIsFocused: () => mockIsFocused.value,
    useFocusEffect: (callback: () => void | (() => void)) => {
      const focused = mockIsFocused.value;
      React.useEffect(() => (focused ? callback() : undefined), [focused, callback]);
    },
  };
});

jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: mockSetTheme, colors: mockColors }),
  };
});

jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (...args: unknown[]) => mockUseScreenHeader(...args),
}));

jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  useBackButtonHandler: () => {},
}));

jest.mock('@/src/db', () => ({
  useDrizzle: () => mockDrizzle,
}));

const mockUserSettings = { allowCommunityServers: false };
jest.mock('@/src/state/app/userSettingsStore', () => ({
  useUserSettingsStore: (selector?: (state: unknown) => unknown) =>
    typeof selector === 'function' ? selector(mockUserSettings) : mockUserSettings,
}));

// The hosted web client talks to the one server that serves it; the official server is then that origin.
const mockFlavor = { hosted: false };
const mockNeedingReLogin: { current: { id: string }[] } = { current: [] };
jest.mock('@/src/screens/enter-stack/servers/useServersNeedingReLogin', () => ({
  useServersNeedingReLogin: () => mockNeedingReLogin.current,
}));

jest.mock('@/src/utils/platform/clientFlavor', () => ({
  ...jest.requireActual('@/src/utils/platform/clientFlavor'),
  isHostedByApi: () => mockFlavor.hosted,
}));
jest.mock('@/src/services/auth/browserCookieSession', () => ({
  ...jest.requireActual('@/src/services/auth/browserCookieSession'),
  hostedApiOrigin: () => 'https://hosted.example',
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
    getServerByUrl: (...args: unknown[]) => mockGetServerByUrl(...args),
  }),
  ServerUrlNotSecureError: class ServerUrlNotSecureError extends Error {},
}));

jest.mock('@/src/services/servers/GuestServerService', () => ({
  createGuestServerService: () => ({
    getAllGuestServers: () => mockGetAllGuests(),
    getGuestServerByUrl: (...args: unknown[]) => mockGetGuestByUrl(...args),
    createGuestServer: (...args: unknown[]) => mockCreateGuest(...args),
    deleteGuestServer: (...args: unknown[]) => mockDeleteGuest(...args),
  }),
  GuestServerUrlAlreadySavedError: class GuestServerUrlAlreadySavedError extends Error {},
  ServerUrlNotSecureError: class ServerUrlNotSecureError extends Error {},
}));

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: { getConfig: (...args: unknown[]) => mockGetConfig(...args) },
}));

jest.mock('@/src/state/ui/AppAlert', () => ({
  AppAlert: { alert: (...args: unknown[]) => mockAppAlert(...args) },
}));

jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  default: { get: (...args: unknown[]) => mockApiGet(...args) },
  apiUrl: (base: string, path: string) => `${base}${path}`,
  isOfflineError: () => false,
}));

const online = {
  id: 'srv-1',
  name: 'Main',
  url: 'https://a.example',
  userName: 'alice',
  tag: 'alice',
  lastSyncDate: new Date('2026-01-02T03:04:05.000Z'),
};
const offline = {
  id: 'srv-2',
  name: 'Backup',
  url: 'https://b.example',
  userName: 'bob',
  tag: null,
  lastSyncDate: null,
};

describe('ServerManagementScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused.value = true;
    mockUserSettings.allowCommunityServers = false;
    mockFlavor.hosted = false;
    mockNeedingReLogin.current = [];
    mockGetAllServers.mockResolvedValue([online, offline]);
    mockApiGet.mockImplementation((url: string) =>
      String(url).startsWith('https://a.example')
        ? Promise.resolve({ status: 200, data: { version: '1.2.3' } })
        : Promise.reject(new Error('unreachable')),
    );
  });

  afterEach(async () => {
    await cleanup();
  });

  it('lists every server with where it is, who the user is there, and its tag', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.getByText('Backup')).toBeTruthy();
    expect(view.getByText('https://a.example')).toBeTruthy();
    expect(view.getByText(/server_user_label:{"name":"alice"}.*@alice/)).toBeTruthy();
    expect(view.getByText(/server_user_label:{"name":"bob"}.*no_tag_set/)).toBeTruthy();
    expect(view.getByText(/last_sync/)).toBeTruthy();
  });

  it('puts the re-login on the row whose session expired, and it opens that server’s form', async () => {
    mockNeedingReLogin.current = [online];
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.queryByTestId('server-relogin-button-srv-2')).toBeNull();
    await fireEvent.press(view.getByTestId('server-relogin-button-srv-1'));

    expect(mockNavigate).toHaveBeenCalledWith('ServerReLogin', { serverId: 'srv-1' });
    expect(mockNavigate).not.toHaveBeenCalledWith('ServerDetail', { serverId: 'srv-1' });
  });

  it('pings each of them, and says in words which answer', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(2));
    expect(mockApiGet).toHaveBeenCalledWith(
      'https://a.example/kerescheck',
      expect.objectContaining({ timeout: 5000 }),
    );
    await view.findByText(/server_status_online.*server_api_version:{"version":"1.2.3"}/);
    await view.findByText('server_status_offline');
  });

  it('has no buttons of its own on a server: it only opens it', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.queryByTestId('icon-trash-outline-24')).toBeNull();
    expect(view.queryByTestId('icon-key-outline-24')).toBeNull();
    expect(view.queryByTestId('icon-person-circle-outline-24')).toBeNull();
    await fireEvent.press(view.getByLabelText('Backup'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerDetail', { serverId: 'srv-2' });
  });

  it('registers a new server from the header action', async () => {
    mockUserSettings.allowCommunityServers = true;
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    const header = mockUseScreenHeader.mock.calls[0][0] as {
      actions: { onPress: () => void }[];
    };
    header.actions[0].onPress();

    expect(mockNavigate).toHaveBeenCalledWith('ServerRegistration', {});
  });

  it('shows the error and empty states', async () => {
    await withSilencedConsole(['error'], async () => {
      mockGetAllServers.mockRejectedValueOnce(new Error('db down'));
      const failed = await render(<ServerManagementScreen />);
      await failed.findByText('failed_to_load_servers');

      mockGetAllServers.mockResolvedValue([]);
      const empty = await render(<ServerManagementScreen />);
      // No server saved: the invitation to the official server stands where the list would be.
      await empty.findByTestId('default-server-card');
    });
  });

  it('survives losing and regaining focus without a re-render loop', async () => {
    // Switching drawer menus flips `isFocused` while the screen stays mounted. The loader
    // callback is kept in state for the render-phase comparison, so storing it unwrapped
    // would invoke it as a state updater on every toggle and loop into "Too many re-renders".
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const callsAfterMount = mockGetAllServers.mock.calls.length;

    mockIsFocused.value = false;
    await act(async () => {
      await view.rerender(<ServerManagementScreen />);
    });
    expect(mockGetAllServers.mock.calls.length).toBe(callsAfterMount);

    mockIsFocused.value = true;
    await act(async () => {
      await view.rerender(<ServerManagementScreen />);
    });
    await view.findByText('Main');
    expect(mockGetAllServers.mock.calls.length).toBe(callsAfterMount + 1);
  });

  it('keeps what it knew about a server while asking again, instead of blinking back to checking', async () => {
    jest.useFakeTimers();
    try {
      const view = await render(<ServerManagementScreen />);
      await view.findByText(/server_status_online/);

      // Hold the next answer back: during the wait the old status must still be there.
      let release: (value: unknown) => void = () => {};
      mockApiGet.mockImplementation(() => new Promise((resolve) => (release = resolve)));
      await act(async () => {
        jest.advanceTimersByTime(7000);
      });
      expect(view.queryByText('server_status_checking')).toBeNull();
      expect(view.getByText(/server_status_online/)).toBeTruthy();

      await act(async () => {
        release({ status: 200, data: { version: '1.2.4' } });
      });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ServerManagementScreen: the official server and adding by address', () => {
  const official = {
    id: 'srv-0',
    name: 'Keres',
    url: 'https://keres.me',
    userName: 'ana',
    tag: 'ana',
    lastSyncDate: null,
  };

  /** The actions the screen last asked its header for. */
  const lastHeaderActions = () => {
    const calls = mockUseScreenHeader.mock.calls;
    return (
      calls[calls.length - 1][0] as {
        actions: { id: string; label: string; onPress: () => void }[];
      }
    ).actions;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused.value = true;
    mockUserSettings.allowCommunityServers = false;
    mockFlavor.hosted = false;
    mockApiGet.mockResolvedValue({ status: 200, data: { version: '1.2.3' } });
  });

  afterEach(async () => {
    await cleanup();
  });

  it('invites to the official server when none is saved, and the card leads to signing in there', async () => {
    mockGetAllServers.mockResolvedValue([]);
    const view = await render(<ServerManagementScreen />);

    await view.findByTestId('default-server-card');
    expect(view.getByText('default_server_title')).toBeTruthy();
    expect(view.getByText('https://keres.me')).toBeTruthy();
    expect(view.queryByTestId('other-servers-title')).toBeNull();

    await fireEvent.press(view.getByTestId('default-server-cta'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerRegistration', {
      address: 'https://keres.me',
    });
  });

  it('keeps the invitation while the setting is off, and lists a community server already saved under other servers', async () => {
    mockGetAllServers.mockResolvedValue([online]);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.getByTestId('default-server-card')).toBeTruthy();
    expect(view.getByTestId('other-servers-title')).toBeTruthy();
    expect(view.queryByTestId('add-server-by-url')).toBeNull();
    expect(lastHeaderActions()).toEqual([]);
  });

  it.each(['https://keres.me', 'https://keres.me/', 'https://KERES.me:443'])(
    'shows the official server at the top, in place of the card, when it is saved as %s',
    async (url) => {
      mockGetAllServers.mockResolvedValue([{ ...official, url }]);
      const view = await render(<ServerManagementScreen />);

      await view.findByText('Keres');
      expect(view.queryByTestId('default-server-card')).toBeNull();
      expect(view.queryByTestId('other-servers-title')).toBeNull();
    },
  );

  it('keeps the official server at the top and the other saved servers under their title', async () => {
    mockGetAllServers.mockResolvedValue([online, official]);
    const view = await render(<ServerManagementScreen />);

    await view.findByText('Keres');
    expect(view.getByText('Main')).toBeTruthy();
    expect(view.getByTestId('other-servers-title')).toBeTruthy();
    expect(view.queryByTestId('default-server-card')).toBeNull();
  });

  it('offers adding a server by address from the header and the footer only while the setting is on', async () => {
    mockUserSettings.allowCommunityServers = true;
    mockGetAllServers.mockResolvedValue([official]);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Keres');

    expect(lastHeaderActions()).toEqual([
      expect.objectContaining({ id: 'action-0', label: 'add_server_by_url' }),
    ]);
    await fireEvent.press(view.getByTestId('add-server-by-url'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerRegistration', {});
    // Below the visited-servers section, with a margin of its own: the two buttons never touch.
    expect(StyleSheet.flatten(view.getByTestId('add-server-by-url').props.style)).toEqual(
      expect.objectContaining({ marginTop: 10 }),
    );

    mockNavigate.mockClear();
    lastHeaderActions()[0].onPress();
    expect(mockNavigate).toHaveBeenCalledWith('ServerRegistration', {});
  });

  it('offers no adding by address on the hosted web client, even with the setting on', async () => {
    mockUserSettings.allowCommunityServers = true;
    mockFlavor.hosted = true;
    mockGetAllServers.mockResolvedValue([]);
    const view = await render(<ServerManagementScreen />);

    await view.findByTestId('default-server-card');
    expect(view.getByText('default_server_title_hosted')).toBeTruthy();
    expect(view.getByText('https://hosted.example')).toBeTruthy();
    expect(view.queryByTestId('add-server-by-url')).toBeNull();
    expect(lastHeaderActions()).toEqual([]);
  });

  it.each(['https://keres.me', 'https://keres.me/', 'https://KERES.me:443'])(
    'badges only the official server when it is saved as %s',
    async (url) => {
      mockGetAllServers.mockResolvedValue([online, { ...official, url }]);
      const view = await render(<ServerManagementScreen />);

      await view.findByText('Keres');
      expect(view.getAllByTestId('server-badge')).toHaveLength(1);
      expect(within(view.getByLabelText('Keres')).getByText('default_server_badge')).toBeTruthy();
      expect(within(view.getByLabelText('Main')).queryByTestId('server-badge')).toBeNull();
    },
  );

  it('shows no badge while the official server is only invited, not saved', async () => {
    mockGetAllServers.mockResolvedValue([online]);
    const view = await render(<ServerManagementScreen />);

    await view.findByTestId('default-server-card');
    expect(view.queryByTestId('server-badge')).toBeNull();
  });

  it('labels the saved default server of the hosted client as this server', async () => {
    mockFlavor.hosted = true;
    mockGetAllServers.mockResolvedValue([{ ...official, url: 'https://hosted.example' }]);
    const view = await render(<ServerManagementScreen />);

    await view.findByText('Keres');
    expect(
      within(view.getByLabelText('Keres')).getByText('default_server_title_hosted'),
    ).toBeTruthy();
    expect(view.queryByText('default_server_badge')).toBeNull();
  });
});

describe('ServerManagementScreen: which server has news', () => {
  const { useUnseenMessagesStore } = require('@/src/state/ui/unseenMessagesStore');

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused.value = true;
    mockGetAllServers.mockResolvedValue([online, offline]);
    mockApiGet.mockResolvedValue({ status: 200, data: { version: '1.2.3' } });
    useUnseenMessagesStore.getState().reset();
  });

  afterEach(async () => {
    await cleanup();
    await act(async () => {
      useUnseenMessagesStore.setState({ unseen: {} });
    });
  });

  it('marks the server whose administrators wrote, and no other', async () => {
    await act(async () => {
      useUnseenMessagesStore.setState({ unseen: { 'srv-2|admin': '09' } });
    });
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Backup');

    expect(view.getAllByTestId('server-unseen-admin')).toHaveLength(1);
    expect(view.getByLabelText(/Backup.*messages_unseen_admin_on/)).toBeTruthy();
    expect(view.queryByLabelText(/Main.*messages_unseen_admin_on/)).toBeNull();
  });

  it('marks nothing for the messages of friends', async () => {
    await act(async () => {
      useUnseenMessagesStore.setState({ unseen: { 'srv-1|u1': '09' } });
    });
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.queryByTestId('server-unseen-admin')).toBeNull();
  });
});

describe('ServerManagementScreen: servers only visited', () => {
  const visited = { id: 'guest-1', url: 'https://visit.example', createdAt: new Date() };
  const newlyVisited = { id: 'guest-2', url: 'https://new.example', createdAt: new Date() };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused.value = true;
    mockUserSettings.allowCommunityServers = true;
    mockFlavor.hosted = false;
    mockGetAllServers.mockResolvedValue([online]);
    mockGetServerByUrl.mockResolvedValue(undefined);
    mockGetAllGuests.mockResolvedValue([visited]);
    mockGetGuestByUrl.mockResolvedValue(undefined);
    mockCreateGuest.mockResolvedValue(newlyVisited);
    mockDeleteGuest.mockResolvedValue(undefined);
    mockGetConfig.mockResolvedValue({ showcaseEnabled: true });
    mockApiGet.mockResolvedValue({ status: 200, data: { version: '1.2.3' } });
  });

  afterEach(async () => {
    await cleanup();
  });

  async function openAddForm(view: Awaited<ReturnType<typeof render>>) {
    await fireEvent.press(view.getByTestId('add-guest-server'));
    return view.getByTestId('guest-server-url-input');
  }

  it('lists a visited server under its title, badged as a visit, and offers to add one', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    expect(view.getByTestId('guest-servers-title')).toBeTruthy();
    const row = within(view.getByTestId('guest-server-guest-1'));
    expect(row.getByText('guest_server_badge')).toBeTruthy();
    expect(row.getAllByText('https://visit.example')).toHaveLength(2);

    const input = await openAddForm(view);
    expect(input.props.placeholder).toBe('guest_server_url_placeholder');
    // No focus border on this field, and a few px clear of the sides: it spans the footer's
    // width, where the border would read cut off at the edges.
    await fireEvent(input, 'focus');
    expect(StyleSheet.flatten(view.getByTestId('guest-server-url-input').props.style)).toEqual(
      expect.objectContaining({
        borderColor: mockColors.border,
        marginHorizontal: 4,
        width: 'auto',
      }),
    );
  });

  it('saves a visit from a showcase link, after asking whether its site is on', async () => {
    mockGetAllGuests.mockResolvedValueOnce([]).mockResolvedValue([newlyVisited]);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example/showcase/story/S1');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(mockGetConfig).toHaveBeenCalledWith({ kind: 'guest', origin: 'https://new.example' });
    expect(mockCreateGuest).toHaveBeenCalledWith('https://new.example');
    await view.findByTestId('guest-server-guest-2');
    expect(view.queryByTestId('guest-server-url-input')).toBeNull();
  });

  it('saves nothing when the server cannot be reached, and says so in place', async () => {
    mockGetConfig.mockResolvedValue(null);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://down.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByTestId('guest-server-error')).toBeTruthy();
    expect(view.getByText(/showcase_link_unreachable:/)).toBeTruthy();
    expect(mockCreateGuest).not.toHaveBeenCalled();
  });

  it('saves nothing when the server has no public site, and says so in place', async () => {
    mockGetConfig.mockResolvedValue({ showcaseEnabled: false });
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://off.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByTestId('guest-server-error')).toBeTruthy();
    expect(mockCreateGuest).not.toHaveBeenCalled();
  });

  it('refuses an address that is already an own server, without probing it', async () => {
    mockGetServerByUrl.mockResolvedValue(online);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://a.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByText('server_url_already_registered')).toBeTruthy();
    expect(mockGetConfig).not.toHaveBeenCalled();
    expect(mockCreateGuest).not.toHaveBeenCalled();
  });

  it('removes a visit only after confirming, and forgets just that address', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('guest-server-remove-guest-1'));

    expect(mockAppAlert).toHaveBeenCalledWith(
      'guest_server_remove_title',
      expect.stringContaining('guest_server_remove_message'),
      expect.anything(),
    );
    const buttons = mockAppAlert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    expect(buttons.map(({ text }) => text)).toEqual(['cancel', 'remove']);
    await act(async () => {
      buttons[1].onPress?.();
    });
    expect(mockDeleteGuest).toHaveBeenCalledWith('guest-1');
  });

  it('says the address is already saved when saving loses the race to it', async () => {
    mockCreateGuest.mockRejectedValue(new GuestServerUrlAlreadySavedError('https://new.example'));
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByText('server_url_already_registered')).toBeTruthy();
  });

  it('says the address must be secure when the service refuses it', async () => {
    mockCreateGuest.mockRejectedValue(new ServerUrlNotSecureError());
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByText('server_url_must_be_https')).toBeTruthy();
  });

  it('says saving failed when the service fails to save', async () => {
    mockCreateGuest.mockRejectedValue(new Error('db down'));
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example');
    await withSilencedConsole(['error'], async () => {
      await fireEvent.press(view.getByTestId('guest-server-save'));
      expect(await view.findByText('failed_to_save_server')).toBeTruthy();
    });
  });

  it('says saving failed when asking first fails, and keeps the form open', async () => {
    mockGetGuestByUrl.mockRejectedValueOnce(new Error('db down'));
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example');
    await fireEvent.press(view.getByTestId('guest-server-save'));

    expect(await view.findByText('failed_to_save_server')).toBeTruthy();
    expect(view.getByTestId('guest-server-url-input')).toBeTruthy();
    expect(mockCreateGuest).not.toHaveBeenCalled();
  });

  it('closes the form without saving when cancelled', async () => {
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);
    await fireEvent.changeText(input, 'https://new.example');

    await fireEvent.press(view.getByTestId('guest-server-cancel-add'));

    expect(view.queryByTestId('guest-server-url-input')).toBeNull();
    expect(mockCreateGuest).not.toHaveBeenCalled();
  });

  it('saves from the submit key of the field', async () => {
    mockGetAllGuests.mockResolvedValueOnce([]).mockResolvedValue([newlyVisited]);
    const view = await render(<ServerManagementScreen />);
    await view.findByText('Main');
    const input = await openAddForm(view);

    await fireEvent.changeText(input, 'https://new.example');
    await fireEvent(input, 'submitEditing');

    expect(mockCreateGuest).toHaveBeenCalledWith('https://new.example');
    await view.findByTestId('guest-server-guest-2');
  });

  it('still lists the own servers when reading the visits fails', async () => {
    mockGetAllGuests.mockRejectedValueOnce(new Error('db down'));
    await withSilencedConsole(['error'], async () => {
      const view = await render(<ServerManagementScreen />);
      await view.findByText('Main');
      expect(view.queryByTestId('guest-servers-title')).toBeNull();
      expect(view.getByTestId('add-guest-server')).toBeTruthy();
    });
  });
});
