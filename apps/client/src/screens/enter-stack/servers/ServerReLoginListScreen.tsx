import { Ionicons } from '@expo/vector-icons';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import type { ServerReLoginStackParamList } from '@/src/navigation/stacks/StorySelectionStack';
import { createServerService } from '@/src/services/servers/ServerService';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles } from '@/src/theme/commonStyles';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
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
 */
const ServerReLoginListScreen = () => {
  useBackButtonHandler();
  const { t } = useTranslation();
  const { colors } = useTheme();
  const commonContainerStyles = getCommonContainerStyles(colors);
  const navigation = useNavigation<ServerReLoginListScreenNavigationProp>();
  const drizzleDb = useDrizzle();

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

  return (
    <View style={commonContainerStyles.container}>
      {error ? (
        <ThemedText tone="error" style={styles.centeredText}>
          {error}
        </ThemedText>
      ) : servers && servers.length === 0 ? (
        <ThemedText tone="secondary" style={styles.centeredText}>
          {t('server_relogin_no_servers')}
        </ThemedText>
      ) : (
        <FlatList
          data={servers ?? []}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => navigation.navigate('ServerReLogin', { serverId: item.id })}
              accessibilityRole="button"
              testID={`server-relogin-row-${item.id}`}
              style={({ pressed }) => [
                styles.row,
                { borderColor: colors.border, backgroundColor: colors.card },
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.rowBody}>
                <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
                  {serverDisplayName(item, t)}
                </Text>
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
          )}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  centered: { alignItems: 'center', justifyContent: 'center' },
  centeredText: { textAlign: 'center', marginTop: 24 },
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
  rowName: { fontSize: 18, fontWeight: 'bold' },
  rowUrl: { fontSize: 14 },
  rowMeta: { fontSize: 12 },
});

export default ServerReLoginListScreen;
