import { Ionicons } from '@expo/vector-icons';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import DefaultServerCard from '@/src/components/features/servers/DefaultServerCard';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import type { ServerReLoginStackParamList } from '@/src/navigation/stacks/ServerReLoginStack';
import { createServerService } from '@/src/services/servers/ServerService';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles } from '@/src/theme/commonStyles';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';
import {
  defaultServerUrl,
  isDefaultServerUrl,
  serverDisplayName,
} from '@/src/utils/auth/defaultServer';
import { isHostedByApi } from '@/src/utils/platform/clientFlavor';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';

type ServerReLoginListScreenNavigationProp = NativeStackNavigationProp<
  ServerReLoginStackParamList,
  'ServerReLoginList'
>;

/**
 * Which server to sign in to again: the ones already registered on this device, each opening the
 * re-login form for that server alone. Deliberately not the server management list - there a
 * server is operated on (profile, plan, removal); here the only question is whose session ran out.
 *
 * The default server (the official one, or the one serving the hosted client) leads it, exactly
 * as in server management: its own section, its badge and highlighted border when an account is
 * registered there, and the invitation card when none is - there is no session to renew on a
 * server with no account, so the card leads to registering on it instead.
 */
const ServerReLoginListScreen = () => {
  useBackButtonHandler();
  const { t } = useTranslation();
  const { colors } = useTheme();
  const commonContainerStyles = getCommonContainerStyles(colors);
  const navigation = useNavigation<ServerReLoginListScreenNavigationProp>();
  const drizzleDb = useDrizzle();
  const hosted = isHostedByApi();

  const [servers, setServers] = useState<ServerSelect[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useScreenHeader({
    target: 'parent',
    title: t('server_relogin_title'),
  });

  useEffect(() => {
    let cancelled = false;
    fireAndLog(
      (async () => {
        try {
          const saved = await createServerService(drizzleDb).getAllServers();
          if (!cancelled) setServers(saved);
        } catch (err) {
          logger.error('Failed to load servers:', err);
          if (!cancelled) setError(t('failed_to_load_servers'));
        }
      })(),
      'ServerReLoginListScreen',
    );
    return () => {
      cancelled = true;
    };
  }, [drizzleDb, t]);

  if (servers === null && !error) {
    return (
      <View style={[commonContainerStyles.container, styles.centered]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <ThemedText style={{ marginTop: 10 }}>{t('loading_servers')}</ThemedText>
      </View>
    );
  }

  const defaultServer = servers?.find((server) => isDefaultServerUrl(server.url));
  const otherServers = (servers ?? []).filter((server) => server !== defaultServer);
  const registerOnDefault = () =>
    navigation.getParent()?.navigate('ServerManagementDrawer', {
      screen: 'ServerRegistration',
      params: { address: defaultServerUrl() },
    });

  const renderServer = (item: ServerSelect, isDefault: boolean) => (
    <Pressable
      onPress={() => navigation.navigate('ServerReLogin', { serverId: item.id })}
      accessibilityRole="button"
      testID={`server-relogin-row-${item.id}`}
      style={({ pressed }) => [
        styles.row,
        {
          borderColor: isDefault ? colors.primary : colors.border,
          backgroundColor: colors.card,
        },
        pressed && styles.rowPressed,
      ]}
    >
      <View style={styles.rowBody}>
        <View style={styles.rowTitle}>
          <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
            {serverDisplayName(item, t)}
          </Text>
          {isDefault ? (
            <Text
              style={[styles.badge, { backgroundColor: colors.primary, color: colors.onPrimary }]}
            >
              {t(hosted ? 'default_server_title_hosted' : 'default_server_badge')}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.rowUrl, { color: colors.textSecondary }]} numberOfLines={1}>
          {item.url}
        </Text>
        <Text style={[styles.rowMeta, { color: colors.textSecondary }]} numberOfLines={1}>
          {t('server_user_label', { name: item.userName })}
          {item.tag ? ` · @${item.tag}` : ''}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </Pressable>
  );

  const header = defaultServer ? null : (
    <DefaultServerCard url={defaultServerUrl()} hosted={hosted} onPress={registerOnDefault} />
  );

  if (error) {
    return (
      <View style={commonContainerStyles.container}>
        <ThemedText tone="error" style={styles.centeredText}>
          {error}
        </ThemedText>
      </View>
    );
  }

  if (!servers || servers.length === 0) {
    return (
      <View style={commonContainerStyles.container}>
        {header}
        <ThemedText tone="secondary" style={styles.centeredText}>
          {t('server_relogin_no_servers')}
        </ThemedText>
      </View>
    );
  }

  return (
    <View style={commonContainerStyles.container}>
      <FlatList
        data={otherServers}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <View>
            {header}
            {defaultServer ? (
              <View>
                <ThemedText
                  tone="secondary"
                  style={styles.sectionTitle}
                  testID="default-server-title"
                >
                  {t(hosted ? 'default_server_title_hosted' : 'default_server_title')}
                </ThemedText>
                {renderServer(defaultServer, true)}
              </View>
            ) : null}
            {otherServers.length > 0 ? (
              <ThemedText tone="secondary" style={styles.sectionTitle} testID="other-servers-title">
                {t('other_servers_title')}
              </ThemedText>
            ) : null}
          </View>
        }
        renderItem={({ item }) => renderServer(item, false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  centered: { alignItems: 'center', justifyContent: 'center' },
  centeredText: { textAlign: 'center', marginTop: 24 },
  sectionTitle: { marginBottom: 8, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 15,
    marginBottom: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  rowPressed: { opacity: 0.85 },
  rowBody: { flex: 1, minWidth: 0, gap: 3 },
  rowTitle: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  rowName: { flexShrink: 1, fontSize: 18, fontWeight: 'bold' },
  rowUrl: { fontSize: 14 },
  rowMeta: { fontSize: 12 },
  badge: {
    fontSize: 11,
    fontWeight: '700',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
});

export default ServerReLoginListScreen;
