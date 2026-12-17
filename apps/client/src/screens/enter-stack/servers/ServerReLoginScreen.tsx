import ServerReLoginForm, {
  type ServerReLoginMode,
  type ServerReLoginResult,
} from '@/src/screens/enter-stack/servers/ServerReLoginForm';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useNavigation, useRoute } from '@react-navigation/native';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerManagementStackParamList } from '@/src/navigation/stacks/ServerManagementStack';

/**
 * The re-login of one chosen server, outside any story, inside server management's stack (its
 * row's button, and the story list's expired-session card, both land here). Its own screen (not
 * the registration one reused): registration's endings - replacing itself with the verification,
 * going back to a management list - only make sense inside the stack that registered it, and a
 * screen shared across stacks is where the back button and the header arrow start lying.
 *
 * In `recover` mode the way back is to `login`, not out of the screen: the header's back arrow
 * (the drawer's, fed by `showWebBackButton`), the hardware button and the browser's Back all
 * say so through `useBackButtonHandler` - the same arrangement ChangePasswordScreen uses.
 */
const ServerReLoginScreen = () => {
  const [mode, setMode] = useState<ServerReLoginMode>('login');
  useBackButtonHandler({
    showWebBackButton: true,
    onBack: mode === 'recover' ? () => setMode('login') : undefined,
  });
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<ServerManagementStackParamList, 'ServerReLogin'>>();
  const route =
    useRoute<NativeStackScreenProps<ServerManagementStackParamList, 'ServerReLogin'>['route']>();
  const { serverId } = route.params;
  useScreenHeader({
    target: 'parent',
    title: t('server_relogin_title'),
  });

  const onCompleted = useCallback(
    ({ serverId: savedId, needsVerification }: ServerReLoginResult) => {
      if (needsVerification) navigation.replace('ServerVerification', { serverId: savedId });
      else navigation.goBack();
    },
    [navigation],
  );
  const onClose = useCallback(() => navigation.goBack(), [navigation]);

  return (
    <ServerReLoginForm
      serverId={serverId}
      mode={mode}
      onModeChange={setMode}
      onCompleted={onCompleted}
      onClose={onClose}
    />
  );
};

export default ServerReLoginScreen;
