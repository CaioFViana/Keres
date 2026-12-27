import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import StoryServerReLoginScreen from '@/src/screens/enter-stack/servers/StoryServerReLoginScreen';

const mockT = (key: string) => key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockAlert = jest.fn();
const mockGoBack = jest.fn();
const mockParentNavigate = jest.fn();
const mockNavigation = {
  goBack: (...args: unknown[]) => mockGoBack(...args),
  replace: jest.fn(),
  getParent: () => ({ navigate: (...args: unknown[]) => mockParentNavigate(...args) }),
};
const mockStory: { current: { id: string; serverId: string | null } | null } = {
  current: { id: 'story-1', serverId: 'srv-1' },
};
const mockDrizzle = {};
const mockServerService = {
  getServerById: jest.fn(),
  updateServer: jest.fn(),
};
const mockUpdateTokens = jest.fn();
const mockAuthenticate = jest.fn();
const mockRedeem = jest.fn();
const mockNeedsVerification = jest.fn();
const mockSetActiveServer = jest.fn();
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
};
const mockUserSettings: { activeServer: unknown; setActiveServer: unknown } = {
  activeServer: null,
  setActiveServer: (...args: unknown[]) => mockSetActiveServer(...args),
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

const mockBackOptions = jest.fn();
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  useBackButtonHandler: (options: unknown) => mockBackOptions(options),
}));

jest.mock('@/src/hooks/forms/useFormScrollBottomPadding', () => ({
  useFormScrollBottomPadding: () => 20,
}));

jest.mock('@/src/db', () => ({
  useDrizzle: () => mockDrizzle,
}));

jest.mock('@/src/state/ui/AppAlert', () => ({
  AppAlert: { alert: (...args: unknown[]) => mockAlert(...args) },
}));

jest.mock('@/src/state/story/storyStore', () => ({
  useStoryStore: (selector?: (state: unknown) => unknown) => {
    const state = { selectedStory: mockStory.current };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => mockServerService,
}));

jest.mock('@/src/services/auth/AuthTokenManager', () => ({
  authTokenManager: {
    updateTokens: (...args: unknown[]) => mockUpdateTokens(...args),
    getTokens: jest.fn(),
  },
}));

jest.mock('@/src/services/api/AuthApiService', () => ({
  redeemRecoveryCode: (...args: unknown[]) => mockRedeem(...args),
}));

jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  default: {},
  apiUrl: (base: string, path: string) => `${base}${path}`,
  isOfflineError: (err: unknown) => !!(err as { isOffline?: boolean } | null)?.isOffline,
}));

jest.mock('@/src/services/auth/keresServerAuth', () => ({
  authenticateWithKeresServer: (...args: unknown[]) => mockAuthenticate(...args),
  keresAuthAlertMessage: () => 'auth-failed-message',
}));

jest.mock('@/src/services/auth/ageVerificationRouting', () => ({
  accountNeedsVerification: (...args: unknown[]) => mockNeedsVerification(...args),
}));

jest.mock('@/src/state/app/userSettingsStore', () => ({
  useUserSettingsStore: (selector?: (state: unknown) => unknown) =>
    typeof selector === 'function' ? selector(mockUserSettings) : mockUserSettings,
}));

const server = {
  id: 'srv-1',
  url: 'https://s.example',
  userName: 'alice',
  name: 'My Server',
  idUser: 'user-on-server',
  tag: 'alice',
};

const authOk = {
  ok: true,
  userId: 'user-on-server',
  tag: 'alice',
  tokensChanged: true,
  accessToken: 'at',
  refreshToken: 'rt',
  recoveryCodes: null,
};

