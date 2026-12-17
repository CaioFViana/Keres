import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import CollapsibleLinkSection from '@/src/components/features/showcase/CollapsibleLinkSection';
import ShowcaseLinkField from '@/src/components/features/showcase/ShowcaseLinkField';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { NewsStackParamList } from '@/src/navigation/stacks/NewsStack';
import type { ShowcaseSourceParams } from '@/src/navigation/stacks/ShowcaseStack';
import { type ThemeColors, useTheme } from '@/src/theme';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import {
  defaultServerUrl,
  isDefaultServerUrl,
  serverDisplayName,
} from '@/src/utils/auth/defaultServer';
import { isHostedByApi } from '@/src/utils/platform/clientFlavor';
import { useShowcaseLink } from './useShowcaseLink';

type Navigation = NativeStackNavigationProp<NewsStackParamList, 'NewsHome'>;

/**
 * The News drawer entry's front door: whose news to read. Deliberately unlike the showcase home -
 * that one is a shelf of servers to browse works on, this one is a list of feeds to read, so the
 * default server leads as one featured feed (its badge and hint, like the showcase's) and every
 * other server is a plain divided row, with the paste-a-link field last, for a link already in hand.
 */
const ShowcaseNewsHomeScreen = () => {
  const { t } = useTranslation();
  useScreenHeader({ target: 'parent', title: t('news_title') });
  useBackButtonHandler();
  const { colors } = useTheme();
  const navigation = useNavigation<Navigation>();
  const openSource = useCallback(
    (source: ShowcaseSourceParams) => navigation.navigate('NewsBrowse', source),
    [navigation],
  );
  const link = useShowcaseLink({ onOpenSource: openSource });
  const styles = useThemedStyles(createStyles);
  const hosted = isHostedByApi();

  // The default server first, registered or not: its news is open to read without an account.
  const defaultServer = link.servers.find((server) => isDefaultServerUrl(server.url));
  const otherServers = link.servers.filter((server) => server !== defaultServer);
  const openDefault = () =>
    navigation.navigate(
      'NewsBrowse',
      defaultServer ? { serverId: defaultServer.id } : { guestOrigin: defaultServerUrl() },
    );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.description}>{t('news_home_description')}</Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t(hosted ? 'default_server_title_hosted' : 'default_server_title')}
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={openDefault}
        style={[styles.featured, { borderColor: colors.primary }]}
        testID="news-default-server"
      >
        <View style={styles.featuredHead}>
          <Text style={[styles.featuredName, { color: colors.text }]} numberOfLines={1}>
            {serverDisplayName(defaultServer ?? { url: defaultServerUrl() }, t)}
          </Text>
          <Text
            style={[styles.badge, { backgroundColor: colors.primary, color: colors.onPrimary }]}
          >
            {t(hosted ? 'default_server_title_hosted' : 'default_server_badge')}
          </Text>
        </View>
        <Text style={[styles.featuredHint, { color: colors.textSecondary }]}>
          {t('news_default_server_hint')}
        </Text>
        <Text style={[styles.serverUrl, { color: colors.textSecondary }]} numberOfLines={1}>
          {defaultServer?.url ?? defaultServerUrl()}
        </Text>
      </TouchableOpacity>

      {otherServers.length > 0 ? (
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('other_servers_title')}
        </Text>
      ) : null}
      {otherServers.map((server) => (
        <TouchableOpacity
          key={server.id}
          accessibilityRole="button"
          onPress={() => navigation.navigate('NewsBrowse', { serverId: server.id })}
          style={[styles.row, { borderBottomColor: colors.border }]}
          testID={`news-server-${server.id}`}
        >
          <Ionicons name="newspaper-outline" size={20} color={colors.primary} />
          <View style={styles.rowTexts}>
            <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
              {serverDisplayName(server, t)}
            </Text>
            <Text style={[styles.serverUrl, { color: colors.textSecondary }]} numberOfLines={1}>
              {server.url}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
      ))}

      {link.guestServers.length > 0 ? (
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('guest_servers_title')}
        </Text>
      ) : null}
      {link.guestServers.map((guest) => (
        <TouchableOpacity
          key={guest.id}
          accessibilityRole="button"
          onPress={() => navigation.navigate('NewsBrowse', { guestOrigin: guest.url })}
          style={[styles.row, { borderBottomColor: colors.border }]}
          testID={`news-guest-server-${guest.id}`}
        >
          <Ionicons name="eye-outline" size={20} color={colors.primary} />
          <View style={styles.rowTexts}>
            <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
              {serverDisplayName(guest, t)}
            </Text>
            <Text style={[styles.serverUrl, { color: colors.textSecondary }]} numberOfLines={1}>
              {guest.url}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
      ))}

      <View style={styles.linkSection}>
        <CollapsibleLinkSection title={t('showcase_link_section_title')}>
          <ShowcaseLinkField
            value={link.text}
            onChangeText={link.changeText}
            onPaste={link.pasteFromClipboard}
            onOpen={link.open}
            canOpen={link.canOpen}
            busy={link.busy}
            status={link.status.text}
            statusTone={link.status.tone}
            onOpenInBrowser={link.openInBrowser}
            placeholder={t('news_link_placeholder')}
            accessibilityLabel={t('news_link_label')}
          />
          <Text style={styles.note}>{t('news_link_note')}</Text>
        </CollapsibleLinkSection>
      </View>
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    description: { ...typography.body, color: colors.textSecondary },
    note: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginTop: 18 },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: colors.text,
      marginTop: 28,
      marginBottom: 10,
    },
    featured: {
      borderWidth: 1,
      borderRadius: 10,
      padding: 14,
      gap: 4,
    },
    featuredHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    featuredName: { flexShrink: 1, fontSize: 18, fontWeight: 'bold' },
    featuredHint: { fontSize: 14, lineHeight: 20 },
    badge: {
      fontSize: 11,
      fontWeight: '700',
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowTexts: { flex: 1, minWidth: 0 },
    rowName: { fontSize: 16, fontWeight: '600' },
    serverUrl: { fontSize: 13, marginTop: 2 },
    linkSection: { marginTop: 28 },
  });

export default ShowcaseNewsHomeScreen;
