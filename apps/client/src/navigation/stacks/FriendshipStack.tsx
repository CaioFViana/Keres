import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import FriendDetailScreen from '@/src/screens/enter-stack/social/FriendDetailScreen';
import FriendshipFormScreen from '@/src/screens/enter-stack/social/FriendshipFormScreen';
import ConversationScreen from '@/src/screens/enter-stack/social/ConversationScreen';
import FriendshipListScreen from '@/src/screens/enter-stack/social/FriendshipListScreen';
import MessageInboxScreen from '@/src/screens/enter-stack/social/MessageInboxScreen';

export type FriendshipStackParamList = {
  FriendshipList: undefined;
  /** `serverId`: the server whose friend is being added, when the person came from that server's header. */
  FriendshipForm: { serverId?: string } | undefined;
  FriendDetail: { friendshipId: string };
  MessageInbox: undefined;
  /** `peer` is `admin` or the friend's id on that server; `peerName` is only for the header. */
  Conversation: { serverId: string; peer: string; peerName?: string };
};

const FriendshipStack = createNativeStackNavigator<FriendshipStackParamList>();

export const FriendshipStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <FriendshipStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <FriendshipStack.Screen
        name="FriendshipList"
        component={FriendshipListScreen}
        options={{ headerTitle: t('manage_friendships') }}
      />
      <FriendshipStack.Screen
        name="FriendshipForm"
        component={FriendshipFormScreen}
        options={{ headerTitle: t('add_new_friendship') }}
      />
      <FriendshipStack.Screen
        name="FriendDetail"
        component={FriendDetailScreen}
        options={{ headerTitle: t('friend_detail_title') }}
      />
      <FriendshipStack.Screen
        name="MessageInbox"
        component={MessageInboxScreen}
        options={{ headerTitle: t('messages_title') }}
      />
      <FriendshipStack.Screen
        name="Conversation"
        component={ConversationScreen}
        options={{ headerTitle: t('messages_title') }}
      />
    </FriendshipStack.Navigator>
  );
};
