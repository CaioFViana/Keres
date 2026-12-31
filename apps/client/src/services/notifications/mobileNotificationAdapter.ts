import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import i18n from '@/src/utils/format/i18n';
import { logger } from '@/src/utils/logging/logger';
import type {
  NotificationAdapter,
  NotificationCategory,
  OutgoingNotification,
} from './notificationPort';

/**
 * Native presentation through `expo-notifications`: one Android channel per category (so the OS
 * settings themselves mute a feature at a time), and an immediate time-interval trigger — the
 * content was decided by the center/background check, this only posts it. The optional stable
 * `tag` becomes the schedule identifier, so a later wake replaces the earlier alert instead of
 * stacking a second copy. The app wakes itself periodically and asks the server; nothing ever
 * reaches in from outside, so there is no registration to maintain.
 */
const CHANNEL_IDS: Record<NotificationCategory | 'messages', string> = {
  stories: 'stories',
  news: 'news',
  timeline: 'timeline',
  social: 'social',
  messages: 'messages',
};

let handlerConfigured = false;
let channelsEnsured: Promise<void> | null = null;

function channelName(channelId: string): string {
  return channelId === 'messages'
    ? i18n.t('notification_channel_messages')
    : i18n.t(`notification_category_${channelId}`);
}

function ensureChannels(): Promise<void> {
  channelsEnsured ??= (async () => {
    for (const channelId of Object.values(CHANNEL_IDS)) {
      await Notifications.setNotificationChannelAsync(channelId, {
        name: channelName(channelId),
        // AndroidImportance.DEFAULT (3): the literal because the lint resolver cannot see the
        // enum re-export through the types barrel.
        importance: 3,
      });
    }
  })().catch((error) => {
    channelsEnsured = null;
    logger.debug('Creating notification channels failed.', error);
  });
  return channelsEnsured;
}

export class MobileNotificationAdapter implements NotificationAdapter {
  constructor() {
    if (handlerConfigured) return;
    handlerConfigured = true;
    // Foreground presentation follows the same occlusion rule the center already enforces by
    // not calling `notify` while focused; this only governs what the OS does for arrivals.
    // Guarded: configuring the handler must never break construction (environments without the
    // native notification module — tests, web — throw inside the setter).
    try {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });
    } catch (error) {
      logger.debug('Configuring the notification handler failed.', error);
    }
  }

  async requestPermission(): Promise<boolean> {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return true;
    if (!current.canAskAgain) return false;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.status === 'granted';
  }

  isOccluded(): boolean {
    return AppState.currentState !== 'active';
  }

  async notify({ title, body, tag, channelId }: OutgoingNotification): Promise<boolean> {
    try {
      const channel = CHANNEL_IDS[channelId ?? 'stories'];
      await ensureChannels();
      await Notifications.scheduleNotificationAsync({
        identifier: tag,
        content: { title, body },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 1,
          channelId: channel,
        },
      });
      return true;
    } catch (error) {
      logger.debug('Posting a native notification failed.', error);
      return false;
    }
  }
}
