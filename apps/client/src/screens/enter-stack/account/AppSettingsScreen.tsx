import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import SettingsGroup from '@/src/components/features/app/SettingsGroup';
import SettingsRow from '@/src/components/features/app/SettingsRow';
import TermsModal from '@/src/components/features/servers/TermsModal/TermsModal';
import {
  CLIENT_TERMS_UPDATED_AT,
  CLIENT_TERMS_VERSION,
  clientTermsFor,
} from '@/src/legal/clientTerms';
import {
  CLIENT_PRIVACY_UPDATED_AT,
  CLIENT_PRIVACY_VERSION,
  clientPrivacyFor,
} from '@/src/legal/privacyPolicy';
import { setAcceptedClientLegal } from '@/src/legal/clientTermsAcceptance';
import {
  applySettingsImport,
  exportSettingsFile,
  parseSettingsExport,
  pickSettingsFile,
} from '@/src/services/account/SettingsTransferService';
import { resetApplication } from '@/src/services/account/LocalDataReset';
import KeyboardAwareScreen from '@/src/components/layout/KeyboardAwareScreen/KeyboardAwareScreen';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useResponsiveLayout } from '@/src/hooks/ui/useResponsiveLayout';
import { StackActions, useNavigation } from '@react-navigation/native'; // Import useNavigation and StackActions
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { APP_RELEASE } from '@keres/shared';
import type { GregorianDateDisplayFormat } from '@keres/shared';
import type { MapExportFormat } from '@keres/shared/entities/accounts/ClientSettings';
import { useDrizzle } from '@/src/db';
import type { SettingsStackParamList } from '@/src/navigation/stacks/SettingsStack';
import CjkFontSettingsSection from '@/src/screens/enter-stack/account/CjkFontSettingsSection';
import { useGuideStore } from '@/src/state/ui/guideStore';
import NotificationSettingsSection from '@/src/screens/enter-stack/account/NotificationSettingsSection';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import type { NotificationSettings } from '@/src/utils/ui/notificationSettings';
import { useThemeStore } from '@/src/state/ui/themeStore';
import { useMusicTools } from '@/src/hooks/music/useMusicTools';
import { useMusicToolsStore } from '@/src/state/drafts/musicToolsStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles, getCommonInputStyles } from '@/src/theme/commonStyles';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { isHostedByApi, isServerless } from '@/src/utils/platform/clientFlavor';
import i18n, { getLanguageOptions } from '@/src/utils/format/i18n';
import { normalizeLocalUsername } from '@/src/utils/auth/localUsername';
import { logger } from '@/src/utils/logging/logger';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';

type SettingsScreenNavigationProp = NativeStackNavigationProp<
  SettingsStackParamList,
  'SettingsHome'
>;

/**
 * Every canvas export now asks for SVG or PNG in its own chooser, so the global default is hidden.
 * The setting itself (store, database column, sync) is untouched: flip this to bring the row back.
 */
const SHOW_EXPORT_FORMAT_SETTING = false;

