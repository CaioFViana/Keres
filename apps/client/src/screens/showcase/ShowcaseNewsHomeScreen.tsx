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
import { useShowcaseLink } from './useShowcaseLink';

type Navigation = NativeStackNavigationProp<NewsStackParamList, 'NewsHome'>;

/**
 * The News drawer entry's front door: the servers whose news and timeline this is. It mirrors the
 * showcase home - the default server first, then the registered ones, then the ones only visited -
 * but lives in its own drawer entry, because the showcase's tabs are full and News is not a library.
 * Behind a collapsed card at the top stays the paste-a-link field (a registered server opens as yours,
 * any other as a guest, asked first whether it has a public site): every link target opens that
 * server's News browse, the link only chooses the server.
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

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('default_server_title')}
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={openDefault}
        style={[styles.server, { borderColor: colors.border, backgroundColor: colors.surface }]}
        testID="news-default-server"
      >
        <Ionicons name="newspaper-outline" size={22} color={colors.primary} />
        <View style={styles.serverTexts}>
          <Text style={[styles.serverName, { color: colors.text }]} numberOfLines={1}>
            {serverDisplayName(defaultServer ?? { url: defaultServerUrl() }, t)}
          </Text>
          <Text style={[styles.serverUrl, { color: colors.textSecondary }]} numberOfLines={1}>
            {defaultServerUrl()}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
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
          style={[styles.server, { borderColor: colors.border, backgroundColor: colors.surface }]}
          testID={`news-server-${server.id}`}
        >
          <Ionicons name="newspaper-outline" size={22} color={colors.primary} />
          <View style={styles.serverTexts}>
            <Text style={[styles.serverName, { color: colors.text }]} numberOfLines={1}>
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
          style={[styles.server, { borderColor: colors.border, backgroundColor: colors.surface }]}
          testID={`news-guest-server-${guest.id}`}
        >
          <Ionicons name="eye-outline" size={22} color={colors.primary} />
          <View style={styles.serverTexts}>
            <Text style={[styles.serverName, { color: colors.text }]} numberOfLines={1}>
              {serverDisplayName(guest, t)}
            </Text>
            <Text style={[styles.serverUrl, { color: colors.textSecondary }]} numberOfLines={1}>
              {guest.url}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    description: { ...typography.body, color: colors.textSecondary, marginBottom: 14 },
    note: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginTop: 18 },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: colors.text,
      marginTop: 28,
      marginBottom: 10,
    },
    server: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    serverTexts: { flex: 1, minWidth: 0 },
    serverName: { fontSize: 16, fontWeight: '600' },
    serverUrl: { fontSize: 13, marginTop: 2 },
  });

export default ShowcaseNewsHomeScreen;
