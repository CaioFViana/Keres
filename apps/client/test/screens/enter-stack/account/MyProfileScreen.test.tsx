import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import MyProfileScreen from '@/src/screens/enter-stack/account/MyProfileScreen';
import { withSilencedConsole } from '@/test/helpers/silenceConsole';

const mockT = (key: string) => key;
const mockI18n = { t: mockT, i18n: { language: 'en' } };
const mockAlert = jest.fn();
const mockGoBack = jest.fn();
const mockNavigate = jest.fn();
const mockNavigation = {
  goBack: (...args: unknown[]) => mockGoBack(...args),
  navigate: (...args: unknown[]) => mockNavigate(...args),
};
const mockRoute: { params: { serverId: string } } = { params: { serverId: 'srv-1' } };
const mockDrizzle = {};
const mockGetServerById = jest.fn();
const mockGetOwnProfile = jest.fn();
const mockUpdateProfile = jest.fn();
const mockGetPreferences = jest.fn();
const mockUpdatePreferences = jest.fn();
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
  shadow: '#000000',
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

jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  useBackButtonHandler: () => {},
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
  createServerService: () => ({
    getServerById: (...args: unknown[]) => mockGetServerById(...args),
  }),
}));

jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  default: {},
  apiUrl: (base: string, path: string) => `${base}${path}`,
  isOfflineError: (err: unknown) => !!(err as { isOffline?: boolean } | null)?.isOffline,
}));

jest.mock('@/src/services/api/UserApiService', () => ({
  userApiService: {
    getOwnProfile: (...args: unknown[]) => mockGetOwnProfile(...args),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
    getPreferences: (...args: unknown[]) => mockGetPreferences(...args),
    updatePreferences: (...args: unknown[]) => mockUpdatePreferences(...args),
  },
}));

jest.mock('@/src/components/common/inputs/ColorPickerInput/ColorPickerInput', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      currentColor,
      onSelectColor,
      placeholder,
    }: {
      currentColor: string;
      onSelectColor: (color: string) => void;
      placeholder: string;
    }) => (
      <>
        <Text testID="color-picker">{`${placeholder}:${currentColor}`}</Text>
        <Text testID="pick-color" onPress={() => onSelectColor('#aabbcc')}>
          pick-color
        </Text>
      </>
    ),
  };
});

jest.mock('@/src/components/common/inputs/IconPickerInput/IconPickerInput', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      currentIcon,
      onSelectIcon,
      placeholder,
    }: {
      currentIcon: string | null;
      onSelectIcon: (icon: string) => void;
      placeholder: string;
    }) => (
      <>
        <Text testID="icon-picker">{`${placeholder}:${currentIcon}`}</Text>
        <Text testID="pick-icon" onPress={() => onSelectIcon('star')}>
          pick-icon
        </Text>
      </>
    ),
  };
});

const server = { id: 'srv-1', idUser: 'user-on-server' };

