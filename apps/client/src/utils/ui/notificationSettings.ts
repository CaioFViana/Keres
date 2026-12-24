/**
 * The device's notification preferences, stored as one JSON string in
 * `client_settings.notification_settings` (the same raw-JSON precedent as the
 * tutorial progress): four category switches that apply to every server at
 * once, and the digest interval the occluded app waits between summaries.
 * Parsing is forgiving — an older build's string, or a corrupt one, reads as
 * the defaults instead of breaking the settings screen.
 */
export interface NotificationSettings {
  stories: boolean;
  news: boolean;
  timeline: boolean;
  social: boolean;
  intervalMinutes: DigestIntervalMinutes;
}

/** The digest windows the settings picker offers, in minutes. */
export const DIGEST_INTERVALS = [5, 10, 15, 20, 30, 60] as const;
export type DigestIntervalMinutes = (typeof DIGEST_INTERVALS)[number];

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  stories: true,
  news: true,
  timeline: true,
  social: true,
  intervalMinutes: 10,
};

export function parseNotificationSettings(raw: string | null | undefined): NotificationSettings {
  if (!raw) return { ...DEFAULT_NOTIFICATION_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof NotificationSettings, unknown>>;
    const interval = DIGEST_INTERVALS.includes(parsed.intervalMinutes as DigestIntervalMinutes)
      ? (parsed.intervalMinutes as DigestIntervalMinutes)
      : DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes;
    return {
      stories: parsed.stories !== false,
      news: parsed.news !== false,
      timeline: parsed.timeline !== false,
      social: parsed.social !== false,
      intervalMinutes: interval,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  }
}

export function encodeNotificationSettings(settings: NotificationSettings): string {
  return JSON.stringify({ version: 1, ...settings });
}
