import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/src/utils/format/formatDateTime';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import DefaultServerCard from '@/src/components/features/servers/DefaultServerCard';
import GuestServersSection from '@/src/components/features/servers/GuestServersSection';
import ServerListItem from '@/src/components/features/servers/ServerListItem';
import { useGuestServers } from '@/src/screens/enter-stack/servers/useGuestServers';
import { useServersNeedingReLogin } from '@/src/screens/enter-stack/servers/useServersNeedingReLogin';
import { useServerStatuses } from '@/src/screens/enter-stack/servers/useServerStatuses';
import type { ServerWithStatus } from '@/src/services/servers/ServerStatusService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useUnseenMessagesStore } from '@/src/state/ui/unseenMessagesStore';
import {
  defaultServerUrl,
  isDefaultServerUrl,
  serverDisplayName,
} from '@/src/utils/auth/defaultServer';
import { adminConversationKey } from '@/src/utils/entity/conversationKey';
import { isHostedByApi } from '@/src/utils/platform/clientFlavor';
import type { ServerManagementStackParamList } from '@/src/navigation/stacks/ServerManagementStack';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles } from '@/src/theme/commonStyles';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';

type ServerManagementScreenNavigationProp = NativeStackNavigationProp<
  ServerManagementStackParamList,
  'ServerManagement'
>;

/**
 * The default server first - the invitation to register on it, or the account already there - and then
 * the other servers this device knows, each with whether it answers. Adding a server by address is
 * offered only while community servers are allowed. Everything the user can do with a server -
 * profile, password, connection, messages, removal - is on the server's own screen. Below them, the
 * servers this device only visits: saved by address, with no account, so their public sites reopen from
 * the Showcase and News lists without pasting a link each time.
 */
const ServerManagementScreen = () => {
  useBackButtonHandler();
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const navigation = useNavigation<ServerManagementScreenNavigationProp>();
  const commonContainerStyles = getCommonContainerStyles(colors);
  const { servers, loading, error } = useServerStatuses();
  // The same local verdict the story list's card reads: whose saved session can no longer renew
  // itself - those rows carry the way back in, the others do not.
  const needingReLogin = useServersNeedingReLogin();
  const needingReLoginIds = new Set(needingReLogin.map((server) => server.id));
  const { guests, addGuest, removeGuest } = useGuestServers();
  const unseen = useUnseenMessagesStore((state) => state.unseen);
  const allowCommunityServers = useUserSettingsStore((state) => state.allowCommunityServers);
  const hosted = isHostedByApi();
  // The hosted client talks to the one server that serves it: there is no other address to add.
  const canAddByUrl = allowCommunityServers && !hosted;

  const addServer = () => navigation.navigate('ServerRegistration', {});

  useScreenHeader({
    target: 'parent',
    title: t('manage_servers'),
    actions: canAddByUrl
      ? [{ id: 'action-0', icon: 'add', label: t('add_server_by_url'), onPress: addServer }]
      : [],
  });

  if (loading) {
    return (
      <View style={[commonContainerStyles.container, styles.centered]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <ThemedText style={{ marginTop: 10 }}>{t('loading_servers')}</ThemedText>
      </View>
    );
  }

  if (error) {
    return (
      <View style={[commonContainerStyles.container, styles.centered]}>
        <ThemedText tone="error">{error}</ThemedText>
      </View>
    );
  }

  const defaultServer = servers.find((server) => isDefaultServerUrl(server.url));
  // Servers already saved are never hidden, whatever the setting says: their stories sync through them.
  const otherServers = servers.filter((server) => server !== defaultServer);

  const renderServer = (item: ServerWithStatus) => (
    <ServerListItem
      key={item.id}
      name={serverDisplayName(item, t)}
      url={item.url}
      userName={item.userName}
      tag={item.tag}
      lastSync={item.lastSyncDate ? formatDateTime(item.lastSyncDate, i18n.language) : null}
      status={item.pingStatus}
      apiVersion={item.apiVersion}
      hasUnseenAdminMessage={unseen[adminConversationKey(item.id)] !== undefined}
      badge={
        item === defaultServer
          ? t(hosted ? 'default_server_title_hosted' : 'default_server_badge')
          : undefined
      }
      serverId={item.id}
      needsReLogin={needingReLoginIds.has(item.id)}
      onReLogin={() => navigation.navigate('ServerReLogin', { serverId: item.id })}
      onPress={() => navigation.navigate('ServerDetail', { serverId: item.id })}
    />
  );

  const header = (
    <View>
      {defaultServer ? (
        renderServer(defaultServer)
      ) : (
        <DefaultServerCard
          url={defaultServerUrl()}
          hosted={hosted}
          onPress={() => navigation.navigate('ServerRegistration', { address: defaultServerUrl() })}
        />
      )}
      {otherServers.length > 0 ? (
        <ThemedText tone="secondary" style={styles.sectionTitle} testID="other-servers-title">
          {t('other_servers_title')}
        </ThemedText>
      ) : null}
    </View>
  );

  return (
    <View style={commonContainerStyles.container}>
      <FlatList
        data={otherServers}
        renderItem={({ item }) => renderServer(item)}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        ListFooterComponent={
          <View>
            <GuestServersSection
              guests={guests}
              canAdd={canAddByUrl}
              onAdd={addGuest}
              onRemove={removeGuest}
            />
            {canAddByUrl ? (
              <Button
                onPress={addServer}
                variant="secondary"
                testID="add-server-by-url"
                style={styles.footerButton}
              >
                {t('add_server_by_url')}
              </Button>
            ) : null}
          </View>
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sectionTitle: { marginBottom: 8, fontWeight: '600' },
  // Below the visited-servers section, whatever it ends with: a visit button, a card or its form.
  footerButton: { marginTop: 10 },
});

export default ServerManagementScreen;