describe('MyProfileScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute.params = { serverId: 'srv-1' };
    mockGetServerById.mockResolvedValue(server);
    mockGetOwnProfile.mockResolvedValue({
      avatarColor: '#112233',
      avatarIcon: 'heart',
      bio: 'hello',
    });
    mockUpdateProfile.mockResolvedValue(undefined);
    mockGetPreferences.mockResolvedValue({ showNsfw: false, isAdultVerified: false });
    mockUpdatePreferences.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanup();
  });

  it('loads the profile into the form', async () => {
    const view = await render(<MyProfileScreen />);
    await view.findByText('avatar_color');
    expect(view.getByText('avatar_icon')).toBeTruthy();
    expect(view.getByText('bio')).toBeTruthy();
    expect(view.getByTestId('color-picker').props.children).toBe('select_avatar_color:#112233');
    expect(view.getByTestId('icon-picker').props.children).toBe('select_avatar_icon:heart');
    expect(view.getByPlaceholderText('bio_placeholder').props.value).toBe('hello');
    expect(view.getByText(/5\/200/)).toBeTruthy();
  });

  it('leads from the profile to the author page editor', async () => {
    const view = await render(<MyProfileScreen />);
    await view.findByText('avatar_color');

    await fireEvent.press(view.getByTestId('my-profile-author-page'));

    expect(mockNavigate).toHaveBeenCalledWith('PublicProfile', { serverId: 'srv-1' });
  });

  it('shows the error screen without a server', async () => {
    mockGetServerById.mockResolvedValue(null);
    const view = await render(<MyProfileScreen />);
    await view.findByText('server_not_found');
    await fireEvent.press(view.getByText('go_back'));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('starts blank without a stored profile', async () => {
    mockGetOwnProfile.mockResolvedValue(null);
    const view = await render(<MyProfileScreen />);
    await view.findByText('avatar_color');
    expect(view.getByTestId('color-picker').props.children).toBe('select_avatar_color:');
    expect(view.getByPlaceholderText('bio_placeholder').props.value).toBe('');
    expect(view.getByText(/0\/200/)).toBeTruthy();
  });

  it('maps load failures to specific messages', async () => {
    await withSilencedConsole(['error'], async () => {
      mockGetOwnProfile.mockRejectedValueOnce({ isOffline: true });
      const offline = await render(<MyProfileScreen />);
      await offline.findByText('server_unreachable');

      mockGetOwnProfile.mockRejectedValueOnce(new Error('boom'));
      const failed = await render(<MyProfileScreen />);
      await failed.findByText('failed_to_load_profile');
    });
  });

  it('caps the bio at 200 characters', async () => {
    const view = await render(<MyProfileScreen />);
    await view.findByText('avatar_color');
    await fireEvent.changeText(view.getByPlaceholderText('bio_placeholder'), 'x'.repeat(250));
    expect(view.getByPlaceholderText('bio_placeholder').props.value).toHaveLength(200);
    expect(view.getByText(/200\/200/)).toBeTruthy();
  });

  it('saves the edited profile and navigates back', async () => {
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');
    await fireEvent.press(view.getByTestId('pick-color'));
    await fireEvent.press(view.getByTestId('pick-icon'));
    await fireEvent.changeText(view.getByPlaceholderText('bio_placeholder'), '  spaced  ');
    await fireEvent.press(view.getByText('save'));
    await waitFor(() =>
      expect(mockUpdateProfile).toHaveBeenCalledWith(server, {
        avatarColor: '#aabbcc',
        avatarIcon: 'star',
        bio: 'spaced',
      }),
    );
    expect(mockAlert).toHaveBeenCalledWith('success', 'profile_updated_successfully');
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('saves a blank bio as null', async () => {
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');
    await fireEvent.changeText(view.getByPlaceholderText('bio_placeholder'), '   ');
    await fireEvent.press(view.getByText('save'));
    await waitFor(() =>
      expect(mockUpdateProfile).toHaveBeenCalledWith(
        server,
        expect.objectContaining({ bio: null }),
      ),
    );
  });

  it('maps save failures to specific messages', async () => {
    await withSilencedConsole(['error'], async () => {
      mockUpdateProfile.mockRejectedValueOnce({ isOffline: true });
      const view = await render(<MyProfileScreen />);
      await view.findByText('save');
      await fireEvent.press(view.getByText('save'));
      await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('error', 'server_unreachable'));
      expect(mockGoBack).not.toHaveBeenCalled();

      mockUpdateProfile.mockRejectedValueOnce(new Error('boom'));
      await fireEvent.press(view.getByText('save'));
      await waitFor(() =>
        expect(mockAlert).toHaveBeenCalledWith('error', 'failed_to_update_profile'),
      );
    });
  });
});

describe('MyProfileScreen adults-only choice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute.params = { serverId: 'srv-1' };
    mockGetServerById.mockResolvedValue(server);
    mockGetOwnProfile.mockResolvedValue({ avatarColor: null, avatarIcon: null, bio: null });
    mockUpdateProfile.mockResolvedValue(undefined);
    mockUpdatePreferences.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanup();
  });

  it('is not offered to an account that is not age-verified', async () => {
    mockGetPreferences.mockResolvedValue({ showNsfw: false, isAdultVerified: false });
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');

    expect(view.queryByTestId('profile-show-nsfw-switch')).toBeNull();
  });

  it('is offered to a verified account, with the saved choice', async () => {
    mockGetPreferences.mockResolvedValue({ showNsfw: true, isAdultVerified: true });
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');

    expect(view.getByTestId('profile-show-nsfw-switch').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    expect(view.getByText('profile_show_nsfw_hint')).toBeTruthy();
  });

  it('saves a changed choice with the profile, then goes back', async () => {
    mockGetPreferences.mockResolvedValue({ showNsfw: false, isAdultVerified: true });
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');

    await fireEvent.press(view.getByTestId('profile-show-nsfw-switch'));
    await fireEvent.press(view.getByText('save'));

    await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
    expect(mockUpdatePreferences).toHaveBeenCalledWith(server, { showNsfw: true });
    expect(mockUpdateProfile).toHaveBeenCalled();
  });

  it('does not send the choice again when it is unchanged', async () => {
    mockGetPreferences.mockResolvedValue({ showNsfw: true, isAdultVerified: true });
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');

    await fireEvent.press(view.getByText('save'));

    await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
    expect(mockUpdatePreferences).not.toHaveBeenCalled();
  });

  it('shows the refusal and keeps the form when the server refuses the choice', async () => {
    mockGetPreferences.mockResolvedValue({ showNsfw: false, isAdultVerified: true });
    mockUpdatePreferences.mockRejectedValueOnce({ response: { status: 403 } });
    const view = await render(<MyProfileScreen />);
    await view.findByText('save');

    await fireEvent.press(view.getByTestId('profile-show-nsfw-switch'));
    await fireEvent.press(view.getByText('save'));

    await waitFor(() =>
      expect(mockAlert).toHaveBeenCalledWith('error', 'profile_show_nsfw_refused'),
    );
    expect(mockUpdateProfile).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });
});