const SettingsScreen = () => {
  useBackButtonHandler();
  const { t } = useTranslation();
  useScreenHeader({ target: 'parent', title: t('settings_title') });
  const { colors } = useTheme();
  const commonContainerStyles = getCommonContainerStyles(colors);
  const commonInputStyles = getCommonInputStyles(colors);
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const { isCompact } = useResponsiveLayout();
  const drizzleClient = useDrizzle(); // Initialize useDrizzle
  const db = useSQLiteContext();
  const navigation = useNavigation<SettingsScreenNavigationProp>();
  const {
    username,
    language,
    use24HourTime,
    dateDisplayFormat,
    showContextualHelp,
    suggestLiteraryDevices,
    exportFormat,
    showTutorials,
    warnPaymentDue,
    allowCommunityServers,
    notificationSettings,
    setUsername,
    setLanguage,
    setUse24HourTime,
    setDateDisplayFormat,
    setShowContextualHelp,
    setSuggestLiteraryDevices,
    setExportFormat,
    setShowTutorials,
    setWarnPaymentDue,
    setAllowCommunityServers,
    setNotificationSettings,
    resetSeenTutorials,
    resetSettings,
    initializeSettings,
  } = useUserSettingsStore();
  const { showNotification } = useNotificationStore();
  const { darkMode, setDarkMode, resetTheme } = useThemeStore();

  // What is typed is kept apart from what is saved: the name is saved as it becomes valid, and the
  // field can pass through empty while it is being rewritten without ever saving that.
  const [usernameDraft, setUsernameDraft] = useState<string | null>(null);
  const [termsVisible, setTermsVisible] = useState(false);
  const [privacyVisible, setPrivacyVisible] = useState(false);
  const usernameInvalid = usernameDraft !== null && normalizeLocalUsername(usernameDraft) === null;
  const handleUsernameChange = (newUsername: string) => {
    setUsernameDraft(newUsername);
    const name = normalizeLocalUsername(newUsername);
    if (name) void setUsername(drizzleClient, name);
  };

  const handleLanguageChange = (newLanguage: string | null) => {
    // If newLanguage is null, default to 'en' or keep current language
    const languageToSet = newLanguage || 'en'; // Assuming 'en' as a sensible default
    fireAndLog(setLanguage(drizzleClient, languageToSet), 'setLanguage');
    fireAndLog(i18n.changeLanguage(languageToSet), 'changeLanguage');
  };

  const handleDarkModeToggle = (value: boolean) => {
    fireAndLog(setDarkMode(drizzleClient, value), 'setDarkMode');
  };

  const handleTimeFormatToggle = (value: boolean) => {
    fireAndLog(setUse24HourTime(drizzleClient, value), 'setUse24HourTime');
  };

  const handleDateDisplayFormatChange = (value: string | null) => {
    if (value === 'iso' || value === 'dmy' || value === 'mdy') {
      fireAndLog(
        setDateDisplayFormat(drizzleClient, value as GregorianDateDisplayFormat),
        'setDateDisplayFormat',
      );
    }
  };

  const handleExportFormatChange = (value: string | null) => {
    if (value === 'svg' || value === 'png') {
      fireAndLog(setExportFormat(drizzleClient, value as MapExportFormat), 'setExportFormat');
    }
  };

  const handleContextualHelpToggle = (value: boolean) => {
    fireAndLog(setShowContextualHelp(drizzleClient, value), 'setShowContextualHelp');
  };

  const handleShowTutorialsToggle = (value: boolean) => {
    fireAndLog(setShowTutorials(drizzleClient, value), 'setShowTutorials');
  };

  const handleWarnPaymentDueToggle = (value: boolean) => {
    fireAndLog(setWarnPaymentDue(drizzleClient, value), 'setWarnPaymentDue');
  };

  const handleAllowCommunityServersToggle = (value: boolean) => {
    fireAndLog(setAllowCommunityServers(drizzleClient, value), 'setAllowCommunityServers');
  };

  const handleNotificationSettingsChange = (patch: Partial<NotificationSettings>) => {
    fireAndLog(setNotificationSettings(drizzleClient, patch), 'setNotificationSettings');
  };

  const handleExportSettings = async () => {
    try {
      const result = await exportSettingsFile(drizzleClient);
      if (result.delivered) {
        showNotification(t('settings_export_success'), 'success');
      } else {
        showNotification(t('settings_export_no_share_target', { path: result.uri }), 'warning');
      }
    } catch (error) {
      logger.error('Error exporting settings:', error);
      AppAlert.alert(t('error'), t('settings_export_failed'));
    }
  };

  const handleImportSettings = async () => {
    let text: string | null;
    try {
      text = await pickSettingsFile();
    } catch (error) {
      logger.error('Error picking a settings file:', error);
      AppAlert.alert(t('error'), t('settings_import_failed'));
      return;
    }
    if (!text) return;

    let file;
    try {
      file = parseSettingsExport(text);
    } catch (error) {
      logger.debug('Rejected settings file:', error);
      AppAlert.alert(t('error'), t('settings_import_invalid'));
      return;
    }

    AppAlert.alert(
      t('settings_import_title'),
      t('settings_import_message', {
        servers: file.servers.length,
        guests: file.guestServers.length,
      }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('settings_import_confirm'),
          onPress: async () => {
            try {
              const summary = await applySettingsImport(drizzleClient, file);
              await initializeSettings(drizzleClient);
              await setDarkMode(drizzleClient, file.settings.darkMode);
              fireAndLog(i18n.changeLanguage(file.settings.language), 'changeLanguage');
              showNotification(
                t('settings_import_success', {
                  serversAdded: summary.serversAdded,
                  guestsAdded: summary.guestServersAdded,
                }),
                'success',
              );
            } catch (error) {
              logger.error('Error importing settings:', error);
              AppAlert.alert(t('error'), t('settings_import_failed'));
            }
          },
        },
      ],
      { cancelable: true },
    );
  };

  const handleResetSeenTutorials = async () => {
    await resetSeenTutorials(drizzleClient);
    useGuideStore.getState().reset();
    showNotification(t('tutorials_reset_success'), 'success');
  };

  // The hook, not the bare store: it reads the choice kept on the device the first time, so a reload does not show it off.
  const musicTools = useMusicTools();
  const setMusicTools = useMusicToolsStore((state) => state.setEnabled);

  const handleLiteraryDevicesToggle = (value: boolean) => {
    fireAndLog(setSuggestLiteraryDevices(drizzleClient, value), 'setSuggestLiteraryDevices');
  };

  const handleResetApplication = () => {
    AppAlert.alert(
      t('reset_application_title'),
      t('reset_application_message'),
      [
        {
          text: t('cancel'),
          style: 'cancel',
        },
        {
          text: t('reset'),
          onPress: async () => {
            try {
              await resetApplication({
                drizzleClient,
                sqliteDb: db,
                resetSettings,
                resetTheme,
              });

              // Navigate to ColdInstallScreen and reset navigation stack
              navigation.dispatch(StackActions.replace('ColdInstall'));
              logger.debug('Navigated to ColdInstallScreen.');
            } catch (error) {
              logger.error('Error resetting application:', error);
              AppAlert.alert(t('error'), t('reset_application_error'));
            }
          },
          style: 'destructive',
        },
      ],
      { cancelable: true },
    );
  };

  const languageOptions = getLanguageOptions(t);
  const brandImageSize = Math.min(
    Math.max(Math.min(screenWidth * 0.44, screenHeight * 0.28), 132),
    256,
  );
  const shownName = usernameDraft ?? (username || 'Keres User');

  return (
    <KeyboardAwareScreen
      style={commonContainerStyles.container}
      contentContainerStyle={styles.content}
    >
      <View style={styles.settings}>
        <View style={[styles.columns, !isCompact && styles.columnsSideBySide]}>
          <View style={!isCompact && styles.columnSideBySide}>
            <SettingsGroup title={t('settings_section_profile')}>
              <SettingsRow
                icon="person-outline"
                label={t('username')}
                below={
                  <>
                    <TextInput
                      value={shownName}
                      onChangeText={handleUsernameChange}
                      onBlur={() => setUsernameDraft(null)}
                      placeholder={t('enter_username')}
                      style={[commonInputStyles.input, styles.input]}
                    />
                    {usernameInvalid && (
                      <Text style={[styles.usernameError, { color: colors.error }]}>
                        {t('username_required_error')}
                      </Text>
                    )}
                  </>
                }
              />
            </SettingsGroup>

            <SettingsGroup title={t('settings_section_appearance')}>
              <SettingsRow
                icon="language-outline"
                label={t('select_language')}
                below={
                  <View style={styles.select}>
                    <SingleSelectPill
                      options={languageOptions}
                      value={language || 'en'}
                      onValueChange={handleLanguageChange as (value: string | null) => void}
                      placeholder={t('select_language')}
                    />
                  </View>
                }
              />
              <SettingsRow
                icon="moon-outline"
                label={t('dark_mode')}
                control={<ThemedSwitch value={darkMode} onValueChange={handleDarkModeToggle} />}
              />
              <SettingsRow
                icon="time-outline"
                label={t('use_24_hour_time')}
                hint={use24HourTime ? t('use_24_hour_time_on') : t('use_24_hour_time_off')}
                control={
                  <ThemedSwitch value={use24HourTime} onValueChange={handleTimeFormatToggle} />
                }
              />
              <SettingsRow
                icon="calendar-outline"
                label={t('date_display_format')}
                hint={t('date_display_format_hint')}
                below={
                  <View style={styles.select}>
                    <SingleSelectPill
                      options={[
                        { label: t('date_display_format_iso'), value: 'iso' },
                        { label: t('date_display_format_dmy'), value: 'dmy' },
                        { label: t('date_display_format_mdy'), value: 'mdy' },
                      ]}
                      value={dateDisplayFormat}
                      onValueChange={handleDateDisplayFormatChange}
                      placeholder={t('date_display_format')}
                    />
                  </View>
                }
              />
              {SHOW_EXPORT_FORMAT_SETTING && (
                <SettingsRow
                  icon="image-outline"
                  label={t('export_format')}
                  hint={t('export_format_hint')}
                  below={
                    <View style={styles.select}>
                      <SingleSelectPill
                        options={[
                          { label: t('export_format_svg'), value: 'svg' },
                          { label: t('export_format_png'), value: 'png' },
                        ]}
                        value={exportFormat}
                        onValueChange={handleExportFormatChange}
                        placeholder={t('export_format')}
                      />
                    </View>
                  }
                />
              )}
            </SettingsGroup>

            <SettingsGroup title={t('settings_section_assistance')}>
              <SettingsRow
                icon="bulb-outline"
                label={t('suggest_literary_devices')}
                hint={
                  suggestLiteraryDevices
                    ? t('suggest_literary_devices_on')
                    : t('suggest_literary_devices_off')
                }
                control={
                  <ThemedSwitch
                    value={suggestLiteraryDevices}
                    onValueChange={handleLiteraryDevicesToggle}
                  />
                }
              />
              <SettingsRow
                icon="musical-notes-outline"
                label={t('music_tools')}
                badge={t('experimental')}
                hint={musicTools ? t('music_tools_on') : t('music_tools_off')}
                control={<ThemedSwitch value={musicTools} onValueChange={setMusicTools} />}
              />
              <SettingsRow
                icon="help-circle-outline"
                label={t('show_contextual_help')}
                hint={
                  showContextualHelp ? t('show_contextual_help_on') : t('show_contextual_help_off')
                }
                control={
                  <ThemedSwitch
                    value={showContextualHelp}
                    onValueChange={handleContextualHelpToggle}
                  />
                }
              />
              <SettingsRow
                icon="school-outline"
                label={t('show_tutorials')}
                hint={showTutorials ? t('show_tutorials_on') : t('show_tutorials_off')}
                control={
                  <ThemedSwitch value={showTutorials} onValueChange={handleShowTutorialsToggle} />
                }
              />
            </SettingsGroup>
          </View>
          <View style={!isCompact && styles.columnSideBySide}>
            <SettingsGroup title={t('settings_section_legal_servers')}>
              <SettingsRow
                icon="document-text-outline"
                label={t('settings_terms')}
                hint={t('settings_terms_hint')}
                onPress={() => setTermsVisible(true)}
                testID="settings-terms-row"
              />
              <SettingsRow
                icon="lock-closed-outline"
                label={t('settings_privacy')}
                hint={t('settings_privacy_hint')}
                onPress={() => setPrivacyVisible(true)}
                testID="settings-privacy-row"
              />
              {/* A payment is due to a server: a build with no servers has none to warn about. */}
              {isServerless() ? null : (
                <SettingsRow
                  icon="card-outline"
                  label={t('warn_payment_due')}
                  hint={warnPaymentDue ? t('warn_payment_due_on') : t('warn_payment_due_off')}
                  control={
                    <ThemedSwitch
                      value={warnPaymentDue}
                      onValueChange={handleWarnPaymentDueToggle}
                    />
                  }
                />
              )}
              {/* Only a build that can pick its server has a choice to make: the hosted web client talks to the one that serves it. */}
              {isServerless() || isHostedByApi() ? null : (
                <SettingsRow
                  icon="globe-outline"
                  label={t('allow_community_servers')}
                  hint={
                    allowCommunityServers
                      ? t('allow_community_servers_on')
                      : t('allow_community_servers_off')
                  }
                  control={
                    <ThemedSwitch
                      value={allowCommunityServers}
                      onValueChange={handleAllowCommunityServersToggle}
                      testID="allow-community-servers-switch"
                    />
                  }
                />
              )}
            </SettingsGroup>

            {/* Notifications summarize what arrived on every server while the app was not being
                looked at; a build with no servers has nothing to summarize. */}
            {isServerless() ? null : (
              <NotificationSettingsSection
                notificationSettings={notificationSettings}
                onChange={handleNotificationSettingsChange}
              />
            )}

            <CjkFontSettingsSection />

            <SettingsGroup title={t('settings_section_data')}>
              <SettingsRow
                icon="download-outline"
                label={t('settings_export_settings')}
                hint={t('settings_export_settings_hint')}
                onPress={handleExportSettings}
                testID="settings-export-row"
              />
              <SettingsRow
                icon="cloud-upload-outline"
                label={t('settings_import_settings')}
                hint={t('settings_import_settings_hint')}
                onPress={handleImportSettings}
                testID="settings-import-row"
              />
              <SettingsRow
                icon="refresh-outline"
                label={t('reset_seen_tutorials')}
                hint={t('settings_reset_tutorials_hint')}
                onPress={handleResetSeenTutorials}
              />
              <SettingsRow
                icon="trash-outline"
                label={t('reset_application')}
                hint={t('settings_reset_application_hint')}
                destructive
                onPress={handleResetApplication}
              />
            </SettingsGroup>
          </View>
        </View>
      </View>

      <View style={styles.branding}>
        <TouchableOpacity
          onPress={() => navigation.navigate('Credits')}
          accessibilityLabel={t('credits_open_credits')}
          accessibilityRole="button"
        >
          <Image
            source={require('@/assets/images/desktop_icon_512.png')}
            style={[styles.brandImage, { height: brandImageSize, width: brandImageSize }]}
            resizeMode="contain"
            accessibilityLabel="Keres"
          />
        </TouchableOpacity>
        <Text style={[styles.brandVersion, { color: colors.textSecondary }]}>
          Keres {APP_RELEASE.version} {APP_RELEASE.name}
        </Text>
      </View>
      <TermsModal
        visible={termsVisible}
        title={t('client_terms_title')}
        subtitle={t('client_terms_version', {
          version: CLIENT_TERMS_VERSION,
          date: CLIENT_TERMS_UPDATED_AT,
        })}
        sections={clientTermsFor(language ?? i18n.language)}
        mode="accept"
        acceptLabel={t('terms_accept')}
        onAccept={() => {
          setTermsVisible(false);
          void setAcceptedClientLegal('terms', CLIENT_TERMS_VERSION, 'settings');
        }}
        onClose={() => setTermsVisible(false)}
        requireScrollToEnd
        testID="settings-terms-modal"
      />
      <TermsModal
        visible={privacyVisible}
        title={t('client_privacy_title')}
        subtitle={t('client_privacy_version', {
          version: CLIENT_PRIVACY_VERSION,
          date: CLIENT_PRIVACY_UPDATED_AT,
        })}
        sections={clientPrivacyFor(language ?? i18n.language)}
        mode="accept"
        acceptLabel={t('terms_accept')}
        onAccept={() => {
          setPrivacyVisible(false);
          void setAcceptedClientLegal('privacy', CLIENT_PRIVACY_VERSION, 'settings');
        }}
        onClose={() => setPrivacyVisible(false)}
        requireScrollToEnd
        testID="settings-privacy-modal"
      />
    </KeyboardAwareScreen>
  );
};

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  settings: {
    flexShrink: 0,
    width: '100%',
  },
  // One column on a phone; from a tablet up two of the same width, across the whole width like every
  // other screen. The groups are dealt between them so the columns end at about the same height:
  // appearance and help on the left, legal/server choices, exports and data on the right.
  columns: { flexDirection: 'column' },
  columnsSideBySide: { alignItems: 'flex-start', flexDirection: 'row', gap: 20, width: '100%' },
  columnSideBySide: { flex: 1, minWidth: 0 },
  select: { height: 50 },
  input: { marginBottom: 0 },
  usernameError: { fontSize: 13, marginTop: 4 },
  branding: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'flex-end',
    minHeight: 180,
    paddingBottom: 16,
    paddingTop: 36,
  },
  brandImage: {
    opacity: 0.82,
  },
  brandVersion: {
    fontSize: 14,
    letterSpacing: 0.3,
    marginTop: 12,
  },
});

export default SettingsScreen;
