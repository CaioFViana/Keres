import {
  DEFAULT_NOTIFICATION_SETTINGS,
  encodeNotificationSettings,
  parseNotificationSettings,
} from '@/src/utils/ui/notificationSettings';

describe('notificationSettings', () => {
  it('reads absent or corrupt values as the defaults', () => {
    expect(parseNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(parseNotificationSettings('not json')).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(parseNotificationSettings('{}')).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
  });

  it('round-trips a saved preference', () => {
    const saved = {
      stories: false,
      news: true,
      timeline: false,
      social: true,
      unfocusedStories: true,
      intervalMinutes: 30 as const,
    };
    expect(parseNotificationSettings(encodeNotificationSettings(saved))).toEqual(saved);
  });

  it('keeps unfocused-story notices off unless explicitly turned on', () => {
    // A string stored before the option existed must not change the pull-only behaviour.
    expect(parseNotificationSettings('{"stories":true}').unfocusedStories).toBe(false);
    expect(parseNotificationSettings('{"unfocusedStories":false}').unfocusedStories).toBe(false);
    expect(parseNotificationSettings('{"unfocusedStories":true}').unfocusedStories).toBe(true);
  });

  it('falls back to the default window for an unoffered interval', () => {
    expect(parseNotificationSettings('{"intervalMinutes":7}').intervalMinutes).toBe(10);
    expect(parseNotificationSettings('{"intervalMinutes":60}').intervalMinutes).toBe(60);
  });
});
