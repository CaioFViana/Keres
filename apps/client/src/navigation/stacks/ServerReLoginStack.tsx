import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import ServerReLoginListScreen from '@/src/screens/enter-stack/servers/ServerReLoginListScreen';
import ServerReLoginScreen from '@/src/screens/enter-stack/servers/ServerReLoginScreen';
import ServerVerificationScreen from '@/src/screens/enter-stack/servers/ServerVerificationScreen';

/**
 * The re-login stack: which registered server to sign in to again, then that server's form.
 * Its own stack (not part of server management, whose screens operate on a server) so the form
 * has the list behind it - back from the form lands on the list, whatever the drawer held
 * before. The verification screen is the same one server management's is, for a pending
 * account whose re-login must be verified before it is used.
 */
export type ServerReLoginStackParamList = {
  ServerReLoginList: undefined;
  ServerReLogin: { serverId: string };
  ServerVerification: { serverId: string };
};

const ServerReLoginStack = createNativeStackNavigator<ServerReLoginStackParamList>();

export const ServerReLoginStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <ServerReLoginStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <ServerReLoginStack.Screen
        name="ServerReLoginList"
        component={ServerReLoginListScreen}
        options={{ headerTitle: t('server_relogin_title') }}
      />
      <ServerReLoginStack.Screen
        name="ServerReLogin"
        component={ServerReLoginScreen}
        options={{ headerTitle: t('server_relogin_title') }}
      />
      <ServerReLoginStack.Screen
        name="ServerVerification"
        component={ServerVerificationScreen}
        options={{ headerTitle: t('age_verification_title') }}
      />
    </ServerReLoginStack.Navigator>
  );
};
