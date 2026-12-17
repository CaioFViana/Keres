import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import ChangePasswordScreen from '@/src/screens/enter-stack/account/ChangePasswordScreen';
import MyNewsPostsScreen from '@/src/screens/enter-stack/account/MyNewsPostsScreen';
import NewsPostEditorScreen from '@/src/screens/enter-stack/account/NewsPostEditorScreen';
import MyProfileScreen from '@/src/screens/enter-stack/account/MyProfileScreen';
import PublicProfileScreen from '@/src/screens/enter-stack/account/PublicProfileScreen';
import ConversationScreen from '@/src/screens/enter-stack/social/ConversationScreen';
import ServerDetailScreen from '@/src/screens/enter-stack/servers/ServerDetailScreen';
import ServerManagementScreen from '@/src/screens/enter-stack/servers/ServerManagementScreen';
import ServerPaymentHistoryScreen from '@/src/screens/enter-stack/servers/ServerPaymentHistoryScreen';
import ServerPlanScreen from '@/src/screens/enter-stack/servers/ServerPlanScreen';
import ServerRegistrationScreen from '@/src/screens/enter-stack/servers/ServerRegistrationScreen';
import ServerReLoginScreen from '@/src/screens/enter-stack/servers/ServerReLoginScreen';
import ServerVerificationScreen from '@/src/screens/enter-stack/servers/ServerVerificationScreen';

export type ServerManagementStackParamList = {
  ServerManagement: undefined;
  ServerDetail: { serverId: string };
  /** The plans a server sells and the way to pay for one; reached only from a server that sells them. */
  ServerPlan: { serverId: string };
  ServerPaymentHistory: { serverId: string };
  /** The same screen as the friendship stack's: opened from a server, back returns to the server. */
  Conversation: { serverId: string; peer: string; peerName?: string };
  /** `address`: a server the person came across (a pasted link) and may want to register. */
  ServerRegistration: { serverId?: string; address?: string };
  /** Renewing this server's saved session, from its management row or the story list's card. */
  ServerReLogin: { serverId: string };
  /** The age check of a pending account on this server; opened by registration or login, back returns to the server list. */
  ServerVerification: { serverId: string };
  MyProfile: { serverId: string };
  PublicProfile: { serverId: string };
  ChangePassword: { serverId: string };
  MyNewsPosts: { serverId: string };
  NewsPostEditor: { serverId: string; postId?: string };
};

const ServerManagementStack = createNativeStackNavigator<ServerManagementStackParamList>();

export const ServerManagementStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <ServerManagementStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <ServerManagementStack.Screen
        name="ServerManagement"
        component={ServerManagementScreen}
        options={{ headerTitle: t('manage_servers') }}
      />
      <ServerManagementStack.Screen
        name="ServerDetail"
        component={ServerDetailScreen}
        options={{ headerTitle: t('server_detail_title') }}
      />
      <ServerManagementStack.Screen
        name="ServerPlan"
        component={ServerPlanScreen}
        options={{ headerTitle: t('server_plan_title') }}
      />
      <ServerManagementStack.Screen
        name="ServerPaymentHistory"
        component={ServerPaymentHistoryScreen}
        options={{ headerTitle: t('payment_history_title') }}
      />
      <ServerManagementStack.Screen
        name="Conversation"
        component={ConversationScreen}
        options={{ headerTitle: t('messages_title') }}
      />
      <ServerManagementStack.Screen
        name="ServerRegistration"
        component={ServerRegistrationScreen}
        options={({ route }) => ({
          headerTitle: route.params?.serverId ? t('edit_server') : t('register_new_server'),
        })}
      />
      <ServerManagementStack.Screen
        name="ServerReLogin"
        component={ServerReLoginScreen}
        options={{ headerTitle: t('server_relogin_title') }}
      />
      <ServerManagementStack.Screen
        name="ServerVerification"
        component={ServerVerificationScreen}
        options={{ headerTitle: t('age_verification_title') }}
      />
      <ServerManagementStack.Screen
        name="MyProfile"
        component={MyProfileScreen}
        options={{ headerTitle: t('my_profile_title') }}
      />
      <ServerManagementStack.Screen
        name="PublicProfile"
        component={PublicProfileScreen}
        options={{ headerTitle: t('author_page_title') }}
      />
      <ServerManagementStack.Screen
        name="ChangePassword"
        component={ChangePasswordScreen}
        options={{ headerTitle: t('change_password_title') }}
      />
      <ServerManagementStack.Screen
        name="MyNewsPosts"
        component={MyNewsPostsScreen}
        options={{ headerTitle: t('news_my_posts_title') }}
      />
      <ServerManagementStack.Screen
        name="NewsPostEditor"
        component={NewsPostEditorScreen}
        options={{ headerTitle: t('news_editor_new_title') }}
      />
    </ServerManagementStack.Navigator>
  );
};
