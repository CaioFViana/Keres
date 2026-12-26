import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useResponsiveLayout } from '@/src/hooks/ui/useResponsiveLayout';
import type { ThemeColors } from '@/src/theme';
import { useTheme } from '@/src/theme';
import type { ServerStatusPillStatus } from './ServerStatusPill';
import ServerStatusPill from './ServerStatusPill';

export interface ServerListItemProps {
  name: string;
  url: string;
  userName: string;
  /** The user's @tag on this server, without the `@`; `null` when none is set. */
  tag: string | null;
  /** Already formatted; `null` when it never synchronised. */
  lastSync: string | null;
  status: ServerStatusPillStatus;
  apiVersion: string | null;
  /** The server's administrators wrote something the user has not opened. */
  hasUnseenAdminMessage?: boolean;
  /** Marks the server the app points at by default: a border in the accent colour and this label beside the name. */
  badge?: string;
  /** The server's id, for the re-login button's test id; absent outside server management. */
  serverId?: string;
  /** The saved session can no longer renew itself: the card carries its own way back in. */
  needsReLogin?: boolean;
  onReLogin?: () => void;
  onPress: () => void;
}

/**
 * A server of the list: where it is, who the user is there, and whether it answers. Nothing to
 * operate here - the server's own screen has everything the user can do with it - except the
 * re-login: when the saved session can no longer renew itself the card carries the way back in,
 * labelled on wider screens and icon-only on compact ones.
 */
const ServerListItem: React.FC<ServerListItemProps> = ({
  name,
  url,
  userName,
  tag,
  lastSync,
  status,
  apiVersion,
  hasUnseenAdminMessage,
  badge,
  serverId,
  needsReLogin,
  onReLogin,
  onPress,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { isCompact } = useResponsiveLayout();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        hasUnseenAdminMessage ? `${name}. ${t('messages_unseen_admin_on', { server: name })}` : name
      }
      style={({ pressed }) => [
        styles.card,
        badge ? styles.cardHighlighted : null,
        pressed && styles.cardPressed,
      ]}
    >
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {badge ? (
            <Text style={styles.badge} testID="server-badge">
              {badge}
            </Text>
          ) : null}
          <ServerStatusPill status={status} apiVersion={apiVersion} />
          {hasUnseenAdminMessage ? (
            <View style={styles.unseen} testID="server-unseen-admin">
              <Ionicons name="chatbubble-ellipses" size={16} color={colors.error} />
              <Text style={styles.unseenText}>{t('messages_unseen_admin_short')}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.url} numberOfLines={1}>
          {url}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {t('server_user_label', { name: userName })}
          {' · '}
          {tag ? `@${tag}` : t('no_tag_set')}
        </Text>
        {lastSync ? (
          <Text style={styles.meta}>
            {t('last_sync')}: {lastSync}
          </Text>
        ) : null}
      </View>
      {needsReLogin && onReLogin ? (
        <Pressable
          onPress={(event) => {
            event.stopPropagation();
            onReLogin();
          }}
          accessibilityRole="button"
          accessibilityLabel={t('server_relogin_title')}
          testID={serverId ? `server-relogin-button-${serverId}` : 'server-relogin-button'}
          style={({ pressed }) => [
            styles.reloginButton,
            { borderColor: colors.primary },
            pressed && styles.cardPressed,
          ]}
        >
          <Ionicons name="log-in-outline" size={18} color={colors.primary} />
          {isCompact ? null : (
            <Text style={[styles.reloginLabel, { color: colors.primary }]}>
              {t('server_relogin_title')}
            </Text>
          )}
        </Pressable>
      ) : null}
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </Pressable>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 15,
      marginBottom: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    cardHighlighted: { borderColor: colors.primary },
    cardPressed: { opacity: 0.85 },
    badge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.onPrimary,
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    body: { flex: 1, minWidth: 0, gap: 3 },
    titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    name: { flexShrink: 1, fontSize: 18, fontWeight: 'bold', color: colors.text },
    url: { fontSize: 14, color: colors.textSecondary },
    meta: { fontSize: 12, color: colors.textSecondary },
    unseen: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    unseenText: { fontSize: 12, fontWeight: '600', color: colors.error },
    reloginButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    reloginLabel: { fontSize: 13, fontWeight: '600' },
  });

export default ServerListItem;
