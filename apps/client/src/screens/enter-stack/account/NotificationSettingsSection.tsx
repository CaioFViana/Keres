import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import SettingsGroup from '@/src/components/features/app/SettingsGroup';
import SettingsRow from '@/src/components/features/app/SettingsRow';
import { getNotificationAdapter } from '@/src/services/notifications/notificationAdapters';
import type { NotificationCategory } from '@/src/services/notifications/notificationPort';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DIGEST_INTERVALS,
  type NotificationSettings,
} from '@/src/utils/ui/notificationSettings';
import { useBackgroundCheckDiagnosticsStore } from '@/src/state/ui/backgroundCheckDiagnosticsStore';
import { logger } from '@/src/utils/logging/logger';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

const CATEGORIES: NotificationCategory[] = ['stories', 'news', 'timeline', 'social'];

const categoryIcon = (category: NotificationCategory) =>
  category === 'stories'
    ? 'book-outline'
    : category === 'news'
      ? 'newspaper-outline'
      : category === 'timeline'
        ? 'time-outline'
        : 'people-outline';

/**
 * The notification preferences section of App Settings: which categories may
 * reach this device (for every server at once) and how often the occluded
 * digest is flushed. Turning a category on is the gesture the web adapter
 * asks notification permission with.
 */
const NotificationSettingsSection = ({
  notificationSettings,
  onChange,
}: {
  notificationSettings: NotificationSettings;
  onChange: (patch: Partial<NotificationSettings>) => void;
}) => {
  const { t, i18n } = useTranslation();
  const styles = useThemedStyles(createStyles);
  const lastBackgroundCheck = useBackgroundCheckDiagnosticsStore((state) => state.last);
  useEffect(() => {
    void useBackgroundCheckDiagnosticsStore.getState().hydrate();
  }, []);

  // The on-device answer to "did the background wake run?" — release builds have no reachable
  // log surface on a sideloaded APK, so the last check's outcome is told here instead.
  const lastBackgroundCheckHint = (() => {
    if (!lastBackgroundCheck) return t('notification_last_background_check_never');
    const when = new Date(lastBackgroundCheck.ranAt);
    const date = Number.isNaN(when.getTime())
      ? lastBackgroundCheck.ranAt
      : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' }).format(
          when,
        );
    return lastBackgroundCheck.ok
      ? t('notification_last_background_check_result', {
          date,
          servers: lastBackgroundCheck.serversChecked,
          posted: lastBackgroundCheck.notificationsPosted,
        })
      : t('notification_last_background_check_failed', {
          date,
          error: lastBackgroundCheck.error ?? '',
        });
  })();
  // A not-yet-hydrated (or older) settings shape reads as the defaults.
  const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...notificationSettings };

  /**
   * Turning a category on is the permission gesture — and the switch only lights when the
   * platform grants it. Persisting first and asking after left a denied Android permission
   * reading as "on" while nothing could ever arrive; a refusal (or a failed ask) now leaves
   * the setting untouched, so the controlled switch snaps back off.
   */
  const applyIfPermitted = async (apply: () => void) => {
    let granted = false;
    try {
      granted = await getNotificationAdapter().requestPermission();
    } catch (error) {
      logger.error('notification permission failed:', error);
    }
    if (granted) apply();
  };

  const handleToggle = (category: NotificationCategory, value: boolean) => {
    if (value) void applyIfPermitted(() => onChange({ [category]: true }));
    else onChange({ [category]: false });
  };

  const handleUnfocusedToggle = (value: boolean) => {
    if (value) void applyIfPermitted(() => onChange({ unfocusedStories: true }));
    else onChange({ unfocusedStories: false });
  };

  const handleIntervalChange = (value: string | null) => {
    const minutes = DIGEST_INTERVALS.find((interval) => String(interval) === value);
    if (minutes) onChange({ intervalMinutes: minutes });
  };

  return (
    <SettingsGroup title={t('settings_section_notifications')}>
      {CATEGORIES.map((category) => (
        <SettingsRow
          key={category}
          icon={categoryIcon(category)}
          label={t(`notification_category_${category}`)}
          control={
            <ThemedSwitch
              value={settings[category]}
              onValueChange={(value) => handleToggle(category, value)}
              testID={`settings-notification-${category}`}
            />
          }
        />
      ))}
      <SettingsRow
        icon="notifications-outline"
        label={t('notification_unfocused_stories')}
        hint={t('notification_unfocused_stories_hint')}
        control={
          <ThemedSwitch
            value={settings.unfocusedStories}
            onValueChange={handleUnfocusedToggle}
            testID="settings-notification-unfocused-stories"
          />
        }
      />
      <SettingsRow
        icon="timer-outline"
        label={t('notification_interval_label')}
        below={
          <View style={styles.select}>
            <SingleSelectPill
              options={DIGEST_INTERVALS.map((minutes) => ({
                label: t('notification_interval_minutes', { count: minutes }),
                value: String(minutes),
              }))}
              value={String(settings.intervalMinutes)}
              onValueChange={handleIntervalChange}
              placeholder={t('notification_interval_label')}
            />
          </View>
        }
      />
      <SettingsRow
        icon="pulse-outline"
        label={t('notification_last_background_check')}
        hint={lastBackgroundCheckHint}
      />
    </SettingsGroup>
  );
};

const createStyles = () =>
  StyleSheet.create({
    select: { marginLeft: 52 },
  });

export default NotificationSettingsSection;
