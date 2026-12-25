import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import ServerDetailScreen from '@/src/screens/enter-stack/servers/ServerDetailScreen';
import { AccountDeletionCleanupError } from '@/src/services/account/DeleteAccountService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { withSilencedConsole } from '@/test/helpers/silenceConsole';

const mockT = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockAlert = jest.fn();
const mockGoBack = jest.fn();
const mockNavigate = jest.fn();
const mockParentNavigate = jest.fn();
const mockNavigation = {
  getParent: () => ({ navigate: (...args: unknown[]) => mockParentNavigate(...args) }),
  goBack: (...args: unknown[]) => mockGoBack(...args),
  navigate: (...args: unknown[]) => mockNavigate(...args),
};
const mockRoute = { params: { serverId: 'srv-1' } };
const mockUseScreenHeader = jest.fn();
const mockDrizzle = {};
const mockGetAllServers = jest.fn();
const mockGetOwnedStories = jest.fn();
const mockUpdateServer = jest.fn();
const mockDeleteServer = jest.fn();
const mockUpdateOwnTag = jest.fn();
const mockGetOwnProfile = jest.fn();
const mockDeleteServerAccount = jest.fn();
const mockExportAccountData = jest.fn();
const mockApiGet = jest.fn();
const mockAuthedGet = jest.fn();
const mockAuthedPost = jest.fn();
const mockPaymentOverview = jest.fn();
const mockAccountPlan = jest.fn();
const mockStoryUsage = jest.fn();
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

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  useIsFocused: () => true,
}));

jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  return {
    ...actual,
    useTheme: () => ({ isDarkMode: false, setTheme: jest.fn(), colors: mockColors }),
  };
});

jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (...args: unknown[]) => mockUseScreenHeader(...args),
}));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
jest.mock('@/src/hooks/forms/useFormScrollBottomPadding', () => ({
  useFormScrollBottomPadding: () => 20,
}));
jest.mock('@/src/db', () => ({ useDrizzle: () => mockDrizzle }));
jest.mock('@/src/screens/enter-stack/servers/usePaymentOverview', () => ({
  usePaymentOverview: (...args: unknown[]) => mockPaymentOverview(...args),
}));
jest.mock('@/src/screens/enter-stack/servers/useAccountPlan', () => ({
  useAccountPlan: (...args: unknown[]) => mockAccountPlan(...args),
}));
jest.mock('@/src/screens/enter-stack/servers/useServerStoryUsage', () => ({
  useServerStoryUsage: (...args: unknown[]) => mockStoryUsage(...args),
}));
const mockFetchAgeInfo = jest.fn();
const mockFetchVerificationStatus = jest.fn();
jest.mock('@/src/services/api/AgeVerificationApiService', () => ({
  __esModule: true,
  fetchAgeVerificationInfo: (...args: unknown[]) => mockFetchAgeInfo(...args),
  fetchVerificationStatus: (...args: unknown[]) => mockFetchVerificationStatus(...args),
}));
jest.mock('@/src/state/ui/AppAlert', () => ({
  AppAlert: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

jest.mock('@/src/services/servers/ServerService', () => {
  class ServerHasOwnedStoriesError extends Error {
    ownedStories: { title: string }[];
    constructor(ownedStories: { title: string }[]) {
      super('has owned stories');
      this.ownedStories = ownedStories;
    }
  }
  return {
    ServerHasOwnedStoriesError,
    createServerService: () => ({
      getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
      getOwnedStories: (...args: unknown[]) => mockGetOwnedStories(...args),
      updateServer: (...args: unknown[]) => mockUpdateServer(...args),
      deleteServer: (...args: unknown[]) => mockDeleteServer(...args),
    }),
  };
});

jest.mock('@/src/services/account/DeleteAccountService', () => {
  class AccountDeletionCleanupError extends Error {}
  return {
    AccountDeletionCleanupError,
    deleteServerAccount: (...args: unknown[]) => mockDeleteServerAccount(...args),
  };
});

jest.mock('@/src/services/account/AccountDataExportService', () => ({
  __esModule: true,
  exportAccountData: (...args: unknown[]) => mockExportAccountData(...args),
}));

jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  default: { get: (...args: unknown[]) => mockApiGet(...args) },
  apiUrl: (base: string, path: string) => `${base}${path}`,
  isOfflineError: (err: unknown) => !!(err as { isOffline?: boolean } | null)?.isOffline,
  createKeresAxiosInstance: () => ({
    get: (...args: unknown[]) => mockAuthedGet(...args),
    post: (...args: unknown[]) => mockAuthedPost(...args),
    setTokenProvider: jest.fn(),
    setActiveServer: jest.fn(),
  }),
}));

jest.mock('@/src/services/api/UserApiService', () => ({
  userApiService: {
    updateOwnTag: (...args: unknown[]) => mockUpdateOwnTag(...args),
    getOwnProfile: (...args: unknown[]) => mockGetOwnProfile(...args),
  },
}));

jest.mock('@/src/components/common/inputs/TextInput/TextInput', () => {
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => <TextInput testID="tag-input" {...props} />,
  };
});

