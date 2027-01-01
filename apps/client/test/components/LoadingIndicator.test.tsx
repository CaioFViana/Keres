import { render } from '@testing-library/react-native';
import type { ThemeContextType } from '@/src/theme/ThemeContext';
import { ThemeContext } from '@/src/theme/ThemeContext';
import {
  LoadingIndicator,
  LoadingState,
} from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const themeWithPrimary = (primary: string) =>
  ({ colors: { primary, textSecondary: '#777777' } }) as unknown as ThemeContextType;

describe('LoadingIndicator', () => {
  it('defaults to the small size and the theme primary colour', async () => {
    const screen = await render(
      <ThemeContext.Provider value={themeWithPrimary('#abcdef')}>
        <LoadingIndicator testID="spinner" />
      </ThemeContext.Provider>,
    );

    const spinner = screen.getByTestId('spinner');
    expect(spinner.props.size).toBe('small');
    expect(spinner.props.color).toBe('#abcdef');
  });

  it('falls back to the default palette primary before any theme provider mounts', async () => {
    const screen = await render(<LoadingIndicator testID="spinner" size="large" />);

    const spinner = screen.getByTestId('spinner');
    expect(spinner.props.size).toBe('large');
    expect(spinner.props.color).toBe('#6200EE');
  });

  it('lets a caller override the colour (e.g. onPrimary on a coloured button)', async () => {
    const screen = await render(
      <ThemeContext.Provider value={themeWithPrimary('#abcdef')}>
        <LoadingIndicator testID="spinner" color="#ffffff" />
      </ThemeContext.Provider>,
    );

    expect(screen.getByTestId('spinner').props.color).toBe('#ffffff');
  });
});

describe('LoadingState', () => {
  it('shows the generic loading caption by default', async () => {
    const screen = await render(<LoadingState testID="state" />);

    expect(screen.getByTestId('state')).toBeTruthy();
    expect(screen.getByText('loading...')).toBeTruthy();
  });

  it('shows a custom message and hides the caption when message is null', async () => {
    const custom = await render(<LoadingState message="loading_servers..." />);
    expect(custom.getByText('loading_servers...')).toBeTruthy();

    const bare = await render(<LoadingState message={null} />);
    expect(bare.queryByText('loading...')).toBeNull();
  });
});
