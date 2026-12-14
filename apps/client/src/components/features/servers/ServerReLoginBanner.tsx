import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import { useResponsiveLayout } from '@/src/hooks/ui/useResponsiveLayout';
import { useTheme } from '@/src/theme';

interface ServerReLoginBannerProps {
  serverId: string;
  serverName: string;
  /** Opens this server's re-login form, straight from the card. */
  onReLogin: () => void;
}

/**
 * A bar over the story list for a server whose session has expired: the sync failure toast is
 * gone in seconds, and this stays until signing in again makes it false (see
 * `useServersNeedingReLogin`). No dismissal of its own - it is a condition, not a tutorial.
 */
const ServerReLoginBanner: React.FC<ServerReLoginBannerProps> = ({
  serverId,
  serverName,
  onReLogin,
}) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { isCompact } = useResponsiveLayout();

  return (
    <View
      style={[
        styles.bar,
        isCompact ? styles.barStacked : styles.barRow,
        { backgroundColor: colors.primaryContainer },
      ]}
      testID={`server-relogin-banner-${serverId}`}
    >
      <View style={styles.message}>
        <Ionicons name="log-in-outline" size={22} color={colors.primary} />
        <Text style={[styles.body, { color: colors.onPrimaryContainer }]}>
          {t('server_relogin_card_message', { server: serverName })}
        </Text>
      </View>
      <View style={styles.actions}>
        <Button onPress={onReLogin} testID={`server-relogin-banner-action-${serverId}`}>
          {t('server_relogin_title')}
        </Button>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { borderRadius: 12, padding: 14, marginBottom: 16, gap: 12 },
  barRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  barStacked: {},
  // flexGrow/flexShrink rather than `flex: 1`, which collapses the width on react-native-web.
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, flexGrow: 1, flexShrink: 1 },
  body: { fontSize: 14, lineHeight: 20, flexGrow: 1, flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 0 },
});

export default ServerReLoginBanner;
