import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import ServerReLoginScreen from '@/src/screens/enter-stack/servers/ServerReLoginScreen';

const mockT = (key: string) => key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockAlert = jest.fn();
const mockGoBack = jest.fn();
const mockReplace = jest.fn();
const mockRoute: { params: { serverId: string } } = { params: { serverId: 'srv-1' } };
const mockNavigation = {
  goBack: (...args: unknown[]) => mockGoBack(...args),
  replace: (...args: unknown[]) => mockReplace(...args),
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
  useRoute: () => mockRoute,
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

describe('ServerReLoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute.params = { serverId: 'srv-1' };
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

  it('shows the saved server and its username, asking only for the password', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    expect(view.getByText('server_relogin_description')).toBeTruthy();
    expect(view.getByDisplayValue('alice')).toBeTruthy();
    expect(view.getByText('forgot_password_link')).toBeTruthy();
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('requires a password before signing in again', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.press(view.getByText('log_in'));
    expect(mockAlert).toHaveBeenCalledWith('error', 'server_relogin_password_required');
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('renews the saved row and its tokens, and goes back to the list', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'password123');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockAuthenticate).toHaveBeenCalled());
    expect(mockAuthenticate).toHaveBeenCalledWith(
      expect.objectContaining({
        address: 'https://s.example',
        username: 'alice',
        password: 'password123',
        isRegistering: false,
        needsAuth: true,
      }),
    );
    expect(mockServerService.updateServer).toHaveBeenCalledWith('srv-1', {
      idUser: 'user-on-server',
      userName: 'alice',
      tag: 'alice',
    });
    expect(mockUpdateTokens).toHaveBeenCalledWith('srv-1', 'at', 'rt');
    // Renewing a server that is not the active one does not switch to it.
    expect(mockSetActiveServer).not.toHaveBeenCalled();
    expect(mockAlert).toHaveBeenCalledWith('success', 'account_signed_in_successfully');
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('re-points the active server at its refreshed copy when it is the one renewed', async () => {
    mockUserSettings.activeServer = { id: 'srv-1' };
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'password123');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockSetActiveServer).toHaveBeenCalledWith(server));
  });

  it('opens the age check of this stack when the account is pending', async () => {
    mockNeedsVerification.mockResolvedValue(true);
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'password123');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockReplace).toHaveBeenCalledWith('ServerVerification', { serverId: 'srv-1' });
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('reports a refused sign-in and stays on the form', async () => {
    mockAuthenticate.mockResolvedValue({ ok: false, alertKey: 'invalid_credentials' });
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('log_in');
    await fireEvent.changeText(view.getByPlaceholderText('password_placeholder'), 'wrong-password');
    await fireEvent.press(view.getByText('log_in'));

    await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', 'auth-failed-message'));
    expect(mockUpdateTokens).not.toHaveBeenCalled();
    expect(mockServerService.updateServer).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('shows the error screen when the server is gone, and its back leaves', async () => {
    mockServerService.getServerById.mockResolvedValue(null);
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('server_not_found');
    await fireEvent.press(view.getByText('go_back'));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('recovers the saved server with a code, renewing its row instead of creating one', async () => {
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
    const view = await render(<ServerReLoginScreen />);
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

    await waitFor(() =>
      expect(mockRedeem).toHaveBeenCalledWith('https://s.example', 'alice', 'RC-1', 'newpass123'),
    );
    expect(mockServerService.updateServer).toHaveBeenCalledWith('srv-1', {
      idUser: 'user-on-server',
      userName: 'alice',
      tag: 'alice',
    });
    expect(mockUpdateTokens).toHaveBeenCalledWith('srv-1', 'at2', 'rt2');
    expect(mockAlert).toHaveBeenCalledWith('success', 'password_reset_successfully');
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('validates the recovery form before redeeming anything', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');

    await fireEvent.changeText(view.getByPlaceholderText('recovery_code_placeholder'), 'RC-1');
    await fireEvent.changeText(view.getByPlaceholderText('new_password_placeholder'), 'short');
    await fireEvent.changeText(
      view.getByPlaceholderText('confirm_new_password_placeholder'),
      'short',
    );
    await fireEvent.press(view.getByText('reset_password_button'));
    expect(mockAlert).toHaveBeenCalledWith('error', 'new_password_too_short');

    await fireEvent.changeText(view.getByPlaceholderText('new_password_placeholder'), 'newpass123');
    await fireEvent.changeText(
      view.getByPlaceholderText('confirm_new_password_placeholder'),
      'otherpass123',
    );
    await fireEvent.press(view.getByText('reset_password_button'));
    expect(mockAlert).toHaveBeenCalledWith('error', 'passwords_do_not_match');
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it('reports an invalid recovery code and stays on the form', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');

    await fireEvent.changeText(view.getByPlaceholderText('recovery_code_placeholder'), 'BAD');
    await fireEvent.changeText(view.getByPlaceholderText('new_password_placeholder'), 'newpass123');
    await fireEvent.changeText(
      view.getByPlaceholderText('confirm_new_password_placeholder'),
      'newpass123',
    );
    await fireEvent.press(view.getByText('reset_password_button'));

    await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', 'recovery_code_invalid'));
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockUpdateTokens).not.toHaveBeenCalled();
  });

  /**
   * The back button pitfall this screen exists to avoid: in `recover` mode, back - hardware,
   * browser or the header arrow, all fed by `useBackButtonHandler` - must return to `login`
   * inside the same screen, not pop the stack to the list (and in `login` mode it pops).
   */
  it('takes back to login from recovering, and pops from login', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    expect(mockBackOptions.mock.calls.at(-1)![0].onBack).toBeUndefined();

    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');
    expect(typeof mockBackOptions.mock.calls.at(-1)![0].onBack).toBe('function');

    await act(async () => {
      mockBackOptions.mock.calls.at(-1)![0].onBack();
    });
    await view.findByText('forgot_password_link');
    expect(view.queryByText('recovery_code_label')).toBeNull();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockBackOptions.mock.calls.at(-1)![0].onBack).toBeUndefined();
  });

  it('returns from recovering to login through the on-screen link too', async () => {
    const view = await render(<ServerReLoginScreen />);
    await view.findByText('forgot_password_link');
    await fireEvent.press(view.getByText('forgot_password_link'));
    await view.findByText('recovery_code_label');
    await fireEvent.press(view.getByText('back_to_login'));
    await view.findByText('forgot_password_link');
    expect(mockGoBack).not.toHaveBeenCalled();
  });
});
