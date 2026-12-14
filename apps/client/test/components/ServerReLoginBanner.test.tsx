import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import ServerReLoginBanner from '@/src/components/features/servers/ServerReLoginBanner';

jest.mock('@/src/theme', () => ({
  __esModule: true,
  useTheme: () => ({
    colors: {
      primary: '#00f',
      primaryContainer: '#e0e0ff',
      onPrimaryContainer: '#000088',
    },
  }),
}));

jest.mock('react-i18next', () => ({
  __esModule: true,
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));

jest.mock('@/src/hooks/ui/useResponsiveLayout', () => ({
  __esModule: true,
  useResponsiveLayout: () => ({ isCompact: false, isMedium: false, isWide: true }),
}));

jest.mock('@/src/components/common/controls/Button/Button', () => {
  const ReactActual = require('react');
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({
      children,
      onPress,
      testID,
    }: {
      children: React.ReactNode;
      onPress: () => void;
      testID?: string;
    }) => ReactActual.createElement(Text, { testID, onPress }, children),
  };
});

describe('ServerReLoginBanner', () => {
  it('names the expired server and offers its re-login', async () => {
    const screen = await render(
      <ServerReLoginBanner serverId="srv-1" serverName="Home" onReLogin={jest.fn()} />,
    );

    expect(screen.getByTestId('server-relogin-banner-srv-1')).toBeTruthy();
    expect(screen.getByText('server_relogin_card_message')).toBeTruthy();
    expect(screen.getByTestId('server-relogin-banner-action-srv-1')).toBeTruthy();
    expect(screen.getByText('server_relogin_title')).toBeTruthy();
  });

  it('goes to the re-login from its action', async () => {
    const onReLogin = jest.fn();
    const screen = await render(
      <ServerReLoginBanner serverId="srv-1" serverName="Home" onReLogin={onReLogin} />,
    );

    await fireEvent.press(screen.getByTestId('server-relogin-banner-action-srv-1'));

    expect(onReLogin).toHaveBeenCalledTimes(1);
  });
});
