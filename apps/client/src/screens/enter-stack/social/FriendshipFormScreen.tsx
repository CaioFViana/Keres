import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import FormField from '@/src/components/common/forms/FormField/FormField';
import Button from '@/src/components/common/controls/Button/Button';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import { GuidedEmptyState } from '@/src/components/common/lists/GenericFilterSortList/ListEmptyStates';
import KeyboardAwareScreen from '@/src/components/layout/KeyboardAwareScreen/KeyboardAwareScreen';
import { Ionicons } from '@expo/vector-icons';
import type { DrawerNavigationProp } from '@react-navigation/drawer';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import type { FriendshipStackParamList } from '@/src/navigation/stacks/FriendshipStack';
import type { StorySelectionDrawerParamList } from '@/src/navigation/stacks/StorySelectionStack';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles, getCommonInputStyles } from '@/src/theme/commonStyles';
import { useFriendshipFormActions } from './useFriendshipFormActions';
import { useFriendshipFormResources } from './useFriendshipFormResources';
import { useFriendshipFormState } from './useFriendshipFormState';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';

type FriendshipFormScreenNavigationProp = NativeStackNavigationProp<
  FriendshipStackParamList,
  'FriendshipList'
>;

/**
 * Add-only: sending a friend request. Status transitions go through
 * FriendshipListScreen / FriendDetailScreen API-backed actions.
 *
 * The tag is looked up as it is typed and the answer shows under the field, so sending is one step
 * after typing: no "check" button and no dialog between the two.
 */
const FriendshipFormScreen = () => {
  const navigation = useNavigation<FriendshipFormScreenNavigationProp>();
  const route = useRoute<RouteProp<FriendshipStackParamList, 'FriendshipForm'>>();
  useBackButtonHandler({ showWebBackButton: true });

  const { colors } = useTheme();
  const { t } = useTranslation();
  useScreenHeader({ target: 'parent', title: t('add_new_friendship') });
  const { userId: currentUserId } = useUserSettingsStore();
  const commonContainerStyles = getCommonContainerStyles(colors);
  const commonInputStyles = getCommonInputStyles(colors);

  const { friendshipServiceRef, serverServiceRef } = useFriendshipFormResources();
  const friendshipFormState = useFriendshipFormState({
    serverServiceRef,
    initialServerId: route.params?.serverId,
  });
  const {
    friendTag,
    selectedServerId,
    selectedServer,
    servers,
    serversLoaded,
    friendUsername,
    isCheckingFriend,
    friendFound,
    checkFailed,
    handleServerChange,
    handleFriendTagChange,
  } = friendshipFormState;

  const { handleSaveFriendship } = useFriendshipFormActions({
    state: friendshipFormState,
    friendshipServiceRef,
    navigation,
    currentUserId,
  });

  const handleRegisterServer = () => {
    navigation
      .getParent<DrawerNavigationProp<StorySelectionDrawerParamList>>()
      ?.navigate('ServerManagementDrawer', { screen: 'ServerManagement' });
  };

  if (serversLoaded && servers.length === 0) {
    return (
      <View style={commonContainerStyles.container}>
        <GuidedEmptyState
          icon="cloud-outline"
          title={t('friend_form_no_server_title')}
          message={t('friends_empty_no_server_message')}
          actions={[
            {
              label: t('friends_empty_register_server'),
              onPress: handleRegisterServer,
              testID: 'friend-form-register-server',
            },
          ]}
          fallbackText={t('no_servers_available')}
        />
      </View>
    );
  }

  return (
    <KeyboardAwareScreen
      style={commonContainerStyles.container}
      contentContainerStyle={styles.content}
    >
      {/* A tag means a different person on each server: the server is always said, and chosen when there are several. */}
      <FormField label={t('server')}>
        {servers.length > 1 ? (
          <SingleSelectPill
            options={servers.map((server) => ({
              label: server.tag
                ? `@${server.tag} — ${serverDisplayName(server, t)}`
                : serverDisplayName(server, t),
              value: server.id,
            }))}
            value={selectedServerId || null}
            onValueChange={handleServerChange}
            placeholder={t('select_server')}
            multiple={false}
            noOptionsText={t('no_servers_available')}
          />
        ) : (
          <View style={styles.oneServer} testID="friend-form-server">
            <Ionicons name="cloud-outline" size={20} color={colors.textSecondary} />
            <Text style={[styles.oneServerText, { color: colors.text }]}>
              {selectedServer ? serverDisplayName(selectedServer, t) : ''}
            </Text>
          </View>
        )}
      </FormField>

      <FormField label={t('friend_id')} help={t('friend_form_hint')}>
        {(accessibility) => (
          <TextInput
            {...accessibility}
            style={commonInputStyles.input}
            placeholder={t('enter_friend_id')}
            value={friendTag}
            onChangeText={handleFriendTagChange}
            onSubmitEditing={handleSaveFriendship}
            returnKeyType="send"
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
          />
        )}
      </FormField>

      <View style={styles.status} accessibilityLiveRegion="polite" testID="friend-lookup-status">
        {isCheckingFriend && (
          <>
            <LoadingIndicator size="small" color={colors.primary} />
            <Text style={[styles.statusText, { color: colors.textSecondary }]}>
              {t('friend_form_checking')}
            </Text>
          </>
        )}
        {friendFound === true && friendUsername && (
          <>
            <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
            <Text style={[styles.statusText, { color: colors.text }]}>
              {t('friend_form_found', {
                name: friendUsername,
                server: selectedServer ? serverDisplayName(selectedServer, t) : '',
              })}
            </Text>
          </>
        )}
        {friendFound === false && (
          <>
            <Ionicons name="close-circle" size={20} color={colors.error} />
            <Text style={[styles.statusText, { color: colors.error }]}>
              {t('friend_form_not_found', {
                server: selectedServer ? serverDisplayName(selectedServer, t) : '',
              })}
            </Text>
          </>
        )}
        {checkFailed && (
          <>
            <Ionicons name="cloud-offline-outline" size={20} color={colors.error} />
            <Text style={[styles.statusText, { color: colors.error }]}>
              {t('friend_form_check_failed')}
            </Text>
          </>
        )}
      </View>

      <Button
        onPress={handleSaveFriendship}
        disabled={!selectedServer || !friendTag.trim() || isCheckingFriend || friendFound === false}
      >
        {t('friend_send_request')}
      </Button>
    </KeyboardAwareScreen>
  );
};

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  // Always tall enough for one line, so the button does not jump when the answer arrives.
  status: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    marginBottom: 14,
  },
  statusText: { fontSize: 14, flexShrink: 1 },
  oneServer: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  oneServerText: { fontSize: 16 },
});

export default FriendshipFormScreen;
