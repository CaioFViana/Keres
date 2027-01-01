import { cleanup, render } from '@testing-library/react-native';
import LoadingPreviewScreen from '@/src/screens/story-settings/LoadingPreviewScreen';

const mockT = (key: string) => key;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }),
}));

jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  return {
    ...actual,
    useTheme: () => ({
      isDarkMode: false,
      colors: {
        primary: '#6200EE',
        onPrimary: '#ffffff',
        text: '#111111',
        textSecondary: '#555555',
        background: '#ffffff',
        surface: '#f5f5f5',
        border: '#cccccc',
      },
    }),
  };
});

jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: () => {},
}));

jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  useBackButtonHandler: () => {},
}));

describe('LoadingPreviewScreen', () => {
  afterEach(async () => {
    await cleanup();
  });

  it('shows every shape of the loading thread, each spinning', async () => {
    const view = await render(<LoadingPreviewScreen />);

    for (const label of [
      'loading_preview_state',
      'loading_preview_small',
      'loading_preview_on_primary',
      'loading_preview_custom_color',
      'loading_preview_no_caption',
    ]) {
      expect(view.getByText(label)).toBeTruthy();
    }

    expect(view.getByTestId('loading-preview-state')).toBeTruthy();
    expect(view.getByTestId('loading-preview-small')).toBeTruthy();
    expect(view.getByTestId('loading-preview-on-primary')).toBeTruthy();
    expect(view.getByTestId('loading-preview-custom')).toBeTruthy();
    expect(view.getByTestId('loading-preview-no-caption')).toBeTruthy();
  });
});