describe('StoryServerReLoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStory.current = { id: 'story-1', serverId: 'srv-1' };
    mockUserSettings.activeServer = null;
    mockServerService.getServerById.mockResolvedValue(server);
    mockServerService.updateServer.mockResolvedValue(undefined);
    mockUpdateTokens.mockResolvedValue(undefined);
    mockAuthenticate.mockResolvedValue(authOk);
    mockNeedsVerification.mockResolvedValue(false);
    mockRedeem.mockResolvedValue({ success: false, reason: 'invalid_code' });
  });

  afterEach(async () => {
    await cleanup();
  });

  it('renews the server of the open story, and only that server', async () => {
    const view = await render(<StoryServerReLoginScreen />);
    await view.findByText('log_in');
    expect(view.getByDisplayValue('alice')).toBeTruthy();

    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'password123');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockAuthenticate).toHaveBeenCalled());
    expect(mockAuthenticate).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'https://s.example', username: 'alice' }),
    );
    expect(mockServerService.getServerById).toHaveBeenCalledWith('srv-1');
    expect(mockServerService.updateServer).toHaveBeenCalledWith('srv-1', {
      idUser: 'user-on-server',
      userName: 'alice',
      tag: 'alice',
    });
    expect(mockUpdateTokens).toHaveBeenCalledWith('srv-1', 'at', 'rt');
    // This stack's root has nothing behind it to pop to: a finished re-login lands on the
    // dashboard through the drawer, and never replaces itself with a route of another stack.
    expect(mockParentNavigate).toHaveBeenCalledWith('MainDashboard');
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockNavigation.replace).not.toHaveBeenCalled();
  });

  it('still lands on the dashboard when the account is pending - verification lives in the other stack', async () => {
    mockNeedsVerification.mockResolvedValue(true);
    const view = await render(<StoryServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'password123');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockParentNavigate).toHaveBeenCalledWith('MainDashboard'));
    expect(mockNavigation.replace).not.toHaveBeenCalled();
  });

  it('says there is no session to renew for a story with no server', async () => {
    mockStory.current = { id: 'story-1', serverId: null };
    const view = await render(<StoryServerReLoginScreen />);
    await view.findByText('server_relogin_story_not_linked');
    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(mockServerService.getServerById).not.toHaveBeenCalled();

    await fireEvent.press(view.getByText('go_back'));
    expect(mockParentNavigate).toHaveBeenCalledWith('MainDashboard');
  });

  /**
   * Back inside the story: in `recover` mode it returns to `login` without touching the
   * drawer; in `login` mode there is no screen-internal back, so the stack root hands back
   * to the drawer's own history - exactly the other roots of this drawer.
   */
  it('takes back to login from recovering, leaving the drawer alone', async () => {
    const view = await render(<StoryServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    expect(mockBackOptions.mock.calls.at(-1)![0].onBack).toBeUndefined();

    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');
    await act(async () => {
      mockBackOptions.mock.calls.at(-1)![0].onBack();
    });
    await view.findByText('forgot_password_link');
    expect(view.queryByText('recovery_code_label')).toBeNull();
    expect(mockParentNavigate).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockBackOptions.mock.calls.at(-1)![0].onBack).toBeUndefined();
  });

  it('recovers the story server with a code and lands on the dashboard', async () => {
    mockRedeem.mockResolvedValue({
      success: true,
      result: {
        accessToken: 'at2',
        refreshToken: 'rt2',
        userId: 'user-on-server',
        username: 'alice',
        tag: 'alice',
      },
    });
    const view = await render(<StoryServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');

    await fireEvent.changeText(view.getByPlaceholderText('recovery_code_placeholder'), 'RC-1');
    await fireEvent.changeText(view.getByPlaceholderText('new_password_placeholder'), 'newpass123');
    await fireEvent.changeText(
      view.getByPlaceholderText('confirm_new_password_placeholder'),
      'newpass123',
    );
    await fireEvent.press(view.getByText('reset_password_button'));

    await waitFor(() => expect(mockParentNavigate).toHaveBeenCalledWith('MainDashboard'));
    expect(mockUpdateTokens).toHaveBeenCalledWith('srv-1', 'at2', 'rt2');
    expect(mockAlert).toHaveBeenCalledWith('success', 'password_reset_successfully');
  });
});
