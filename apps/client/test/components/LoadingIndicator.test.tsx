import { render } from '@testing-library/react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native';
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

/** Every background colour the thread is drawn in, walking the rendered tree under `spinner`. */
function threadColors(screen: Awaited<ReturnType<typeof render>>): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const instance = node as { props?: { style?: StyleProp<ViewStyle> }; children?: unknown[] };
    const color = StyleSheet.flatten(instance.props?.style)?.backgroundColor;
    if (color) found.push(color);
    (instance.children ?? []).forEach(walk);
  };
  walk(screen.getByTestId('spinner'));
  return found;
}

describe('LoadingIndicator (the thread)', () => {
  it('sizes the thread by size name, in the theme primary colour', async () => {
    const screen = await render(
      <ThemeContext.Provider value={themeWithPrimary('#abcdef')}>
        <LoadingIndicator testID="spinner" />
      </ThemeContext.Provider>,
    );

    const thread = screen.getByTestId('spinner');
    expect(StyleSheet.flatten(thread.props.style)?.width).toBe(56);
    expect(threadColors(screen)).toContain('#abcdef');
  });

  it('spreads wider, still in the theme primary colour, at large', async () => {
    const screen = await render(
      <ThemeContext.Provider value={themeWithPrimary('#abcdef')}>
        <LoadingIndicator testID="spinner" size="large" />
      </ThemeContext.Provider>,
    );

    expect(StyleSheet.flatten(screen.getByTestId('spinner').props.style)?.width).toBe(132);
    expect(threadColors(screen)).toContain('#abcdef');
  });

  it('falls back to the default palette primary before any theme provider mounts', async () => {
    const screen = await render(<LoadingIndicator testID="spinner" />);

    expect(threadColors(screen)).toContain('#6200EE');
  });

  it('lets a caller override the colour (e.g. onPrimary on a coloured button)', async () => {
    const screen = await render(
      <ThemeContext.Provider value={themeWithPrimary('#abcdef')}>
        <LoadingIndicator testID="spinner" color="#ffffff" />
      </ThemeContext.Provider>,
    );

    const colors = threadColors(screen);
    expect(colors).toContain('#ffffff');
    expect(colors).not.toContain('#abcdef');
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