const server = {
  id: 'srv-1',
  idUser: 'me-on-server',
  name: 'Main',
  url: 'https://a.example',
  userName: 'alice',
  tag: 'alice',
  lastSyncDate: new Date('2026-01-02T03:04:05.000Z'),
};

type AlertButton = { text: string; onPress?: () => void | Promise<void> };

function alertButtons(callIndex = 0): AlertButton[] {
  return mockAlert.mock.calls[callIndex][2] as AlertButton[];
}

describe('ServerDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute.params = { serverId: 'srv-1' };
    mockPaymentOverview.mockReturnValue({ overview: null, loading: false, reload: jest.fn() });
    mockAccountPlan.mockReturnValue({ plan: null, reload: jest.fn() });
    mockStoryUsage.mockReturnValue({ stories: [] });
    // A server that answers without saying anything about age, unless a test says so.
    mockFetchAgeInfo.mockResolvedValue(null);
    // An account that is through its age check, unless a test says otherwise.
    mockFetchVerificationStatus.mockResolvedValue({ status: 'not_required' });
    mockGetAllServers.mockResolvedValue([server, { ...server, id: 'srv-2', name: 'Other' }]);
    mockApiGet.mockResolvedValue({ status: 200, data: { version: '1.2.3' } });
    // A server predating the legal routes: no status, so no re-agreement is ever asked.
    mockAuthedGet.mockResolvedValue({ status: 404, data: null });
    mockAuthedPost.mockResolvedValue({ status: 200, data: null });
    mockGetOwnedStories.mockResolvedValue([]);
    mockDeleteServer.mockResolvedValue(undefined);
    mockUpdateServer.mockResolvedValue(undefined);
    mockUpdateOwnTag.mockResolvedValue({ tag: 'newtag' });
    mockGetOwnProfile.mockResolvedValue({ avatarColor: '#abcdef', avatarIcon: 'ion:star' });
    mockDeleteServerAccount.mockResolvedValue(undefined);
    mockExportAccountData.mockResolvedValue({ delivered: true, fileName: 'main-my-data.json' });
    useUserSettingsStore.setState({ userId: 'local-me' });
  });

  afterEach(async () => {
    await cleanup();
  });

  it('shows the server with where it is, who the user is, its tag, version and status', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    expect(view.getByText('https://a.example')).toBeTruthy();
    expect(view.getByText('alice')).toBeTruthy();
    expect(view.getByText('@alice')).toBeTruthy();
    await view.findByText(/server_status_online/);
    await waitFor(() => expect(view.getByText('1.2.3')).toBeTruthy());
    expect(view.getByText('last_sync')).toBeTruthy();
    // It follows this server only.
    expect(view.queryByText('Other')).toBeNull();
    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockUseScreenHeader.mock.calls.at(-1)![0].title).toBe('Main');
  });

  it('calls the official server by its translated name, in the header and on the page, not by its address', async () => {
    mockGetAllServers.mockResolvedValue([
      { ...server, name: 'https://keres.me', url: 'https://keres.me' },
    ]);

    const view = await render(<ServerDetailScreen />);
    await view.findByText('official_server_name');

    // The address is still said, once, under it.
    expect(view.getAllByText('https://keres.me')).toHaveLength(1);
    expect(mockUseScreenHeader.mock.calls.at(-1)![0].title).toBe('official_server_name');
  });

  it('puts the actions that take the account or the server away last, the server itself at the very end', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByTestId('server-action-connection');

    const order = view.getAllByTestId(/^server-action-/).map((node) => node.props.testID as string);
    expect(order.at(-1)).toBe('server-action-delete');
    expect(order.at(-2)).toBe('server-action-delete-account');
    // Connection settings are something to reach, not something to risk: before the data and the deletions.
    expect(order.indexOf('server-action-connection')).toBeLessThan(
      order.indexOf('server-action-export-data'),
    );
  });

  it('says so when the server never synchronised, and when it does not answer', async () => {
    mockGetAllServers.mockResolvedValue([{ ...server, lastSyncDate: null, tag: null }]);
    mockApiGet.mockRejectedValue(new Error('down'));

    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    expect(view.getByText('server_never_synced')).toBeTruthy();
    expect(view.getByText('no_tag_set')).toBeTruthy();
    await view.findByText('server_status_offline');
    expect(view.queryByText('server_api_version_field')).toBeNull();
    // Offline, the user's own avatar is not asked for.
    expect(mockGetOwnProfile).not.toHaveBeenCalled();
  });

  it("reads the user's own avatar once the server answers, and lives without it", async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');
    await waitFor(() => expect(mockGetOwnProfile).toHaveBeenCalledTimes(1));
    expect(mockGetOwnProfile).toHaveBeenCalledWith(expect.objectContaining({ id: 'srv-1' }));
  });

  it('lives without the avatar when it cannot be read', async () => {
    mockGetOwnProfile.mockRejectedValue(new Error('no profile'));

    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');
    await waitFor(() => expect(mockGetOwnProfile).toHaveBeenCalled());

    expect(view.getByText('Main')).toBeTruthy();
  });

  it('opens profile, author page, password and connection from their own rows', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-profile'));
    expect(mockNavigate).toHaveBeenCalledWith('MyProfile', { serverId: 'srv-1' });
    await fireEvent.press(view.getByTestId('server-action-author-page'));
    expect(mockNavigate).toHaveBeenCalledWith('PublicProfile', { serverId: 'srv-1' });
    await fireEvent.press(view.getByTestId('server-action-password'));
    expect(mockNavigate).toHaveBeenCalledWith('ChangePassword', { serverId: 'srv-1' });
    await fireEvent.press(view.getByTestId('server-action-connection'));
    expect(mockNavigate).toHaveBeenCalledWith('ServerRegistration', { serverId: 'srv-1' });
  });

  it('opens the showcase from its row, at the aggregated lists', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-showcase'));

    expect(mockParentNavigate).toHaveBeenCalledWith('ShowcaseDrawer', {
      screen: 'ShowcaseBrowse',
      params: { tab: 'stories' },
      initial: false,
    });
  });

  it('reads the agreed server terms from the local copy, offline', async () => {
    mockGetAllServers.mockResolvedValue([
      {
        ...server,
        tosText: 'Rules\nBe kind.',
        tosVersion: '3',
        tosAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ]);
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-terms'));
    await view.findByTestId('server-terms-modal-scroll');
    // The saved copy is what shows, at once; a server that does not answer the re-read changes nothing.
    expect(view.getByText(/Be kind/)).toBeTruthy();
  });

  it('shows the same version in the language the app has now, when the server answers', async () => {
    mockGetAllServers.mockResolvedValue([
      {
        ...server,
        tosText: 'Rules\nBe kind.',
        tosVersion: '3',
        tosAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ]);
    mockApiGet.mockImplementation(async (url: unknown) =>
      String(url).endsWith('/keres-tos')
        ? {
            status: 200,
            data: {
              version: 3,
              updatedAt: '2026-10-13',
              en: [{ heading: 'Rules', paragraphs: ['Worded for today.'] }],
            },
          }
        : { status: 200, data: { version: '1.2.3' } },
    );
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-terms'));

    expect(await view.findByText(/Worded for today/)).toBeTruthy();
  });

  it('ignores a newer version when reading: that is for the agreement flow, not for reading', async () => {
    mockGetAllServers.mockResolvedValue([
      {
        ...server,
        tosText: 'Rules\nBe kind.',
        tosVersion: '3',
        tosAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ]);
    mockApiGet.mockImplementation(async (url: unknown) =>
      String(url).endsWith('/keres-tos')
        ? {
            status: 200,
            data: {
              version: 4,
              updatedAt: '2026-10-20',
              en: [{ heading: 'Rules', paragraphs: ['Brand new rules.'] }],
            },
          }
        : { status: 200, data: { version: '1.2.3' } },
    );
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-terms'));
    await view.findByTestId('server-terms-modal-scroll');
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.queryByText(/Brand new rules/)).toBeNull();
    expect(view.getByText(/Be kind/)).toBeTruthy();
  });

  it('hides the terms row when no copy was ever agreed to', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    expect(view.queryByTestId('server-action-terms')).toBeNull();
  });

  it('reads the agreed privacy copy from the local row, offline', async () => {
    mockGetAllServers.mockResolvedValue([
      {
        ...server,
        privacyText: 'Privacy\nWe keep little.',
        privacyVersion: '1',
        privacyAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ]);
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-privacy'));
    await view.findByTestId('server-privacy-modal-scroll');
    expect(view.getByText(/We keep little/)).toBeTruthy();
  });

  it("titles the privacy copy's header as privacy, not as terms, with its own version", async () => {
    mockGetAllServers.mockResolvedValue([
      {
        ...server,
        privacyText: 'Privacy\nWe keep little.',
        privacyVersion: '1',
        privacyAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ]);
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-privacy'));
    await view.findByTestId('server-privacy-modal-scroll');

    expect(view.getByText(/^server_privacy_version:\{"version":"1"/)).toBeTruthy();
    expect(view.queryByText(/^server_terms_version:/)).toBeNull();
  });

  it('hides the privacy row when no copy was ever agreed to', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    expect(view.queryByTestId('server-action-privacy')).toBeNull();
    expect(view.queryByTestId('server-action-legal-update')).toBeNull();
  });

  it('keeps the server texts on this device when the account came from elsewhere and is up to date', async () => {
    mockAuthedGet.mockImplementation(async () => ({
      status: 200,
      data: { tos: { accepted: 3, current: 3 }, privacy: { accepted: 3, current: 3 } },
    }));
    mockApiGet.mockImplementation(async (url: unknown) =>
      String(url).endsWith('/keres-tos') || String(url).endsWith('/keres-privacy')
        ? {
            status: 200,
            data: {
              version: 3,
              updatedAt: '2026-10-13',
              en: [{ heading: 'H', paragraphs: ['Body.'] }],
            },
          }
        : { status: 200, data: { version: '1.2.3' } },
    );
    await render(<ServerDetailScreen />);

    await waitFor(() => expect(mockUpdateServer).toHaveBeenCalled());
    expect(mockUpdateServer).toHaveBeenCalledWith(
      'srv-1',
      expect.objectContaining({
        tosText: expect.stringContaining('Body.'),
        tosVersion: '3',
        privacyText: expect.stringContaining('Body.'),
        privacyVersion: '3',
      }),
    );
  });

  describe('legal updates', () => {
    // What the account agreed to, as the server reports it: accepting moves it forward,
    // the way the real route would.
    let acceptedTos = 1;
    const freshSections = [{ heading: 'Rules', paragraphs: ['New rules.'] }];

    beforeEach(() => {
      acceptedTos = 1;
      mockAuthedGet.mockImplementation(async () => ({
        status: 200,
        data: {
          tos: { accepted: acceptedTos, current: 2 },
          privacy: { accepted: 1, current: 1 },
        },
      }));
      mockAuthedPost.mockImplementation(async (_url: unknown, body: unknown) => {
        if ((body as { kind?: string }).kind === 'tos') acceptedTos = 2;
        return {
          status: 200,
          data: {
            tos: { accepted: acceptedTos, current: 2 },
            privacy: { accepted: 1, current: 1 },
          },
        };
      });
      mockApiGet.mockImplementation(async (url: unknown) =>
        String(url).endsWith('/keres-tos')
          ? {
              status: 200,
              data: { version: 2, updatedAt: '2026-10-11', en: freshSections },
            }
          : { status: 200, data: { version: '1.2.3' } },
      );
      mockGetAllServers.mockResolvedValue([
        {
          ...server,
          tosText: 'Rules\nOld.',
          tosVersion: '1',
          tosAcceptedAt: new Date('2026-10-01T10:00:00.000Z'),
        },
      ]);
    });

    it('asks to agree when the server terms moved on, and saves the new copy', async () => {
      const view = await render(<ServerDetailScreen />);
      await view.findByTestId('server-action-legal-update');

      await fireEvent.press(view.getByTestId('server-action-legal-update'));
      await view.findByTestId('server-legal-update-modal-scroll');
      // Agreement is gated on reading to the end, as at registration.
      await fireEvent.press(view.getByTestId('server-legal-update-modal-accept'));
      expect(mockAuthedPost).not.toHaveBeenCalled();

      await fireEvent(view.getByTestId('server-legal-update-modal-scroll'), 'onScroll', {
        nativeEvent: {
          contentSize: { height: 1000 },
          layoutMeasurement: { height: 200 },
          contentOffset: { y: 800 },
        },
      });
      await fireEvent.press(view.getByTestId('server-legal-update-modal-accept'));

      await waitFor(() =>
        expect(mockAuthedPost).toHaveBeenCalledWith(
          '/auth/terms-accept',
          { kind: 'tos' },
          expect.anything(),
        ),
      );
      expect(mockUpdateServer).toHaveBeenCalledWith(
        'srv-1',
        expect.objectContaining({
          tosText: 'Rules\nNew rules.',
          tosVersion: '2',
          tosAcceptedAt: expect.any(Date),
        }),
      );
      await waitFor(() => expect(view.queryByTestId('server-action-legal-update')).toBeNull());
    });

    it('says so when agreement cannot be recorded', async () => {
      mockAuthedPost.mockResolvedValue({ status: 500, data: null });
      const view = await render(<ServerDetailScreen />);
      await view.findByTestId('server-action-legal-update');

      await fireEvent.press(view.getByTestId('server-action-legal-update'));
      await view.findByTestId('server-legal-update-modal-scroll');
      await fireEvent(view.getByTestId('server-legal-update-modal-scroll'), 'onScroll', {
        nativeEvent: {
          contentSize: { height: 1000 },
          layoutMeasurement: { height: 200 },
          contentOffset: { y: 800 },
        },
      });
      await fireEvent.press(view.getByTestId('server-legal-update-modal-accept'));

      await waitFor(() =>
        expect(mockAlert).toHaveBeenCalledWith('error', 'server_legal_accept_failed'),
      );
      expect(mockUpdateServer).not.toHaveBeenCalled();
      expect(view.getByTestId('server-action-legal-update')).toBeTruthy();
    });
  });

  // Deleting the account and removing the server from this device is one operation (its service
  // has the tests); the screen's part is the alert it shows and where it takes the person.
  const confirmDeleteAccount = async (password: string) => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');
    await fireEvent.press(view.getByTestId('server-action-delete-account'));
    await fireEvent.changeText(view.getByTestId('delete-account-modal-password'), password);
    await fireEvent.press(view.getByTestId('delete-account-modal-confirm'));
    return view;
  };

  it('hands the account data to the person as a file, with no alert when it was delivered', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-export-data'));

    await waitFor(() => expect(mockExportAccountData).toHaveBeenCalledTimes(1));
    expect(mockExportAccountData).toHaveBeenCalledWith(expect.objectContaining({ id: 'srv-1' }));
    expect(mockAlert).not.toHaveBeenCalled();
  });

  it('says so when the data could not be fetched, and when the device cannot share the file', async () => {
    mockExportAccountData.mockRejectedValueOnce(new Error('boom'));
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-export-data'));
    await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', 'export_data_failed'));

    mockExportAccountData.mockResolvedValueOnce({ delivered: false, fileName: 'x.json' });
    await fireEvent.press(view.getByTestId('server-action-export-data'));
    await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', 'export_data_not_shared'));
  });

  it('deletes the account and the server with it, then goes back with the success alert', async () => {
    await confirmDeleteAccount('password123');

    await waitFor(() => expect(mockDeleteServerAccount).toHaveBeenCalledTimes(1));
    expect(mockDeleteServerAccount).toHaveBeenCalledWith(
      mockDrizzle,
      expect.objectContaining({ id: 'srv-1' }),
      'password123',
      'local-me',
    );
    expect(mockAlert).toHaveBeenCalledWith('success', 'delete_account_done');
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('says why deleting the account failed, and stays with the server', async () => {
    mockDeleteServerAccount.mockRejectedValue({ response: { status: 401 } });
    const view = await confirmDeleteAccount('wrong');

    await view.findByText('incorrect_current_password');
    expect(mockAlert).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('says the server is unreachable when the device is offline, and stays', async () => {
    mockDeleteServerAccount.mockRejectedValue({ isOffline: true });
    const view = await confirmDeleteAccount('password123');

    await view.findByText('server_unreachable');
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('says the account is gone but the removal is unfinished, and stays on this screen to finish it', async () => {
    mockDeleteServerAccount.mockRejectedValue(
      new AccountDeletionCleanupError(new Error('socket hang up')),
    );
    await confirmDeleteAccount('password123');

    await waitFor(() =>
      expect(mockAlert).toHaveBeenCalledWith('error', 'delete_account_cleanup_failed'),
    );
    expect(mockAlert).not.toHaveBeenCalledWith('success', expect.anything());
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it("opens the conversation with this server's administrators, in the same stack so back returns here", async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-messages'));

    expect(mockNavigate).toHaveBeenCalledWith('Conversation', { serverId: 'srv-1', peer: 'admin' });
  });

  describe('plan and payment', () => {
    /** Ahead of the real clock: whether a plan is shown as paid up depends on the date. */
    const PAID_UNTIL = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    const subscription = {
      tierId: 't1',
      tierName: 'Pro',
      interval: 'monthly',
      status: 'active',
      paidUntil: PAID_UNTIL,
      lastPaymentAt: null,
      amountCents: 1990,
      currency: 'BRL',
      cancelAtPeriodEnd: false,
      canCancelHere: true,
      autoRenews: true,
      complimentary: false,
    };
    const overview = (sub: unknown) => ({
      overview: { info: { enabled: true, subscription: sub }, plans: null },
      loading: false,
      reload: jest.fn(),
    });

    it('shows nothing about payments on a server that sells no plans, or while it is offline', async () => {
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.queryByTestId('plan-status-card')).toBeNull();
      expect(view.queryByTestId('server-action-plan')).toBeNull();
      expect(view.queryByText('server_plan_section')).toBeNull();
    });

    it('does not ask the payment hook while the server is offline', async () => {
      mockApiGet.mockRejectedValue(new Error('down'));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('server_status_offline');

      expect(mockPaymentOverview.mock.calls.at(-1)![1]).toBe(false);
    });

    it('asks the payment hook once the server answers', async () => {
      const view = await render(<ServerDetailScreen />);
      await view.findByText(/server_status_online/);

      await waitFor(() => expect(mockPaymentOverview.mock.calls.at(-1)![1]).toBe(true));
    });

    it("badges the way to the messages when this server's administrators wrote", async () => {
      const { useUnseenMessagesStore } = require('@/src/state/ui/unseenMessagesStore');
      await act(async () => {
        useUnseenMessagesStore.setState({ unseen: { 'srv-1|admin': '09' } });
      });
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.getByTestId('server-action-badge')).toBeTruthy();
      expect(view.getByLabelText(/server_action_messages\. messages_unseen_admin_on/)).toBeTruthy();

      await act(async () => {
        useUnseenMessagesStore.setState({ unseen: { 'srv-2|admin': '09', 'srv-1|u1': '09' } });
      });
      expect(view.queryByTestId('server-action-badge')).toBeNull();
      await act(async () => {
        useUnseenMessagesStore.setState({ unseen: {} });
      });
    });

    it('shows the plan with its dates, and the way to the plans, for a user with a paid plan', async () => {
      mockPaymentOverview.mockReturnValue(overview(subscription));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.getByText('server_plan_section')).toBeTruthy();
      expect(view.getByTestId('plan-status-card')).toBeTruthy();
      expect(view.getByText('payment_status_active')).toBeTruthy();
      expect(view.getByTestId('server-action-plan')).toBeTruthy();
    });

    it('offers the plans, with no card of dates, to a user on a free plan', async () => {
      mockPaymentOverview.mockReturnValue(overview(null));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.queryByTestId('plan-status-card')).toBeNull();
      expect(view.queryByText('server_plan_section')).toBeNull();
      expect(view.getByTestId('server-action-plan')).toBeTruthy();
    });

    it('says what the plan comes with, the free one included, with no need to open a story', async () => {
      mockAccountPlan.mockReturnValue({
        plan: {
          tierName: 'Free',
          isDefault: true,
          maxStories: 3,
          maxEntitiesPerStory: 200,
          maxEntitiesTotal: 500,
          maxPublicationsPerDay: null,
          maxPublishedArcs: 1,
          storiesUsed: 1,
          entitiesUsedTotal: 120,
        },
        reload: jest.fn(),
      });
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.getByText('server_plan_section')).toBeTruthy();
      expect(view.getByTestId('plan-limits-card')).toBeTruthy();
      expect(view.getByText('Free')).toBeTruthy();
      expect(view.getByText('plan_default_badge')).toBeTruthy();
      expect(view.getByText('plan_row_stories')).toBeTruthy();
      expect(view.getByText('3')).toBeTruthy();
      expect(view.getByText('plan_row_stories_used')).toBeTruthy();
      expect(view.getByText('plan_card_story_items_of:{"used":1,"limit":3}')).toBeTruthy();
      expect(view.getByText('plan_row_entities_used')).toBeTruthy();
      expect(view.getByText('plan_card_story_items_of:{"used":120,"limit":500}')).toBeTruthy();
      // No subscription behind it: no card of dates.
      expect(view.queryByTestId('plan-status-card')).toBeNull();
    });

    it('lists the own stories on this server with their counts against the per-story ceiling', async () => {
      mockAccountPlan.mockReturnValue({
        plan: {
          tierName: 'Free',
          isDefault: true,
          maxStories: 3,
          maxEntitiesPerStory: 200,
          maxEntitiesTotal: 500,
          maxPublicationsPerDay: null,
          maxPublishedArcs: 1,
          storiesUsed: 2,
          entitiesUsedTotal: 120,
        },
        reload: jest.fn(),
      });
      mockStoryUsage.mockReturnValue({
        stories: [
          { id: 'story-a', title: 'Alpha', total: 190 },
          { id: 'story-b', title: 'Beta', total: 12 },
        ],
      });
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.getByText('plan_card_story_usage_title')).toBeTruthy();
      expect(view.getByText('Alpha')).toBeTruthy();
      expect(view.getByText('plan_card_story_items_of:{"used":190,"limit":200}')).toBeTruthy();
      expect(view.getByText('plan_card_story_items_of:{"used":12,"limit":200}')).toBeTruthy();
      expect(mockStoryUsage).toHaveBeenCalledWith('srv-1', true);
    });

    it('shows no story list without a plan', async () => {
      mockStoryUsage.mockReturnValue({ stories: [{ id: 'story-a', title: 'Alpha', total: 3 }] });
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.queryByTestId('story-usage-card')).toBeNull();
    });

    it('shows no story list when there is no own story on this server', async () => {
      mockAccountPlan.mockReturnValue({
        plan: {
          tierName: 'Free',
          isDefault: true,
          maxStories: null,
          maxEntitiesPerStory: null,
          maxEntitiesTotal: null,
          maxPublicationsPerDay: null,
          maxPublishedArcs: null,
          storiesUsed: 0,
          entitiesUsedTotal: 0,
        },
        reload: jest.fn(),
      });
      mockStoryUsage.mockReturnValue({ stories: [] });
      const empty = await render(<ServerDetailScreen />);
      await empty.findByText('Main');
      expect(empty.queryByText('plan_card_story_usage_title')).toBeNull();
    });

    it('puts what a paid plan comes with above where it stands', async () => {
      mockPaymentOverview.mockReturnValue(overview(subscription));
      mockAccountPlan.mockReturnValue({
        plan: {
          tierName: 'Pro',
          isDefault: false,
          maxStories: null,
          maxEntitiesPerStory: null,
          maxEntitiesTotal: null,
          maxPublicationsPerDay: null,
          maxPublishedArcs: null,
          storiesUsed: 4,
          entitiesUsedTotal: 0,
        },
        reload: jest.fn(),
      });
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      expect(view.getByTestId('plan-limits-card')).toBeTruthy();
      expect(view.getByTestId('plan-status-card')).toBeTruthy();
      expect(view.getAllByText('news_quota_unlimited').length).toBeGreaterThan(0);
      expect(view.queryByText(/plan_row_stories_used/)).toBeNull();
    });

    it('opens the payment history of this server, next to the plans', async () => {
      mockPaymentOverview.mockReturnValue(overview(subscription));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      await fireEvent.press(view.getByTestId('server-action-payment-history'));

      expect(mockNavigate).toHaveBeenCalledWith('ServerPaymentHistory', { serverId: 'srv-1' });
    });

    it('opens the plans of this server in the same stack', async () => {
      mockPaymentOverview.mockReturnValue(overview(subscription));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      await fireEvent.press(view.getByTestId('server-action-plan'));

      expect(mockNavigate).toHaveBeenCalledWith('ServerPlan', { serverId: 'srv-1' });
    });
  });

  it('sends the tag in the shape it is stored: lowercase, spaces made underscores', async () => {
    mockUpdateOwnTag.mockResolvedValue({ tag: 'ana_maria' });
    const view = await render(<ServerDetailScreen />);
    await view.findByText('@alice');
    await fireEvent.press(view.getByText('@alice'));
    await fireEvent.changeText(view.getByTestId('tag-input'), '  @Ana Maria ');
    await fireEvent.press(view.getByLabelText('save'));

    await waitFor(() =>
      expect(mockUpdateOwnTag).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'srv-1' }),
        'ana_maria',
      ),
    );
    expect(mockUpdateServer).toHaveBeenCalledWith('srv-1', { tag: 'ana_maria' });
    await view.findByText('@ana_maria');
  });

  it('does not ask the server about a tag that cannot be one', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('@alice');
    await fireEvent.press(view.getByText('@alice'));
    await fireEvent.changeText(view.getByTestId('tag-input'), 'a!');
    await fireEvent.press(view.getByLabelText('save'));

    expect(mockUpdateOwnTag).not.toHaveBeenCalled();
    expect(mockAlert).toHaveBeenCalledWith('error', 'invalid_friend_id_format');
  });

  it('starts from the current tag, cancels, and ignores an unchanged one', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('@alice');
    await fireEvent.press(view.getByText('@alice'));
    expect(view.getByTestId('tag-input').props.value).toBe('alice');
    await fireEvent.press(view.getByLabelText('save'));
    expect(mockUpdateOwnTag).not.toHaveBeenCalled();
    await view.findByText('@alice');

    await fireEvent.press(view.getByText('@alice'));
    await fireEvent.press(view.getByLabelText('cancel'));
    await view.findByText('@alice');
    expect(mockUpdateOwnTag).not.toHaveBeenCalled();
  });

  it('maps tag save failures to specific messages', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('@alice');

    for (const [error, message] of [
      [{ isOffline: true }, 'server_unreachable'],
      [{ response: { status: 409 } }, 'tag_already_taken'],
      [{ response: { status: 400 } }, 'invalid_tag_format'],
      [new Error('boom'), 'failed_to_update_tag'],
    ] as const) {
      mockUpdateOwnTag.mockRejectedValueOnce(error);
      await fireEvent.press(view.getByText('@alice'));
      await fireEvent.changeText(view.getByTestId('tag-input'), 'taken');
      await fireEvent.press(view.getByLabelText('save'));
      await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', message));
      await fireEvent.press(view.getByLabelText('cancel'));
      await view.findByText('@alice');
    }
  });

  it('removes the server after confirmation, and leaves the screen', async () => {
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-delete'));
    await waitFor(() =>
      expect(mockAlert).toHaveBeenCalledWith(
        'delete_server_title',
        'delete_server_message',
        expect.any(Array),
        { cancelable: true },
      ),
    );
    const del = alertButtons(0).find((b) => b.text === 'delete');
    await act(async () => {
      await del?.onPress?.();
    });

    await waitFor(() => expect(mockDeleteServer).toHaveBeenCalledWith('srv-1'));
    expect(mockAlert).toHaveBeenCalledWith('success', 'server_deleted_successfully');
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('blocks removal while the server owns stories', async () => {
    mockGetOwnedStories.mockResolvedValue([{ title: 'Epic' }]);
    const view = await render(<ServerDetailScreen />);
    await view.findByText('Main');

    await fireEvent.press(view.getByTestId('server-action-delete'));

    await waitFor(() =>
      expect(mockAlert).toHaveBeenCalledWith(
        'cannot_delete_server_owned_stories_title',
        expect.stringContaining('cannot_delete_server_owned_stories_message'),
      ),
    );
    expect(mockDeleteServer).not.toHaveBeenCalled();
  });

  it('reports removal failures', async () => {
    await withSilencedConsole(['error'], async () => {
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');

      mockGetOwnedStories.mockRejectedValueOnce(new Error('db down'));
      await fireEvent.press(view.getByTestId('server-action-delete'));
      await waitFor(() =>
        expect(mockAlert).toHaveBeenCalledWith('error', 'failed_to_delete_server'),
      );

      const { ServerHasOwnedStoriesError } = jest.requireMock(
        '@/src/services/servers/ServerService',
      ) as {
        ServerHasOwnedStoriesError: new (s: { title: string }[]) => Error;
      };
      mockDeleteServer.mockRejectedValueOnce(new ServerHasOwnedStoriesError([{ title: 'Epic' }]));
      await fireEvent.press(view.getByTestId('server-action-delete'));
      await waitFor(() => expect(mockAlert.mock.calls.at(-1)![0]).toBe('delete_server_title'));
      const owned = alertButtons(mockAlert.mock.calls.length - 1).find((b) => b.text === 'delete');
      await act(async () => {
        await owned?.onPress?.();
      });
      await waitFor(() =>
        expect(mockAlert).toHaveBeenCalledWith(
          'cannot_delete_server_owned_stories_title',
          expect.stringContaining('Epic'),
        ),
      );

      mockDeleteServer.mockRejectedValueOnce(new Error('boom'));
      await fireEvent.press(view.getByTestId('server-action-delete'));
      await waitFor(() => expect(mockAlert.mock.calls.at(-1)![0]).toBe('delete_server_title'));
      const del = alertButtons(mockAlert.mock.calls.length - 1).find((b) => b.text === 'delete');
      await act(async () => {
        await del?.onPress?.();
      });
      await waitFor(() =>
        expect(mockAlert).toHaveBeenLastCalledWith('error', 'failed_to_delete_server'),
      );
      expect(mockGoBack).not.toHaveBeenCalled();
    });
  });

  it('says the server is gone when it is not registered any more, and goes back from it', async () => {
    mockRoute.params = { serverId: 'missing' };

    const view = await render(<ServerDetailScreen />);
    await view.findByText('server_not_found');

    expect(mockUseScreenHeader.mock.calls.at(-1)![0].title).toBe('server_detail_title');
  });

  it('shows the failure when the servers cannot be read', async () => {
    await withSilencedConsole(['error'], async () => {
      mockGetAllServers.mockRejectedValue(new Error('db down'));

      const view = await render(<ServerDetailScreen />);

      await view.findByText('failed_to_load_servers');
    });
  });

  describe('age verification line', () => {
    it('says a server that requires verification requires it for new accounts', async () => {
      mockFetchAgeInfo.mockResolvedValue({ mode: 'required', available: true });
      const view = await render(<ServerDetailScreen />);

      expect(await view.findByText('age_verification_title')).toBeTruthy();
      expect(await view.findByText('age_verification_method_required')).toBeTruthy();
      expect(view.queryByText('age_verification_method_manual')).toBeNull();
    });

    it('says a manual server has no automated check, so it never looks verified', async () => {
      mockFetchAgeInfo.mockResolvedValue({ mode: 'manual', available: false });
      const view = await render(<ServerDetailScreen />);

      expect(await view.findByText('age_verification_method_manual')).toBeTruthy();
      expect(view.queryByText('age_verification_method_required')).toBeNull();
    });

    it('says nothing about age when the server does not say', async () => {
      const view = await render(<ServerDetailScreen />);
      await view.findByText('Main');
      await waitFor(() => expect(mockFetchAgeInfo).toHaveBeenCalledWith('https://a.example'));

      expect(view.queryByText('age_verification_method_required')).toBeNull();
      expect(view.queryByText('age_verification_method_manual')).toBeNull();
    });

    it('does not ask an offline server about its age', async () => {
      mockApiGet.mockRejectedValue(new Error('down'));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('server_status_offline');

      expect(mockFetchAgeInfo).not.toHaveBeenCalled();
      expect(view.queryByText('age_verification_method_required')).toBeNull();
      expect(view.queryByText('age_verification_method_manual')).toBeNull();
    });
  });
  describe('the age standing of the account', () => {
    it('says the account is a verified adult, in the card with the other facts of the account', async () => {
      mockGetOwnProfile.mockResolvedValue({ isAdultVerified: true });
      const view = await render(<ServerDetailScreen />);

      await view.findByText('age_status_verified');
      expect(view.getByText('server_age_status_field')).toBeTruthy();
    });

    it('says the account is not verified when the server says so', async () => {
      mockGetOwnProfile.mockResolvedValue({ isAdultVerified: false });
      const view = await render(<ServerDetailScreen />);

      await view.findByText('age_status_unverified');
      expect(view.queryByText('age_status_verified')).toBeNull();
    });

    it('says where the check stands while it is not done, instead of "not verified"', async () => {
      mockGetOwnProfile.mockResolvedValue({ isAdultVerified: false });
      mockFetchVerificationStatus.mockResolvedValue({ status: 'pending' });
      const view = await render(<ServerDetailScreen />);

      await view.findByText('age_status_pending');
      expect(view.queryByText('age_status_unverified')).toBeNull();
    });

    it('claims nothing while the server has not answered', async () => {
      mockApiGet.mockRejectedValue(new Error('down'));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('server_status_offline');

      expect(view.queryByText('server_age_status_field')).toBeNull();
    });
  });

  describe('finishing the age verification', () => {
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    it.each(['pending', 'rejected', 'expired'])(
      'offers a way to finish the age check when the account is %s, and opens it',
      async (status) => {
        mockFetchVerificationStatus.mockResolvedValue({ status });
        const view = await render(<ServerDetailScreen />);

        const card = await view.findByTestId('server-action-verification');
        await fireEvent.press(card);

        expect(mockNavigate).toHaveBeenCalledWith('ServerVerification', { serverId: 'srv-1' });
      },
    );

    it.each(['approved', 'not_required'])(
      'offers nothing when the account is %s',
      async (status) => {
        mockFetchVerificationStatus.mockResolvedValue({ status });
        const view = await render(<ServerDetailScreen />);
        await waitFor(() => expect(mockFetchVerificationStatus).toHaveBeenCalled());
        await settle();

        expect(view.queryByTestId('server-action-verification')).toBeNull();
      },
    );

    it('does not ask an offline server, and offers nothing', async () => {
      mockApiGet.mockRejectedValue(new Error('down'));
      const view = await render(<ServerDetailScreen />);
      await view.findByText('server_status_offline');
      await settle();

      expect(mockFetchVerificationStatus).not.toHaveBeenCalled();
      expect(view.queryByTestId('server-action-verification')).toBeNull();
    });

    it('offers nothing when the server cannot say (an older server has no such route)', async () => {
      mockFetchVerificationStatus.mockRejectedValue(new Error('not found'));
      const view = await render(<ServerDetailScreen />);
      await waitFor(() => expect(mockFetchVerificationStatus).toHaveBeenCalled());
      await settle();

      expect(view.queryByTestId('server-action-verification')).toBeNull();
    });
  });
});
