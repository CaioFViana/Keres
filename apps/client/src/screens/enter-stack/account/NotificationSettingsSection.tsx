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
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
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
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  // A not-yet-hydrated (or older) settings shape reads as the defaults.
  const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...notificationSettings };

  const askPermission = () => {
    const adapter = getNotificationAdapter();
    fireAndLog(
      (async () => {
        const granted = await adapter.requestPermission();
        // The settings gesture is the permission moment: hosted web push registers right after
        // the grant, so wakes arrive even with every tab closed (ADR-03).
        if (granted) await adapter.registerPushEndpoint?.('');
      })(),
      'notification permission',
    );
  };

  const handleToggle = (category: NotificationCategory, value: boolean) => {
    onChange({ [category]: value });
    if (value) askPermission();
  };

  const handleUnfocusedToggle = (value: boolean) => {
    onChange({ unfocusedStories: value });
    if (value) askPermission();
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
    </SettingsGroup>
  );
};

const createStyles = () =>
  StyleSheet.create({
    select: { marginLeft: 52 },
  });

export default NotificationSettingsSection;
